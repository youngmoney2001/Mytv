#!/usr/bin/env node
/**
 * Test de bout en bout du compagnon Yazzy TV, sans Wireproxy ni réseau externe.
 *
 * Le binaire `bin/wireproxy-demo.mjs` imite `-v`, `-n -c` et l'exécution réelle :
 * il ouvre de vrais proxies SOCKS5 / HTTP qui relaient directement. On vérifie
 * donc la chaîne complète : config → validation → démarrage → relais des flux
 * (avec Range) → statut → arrêt.
 *
 *   node companion/tests/smoke.mjs
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PAYLOAD = 'X'.repeat(4096);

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

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForPort(port, timeout = 8000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const connected = await new Promise((resolve) => {
      const socket = net.connect({ host: '127.0.0.1', port });
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => resolve(false));
    });
    if (connected) return true;
    if (Date.now() > deadline) throw new Error(`port ${port} indisponible`);
    await wait(150);
  }
}

/** Serveur cible : /ipinfo (JSON pays US), /hello, /segment (Range), /redirect. */
function startTarget() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/ipinfo') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ip: '203.0.113.7', country: 'US', city: 'New York', org: 'Test VPN' }));
      return;
    }
    if (url.pathname === '/hello') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('bonjour depuis le tunnel');
      return;
    }
    if (url.pathname === '/redirect') {
      res.writeHead(302, { location: '/hello' }).end();
      return;
    }
    if (url.pathname === '/segment' && req.headers.range) {
      res.writeHead(206, {
        'content-type': 'video/mp2t',
        'content-range': 'bytes 0-99/4096',
        'accept-ranges': 'bytes',
        'content-length': '100',
      }).end(PAYLOAD.slice(0, 100));
      return;
    }
    res.writeHead(404).end('not found');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function startCompanion(env) {
  const child = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (data) => process.stderr.write(`[companion] ${data}`));
  child.stdout.on('data', (data) => process.env.VERBOSE && process.stdout.write(`[companion] ${data}`));
  return child;
}

const results = [];
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => results.push({ name, ok: true }))
    .catch((error) => {
      results.push({ name, ok: false, error });
      console.error(`✗ ${name} : ${error.message}`);
    });
}

const wgQuick = `[Interface]
Address = 10.2.0.2/32
PrivateKey = eDcM1v4XG0h1yqk5cQ0pM3nZ0Yq9m5xWbq4fM0hT0V8=
DNS = 10.2.0.1
MTU = 1420

[Peer]
PublicKey = 9mZ0Yq9m5xWbq4fM0hT0V8eDcM1v4XG0h1yqk5cQ0pM=
AllowedIPs = 0.0.0.0/0
Endpoint = us1.exemple-vpn.net:51820
PersistentKeepalive = 25
`;

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'yazzy-companion-'));
const target = await startTarget();
const targetPort = target.address().port;
const companionPort = await freePort();
const httpPort = await freePort();
const socksPort = await freePort();
const healthPort = await freePort();
const base = `http://127.0.0.1:${companionPort}`;

const companion = await startCompanion({
  YAZZY_COMPANION_PORT: String(companionPort),
  YAZZY_COMPANION_HOME: home,
  YAZZY_WIREPROXY_BIN: path.join(ROOT, 'bin', 'wireproxy-demo.mjs'),
  YAZZY_EXIT_ENDPOINTS: `http://127.0.0.1:${targetPort}/ipinfo`,
});

