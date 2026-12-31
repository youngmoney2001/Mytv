#!/usr/bin/env node
/**
 * Test de bout en bout du compagnon Yazzy TV, sans Wireproxy ni réseau externe.
 *
 * Le binaire `bin/wireproxy-demo.mjs` imite `-v`, `-n -c` et l'exécution réelle :
 * il ouvre de vrais proxies SOCKS5 / HTTP qui relaient directement. On vérifie
 * donc la chaîne complète : jetons, profils US/UK, validation, démarrage,
 * relais des flux (avec Range), changement de serveur, statut et arrêt.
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
const TOKEN = 'jeton-de-test';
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

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

/** Serveur cible : /ipinfo (US), /hello, /segment (Range), /redirect. */
function startTarget() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/ipinfo') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        ip: '203.0.113.7', country: 'US', city: 'New York', org: 'Test VPN',
      }));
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

function wgQuick(endpoint) {
  return `[Interface]
Address = 10.2.0.2/32
PrivateKey = eDcM1v4XG0h1yqk5cQ0pM3nZ0Yq9m5xWbq4fM0hT0V8=
DNS = 10.2.0.1

[Peer]
PublicKey = 9mZ0Yq9m5xWbq4fM0hT0V8eDcM1v4XG0h1yqk5cQ0pM=
AllowedIPs = 0.0.0.0/0
Endpoint = ${endpoint}:51820
PersistentKeepalive = 25
`;
}

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false });
    console.error(`✗ ${name} : ${error.message}`);
  }
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'yazzy-companion-'));
const target = await startTarget();
const targetPort = target.address().port;
const companionPort = await freePort();
const httpPort = await freePort();
const socksPort = await freePort();
const healthPort = await freePort();
const base = `http://127.0.0.1:${companionPort}`;

