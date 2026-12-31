#!/usr/bin/env node
/**
 * Auto-test de `scripts/check-streams.mjs` avec une origine HLS locale.
 *
 * Vérifie que le sondage classe correctement trois cas réels :
 *   1. flux HLS avec en-tête CORS      → « lisible en direct » ;
 *   2. flux HLS sans en-tête CORS      → « CORS absent · tunnel requis » ;
 *   3. flux inexistant                 → « échec ».
 * Puis rejoue le sondage via le relais du compagnon (tunnel de démonstration)
 * pour confirmer le verdict « lisible via le tunnel ».
 *
 *   node companion/tests/streams-probe.mjs
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const TOKEN = 'jeton-probe';
const SEGMENT = Buffer.alloc(188 * 20, 0x47);

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForPort(port, timeout = 8000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const ok = await new Promise((resolve) => {
      const socket = net.connect({ host: '127.0.0.1', port });
      socket.once('connect', () => { socket.destroy(); resolve(true); });
      socket.once('error', () => resolve(false));
    });
    if (ok) return true;
    if (Date.now() > deadline) throw new Error(`port ${port} indisponible`);
    await wait(120);
  }
}

const playlist = [
  '#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:4', '#EXT-X-MEDIA-SEQUENCE:0',
  '#EXTINF:4.0,', 'seg0.ts', '#EXT-X-ENDLIST', '',
].join('\n');

function startOrigin() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      const cors = url.searchParams.get('cors') === '1';
      const headers = { 'content-type': 'application/vnd.apple.mpegurl' };
      if (cors) headers['access-control-allow-origin'] = '*';
      if (url.pathname === '/index.m3u8') {
        res.writeHead(200, headers).end(playlist);
        return;
      }
      if (url.pathname === '/seg0.ts') {
        const segmentHeaders = { 'content-type': 'video/mp2t', 'content-length': SEGMENT.length, 'accept-ranges': 'bytes' };
        if (cors) segmentHeaders['access-control-allow-origin'] = '*';
        res.writeHead(200, segmentHeaders).end(SEGMENT);
        return;
      }
      res.writeHead(404, cors ? { 'access-control-allow-origin': '*' } : {}).end('not found');
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function runProbe(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'check-streams.mjs'), ...args], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data) => { stdout += data; });
    child.stderr.on('data', (data) => { stderr += data; });
    child.once('exit', (code) => {
      if (code !== 0) {
        reject(new Error(`sondage terminé avec le code ${code} : ${stderr || stdout}`));
        return;
      }
      const start = stdout.indexOf('{');
      if (start < 0) {
        reject(new Error(`sortie JSON introuvable : ${stdout.slice(0, 200)}`));
        return;
      }
      resolve(JSON.parse(stdout.slice(start)));
    });
  });
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yazzy-probe-'));
const origin = await startOrigin();
const originPort = origin.address().port;
const listFile = path.join(tmp, 'liste.json');
fs.writeFileSync(listFile, JSON.stringify([
  { name: 'Avec CORS', url: `http://127.0.0.1:${originPort}/index.m3u8?cors=1` },
  { name: 'Sans CORS', url: `http://127.0.0.1:${originPort}/index.m3u8` },
  { name: 'Inexistant', url: `http://127.0.0.1:${originPort}/absent.m3u8` },
], null, 2));

const companionPort = await freePort();
const httpPort = await freePort();
const socksPort = await freePort();
const healthPort = await freePort();
const companion = spawn(process.execPath, [path.join(ROOT, 'companion', 'server.mjs')], {
  env: {
    ...process.env,
    // Tests hermétiques : on n'hérite pas du .env du dépôt (jeton, profils, origines).
    YAZZY_ENV_FILE: 'none',
    YAZZY_COMPANION_PORT: String(companionPort),
    YAZZY_COMPANION_HOME: path.join(tmp, 'home'),
    YAZZY_COMPANION_TOKEN: TOKEN,
    YAZZY_WIREPROXY_BIN: path.join(ROOT, 'companion', 'bin', 'wireproxy-demo.mjs'),
    YAZZY_EXIT_ENDPOINTS: `http://127.0.0.1:${originPort}/index.m3u8`,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
companion.stderr.on('data', (data) => process.stderr.write(`[companion] ${data}`));

try {
  const direct = await runProbe(['--file', listFile, '--json', '--concurrency', '2', '--timeout', '5000']);
  const verdicts = Object.fromEntries(direct.results.map((row) => [row.name, row.verdict]));

  assert.equal(verdicts['Avec CORS'], 'lisible en direct');
  assert.equal(verdicts['Sans CORS'], 'CORS absent · tunnel requis');
  assert.equal(verdicts['Inexistant'], 'échec');
  assert.equal(direct.summary.playable, 1);
  assert.equal(direct.summary.corsMissing, 1);
  assert.equal(direct.summary.failed, 1);
  console.log('✓ verdicts directs : 1 lisible (CORS), 1 CORS absent, 1 échec');
  const withCors = direct.results.find((row) => row.name === 'Avec CORS');
  assert.ok(withCors.hls, 'flux HLS non détecté');
  assert.ok(withCors.bytes > 0, 'segment non téléchargé');
  assert.ok(withCors.segment.endsWith('/seg0.ts'), 'segment non résolu');
  console.log(`✓ manifeste et segment analysés : ${withCors.bytes} octets depuis ${withCors.segment.split('/').pop()}`);

  // Deuxième passe : par le tunnel du compagnon (relais SOCKS5).
  await waitForPort(companionPort);
  const auth = { 'content-type': 'application/json', 'x-yazzy-companion': '1', 'x-yazzy-token': TOKEN };
  const profile = await fetch(`http://127.0.0.1:${companionPort}/profiles`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      name: 'US probe',
      country: 'US',
      httpPort,
      socks5Port: socksPort,
      healthPort,
      wgQuick: `[Interface]\nAddress = 10.2.0.2/32\nPrivateKey = eDcM1v4XG0h1yqk5cQ0pM3nZ0Yq9m5xWbq4fM0hT0V8=\nDNS = 10.2.0.1\n\n[Peer]\nPublicKey = 9mZ0Yq9m5xWbq4fM0hT0V8eDcM1v4XG0h1yqk5cQ0pM=\nAllowedIPs = 0.0.0.0/0\nEndpoint = us1.exemple.net:51820\n`,
    }),
  });
  assert.equal(profile.status, 200, await profile.text());
  const started = await fetch(`http://127.0.0.1:${companionPort}/start`, { method: 'POST', headers: auth, body: '{}' });
  assert.equal(started.status, 200, await started.text());

  const viaTunnel = await runProbe([
    '--file', listFile, '--json', '--concurrency', '2', '--timeout', '8000',
    '--via', `http://127.0.0.1:${companionPort}`, '--token', TOKEN,
  ]);
  const tunnelVerdicts = Object.fromEntries(viaTunnel.results.map((row) => [row.name, row.verdict]));
  assert.equal(tunnelVerdicts['Sans CORS'], 'lisible via le tunnel');
  assert.equal(tunnelVerdicts['Avec CORS'], 'lisible via le tunnel');
  assert.equal(viaTunnel.summary.playableViaTunnel, 2);
  console.log('✓ même flux sans CORS lisible via le relais du compagnon');
} finally {
  companion.kill('SIGTERM');
  origin.close();
  await wait(200);
}

console.log('\n4 vérifications du sondage réussies.');
process.exit(0);
