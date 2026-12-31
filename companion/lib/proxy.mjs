/**
 * Client SOCKS5 minimal (RFC 1928 + authentification RFC 1929) et relais HTTP
 * vers un flux, sans aucune dépendance npm.
 *
 * Le compagnon parle TOUJOURS au proxy SOCKS5 de Wireproxy : contrairement au
 * proxy `[http]` de Wireproxy (limité à GET et CONNECT), SOCKS5 accepte toutes
 * les méthodes et toutes les cibles, ce qui permet de relayer l'API Xtream
 * (GET), les playlists (GET) et les segments HLS (GET + Range).
 */

import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import https from 'node:https';

const SOCKS_VERSION = 0x05;
const AUTH_NONE = 0x00;
const AUTH_USERPASS = 0x02;

/** Ouvre un tunnel SOCKS5 vers `targetHost:targetPort` et renvoie le socket. */
export function socksConnect(proxy, targetHost, targetPort, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: proxy.host ?? '127.0.0.1', port: proxy.port });
    let buffer = Buffer.alloc(0);
    let stage = 'greeting';
    let settled = false;

    const finish = (error) => {
      if (settled) return;
      settled = true;
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
      socket.setTimeout(0);
      if (error) {
        socket.destroy();
        reject(error);
      } else {
        resolve(socket);
      }
    };
    const onError = (error) => finish(new Error(`SOCKS5 injoignable (${proxy.host ?? '127.0.0.1'}:${proxy.port}) : ${error.message}`));

    socket.setTimeout(timeoutMs, () => finish(new Error('SOCKS5 : délai dépassé')));
    socket.once('error', onError);
    socket.once('connect', () => {
      const methods = proxy.username ? [AUTH_NONE, AUTH_USERPASS] : [AUTH_NONE];
      socket.write(Buffer.from([SOCKS_VERSION, methods.length, ...methods]));
    });

    const sendConnect = () => {
      const head = [SOCKS_VERSION, 0x01, 0x00];
      let address;
      if (net.isIPv4(targetHost)) {
        head.push(0x01);
        address = Buffer.from(targetHost.split('.').map(Number));
      } else if (net.isIPv6(targetHost)) {
        head.push(0x04);
        address = Buffer.from(targetHost.replace(/^\[|\]$/g, '').split(':').flatMap((part) => {
          const value = Number.parseInt(part || '0', 16);
          return [(value >> 8) & 0xff, value & 0xff];
        }));
      } else {
        // Le nom de domaine est résolu par le pair WireGuard : indispensable pour
        // que le DNS et l'IP de sortie soient bien américains.
        const name = Buffer.from(targetHost, 'utf8');
        head.push(0x03, name.length);
        address = name;
      }
      const port = Buffer.from([(targetPort >> 8) & 0xff, targetPort & 0xff]);
      socket.write(Buffer.concat([Buffer.from(head), address, port]));
      stage = 'connect';
    };

    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (stage === 'greeting') {
        if (buffer.length < 2) return;
        const [version, method] = buffer;
        if (version !== SOCKS_VERSION) return finish(new Error('SOCKS5 : version de protocole inattendue.'));
        const rest = buffer.subarray(2);
        buffer = Buffer.alloc(0);
        if (method === AUTH_USERPASS) {
          if (!proxy.username) return finish(new Error('SOCKS5 : authentification demandée par le proxy, aucun identifiant fourni.'));
          const user = Buffer.from(proxy.username, 'utf8');
          const pass = Buffer.from(proxy.password ?? '', 'utf8');
          socket.write(Buffer.concat([Buffer.from([0x01, user.length]), user, Buffer.from([pass.length]), pass]));
          stage = 'auth';
        } else if (method === AUTH_NONE) {
          sendConnect();
        } else {
          return finish(new Error('SOCKS5 : aucune méthode d’authentification acceptée par le proxy.'));
        }
        if (rest.length) onData(rest);
        return;
      }

      if (stage === 'auth') {
        if (buffer.length < 2) return;
        const status = buffer[1];
        const rest = buffer.subarray(2);
        buffer = Buffer.alloc(0);
        if (status !== 0x00) return finish(new Error('SOCKS5 : identifiants du proxy refusés.'));
        sendConnect();
        if (rest.length) onData(rest);
        return;
      }

      if (stage === 'connect') {
        if (buffer.length < 5) return;
        const reply = buffer[1];
        if (reply !== 0x00) {
          const reasons = {
            1: 'échec général du proxy',
            2: 'connexion non autorisée par le proxy',
            3: 'réseau injoignable',
            4: 'hôte injoignable',
            5: 'connexion refusée par la cible',
            6: 'TTL expiré',
            7: 'commande non supportée',
            8: 'type d’adresse non supporté',
          };
          return finish(new Error(`SOCKS5 : ${reasons[reply] ?? `erreur ${reply}`}.`));
        }
        const atyp = buffer[3];
        const addressLength = atyp === 0x01 ? 4 : atyp === 0x04 ? 16 : atyp === 0x03 ? buffer[4] + 1 : -1;
        if (addressLength < 0) return finish(new Error('SOCKS5 : réponse de connexion illisible.'));
        const total = 4 + addressLength + 2;
        if (buffer.length < total) return;
        const rest = buffer.subarray(total);
        buffer = Buffer.alloc(0);
        if (rest.length) socket.unshift(rest);
        return finish(null);
      }
    };

    socket.on('data', onData);
  });
}

