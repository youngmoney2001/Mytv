#!/usr/bin/env node
/**
 * Compagnon local (ou hébergé) de Yazzy TV.
 *
 * Rôle : permettre à l'application web, sans accès système, de piloter
 * Wireproxy et de router ses flux vers une sortie américaine ou britannique.
 *
 *   GET    /companion/status              état du binaire, du processus, des profils
 *   GET    /companion/profiles            liste des profils WireGuard (sans secret)
 *   POST   /companion/profiles            { name, country, wgQuick, activate }
 *   POST   /companion/profiles/activate   { id } → bascule US / UK
 *   POST   /companion/profiles/delete     { id }
 *   POST   /companion/config              réglages proxy (+ profil éventuel) + `wireproxy -n`
 *   POST   /companion/start               démarre Wireproxy avec le profil actif
 *   POST   /companion/stop                arrêt propre (SIGTERM)
 *   GET    /companion/health              /readyz + résumé /metrics
 *   GET    /companion/exit                IP et pays de sortie du tunnel
 *   GET    /companion/proxy?url=<url>     relais d'un flux via SOCKS5
 *
 * Sécurité : `YAZZY_COMPANION_TOKEN` protège toutes les routes (en-tête
 * `x-yazzy-token`). En local, l'écoute reste sur 127.0.0.1 et les origines
 * distantes sont refusées.
 */

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { URL } from 'node:url';

import {
  buildWireproxyConfig,
  maskSecrets,
  ConfigError,
  DEFAULT_PORTS,
} from './lib/config.mjs';
import { ProfileStore } from './lib/profiles.mjs';
import { relayUrl, fetchJsonViaProxy } from './lib/proxy.mjs';
import { WireproxyManager } from './lib/process.mjs';
import { loadDotEnv } from './lib/env.mjs';

// Le `.env` versionné est copié dans l'image (companion/Dockerfile) : il fournit
// le jeton, les origines autorisées et le profil WireGuard quand le tableau de
// bord Render ne les définit pas. Une variable Render non vide reste prioritaire.
// `YAZZY_ENV_FILE=none` désactive le chargement : les tests et les harnais qui
// spawnent le serveur restent hermétiques, indépendants du `.env` du dépôt.
const ENV_FILE = process.env.YAZZY_ENV_FILE;
if (ENV_FILE !== 'none') {
  loadDotEnv({ file: ENV_FILE || path.resolve(import.meta.dirname, '..', '.env') });
}

// Render (et la plupart des PaaS) impose le port via $PORT et une écoute 0.0.0.0.
const PORT = Number(process.env.PORT || process.env.YAZZY_COMPANION_PORT || 8787);
const HOST = process.env.YAZZY_COMPANION_HOST || '127.0.0.1';
const TOKEN = (process.env.YAZZY_COMPANION_TOKEN || '').trim();
// Le tunnel est permanent : il démarre avec le compagnon sauf demande explicite
// du contraire (YAZZY_AUTOSTART=0), par exemple pour une machine de test.
const AUTOSTART = process.env.YAZZY_AUTOSTART === undefined
  ? true
  : /^(1|true|yes|on)$/i.test(process.env.YAZZY_AUTOSTART);
// Répertoire de travail : `YAZZY_COMPANION_HOME` (Render) sinon ~/.config/yazzy-wireproxy.
const HOME = process.env.YAZZY_COMPANION_HOME
  || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'yazzy-wireproxy');
const CONFIG_PATH = path.join(HOME, 'wireproxy.conf');
const WG_PATH = path.join(HOME, 'wg.conf');
const SETTINGS_PATH = path.join(HOME, 'settings.json');
const MAX_BODY = 512 * 1024;

const manager = new WireproxyManager();
const store = new ProfileStore(HOME);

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
  if (!origin) return true; // requêtes locales / curl / relais Vite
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

