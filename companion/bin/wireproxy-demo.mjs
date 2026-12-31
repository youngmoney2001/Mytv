#!/usr/bin/env node
/**
 * ⚠️  MODE DÉMONSTRATION — NE PAS UTILISER EN PRODUCTION.
 *
 * Ce petit binaire imite l'interface en ligne de commande de Wireproxy
 * (`-v`, `-n -c`, `-c <conf> -i <addr:port> -s`) pour permettre de tester
 * l'interface Yazzy TV et le compagnon sur une machine où Wireproxy n'est pas
 * installé. Les proxies SOCKS5 / HTTP qu'il expose relaient le trafic
 * DIRECTEMENT, sans tunnel WireGuard : aucune sortie américaine n'est garantie.
 *
 * Usage (compagnon) :
 *   YAZZY_WIREPROXY_BIN=./companion/bin/wireproxy-demo.mjs node companion/server.mjs
 */

import fs from 'node:fs';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';

const VERSION = 'wireproxy-demo 0.1.0 (simulation locale, sans tunnel WireGuard)';

function parseIni(text) {
  const sections = [];
  let current = { name: '', entries: [] };
  sections.push(current);
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const section = /^\[(.+)]$/.exec(line);
    if (section) {
      current = { name: section[1].trim(), entries: [] };
      sections.push(current);
      continue;
    }
    const index = line.indexOf('=');
    if (index < 0) continue;
    current.entries.push([line.slice(0, index).trim(), line.slice(index + 1).trim()]);
  }
  return sections;
}

function entriesOf(sections, name) {
  return sections.filter((section) => section.name.toLowerCase() === name.toLowerCase());
}

function lastValue(entries, key) {
  const found = entries.filter(([name]) => name.toLowerCase() === key.toLowerCase());
  return found.length ? found[found.length - 1][1] : '';
}

function fail(message) {
  console.error(`ERREUR: ${message}`);
  process.exit(1);
}

function validate(configPath) {
  if (!fs.existsSync(configPath)) fail(`fichier de configuration introuvable : ${configPath}`);
  const sections = parseIni(fs.readFileSync(configPath, 'utf8'));
  let wgSections = sections;
  const wgConfig = lastValue(sections[0]?.entries ?? [], 'WGConfig');
  if (wgConfig) {
    const resolved = wgConfig.includes('/') || wgConfig.includes('\\')
      ? wgConfig
      : `${configPath.slice(0, configPath.lastIndexOf('/') + 1)}${wgConfig}`;
    if (!fs.existsSync(resolved)) fail(`WGConfig introuvable : ${resolved}`);
    wgSections = parseIni(fs.readFileSync(resolved, 'utf8'));
  }
  if (entriesOf(wgSections, 'Interface').length !== 1) fail('une et une seule section [Interface] est attendue');
  const iface = entriesOf(wgSections, 'Interface')[0].entries;
  if (!lastValue(iface, 'PrivateKey')) fail('[Interface] PrivateKey manquant');
  if (!/^[\d.]+(\/\d+)?$/.test(lastValue(iface, 'Address'))) fail('[Interface] Address invalide');
  if (entriesOf(wgSections, 'Peer').length === 0) fail('au moins une section [Peer] est attendue');
  const peers = entriesOf(wgSections, 'Peer');
  for (const peer of peers) {
    if (!lastValue(peer.entries, 'PublicKey')) fail('[Peer] PublicKey manquant');
    if (peers.length > 1 && !lastValue(peer.entries, 'AllowedIPs')) fail('[Peer] AllowedIPs obligatoire avec plusieurs pairs');
  }
  return { sections, wgSections };
}

function parseArgs(argv) {
  const args = { config: '/etc/wireproxy/wireproxy.conf', silent: false, test: false, info: '', version: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-v' || arg === '--version') args.version = true;
    else if (arg === '-n' || arg === '--configtest') args.test = true;
    else if (arg === '-s' || arg === '--silent') args.silent = true;
    else if (arg === '-d' || arg === '--daemon') {
      /* sans effet en démo */
    } else if (arg === '-c' || arg === '--config') args.config = argv[++i];
    else if (arg === '-i' || arg === '--info') args.info = argv[++i];
  }
  return args;
}

