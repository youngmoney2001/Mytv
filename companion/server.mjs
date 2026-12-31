#!/usr/bin/env node
/**
 * Compagnon local de Yazzy TV.
 *
 * Rôle : permettre à l'application (page web, sans accès système) de piloter
 * Wireproxy et de router ses flux vers une sortie américaine.
 *
 *   GET  /status                état du binaire, du processus et des ports
 *   POST /config                enregistre wg.conf + wireproxy.conf puis `wireproxy -n`
 *   POST /start                 valide puis démarre Wireproxy (proxy HTTP + SOCKS5)
 *   POST /stop                  arrêt propre (SIGTERM)
 *   GET  /health                /readyz et /metrics de Wireproxy
 *   GET  /exit                  IP et pays de sortie du tunnel (vérifie « US »)
 *   GET  /proxy?url=<url>       relais d'un flux via le tunnel SOCKS5
 *
 * Le serveur n'écoute que sur 127.0.0.1 et n'accepte que les origines locales
 * (ou celles listées dans YAZZY_COMPANION_ALLOWED_ORIGINS).
 */

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { URL } from 'node:url';

import {
  buildWireproxyConfig,
  inspectWgQuick,
  maskSecrets,
  ConfigError,
  DEFAULT_PORTS,
} from './lib/config.mjs';
import { relayUrl, fetchJsonViaProxy } from './lib/proxy.mjs';
import { WireproxyManager, waitForPort } from './lib/process.mjs';

const PORT = Number(process.env.YAZZY_COMPANION_PORT || 8787);
const HOST = process.env.YAZZY_COMPANION_HOST || '127.0.0.1';
const HOME = process.env.YAZZY_COMPANION_HOME
  || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'yazzy-wireproxy');
const CONFIG_PATH = path.join(HOME, 'wireproxy.conf');
const WG_PATH = path.join(HOME, 'wg.conf');
const SETTINGS_PATH = path.join(HOME, 'settings.json');
const MAX_BODY = 512 * 1024;

const manager = new WireproxyManager();

const settings = {
  httpPort: DEFAULT_PORTS.http,
  socks5Port: DEFAULT_PORTS.socks5,
  healthPort: DEFAULT_PORTS.health,
  fullTunnel: true,
  tunnelDomains: [],
  username: '',
  logDomains: false,
  resolveStrategy: 'auto',
  updatedAt: null,
};

let exitCache = { at: 0, value: null };

/* ------------------------------------------------------------------ outils */

function json(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new ConfigError('Configuration trop volumineuse (512 Ko maximum).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new ConfigError('Corps de requête JSON invalide.'));
      }
    });
    req.on('error', reject);
  });
}

const ALLOWED_ORIGINS = (process.env.YAZZY_COMPANION_ALLOWED_ORIGINS || '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);

function originAllowed(origin) {
  if (!origin) return true; // requêtes locales / curl / proxy Vite
  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return true;
  return ALLOWED_ORIGINS.some((allowed) => {
    if (allowed === '*') return true;
    if (allowed.startsWith('*.')) return url.hostname.endsWith(allowed.slice(1));
    return allowed === origin;
  });
}

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (origin && originAllowed(origin)) {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'origin');
  }
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'access-control-allow-headers',
    'content-type, range, if-range, x-yazzy-companion',
  );
  res.setHeader('access-control-expose-headers', 'content-length, content-range, accept-ranges, content-type, x-yazzy-tunnel');
  res.setHeader('access-control-max-age', '600');
}

async function ensureHome() {
  await fsp.mkdir(HOME, { recursive: true, mode: 0o700 });
}

async function loadSettings() {
  try {
    const raw = await fsp.readFile(SETTINGS_PATH, 'utf8');
    Object.assign(settings, JSON.parse(raw));
  } catch {
    /* premier lancement */
  }
}

async function saveSettings() {
  await ensureHome();
  settings.updatedAt = new Date().toISOString();
  await fsp.writeFile(SETTINGS_PATH, JSON.stringify(settings, null, 2), { mode: 0o600 });
}

