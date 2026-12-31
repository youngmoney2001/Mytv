#!/usr/bin/env node
/**
 * Test « est-ce que ça joue ? » du chemin HLS complet, sans Internet ni navigateur.
 *
 *   origine HLS locale (master → variante → segments .ts, SANS en-tête CORS)
 *        │
 *        ├── relais compagnon : GET /companion/proxy?url=…  (Range conservé)
 *        │        │
 *        │        └── proxy SOCKS5 de Wireproxy (ici le binaire de démonstration)
 *        │
 *        └── parseur hls.js réel (M3U8Parser) sur le manifeste relayé
 *
 * On vérifie ainsi tout ce qui est vérifiable sans navigateur : le manifeste
 * arrive intact, hls.js y voit ses variantes et ses fragments, chaque segment se
 * télécharge à travers le tunnel (avec Range), et une réponse Xtream passe aussi.
 *
 *   node companion/tests/hls-relay.mjs
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { M3U8Parser } from 'hls.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const TOKEN = 'jeton-hls';
const SEGMENT_PACKETS = 50;
const SEGMENT_SIZE = 188 * SEGMENT_PACKETS; // taille réelle d'un flux MPEG-TS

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

/** Segment MPEG-TS plausible : octet de synchronisation 0x47 toutes les 188 octets. */
function makeSegment(index) {
  const buffer = Buffer.alloc(SEGMENT_SIZE);
  for (let offset = 0; offset < SEGMENT_SIZE; offset += 188) {
    buffer[offset] = 0x47;
    buffer[offset + 1] = 0x40 | (index & 0x1f);
    for (let i = 2; i < 188; i += 1) buffer[offset + i] = (offset + i + index) & 0xff;
  }
  return buffer;
}

/**
 * Origine HLS : AUCUN en-tête CORS, comme la majorité des serveurs IPTV publics.
 * C'est précisément le cas où le relais du compagnon change tout.
 */
function startOrigin() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/master.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      res.end([
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,CODECS="avc1.42e01e,mp4a.40.2"',
        'v0/index.m3u8',
        '',
      ].join('\n'));
      return;
    }
    if (url.pathname === '/v0/index.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      res.end([
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-TARGETDURATION:4',
        '#EXT-X-MEDIA-SEQUENCE:12',
        '#EXT-X-DISCONTINUITY-SEQUENCE:0',
        '#EXTINF:4.0,',
        'seg0.ts',
        '#EXTINF:4.0,',
        'seg1.ts',
        '#EXT-X-ENDLIST',
        '',
      ].join('\n'));
      return;
    }
    const segment = /^\/v0\/seg([01])\.ts$/.exec(url.pathname);
    if (segment) {
      const body = makeSegment(Number(segment[1]));
      const range = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range || ''));
      if (range) {
        const start = Number(range[1]);
        const end = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
        const slice = body.subarray(start, end + 1);
        res.writeHead(206, {
          'content-type': 'video/mp2t',
          'content-length': String(slice.length),
          'accept-ranges': 'bytes',
          'content-range': `bytes ${start}-${end}/${body.length}`,
        });
        res.end(slice);
        return;
      }
      res.writeHead(200, { 'content-type': 'video/mp2t', 'content-length': String(body.length), 'accept-ranges': 'bytes' });
      res.end(body);
      return;
    }
    if (url.pathname === '/ipinfo') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ip: '203.0.113.7', country: 'US', city: 'New York', org: 'Test VPN' }));
      return;
    }
    if (url.pathname === '/xtream/player_api.php') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ user_info: { auth: 1, status: 'Active', username: url.searchParams.get('username') } }));
      return;
    }
    res.writeHead(404).end('not found');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const wgQuick = `[Interface]
Address = 10.2.0.2/32
PrivateKey = eDcM1v4XG0h1yqk5cQ0pM3nZ0Yq9m5xWbq4fM0hT0V8=
DNS = 10.2.0.1

[Peer]
PublicKey = 9mZ0Yq9m5xWbq4fM0hT0V8eDcM1v4XG0h1yqk5cQ0pM=
AllowedIPs = 0.0.0.0/0
Endpoint = us1.exemple-vpn.net:51820
`;

const checks = [];
function ok(name, detail = '') {
  checks.push(name);
  console.log(`✓ ${name}${detail ? ` — ${detail}` : ''}`);
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'yazzy-hls-'));
const origin = await startOrigin();
const originPort = origin.address().port;
const companionPort = await freePort();
const httpPort = await freePort();
const socksPort = await freePort();
const healthPort = await freePort();
const base = `http://127.0.0.1:${companionPort}`;
const originBase = `http://127.0.0.1:${originPort}`;