function socksServer({ port, username, password }) {
  const server = net.createServer((socket) => {
    let stage = 'greeting';
    let buffer = Buffer.alloc(0);
    socket.on('error', () => socket.destroy());

    const forward = (host, targetPort) => {
      const upstream = net.connect({ host, port: targetPort });
      upstream.once('connect', () => {
        socket.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
        socket.pipe(upstream).pipe(socket);
        socket.resume();
      });
      upstream.once('error', () => socket.destroy());
    };

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (stage === 'greeting') {
        if (buffer.length < 3) return;
        const methods = [...buffer.subarray(2, 2 + buffer[1])];
        buffer = buffer.subarray(2 + buffer[1]);
        if (username && methods.includes(2)) {
          socket.write(Buffer.from([5, 2]));
          stage = 'auth';
        } else if (methods.includes(0)) {
          socket.write(Buffer.from([5, 0]));
          stage = 'request';
        } else {
          socket.write(Buffer.from([5, 0xff]));
          socket.destroy();
          return;
        }
      }
      if (stage === 'auth') {
        if (buffer.length < 2) return;
        const userLength = buffer[1];
        if (buffer.length < 2 + userLength + 1) return;
        const passLength = buffer[2 + userLength];
        if (buffer.length < 3 + userLength + passLength) return;
        const user = buffer.subarray(2, 2 + userLength).toString();
        const pass = buffer.subarray(3 + userLength, 3 + userLength + passLength).toString();
        buffer = buffer.subarray(3 + userLength + passLength);
        const ok = user === username && pass === password;
        socket.write(Buffer.from([1, ok ? 0 : 1]));
        if (!ok) {
          socket.destroy();
          return;
        }
        stage = 'request';
      }
      if (stage === 'request') {
        if (buffer.length < 5) return;
        const atyp = buffer[3];
        let host = '';
        let offset = 4;
        if (atyp === 1) {
          if (buffer.length < 10) return;
          host = [...buffer.subarray(4, 8)].join('.');
          offset = 8;
        } else if (atyp === 3) {
          const size = buffer[4];
          if (buffer.length < 5 + size + 2) return;
          host = buffer.subarray(5, 5 + size).toString();
          offset = 5 + size;
        } else if (atyp === 4) {
          if (buffer.length < 4 + 16 + 2) return;
          const parts = [];
          for (let i = 0; i < 16; i += 2) parts.push(buffer.readUInt16BE(4 + i).toString(16));
          host = parts.join(':');
          offset = 20;
        } else {
          socket.write(Buffer.from([5, 8, 0, 1, 0, 0, 0, 0, 0, 0]));
          socket.destroy();
          return;
        }
        const targetPort = buffer.readUInt16BE(offset);
        stage = 'tunnel';
        socket.pause();
        forward(host, targetPort);
      }
    });
  });
  server.listen(port, '127.0.0.1');
  return server;
}

function httpProxyServer({ port, username, password }) {
  const server = http.createServer((request, response) => {
    if (username) {
      const header = String(request.headers['proxy-authorization'] || '');
      const expected = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
      if (header !== expected) {
        response.writeHead(407, { 'proxy-authenticate': 'Basic realm="wireproxy-demo"' }).end();
        return;
      }
    }
    if (request.method !== 'GET') {
      response.writeHead(405).end('Method Not Allowed');
      return;
    }
    let target;
    try {
      target = new URL(request.url);
    } catch {
      response.writeHead(400).end('Bad Request');
      return;
    }
    const transport = target.protocol === 'https:' ? https : http;
    const upstream = transport.request(
      { hostname: target.hostname, port: target.port || (target.protocol === 'https:' ? 443 : 80), path: `${target.pathname}${target.search}`, method: 'GET', headers: { ...request.headers, host: target.host } },
      (upstreamResponse) => {
        response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
        upstreamResponse.pipe(response);
      },
    );
    upstream.on('error', () => response.writeHead(502).end('Bad Gateway'));
    upstream.end();
  });
  server.on('connect', (request, clientSocket, head) => {
    const [host, rawPort] = String(request.url).split(':');
    const upstream = net.connect({ host, port: Number(rawPort) || 443 });
    upstream.once('connect', () => {
      clientSocket.write('HTTP/1.1 200 Connection established\r\n\r\n');
      if (head?.length) upstream.write(head);
      upstream.pipe(clientSocket).pipe(upstream);
    });
    upstream.once('error', () => clientSocket.destroy());
    clientSocket.on('error', () => upstream.destroy());
  });
  server.listen(port, '127.0.0.1');
  return server;
}

function healthServer(address) {
  const [host, rawPort] = address.split(':');
  return http
    .createServer((request, response) => {
      if (request.url === '/readyz') {
        response.writeHead(200, { 'content-type': 'application/json' }).end('{}\n');
        return;
      }
      if (request.url === '/metrics') {
        const now = Math.floor(Date.now() / 1000);
        response
          .writeHead(200, { 'content-type': 'text/plain' })
          .end(`private_key=REDACTED\nlisten_port=51820\nlast_handshake_time_sec=${now}\nrx_bytes=0\ntx_bytes=0\n`);
        return;
      }
      response.writeHead(404).end();
    })
    .listen(Number(rawPort) || 9080, host);
}

const args = parseArgs(process.argv.slice(2));
if (args.version) {
  console.log(VERSION);
  process.exit(0);
}

const { sections } = validate(args.config);
if (args.test) {
  console.log('Config OK');
  process.exit(0);
}

const servers = [];
for (const section of entriesOf(sections, 'Socks5')) {
  const [host, port] = lastValue(section.entries, 'BindAddress').split(':');
  if (host && Number(port)) {
    servers.push(
      socksServer({
        port: Number(port),
        username: lastValue(section.entries, 'Username'),
        password: lastValue(section.entries, 'Password'),
      }),
    );
    if (!args.silent) console.log(`démo : proxy SOCKS5 sur ${host}:${port} (relais direct, sans tunnel)`);
  }
}
for (const section of entriesOf(sections, 'http')) {
  const [host, port] = lastValue(section.entries, 'BindAddress').split(':');
  if (host && Number(port)) {
    servers.push(
      httpProxyServer({
        port: Number(port),
        username: lastValue(section.entries, 'Username'),
        password: lastValue(section.entries, 'Password'),
      }),
    );
    if (!args.silent) console.log(`démo : proxy HTTP sur ${host}:${port} (relais direct, sans tunnel)`);
  }
}
if (args.info) servers.push(healthServer(args.info));

if (servers.length === 0) fail('aucun proxy à démarrer : vérifie [Socks5] / [http] dans la configuration');

const shutdown = () => {
  for (const server of servers) server.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