function portsFromSettings() {
  return { http: settings.httpPort, socks5: settings.socks5Port, health: settings.healthPort };
}

function socksProxy() {
  return {
    host: '127.0.0.1',
    port: settings.socks5Port,
    username: settings.username || undefined,
    password: settings.password || undefined,
  };
}

/* --------------------------------------------------------------- exit check */

function countryName(code) {
  if (!code) return '';
  try {
    return new Intl.DisplayNames(['fr'], { type: 'region' }).of(String(code).toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

async function measureExit(force = false) {
  if (!manager.running) return null;
  if (!force && exitCache.value && Date.now() - exitCache.at < 60000) return exitCache.value;

  const endpoints = (process.env.YAZZY_EXIT_ENDPOINTS || 'https://ipinfo.io/json,https://ipapi.co/json/')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  let lastError = '';
  for (const endpoint of endpoints) {
    try {
      const data = await fetchJsonViaProxy(endpoint, { proxy: socksProxy(), timeout: 12000 });
      const country = String(data.country || data.country_code || '').toUpperCase();
      const value = {
        ip: data.ip || '',
        country,
        countryName: countryName(country),
        city: data.city || '',
        org: data.org || data.org_name || '',
        us: country === 'US',
        checkedAt: new Date().toISOString(),
        endpoint,
      };
      exitCache = { at: Date.now(), value };
      return value;
    } catch (error) {
      lastError = error.message;
    }
  }
  return {
    ip: '',
    country: '',
    countryName: '',
    us: false,
    checkedAt: new Date().toISOString(),
    error: `Vérification impossible : ${lastError}. Le tunnel est peut-être encore en cours d’établissement.`,
  };
}

/* ---------------------------------------------------------- config writing  */

function normalisePayload(payload = {}) {
  const next = {
    httpPort: Number(payload.httpPort ?? settings.httpPort),
    socks5Port: Number(payload.socks5Port ?? settings.socks5Port),
    healthPort: Number(payload.healthPort ?? settings.healthPort),
    fullTunnel: payload.fullTunnel !== false,
    tunnelDomains: Array.isArray(payload.tunnelDomains) ? payload.tunnelDomains : [],
    username: String(payload.username ?? settings.username ?? '').trim(),
    logDomains: Boolean(payload.logDomains ?? settings.logDomains),
    resolveStrategy: payload.resolveStrategy ?? settings.resolveStrategy ?? 'auto',
  };
  if (payload.password !== undefined && String(payload.password).length) {
    next.password = String(payload.password);
  } else if (settings.password) {
    next.password = settings.password;
  }
  return next;
}

/**
 * Écrit wg.conf + wireproxy.conf et lance `wireproxy -n`.
 * Le mot de passe du proxy n'est jamais renvoyé à l'interface.
 */
async function writeAndValidate(payload) {
  await ensureHome();
  const next = normalisePayload(payload);

  if (payload.wgQuick !== undefined && String(payload.wgQuick).trim()) {
    const inspected = inspectWgQuick(payload.wgQuick);
    await fsp.writeFile(WG_PATH, inspected.raw, { mode: 0o600 });
    if (payload.fullTunnel === undefined) next.fullTunnel = inspected.fullTunnel;
    if (manager.child) {
      // La config WireGuard ne peut pas être rechargée à chaud : on arrête.
      await manager.stop();
    }
  } else if (!fs.existsSync(WG_PATH)) {
    throw new ConfigError('Aucune configuration WireGuard enregistrée : colle ton fichier .conf (ProtonVPN, Mullvad, serveur personnel…).');
  }

  const built = buildWireproxyConfig(next);
  await fsp.writeFile(CONFIG_PATH, built.text, { mode: 0o600 });

  Object.assign(settings, {
    httpPort: built.httpPort,
    socks5Port: built.socks5Port,
    healthPort: next.healthPort,
    fullTunnel: built.fullTunnel,
    tunnelDomains: next.tunnelDomains,
    username: built.username,
    logDomains: next.logDomains,
    resolveStrategy: next.resolveStrategy,
    password: next.password,
  });
  await saveSettings();

  if (!(await manager.detect())) {
    return { ok: true, validated: false, output: '', warning: manager.lastError, ports: portsFromSettings() };
  }
  const result = await manager.validate(CONFIG_PATH);
  return {
    ok: result.ok,
    validated: result.ok,
    output: result.output,
    ports: portsFromSettings(),
    fullTunnel: built.fullTunnel,
  };
}

/* ------------------------------------------------------------------ routes  */

async function statusPayload() {
  await manager.detect();
  const hasConfig = fs.existsSync(CONFIG_PATH);
  let version = manager.version;
  return {
    companion: { ok: true, version: '0.1.0', home: HOME, pid: process.pid },
    wireproxy: {
      installed: manager.installed,
      version,
      bin: manager.bin,
      running: manager.running,
      pid: manager.child?.pid ?? null,
      lastError: manager.lastError,
      logs: manager.logs.slice(-10),
    },
    config: { exists: hasConfig, wgExists: fs.existsSync(WG_PATH), path: CONFIG_PATH },
    settings: {
      httpPort: settings.httpPort,
      socks5Port: settings.socks5Port,
      healthPort: settings.healthPort,
      fullTunnel: settings.fullTunnel,
      tunnelDomains: settings.tunnelDomains,
      username: settings.username,
      logDomains: settings.logDomains,
      updatedAt: settings.updatedAt,
    },
    ports: portsFromSettings(),
    exit: manager.running ? exitCache.value : null,
    ready: Boolean(manager.installed && hasConfig),
  };
}

async function probeHealth() {
  const port = settings.healthPort;
  const get = (pathname) => new Promise((resolve) => {
    const request = http.request({ host: '127.0.0.1', port, path: pathname, method: 'GET', timeout: 4000 }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        body += chunk;
        if (body.length > 20000) body = body.slice(0, 20000);
      });
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
    });
    request.on('timeout', () => request.destroy(new Error('délai dépassé')));
    request.on('error', (error) => resolve({ status: 0, body: '', error: error.message }));
    request.end();
  });

  const [readyz, metrics] = await Promise.all([get('/readyz'), get('/metrics')]);
  let metricsSummary = null;
  if (metrics.status === 200) {
    const lastHandshake = /last_handshake_time_sec=(\d+)/.exec(metrics.body)?.[1];
    const rx = /rx_bytes=(\d+)/.exec(metrics.body)?.[1];
    const tx = /tx_bytes=(\d+)/.exec(metrics.body)?.[1];
    metricsSummary = {
      lastHandshake: lastHandshake && Number(lastHandshake) ? new Date(Number(lastHandshake) * 1000).toISOString() : null,
      rxBytes: rx ? Number(rx) : null,
      txBytes: tx ? Number(tx) : null,
    };
  }
  return { readyz, metrics: metricsSummary, healthPort: port };
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host ?? '127.0.0.1'}`);
  const pathname = url.pathname.replace(/^\/companion(?=\/|$)/, '') || '/';

  applyCors(req, res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }
  if (!originAllowed(req.headers.origin)) {
    json(res, 403, { error: 'Origine non autorisée pour le compagnon Yazzy TV.' });
    return;
  }
  // Barrière anti-CSRF : un formulaire HTML simple ne peut pas envoyer cet en-tête.
  if (req.method === 'POST' && req.headers['x-yazzy-companion'] !== '1') {
    json(res, 400, { error: 'En-tête x-yazzy-companion manquant.' });
    return;
  }

  try {
    if (req.method === 'GET' && (pathname === '/' || pathname === '/status')) {
      json(res, 200, await statusPayload());
      return;
    }

    if (req.method === 'GET' && pathname === '/health') {
      json(res, 200, {
        ...(await probeHealth()),
        running: manager.running,
        exit: await measureExit(),
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/exit') {
      const exit = await measureExit(true);
      if (!exit) {
        json(res, 409, { error: 'Le tunnel n’est pas démarré.', exit: null });
        return;
      }
      json(res, exit.us ? 200 : 200, exit);
      return;
    }

    if (req.method === 'POST' && pathname === '/config') {
      const payload = await readBody(req);
      const result = await writeAndValidate(payload);
      json(res, result.ok ? 200 : 422, {
        ...result,
        message: result.ok
          ? 'Configuration enregistrée et validée.'
          : `Wireproxy a refusé la configuration : ${maskSecrets(result.output || 'erreur inconnue')}`,
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/start') {
      const payload = await readBody(req);
      if (payload && Object.keys(payload).length) {
        const saved = await writeAndValidate(payload);
        if (!saved.ok) {
          json(res, 422, { ...saved, message: `Configuration invalide : ${maskSecrets(saved.output || '')}` });
          return;
        }
      }
      if (!(await manager.detect())) {
        json(res, 503, {
          error: manager.lastError,
          hint: 'Installe Wireproxy (go install github.com/windtf/wireproxy/cmd/wireproxy@v1.1.3 ou binaire des releases) puis réessaie.',
        });
        return;
      }
      if (!fs.existsSync(CONFIG_PATH)) {
        json(res, 409, { error: 'Aucune configuration enregistrée : enregistre d’abord ta configuration WireGuard.' });
        return;
      }
      const validation = await manager.validate(CONFIG_PATH);
      if (!validation.ok) {
        json(res, 422, { error: `Configuration refusée par Wireproxy : ${maskSecrets(validation.output)}` });
        return;
      }
      await manager.start({
        configPath: CONFIG_PATH,
        healthPort: settings.healthPort,
        waitPorts: [settings.httpPort, settings.socks5Port],
      });
      const exit = await measureExit(true);
      json(res, 200, {
        started: true,
        ports: portsFromSettings(),
        exit,
        message: exit?.us
          ? 'Tunnel actif : la sortie est bien aux États-Unis.'
          : exit?.country
            ? `Tunnel actif, mais la sortie est localisée en ${exit.countryName || exit.country} (${exit.country}).`
            : 'Tunnel actif. Vérification de la sortie en cours…',
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/stop') {
      await manager.stop();
      exitCache = { at: 0, value: null };
      json(res, 200, { stopped: true, message: 'Tunnel arrêté.' });
      return;
    }

    if (req.method === 'GET' && pathname === '/proxy') {
      const target = url.searchParams.get('url');
      if (!target) {
        json(res, 400, { error: 'Paramètre « url » manquant.' });
        return;
      }
      let parsed;
      try {
        parsed = new URL(target);
      } catch {
        json(res, 400, { error: 'URL invalide.' });
        return;
      }
      if (!/^https?:$/.test(parsed.protocol)) {
        json(res, 400, { error: 'Seuls HTTP et HTTPS sont relayés.' });
        return;
      }
      if (!manager.running) {
        json(res, 503, { error: 'Le tunnel n’est pas démarré.' });
        return;
      }
      await relayUrl(parsed.toString(), req, res, { proxy: socksProxy() });
      return;
    }

    json(res, 404, { error: `Route inconnue : ${req.method} ${pathname}` });
  } catch (error) {
    const status = error instanceof ConfigError ? 422 : 502;
    if (!res.headersSent) {
      json(res, status, {
        error: error.message,
        details: error.details ? maskSecrets(error.details) : undefined,
      });
    } else {
      res.destroy();
    }
  }
}

/* ------------------------------------------------------------------- boot   */

await ensureHome();
await loadSettings();

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    if (!res.headersSent) json(res, 500, { error: error.message });
    else res.destroy();
  });
});

server.listen(PORT, HOST, async () => {
  await manager.detect();
  console.log(`Compagnon Yazzy TV : http://${HOST}:${PORT}`);
  console.log(`Répertoire de travail : ${HOME}`);
  console.log(
    manager.installed
      ? `Wireproxy détecté : ${manager.version || manager.bin}`
      : `Wireproxy non trouvé (${manager.bin}). L’interface restera en mode configuration.`,
  );
});

const shutdown = async () => {
  await manager.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