const post = async (pathname, body, headers = {}) => {
  const response = await fetch(`${base}${pathname}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-yazzy-companion': '1', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
};

try {
  await waitForPort(companionPort);

  await check('le compagnon répond et détecte Wireproxy', async () => {
    const response = await fetch(`${base}/status`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.wireproxy.installed, true);
    assert.equal(body.wireproxy.running, false);
    assert.equal(body.config.exists, false);
  });

  await check('le compagnon refuse un POST sans en-tête anti-CSRF', async () => {
    const response = await fetch(`${base}/config`, { method: 'POST', body: '{}' });
    assert.equal(response.status, 400);
  });

  await check('une configuration WireGuard incomplète est rejetée en français', async () => {
    const { status, body } = await post('/config', { wgQuick: '[Interface]\nAddress = 10.0.0.2/32\n' });
    assert.equal(status, 422);
    assert.match(body.error, /PrivateKey/);
  });

  await check('la configuration valide est écrite (0600) et validée par -n', async () => {
    const { status, body } = await post('/config', {
      wgQuick,
      httpPort,
      socks5Port: socksPort,
      healthPort,
      fullTunnel: true,
      username: 'yazzy',
      password: 'secret-tunnel',
    });
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.validated, true);
    assert.equal(body.fullTunnel, true);
    const conf = path.join(home, 'wireproxy.conf');
    assert.equal(fs.statSync(conf).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.join(home, 'wg.conf')).mode & 0o777, 0o600);
    const text = fs.readFileSync(conf, 'utf8');
    assert.match(text, /WGConfig = wg\.conf/);
    assert.match(text, new RegExp(`\\[http]\\nBindAddress = 127\\.0\\.0\\.1:${httpPort}`));
    assert.match(text, new RegExp(`\\[Socks5]\\nBindAddress = 127\\.0\\.0\\.1:${socksPort}`));
    assert.doesNotMatch(text, /TunnelDomains/);
  });

  await check('le mot de passe du proxy n’apparaît pas dans /status', async () => {
    const body = await (await fetch(`${base}/status`)).json();
    assert.equal(JSON.stringify(body).includes('secret-tunnel'), false);
    const settings = JSON.parse(fs.readFileSync(path.join(home, 'settings.json'), 'utf8'));
    assert.equal(JSON.stringify(settings).includes('secret-tunnel'), true, 'le secret reste sur le disque du compagnon');
  });

  await check('le tunnel démarre et expose les deux proxies', async () => {
    const { status, body } = await post('/start', {});
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.started, true);
    await waitForPort(httpPort);
    await waitForPort(socksPort);
    const state = await (await fetch(`${base}/status`)).json();
    assert.equal(state.wireproxy.running, true);
  });

  await check('la sortie du tunnel est identifiée comme américaine', async () => {
    const response = await fetch(`${base}/exit`);
    const body = await response.json();
    assert.equal(body.country, 'US');
    assert.equal(body.us, true);
    assert.equal(body.ip, '203.0.113.7');
  });

  await check('/proxy relaie un flux texte via SOCKS5', async () => {
    const response = await fetch(`${base}/proxy?url=${encodeURIComponent(`http://127.0.0.1:${targetPort}/hello`)}`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'bonjour depuis le tunnel');
    assert.match(response.headers.get('x-yazzy-tunnel'), /socks5/);
  });

  await check('/proxy conserve l’en-tête Range (segments HLS)', async () => {
    const response = await fetch(`${base}/proxy?url=${encodeURIComponent(`http://127.0.0.1:${targetPort}/segment`)}`, {
      headers: { range: 'bytes=0-99' },
    });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-range'), 'bytes 0-99/4096');
    assert.equal((await response.text()).length, 100);
  });

  await check('/proxy suit les redirections', async () => {
    const response = await fetch(`${base}/proxy?url=${encodeURIComponent(`http://127.0.0.1:${targetPort}/redirect`)}`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'bonjour depuis le tunnel');
  });

  await check('/proxy refuse les protocoles non HTTP', async () => {
    const response = await fetch(`${base}/proxy?url=${encodeURIComponent('file:///etc/passwd')}`);
    assert.equal(response.status, 400);
  });

  await check('/health expose /readyz et /metrics', async () => {
    const body = await (await fetch(`${base}/health`)).json();
    assert.equal(body.readyz.status, 200);
    assert.equal(body.running, true);
    assert.ok(body.metrics && 'lastHandshake' in body.metrics);
  });

  await check('le tunnel s’arrête proprement', async () => {
    const { status, body } = await post('/stop', {});
    assert.equal(status, 200);
    assert.equal(body.stopped, true);
    await wait(400);
    const state = await (await fetch(`${base}/status`)).json();
    assert.equal(state.wireproxy.running, false);
    const response = await fetch(`${base}/proxy?url=${encodeURIComponent(`http://127.0.0.1:${targetPort}/hello`)}`);
    assert.equal(response.status, 503);
  });
} finally {
  companion.kill('SIGTERM');
  target.close();
  await wait(200);
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} vérifications réussies.`);
if (failed.length) {
  console.error('Échecs :', failed.map((result) => result.name).join(', '));
  process.exit(1);
}
process.exit(0);