const companion = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
  env: {
    ...process.env,
    // Tests hermétiques : on n'hérite pas du .env du dépôt (jeton, profils, origines).
    YAZZY_ENV_FILE: 'none',
    YAZZY_COMPANION_PORT: String(companionPort),
    YAZZY_COMPANION_HOME: home,
    YAZZY_COMPANION_TOKEN: TOKEN,
    YAZZY_WIREPROXY_BIN: path.join(ROOT, 'bin', 'wireproxy-demo.mjs'),
    YAZZY_EXIT_ENDPOINTS: `${originBase}/ipinfo`,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
companion.stderr.on('data', (data) => process.stderr.write(`[companion] ${data}`));

const auth = { 'x-yazzy-token': TOKEN };
const relay = (url) => `${base}/proxy?url=${encodeURIComponent(url)}&token=${encodeURIComponent(TOKEN)}`;

try {
  await waitForPort(companionPort);

  const profile = await fetch(`${base}/profiles`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-yazzy-companion': '1', ...auth },
    body: JSON.stringify({ name: 'US test', country: 'US', wgQuick, httpPort, socks5Port: socksPort, healthPort, fullTunnel: true }),
  });
  assert.equal(profile.status, 200, await profile.text());

  const started = await fetch(`${base}/start`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-yazzy-companion': '1', ...auth },
    body: '{}',
  });
  assert.equal(started.status, 200, await started.text());
  ok('tunnel démarré', `SOCKS5 127.0.0.1:${socksPort} · HTTP 127.0.0.1:${httpPort}`);

  // 1. L'origine refuse-t-elle le navigateur (pas de CORS) ? Oui, comme un vrai IPTV.
  const direct = await fetch(`${originBase}/master.m3u8`);
  assert.equal(direct.headers.get('access-control-allow-origin'), null);
  ok('origine HLS sans en-tête CORS', 'lecture directe bloquée par le navigateur, relais nécessaire');

  // 2. Manifeste maître à travers le tunnel.
  const masterStart = Date.now();
  const master = await fetch(relay(`${originBase}/master.m3u8`));
  const masterBody = await master.text();
  assert.equal(master.status, 200);
  assert.match(master.headers.get('content-type') ?? '', /mpegurl/);
  assert.match(masterBody, /#EXTM3U/);
  assert.match(master.headers.get('x-yazzy-tunnel') ?? '', /socks5/);
  ok('manifeste maître relayé', `${masterBody.split('\n').length} lignes en ${Date.now() - masterStart} ms`);

  // 3. hls.js réel lit la variante et résout son URI relative.
  const variantUrl = masterBody.split('\n').find((line) => line && !line.startsWith('#'))?.trim();
  assert.ok(variantUrl, 'aucune variante dans le manifeste maître');
  const absoluteVariant = new URL(variantUrl, `${originBase}/master.m3u8`).toString();

  const mediaResponse = await fetch(relay(absoluteVariant));
  const mediaBody = await mediaResponse.text();
  assert.equal(mediaResponse.status, 200);

  const level = M3U8Parser.parseLevelPlaylist(mediaBody, absoluteVariant, 0, 'VOD');
  assert.equal(level.fragments.length, 2);
  assert.equal(level.targetduration, 4);
  const firstFragment = level.fragments[0].url;
  const secondFragment = level.fragments[1].url;
  ok('hls.js parse la playlist relayée', `${level.fragments.length} fragments · ${Math.round(level.totalduration)} s · ${firstFragment.split('/').pop()}`);

  // 4. Segment complet à travers le tunnel.
  const segment = await fetch(relay(firstFragment));
  const segmentBody = Buffer.from(await segment.arrayBuffer());
  assert.equal(segment.status, 200);
  assert.match(segment.headers.get('content-type') ?? '', /mp2t/);
  assert.equal(segmentBody.length, SEGMENT_SIZE);
  assert.equal(segmentBody[0], 0x47, 'octet de synchronisation MPEG-TS absent');
  assert.equal(segmentBody[188], 0x47);
  ok('segment MPEG-TS téléchargé via le tunnel', `${SEGMENT_SIZE} octets, synchronisation TS valide`);

  // 5. Requête Range comme le fait hls.js pour reprendre un flux.
  const ranged = await fetch(relay(secondFragment), { headers: { range: 'bytes=0-375' } });
  const rangedBody = Buffer.from(await ranged.arrayBuffer());
  assert.equal(ranged.status, 206);
  assert.equal(ranged.headers.get('content-range'), `bytes 0-375/${SEGMENT_SIZE}`);
  assert.equal(rangedBody.length, 376);
  ok('requête Range honorée', `206 · ${ranged.headers.get('content-range')}`);

  // 6. Rechargement de playlist (direct) : deux appels successifs.
  const [again1, again2] = await Promise.all([
    fetch(relay(`${originBase}/v0/index.m3u8`)),
    fetch(relay(`${originBase}/v0/index.m3u8`)),
  ]);
  assert.equal(again1.status, 200);
  assert.equal(again2.status, 200);
  ok('playlist relue deux fois', 'compatible avec le rafraîchissement live de hls.js');

  // 7. Une réponse Xtream passe aussi par le même tunnel.
  const xtream = await fetch(relay(`${originBase}/xtream/player_api.php?username=demo&password=demo`));
  const xtreamBody = await xtream.json();
  assert.equal(xtream.status, 200);
  assert.equal(xtreamBody.user_info.auth, 1);
  ok('API Xtream relayée', `auth=${xtreamBody.user_info.auth} · utilisateur ${xtreamBody.user_info.username}`);

  // 8. Le tunnel est bien la sortie déclarée.
  const exit = await (await fetch(`${base}/exit`, { headers: auth })).json();
  assert.equal(exit.us, true);
  ok('vérification de sortie', `${exit.country} · ${exit.ip}`);
} finally {
  companion.kill('SIGTERM');
  origin.close();
  await wait(200);
}

console.log(`\n${checks.length} vérifications HLS réussies (manifeste → variante → segments → Range).`);
process.exit(0);