function tokenAccepted(req, url) {
  if (!TOKEN) return true;
  const header = String(req.headers['x-yazzy-token'] || '');
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  // Le relais accepte aussi `?token=` : une balise <video src> ne peut pas
  // porter d'en-tête personnalisé. Le jeton n'est jamais une clé WireGuard.
  const fromQuery = url?.pathname.replace(/^\/companion(?=\/|$)/, '') === '/proxy'
    ? String(url.searchParams.get('token') || '')
    : '';
  return header === TOKEN || bearer === TOKEN || fromQuery === TOKEN;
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
    'content-type, range, if-range, x-yazzy-companion, x-yazzy-token, authorization',
  );
  res.setHeader(
    'access-control-expose-headers',
    'content-length, content-range, accept-ranges, content-type, x-yazzy-tunnel',
  );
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
        uk: country === 'GB',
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
    uk: false,
    checkedAt: new Date().toISOString(),
    error: `Vérification impossible : ${lastError}. Le tunnel est peut-être encore en cours d’établissement.`,
  };
}

/* ---------------------------------------------------------- config du proxy */

function normaliseSettings(payload = {}) {
  const next = {
    httpPort: Number(payload.httpPort ?? settings.httpPort),
    socks5Port: Number(payload.socks5Port ?? settings.socks5Port),
    healthPort: Number(payload.healthPort ?? settings.healthPort),
    fullTunnel: payload.fullTunnel === undefined ? settings.fullTunnel : payload.fullTunnel !== false,
    tunnelDomains: Array.isArray(payload.tunnelDomains) ? payload.tunnelDomains : settings.tunnelDomains,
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
 * Écrit `wireproxy.conf` pour le profil actif et lance `wireproxy -n`.
 * Un changement de profil impose un redémarrage : on arrête le tunnel.
 */
async function writeAndValidate(payload = {}, { restartIfRunning = true } = {}) {
  await ensureHome();
  const profile = store.active;
  if (!profile) {
    throw new ConfigError('Aucun profil WireGuard : ajoute un profil États-Unis ou Royaume-Uni.');
  }

  const next = normaliseSettings(payload);
  const built = buildWireproxyConfig({
    ...next,
    wgConfigPath: store.filePath(profile.id),
  });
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

  const wasRunning = manager.running;
  if (wasRunning && restartIfRunning) await manager.stop();

  if (!(await manager.detect())) {
    return {
      ok: true,
      validated: false,
      output: '',
      warning: manager.lastError,
      ports: portsFromSettings(),
      profile: publicProfile(profile),
      restarted: false,
    };
  }
  const result = await manager.validate(CONFIG_PATH);
  return {
    ok: result.ok,
    validated: result.ok,
    output: result.output,
    ports: portsFromSettings(),
    fullTunnel: built.fullTunnel,
    profile: publicProfile(profile),
    restarted: false,
    wasRunning,
  };
}

function publicProfile(profile) {
  if (!profile) return null;
  return {
    id: profile.id,
    name: profile.name,
    country: profile.country,
    endpoint: profile.endpoint,
    fullTunnel: profile.fullTunnel,
  };
}

async function activateProfile(id, payload = {}) {
  const profile = await store.activate(id);
  const result = await writeAndValidate(payload);
  if (!result.ok) {
    throw new ConfigError(`Profil activé mais configuration refusée par Wireproxy : ${maskSecrets(result.output || '')}`);
  }
  let started = false;
  if (payload.restart !== false && (await manager.detect())) {
    await manager.start({
      configPath: CONFIG_PATH,
      healthPort: settings.healthPort,
      waitPorts: [settings.httpPort, settings.socks5Port],
    });
    started = true;
  }
  return { profile: publicProfile(profile), started, ports: portsFromSettings() };
}

/* ------------------------------------------------------------------ routes  */

async function statusPayload() {
  await manager.detect();
  const active = store.active;
  return {
    companion: {
      ok: true,
      version: '0.2.0',
      home: HOME,
      pid: process.pid,
      autostart: AUTOSTART,
      tokenRequired: Boolean(TOKEN),
      exposed: HOST !== '127.0.0.1',
      // Faux Wireproxy de développement : proxies directs, aucun tunnel réel.
      demo: /wireproxy-demo/i.test(`${manager.version} ${manager.bin}`),
    },
    wireproxy: {
      installed: manager.installed,
      version: manager.version,
      bin: manager.bin,
      running: manager.running,
      pid: manager.child?.pid ?? null,
      lastError: manager.lastError,
      logs: manager.logs.slice(-10),
    },
    config: { exists: fs.existsSync(CONFIG_PATH), wgExists: fs.existsSync(WG_PATH), path: CONFIG_PATH },
    profiles: store.list(),
    activeProfile: publicProfile(active),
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
    ready: Boolean(manager.installed && active),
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
  // Sonde publique (health check Render) : aucune donnée sensible.
  if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/ping') {
    json(res, 200, { ok: true, service: 'yazzy-companion', wireproxy: manager.installed === true, running: manager.running });
    return;
  }
  if (!tokenAccepted(req, url)) {
    json(res, 401, {
      error: 'Jeton du compagnon manquant ou invalide (en-tête x-yazzy-token).',
      hint: 'Renseigne VITE_COMPANION_TOKEN avec la valeur de YAZZY_COMPANION_TOKEN.',
    });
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

    if (req.method === 'GET' && pathname === '/profiles') {
      json(res, 200, { profiles: store.list(), active: store.index.active });
      return;
    }

    if (req.method === 'POST' && pathname === '/profiles') {
      const payload = await readBody(req);
      const profile = await store.upsert({
        id: payload.id,
        name: payload.name,
        country: payload.country,
        wgQuick: payload.wgQuick,
      });
      const shouldActivate = payload.activate !== false || !store.index.active;
      let result = { profile: publicProfile(profile), started: false, ports: portsFromSettings() };
      if (shouldActivate) {
        result = await activateProfile(profile.id, {
          ...payload,
          restart: manager.running ? payload.restart !== false : false,
        });
      }
      json(res, 200, {
        ...result,
        message: shouldActivate
          ? `Profil « ${profile.name} » enregistré et activé.`
          : `Profil « ${profile.name} » enregistré.`,
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/profiles/activate') {
      const payload = await readBody(req);
      if (!payload.id) {
        json(res, 422, { error: 'Identifiant de profil manquant.' });
        return;
      }
      const result = await activateProfile(String(payload.id), {
        ...settings,
        restart: manager.running,
      });
      const exit = manager.running ? await measureExit(true) : null;
      json(res, 200, {
        ...result,
        exit,
        message: `Profil « ${payload.id} » activé${result.started ? ' et tunnel relancé' : ''}.`,
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/profiles/delete') {
      const payload = await readBody(req);
      if (!payload.id) {
        json(res, 422, { error: 'Identifiant de profil manquant.' });
        return;
      }
      const wasActive = store.index.active === payload.id;
      if (wasActive && manager.running) await manager.stop();
      const result = await store.remove(String(payload.id));
      if (store.active) await writeAndValidate(settings, { restartIfRunning: false });
      json(res, 200, {
        ...result,
        activeProfile: publicProfile(store.active),
        message: 'Profil supprimé.',
      });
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
      json(res, 200, exit);
      return;
    }

    if (req.method === 'POST' && pathname === '/config') {
      const payload = await readBody(req);
      // Compatibilité : `wgQuick` dans /config crée (ou met à jour) un profil.
      if (payload.wgQuick !== undefined && String(payload.wgQuick).trim()) {
        const profile = await store.upsert({
          id: payload.profileId,
          name: payload.name || store.active?.name || 'Profil principal',
          country: payload.country || store.active?.country || 'US',
          wgQuick: payload.wgQuick,
        });
        await store.activate(profile.id);
      }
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
      if (payload.wgQuick !== undefined && String(payload.wgQuick).trim()) {
        const profile = await store.upsert({
          id: payload.profileId,
          name: payload.name || store.active?.name || 'Profil principal',
          country: payload.country || store.active?.country || 'US',
          wgQuick: payload.wgQuick,
        });
        await store.activate(profile.id);
      }
      if (payload && Object.keys(payload).length) {
        const saved = await writeAndValidate(payload, { restartIfRunning: false });
        if (!saved.ok) {
          json(res, 422, { ...saved, message: `Configuration invalide : ${maskSecrets(saved.output || '')}` });
          return;
        }
      }
      if (!(await manager.detect())) {
        json(res, 503, {
          error: manager.lastError,
          hint: 'Installe Wireproxy (scripts/install-wireproxy.sh, go install …@v1.1.3 ou binaire des releases) puis réessaie.',
        });
        return;
      }
      if (!store.active) {
        json(res, 409, { error: 'Aucun profil WireGuard actif : ajoute un serveur américain ou britannique.' });
        return;
      }
      if (!fs.existsSync(CONFIG_PATH)) {
        await writeAndValidate({}, { restartIfRunning: false });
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
      if (!manager.running) {
        json(res, 502, {
          error: 'Wireproxy n’est pas resté actif après le démarrage.',
          hint: manager.logs.slice(-5).join(' | '),
        });
        return;
      }
      const exit = await measureExit(true);
      json(res, 200, {
        started: true,
        ports: portsFromSettings(),
        profile: publicProfile(store.active),
        exit,
        message: exit?.us
          ? 'Tunnel actif : la sortie est bien aux États-Unis.'
          : exit?.uk
            ? 'Tunnel actif : la sortie est au Royaume-Uni.'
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
await store.load();
/**
 * Amorçage des profils depuis l'environnement, pratique sur les hébergeurs sans
 * disque persistant : YAZZY_PROFILE_US / YAZZY_PROFILE_GB (contenu wg-quick,
 * avec \n littéraux) ou YAZZY_PROFILE_US_B64 / YAZZY_PROFILE_GB_B64.
 */
async function seedProfilesFromEnv() {
  if (store.list().length) return [];
  const added = [];
  for (const code of ['US', 'GB']) {
    const raw = process.env[`YAZZY_PROFILE_${code}_B64`]
      ? Buffer.from(process.env[`YAZZY_PROFILE_${code}_B64`], 'base64').toString('utf8')
      : (process.env[`YAZZY_PROFILE_${code}`] || '').replace(/\\n/g, '\n');
    if (!raw.trim()) continue;
    try {
      const profile = await store.upsert({
        name: process.env[`YAZZY_PROFILE_${code}_NAME`] || `Serveur ${code}`,
        country: code,
        wgQuick: raw,
      });
      added.push(profile);
    } catch (error) {
      console.warn(`Profil ${code} ignoré depuis l'environnement : ${error.message}`);
    }
  }
  if (added.length) await store.activate((store.index.active || added[0].id));
  return added;
}

await seedProfilesFromEnv();
const migrated = await store.migrateLegacy(WG_PATH);
if (migrated) console.log(`Profil migré depuis wg.conf : ${migrated.name} (${migrated.id})`);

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
  if (TOKEN) console.log('Jeton du compagnon : activé (x-yazzy-token).');
  else if (HOST !== '127.0.0.1') console.warn('⚠️  Écoute réseau sans YAZZY_COMPANION_TOKEN : compagnon exposé.');

  if (!AUTOSTART) {
    console.log('Auto-démarrage désactivé (YAZZY_AUTOSTART=0) : le tunnel devra être lancé depuis l’application.');
  } else if (/wireproxy-demo/i.test(`${manager.version} ${manager.bin}`)) {
    console.warn('Mode démonstration : auto-démarrage ignoré (les proxys de démo ne tunnelisent rien).');
  } else if (!store.active) {
    console.warn('Auto-démarrage : aucun profil WireGuard enregistré (importe un .conf dans Paramètres).');
  } else if (!manager.installed) {
    console.warn('Auto-démarrage : binaire Wireproxy absent (voir scripts/install-wireproxy.sh).');
  } else {
    // Le tunnel est permanent : on insiste trois fois, un hébergement peut
    // mettre quelques secondes à disposer du réseau.
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const built = await writeAndValidate(settings, { restartIfRunning: false });
        if (!built.ok) throw new Error(built.output || 'configuration refusée');
        await manager.start({
          configPath: CONFIG_PATH,
          healthPort: settings.healthPort,
          waitPorts: [settings.httpPort, settings.socks5Port],
        });
        if (!manager.running) throw new Error(manager.logs.slice(-3).join(' | ') || 'Wireproxy est tombé');
        const exit = await measureExit(true);
        console.log(
          `Auto-démarrage : tunnel actif après ${attempt} tentative(s) `
          + `(profil « ${store.active.name} », sortie ${exit?.country || 'non vérifiée'}).`,
        );
        break;
      } catch (error) {
        console.warn(`Auto-démarrage, tentative ${attempt}/3 échouée : ${error.message}`);
        if (attempt < 3) await new Promise((resolve) => { setTimeout(resolve, 5000); });
      }
    }
  }
});

const shutdown = async () => {
  await manager.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