function socksAgent(proxy, secure) {
  const Base = secure ? https.Agent : http.Agent;
  const agent = new Base({ keepAlive: false });
  agent.createConnection = (options, callback) => {
    const host = options.host || options.hostname;
    const port = Number(options.port) || (secure ? 443 : 80);
    socksConnect(proxy, String(host).replace(/^\[|\]$/g, ''), port)
      .then((socket) => {
        if (!secure) {
          callback(null, socket);
          return;
        }
        const secured = tls.connect({
          socket,
          servername: options.servername || String(host),
          ALPNProtocols: ['http/1.1'],
        });
        secured.once('secureConnect', () => callback(null, secured));
        secured.once('error', (error) => callback(error));
      })
      .catch((error) => callback(error));
  };
  return agent;
}

const FORWARD_REQUEST_HEADERS = [
  'accept',
  'accept-language',
  'range',
  'if-range',
  'if-none-match',
  'if-modified-since',
  'user-agent',
  'content-type',
  'authorization',
];

/**
 * Exécute une requête HTTP(S) à travers le proxy SOCKS5 de Wireproxy.
 * @returns {Promise<import('node:http').IncomingMessage>}
 */
export function requestViaProxy(rawUrl, options = {}) {
  const url = new URL(rawUrl);
  const secure = url.protocol === 'https:';
  const transport = secure ? https : http;
  const agent = socksAgent(options.proxy, secure);

  const headers = {};
  for (const [key, value] of Object.entries(options.headers ?? {})) {
    if (FORWARD_REQUEST_HEADERS.includes(key.toLowerCase()) && value !== undefined) headers[key.toLowerCase()] = value;
  }
  headers.host = url.host;
  headers.connection = 'close';

  return new Promise((resolve, reject) => {
    const request = transport.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: Number(url.port) || (secure ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: options.method ?? 'GET',
        headers,
        agent,
        servername: url.hostname,
        timeout: options.timeout ?? 30000,
      },
      (response) => {
        response.once('end', () => agent.destroy());
        response.once('close', () => agent.destroy());
        resolve(response);
      },
    );
    request.once('timeout', () => request.destroy(new Error('Délai dépassé en passant par le tunnel.')));
    request.once('error', (error) => {
      agent.destroy();
      reject(error);
    });
    if (options.body) request.write(options.body);
    request.end();
  });
}

/** Récupère un JSON à travers le tunnel (utilisé pour vérifier l'IP de sortie). */
export async function fetchJsonViaProxy(rawUrl, options = {}) {
  const response = await requestViaProxy(rawUrl, options);
  const chunks = [];
  for await (const chunk of response) chunks.push(chunk);
  const body = Buffer.concat(chunks).toString('utf8');
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw new Error(`HTTP ${response.statusCode} via le tunnel`);
  }
  return JSON.parse(body);
}

const PASSTHROUGH_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
  'last-modified',
  'cache-control',
  'expires',
  'content-encoding',
  'vary',
];

/**
 * Relaie une URL à travers le tunnel et écrit la réponse dans `res`.
 * Suit jusqu'à 5 redirections côté serveur (le navigateur ne peut pas les suivre
 * puisqu'il ne connaît que l'URL du compagnon).
 */
export async function relayUrl(rawUrl, incomingRequest, res, options = {}) {
  let currentUrl = rawUrl;
  for (let hop = 0; hop < 6; hop += 1) {
    const upstream = await requestViaProxy(currentUrl, {
      proxy: options.proxy,
      method: incomingRequest.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: incomingRequest.headers,
    });

    const status = upstream.statusCode ?? 502;
    if ([301, 302, 303, 307, 308].includes(status) && upstream.headers.location) {
      upstream.resume();
      const next = new URL(upstream.headers.location, currentUrl).toString();
      if (!/^https?:/i.test(next)) throw new Error('Redirection vers un protocole non supporté.');
      currentUrl = next;
      continue;
    }

    res.statusCode = status;
    for (const name of PASSTHROUGH_HEADERS) {
      const value = upstream.headers[name];
      if (value !== undefined) res.setHeader(name, value);
    }
    if (!upstream.headers['content-type']) res.setHeader('content-type', 'application/octet-stream');
    res.setHeader('x-yazzy-tunnel', options.proxy?.port ? `socks5:${options.proxy.port}` : 'direct');
    res.setHeader('cache-control', upstream.headers['cache-control'] ?? 'no-store');
    upstream.pipe(res);
    return;
  }
  throw new Error('Trop de redirections.');
}