const companion = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
  env: {
    ...process.env,
    // Tests hermétiques : on n'hérite pas du .env du dépôt (jeton, profils, origines).
    YAZZY_ENV_FILE: 'none',
    YAZZY_COMPANION_PORT: String(companionPort),
    YAZZY_COMPANION_HOME: home,
    YAZZY_COMPANION_TOKEN: TOKEN,
    YAZZY_WIREPROXY_BIN: path.join(ROOT, 'bin', 'wireproxy-demo.mjs'),
    YAZZY_EXIT_ENDPOINTS: `http://127.0.0.1:${targetPort}/ipinfo`,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
companion.stderr.on('data', (data) => process.stderr.write(`[companion] ${data}`));
companion.stdout.on('data', (data) => process.env.VERBOSE && process.stdout.write(`[companion] ${data}`));

const auth = { 'x-yazzy-token': TOKEN };
const get = async (pathname, headers = auth) => {
  const response = await fetch(`${base}${pathname}`, { headers });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, body };
};
const post = async (pathname, payload, headers = auth) => {
  const response = await fetch(`${base}${pathname}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-yazzy-companion': '1', ...headers },
    body: JSON.stringify(payload ?? {}),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
};

try {
  await waitForPort(companionPort);

  await check('le compagnon exige le jeton configuré', async () => {
    const { status } = await get('/status', {});
    assert.equal(status, 401);
  });

  await check('le compagnon répond avec le jeton et détecte Wireproxy', async () => {
    const { status, body } = await get('/status');
    assert.equal(status, 200);
    assert.equal(body.wireproxy.installed, true);
    assert.equal(body.wireproxy.running, false);
    assert.equal(body.companion.tokenRequired, true);
    assert.deepEqual(body.profiles, []);
  });

  await check('un POST sans en-tête anti-CSRF est refusé', async () => {
    const response = await fetch(`${base}/config`, { method: 'POST', headers: auth, body: '{}' });
    assert.equal(response.status, 400);
  });

  await check('une configuration WireGuard incomplète est rejetée en français', async () => {
    const { status, body } = await post('/profiles', { name: 'Cassé', wgQuick: '[Interface]\nAddress = 10.0.0.2/32\n' });
    assert.equal(status, 422);
    assert.match(body.error, /PrivateKey/);
  });

  await check('le profil États-Unis est créé, activé et stocké en 0600', async () => {
    const { status, body } = await post('/profiles', {
      name: 'Serveur États-Unis',
      country: 'US',
      wgQuick: wgQuick('us1.exemple-vpn.net'),
      httpPort,
      socks5Port: socksPort,
      healthPort,
      fullTunnel: true,
      username: 'yazzy',
      password: 'secret-tunnel',
    });
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.profile.country, 'US');
    assert.equal(body.started, false);
    const profiles = await get('/profiles');
    assert.equal(profiles.body.profiles.length, 1);
    assert.equal(profiles.body.active, body.profile.id);
    const file = path.join(home, 'profiles', `${body.profile.id}.conf`);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    const conf = fs.readFileSync(path.join(home, 'wireproxy.conf'), 'utf8');
    assert.match(conf, new RegExp(`WGConfig = ${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    assert.match(conf, new RegExp(`\\[http]\\nBindAddress = 127\\.0\\.0\\.1:${httpPort}`));
    assert.match(conf, new RegExp(`\\[Socks5]\\nBindAddress = 127\\.0\\.0\\.1:${socksPort}`));
    assert.doesNotMatch(conf, /TunnelDomains/);
    assert.equal(JSON.stringify(await get('/status')).includes('secret-tunnel'), false);
  });

  await check('un second profil Royaume-Uni peut être ajouté sans être activé', async () => {
    const { status, body } = await post('/profiles', {
      name: 'Serveur Royaume-Uni',
      country: 'UK',
      wgQuick: wgQuick('uk1.exemple-vpn.net'),
      activate: false,
    });
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.profile.country, 'GB');
    const list = await get('/profiles');
    assert.equal(list.body.profiles.length, 2);
    assert.equal(list.body.profiles.find((item) => item.id === body.profile.id).countryLabel, 'Royaume-Uni');
  });

  await check('le tunnel démarre avec le profil américain', async () => {
    const { status, body } = await post('/start', {});
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.started, true);
    await waitForPort(httpPort);
    await waitForPort(socksPort);
    const state = await get('/status');
    assert.equal(state.body.wireproxy.running, true);
    assert.equal(state.body.activeProfile.country, 'US');
  });

  await check('la sortie du tunnel est identifiée comme américaine', async () => {
    const { status, body } = await get('/exit');
    assert.equal(status, 200);
    assert.equal(body.country, 'US');
    assert.equal(body.us, true);
    assert.equal(body.ip, '203.0.113.7');
  });

  await check('la bascule US → UK redémarre le tunnel avec le bon profil', async () => {
    const list = await get('/profiles');
    const uk = list.body.profiles.find((item) => item.country === 'GB');
    const { status, body } = await post('/profiles/activate', { id: uk.id });
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.profile.country, 'GB');
    assert.equal(body.started, true);
    const conf = fs.readFileSync(path.join(home, 'wireproxy.conf'), 'utf8');
    assert.match(conf, new RegExp(`profiles/${uk.id}\\.conf`));
    const state = await get('/status');
    assert.equal(state.body.wireproxy.running, true);
    assert.equal(state.body.activeProfile.id, uk.id);
  });

  await check('/proxy relaie un flux texte via SOCKS5', async () => {
    const response = await fetch(`${base}/proxy?url=${encodeURIComponent(`http://127.0.0.1:${targetPort}/hello`)}`, { headers: auth });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'bonjour depuis le tunnel');
    assert.match(response.headers.get('x-yazzy-tunnel'), /socks5/);
  });

  await check('/proxy conserve l’en-tête Range (segments HLS)', async () => {
    const response = await fetch(`${base}/proxy?url=${encodeURIComponent(`http://127.0.0.1:${targetPort}/segment`)}`, {
      headers: { ...auth, range: 'bytes=0-99' },
    });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-range'), 'bytes 0-99/4096');
    assert.equal((await response.text()).length, 100);
  });

  await check('/proxy suit les redirections et refuse les protocoles non HTTP', async () => {
    const redirect = await fetch(`${base}/proxy?url=${encodeURIComponent(`http://127.0.0.1:${targetPort}/redirect`)}`, { headers: auth });
    assert.equal(redirect.status, 200);
    assert.equal(await redirect.text(), 'bonjour depuis le tunnel');
    const forbidden = await fetch(`${base}/proxy?url=${encodeURIComponent('file:///etc/passwd')}`, { headers: auth });
    assert.equal(forbidden.status, 400);
  });

  await check('/proxy exige aussi le jeton', async () => {
    const response = await fetch(`${base}/proxy?url=${encodeURIComponent(`http://127.0.0.1:${targetPort}/hello`)}`);
    assert.equal(response.status, 401);
  });

  await check('/health expose /readyz et /metrics', async () => {
    const { body } = await get('/health');
    assert.equal(body.readyz.status, 200);
    assert.equal(body.running, true);
    assert.ok(body.metrics && 'lastHandshake' in body.metrics);
  });

  await check('le profil actif ne peut pas être supprimé sans bascule propre', async () => {
    const list = await get('/profiles');
    const { status, body } = await post('/profiles/delete', { id: list.body.active });
    assert.equal(status, 200);
    assert.equal(body.activeProfile.country, 'US');
    const conf = fs.readFileSync(path.join(home, 'wireproxy.conf'), 'utf8');
    assert.match(conf, /profiles\/serveur-etats-unis\.conf/);
  });

  await check('le tunnel s’arrête proprement', async () => {
    const { status, body } = await post('/stop', {});
    assert.equal(status, 200);
    assert.equal(body.stopped, true);
    await wait(400);
    const state = await get('/status');
    assert.equal(state.body.wireproxy.running, false);
    const relay = await fetch(`${base}/proxy?url=${encodeURIComponent(`http://127.0.0.1:${targetPort}/hello`)}`, { headers: auth });
    assert.equal(relay.status, 503);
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
