#!/usr/bin/env node
/**
 * Vérifie si les chaînes du catalogue Yazzy TV sont réellement lisibles.
 *
 * Pour chaque flux : télécharge les premiers octets, lit le manifeste HLS, puis
 * le premier segment — trois conditions pour qu'une chaîne « joue » :
 *   1. le serveur répond 2xx (ou 206 pour une plage) ;
 *   2. le manifeste est un vrai HLS (#EXTM3U) et le segment arrive entier ;
 *   3. soit le flux est lisible en direct (en-tête CORS présent), soit il faut
 *      le relais du compagnon (cas fréquent des serveurs IPTV publics).
 *
 * Exemples :
 *   node scripts/check-streams.mjs --limit 25
 *   node scripts/check-streams.mjs --country FR --limit 50 --concurrency 12
 *   node scripts/check-streams.mjs --limit 20 --via http://127.0.0.1:8787 --token secret
 *   node scripts/check-streams.mjs --sports --limit 30 --json > rapport.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

/* ------------------------------------------------------------------ options */

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  if (index >= 0 && args[index + 1] && !args[index + 1].startsWith('--')) return args[index + 1];
  const inline = args.find((value) => value.startsWith(`--${name}=`));
  return inline ? inline.split('=').slice(1).join('=') : fallback;
};
const flag = (name) => args.includes(`--${name}`);

const LIMIT = Number(option('limit', 25));
const CONCURRENCY = Math.max(1, Number(option('concurrency', 8)));
const TIMEOUT = Math.max(1000, Number(option('timeout', 9000)));
const COUNTRY = option('country', '');
const CATEGORY = option('category', option('cat', ''));
const VIA = option('via', '');
const TOKEN = option('token', process.env.YAZZY_COMPANION_TOKEN || '');
const NO_SEGMENTS = flag('no-segments');
const JSON_OUT = flag('json');
const STRICT = flag('strict');
const FILES = flag('sports') ? ['sports.json'] : flag('tv') ? ['tv.json'] : ['tv.json', 'sports.json'];
/** Fichier arbitraire : JSON [{name,url}] ou playlist M3U/M3U8. */
const CUSTOM_FILE = option('file', '');

/* ------------------------------------------------------------------ données */

/** Parse une playlist M3U/M3U8 (même logique que src/lib/m3u.ts). */
function parseM3U(text) {
  const out = [];
  let meta = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.toUpperCase().startsWith('#EXTINF')) {
      meta = {
        name: line.slice(line.lastIndexOf(',') + 1).trim() || 'Sans nom',
        cat: /group-title="([^"]*)"/i.exec(line)?.[1] ?? '',
      };
    } else if (!line.startsWith('#') && /^https?:\/\//i.test(line)) {
      out.push({ name: meta?.name ?? 'Sans nom', url: line, cat: meta?.cat ?? '', country: '' });
      meta = null;
    }
  }
  return out;
}

function loadChannels() {
  const channels = [];
  const seen = new Set();
  if (CUSTOM_FILE) {
    const raw = fs.readFileSync(CUSTOM_FILE, 'utf8');
    const list = raw.trim().startsWith('[') ? JSON.parse(raw) : parseM3U(raw);
    for (const channel of list) {
      if (!channel?.url || !/^https?:\/\//i.test(channel.url) || seen.has(channel.url)) continue;
      seen.add(channel.url);
      channels.push({ ...channel, origin: path.basename(CUSTOM_FILE) });
    }
    return channels;
  }
  for (const file of FILES) {
    const full = path.join(ROOT, 'src', 'data', file);
    if (!fs.existsSync(full)) continue;
    const list = JSON.parse(fs.readFileSync(full, 'utf8'));
    for (const channel of list) {
      if (!channel?.url || !/^https?:\/\//i.test(channel.url)) continue;
      if (seen.has(channel.url)) continue;
      if (COUNTRY && String(channel.country ?? '').toUpperCase() !== COUNTRY.toUpperCase()) continue;
      if (CATEGORY && !String(channel.cat ?? '').toLowerCase().includes(CATEGORY.toLowerCase())) continue;
      seen.add(channel.url);
      channels.push({ ...channel, origin: file });
    }
  }
  return channels;
}

/* ------------------------------------------------------------------ sondage */

function targetUrl(url) {
  if (!VIA) return url;
  const base = VIA.replace(/\/+$/, '').endsWith('/companion') ? VIA.replace(/\/+$/, '') : `${VIA.replace(/\/+$/, '')}/companion`;
  const suffix = TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : '';
  return `${base}/proxy?url=${encodeURIComponent(url)}${suffix}`;
}

async function timedFetch(url, headers = {}) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const response = await fetch(targetUrl(url), {
      headers: { 'user-agent': UA, accept: '*/*', ...headers },
      signal: controller.signal,
      redirect: 'follow',
    });
    return { response, ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

function isHls(url, contentType) {
  return /\.m3u8(\?|$)/i.test(url) || /mpegurl/i.test(contentType || '');
}

/** Résout la première URI utile (variante ou segment) d'un manifeste. */
function firstUri(manifest, baseUrl) {
  const lines = manifest.split(/\r?\n/).map((line) => line.trim());
  const isMaster = lines.some((line) => line.startsWith('#EXT-X-STREAM-INF'));
  if (isMaster) {
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
        for (let j = i + 1; j < lines.length; j += 1) {
          if (lines[j] && !lines[j].startsWith('#')) {
            try {
              return { kind: 'variant', url: new URL(lines[j], baseUrl).toString() };
            } catch {
              return null;
            }
          }
        }
      }
    }
    return null;
  }
  for (const line of lines) {
    if (line && !line.startsWith('#')) {
      try {
        return { kind: 'segment', url: new URL(line, baseUrl).toString() };
      } catch {
        return null;
      }
    }
  }
  return null;
}

async function probe(channel) {
  const result = {
    name: channel.name,
    country: channel.country,
    category: channel.cat,
    url: channel.url,
    status: 0,
    contentType: '',
    cors: false,
    latency: 0,
    hls: false,
    segment: '',
    bytes: 0,
    error: '',
    verdict: 'échec',
  };

  try {
    const { response, ms } = await timedFetch(channel.url, { range: 'bytes=0-2047' });
    result.status = response.status;
    result.latency = ms;
    result.contentType = response.headers.get('content-type') ?? '';
    result.cors = Boolean(response.headers.get('access-control-allow-origin'));
    const head = Buffer.from(await response.arrayBuffer());
    result.bytes = head.length;

    if (!response.ok && response.status !== 206) {
      result.error = `HTTP ${response.status}`;
      return result;
    }

    if (isHls(channel.url, result.contentType) || head.toString('utf8', 0, 32).includes('#EXTM3U')) {
      result.hls = true;
      const manifestUrl = channel.url;
      let manifest = head.toString('utf8');
      if (!manifest.includes('#EXTM3U')) {
        // Certains serveurs ignorent Range sur le manifeste : seconde lecture complète.
        const full = await timedFetch(manifestUrl);
        manifest = await full.response.text();
      }
      if (!manifest.includes('#EXTM3U')) {
        result.error = 'réponse non HLS';
        return result;
      }

      if (!NO_SEGMENTS) {
        const next = firstUri(manifest, manifestUrl);
        if (!next) {
          result.error = 'manifeste sans média';
          return result;
        }
        let mediaUrl = next.url;
        let mediaResponse;
        let mediaMs;
        if (next.kind === 'variant') {
          const variant = await timedFetch(mediaUrl);
          const variantBody = await variant.response.text();
          const media = firstUri(variantBody, mediaUrl);
          if (!media) {
            result.error = 'variante sans segment';
            return result;
          }
          mediaUrl = media.url;
        }
        const segment = await timedFetch(mediaUrl, { range: 'bytes=0-65535' });
        mediaResponse = segment.response;
        mediaMs = segment.ms;
        const body = Buffer.from(await mediaResponse.arrayBuffer());
        result.segment = mediaUrl;
        result.bytes = body.length;
        result.latency = Math.max(result.latency, mediaMs);
        if (!mediaResponse.ok && mediaResponse.status !== 206) {
          result.error = `segment HTTP ${mediaResponse.status}`;
          return result;
        }
        if (body.length === 0) {
          result.error = 'segment vide';
          return result;
        }
      }
    }

    if (VIA) result.verdict = 'lisible via le tunnel';
    else if (result.cors) result.verdict = 'lisible en direct';
    else result.verdict = 'CORS absent · tunnel requis';
    return result;
  } catch (cause) {
    const message = String(cause?.cause?.code || cause?.name || cause?.message || cause);
    result.error = /abort/i.test(message) ? 'délai dépassé' : message;
    return result;
  }
}

/* ------------------------------------------------------------------ rapport */

function pad(value, size) {
  const text = String(value ?? '');
  return text.length >= size ? `${text.slice(0, size - 1)}…` : text.padEnd(size, ' ');
}

const channels = loadChannels().slice(0, Number.isFinite(LIMIT) ? LIMIT : 25);
if (channels.length === 0) {
  console.error('Aucune chaîne ne correspond aux filtres.');
  process.exit(2);
}

if (!JSON_OUT) {
  console.log(`Sondage de ${channels.length} flux${VIA ? ` via ${VIA}` : ''} (concurrence ${CONCURRENCY}, délai ${TIMEOUT} ms)…\n`);
}

const results = [];
let cursor = 0;
async function worker() {
  while (cursor < channels.length) {
    const channel = channels[cursor];
    cursor += 1;
    const result = await probe(channel);
    results.push(result);
    if (!JSON_OUT) {
      const flag = result.verdict.startsWith('lisible') ? '✓' : '✗';
      console.log(
        `${flag} ${pad(result.name, 26)} ${pad(result.country, 3)} ${pad(result.status || '—', 4)} `
        + `${pad(result.hls ? 'HLS' : result.contentType.split(';')[0] || '—', 22)} ${pad(`${result.latency} ms`, 8)} `
        + `${result.cors ? 'CORS' : '    '} ${pad(result.verdict, 30)} ${result.error}`,
      );
    }
  }
}
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, channels.length) }, worker));

const summary = {
  total: results.length,
  playable: results.filter((result) => result.verdict === 'lisible en direct').length,
  playableViaTunnel: results.filter((result) => result.verdict === 'lisible via le tunnel').length,
  corsMissing: results.filter((result) => result.verdict === 'CORS absent · tunnel requis').length,
  failed: results.filter((result) => result.verdict === 'échec').length,
  errors: results.reduce((acc, result) => {
    if (!result.error) return acc;
    acc[result.error] = (acc[result.error] ?? 0) + 1;
    return acc;
  }, {}),
};

if (JSON_OUT) {
  console.log(JSON.stringify({ via: VIA || null, summary, results }, null, 2));
} else {
  console.log('');
  console.log(`Lisibles en direct (CORS OK) : ${summary.playable}/${summary.total}`);
  console.log(`Lisibles via le tunnel        : ${summary.playableViaTunnel}/${summary.total}`);
  console.log(`CORS absent (relais requis)   : ${summary.corsMissing}/${summary.total} (le tunnel du compagnon débloque ce cas)`);
  console.log(`Échecs                        : ${summary.failed}/${summary.total}`);
  const entries = Object.entries(summary.errors).sort((a, b) => b[1] - a[1]).slice(0, 8);
  if (entries.length) {
    console.log('\nCauses principales :');
    for (const [error, count] of entries) console.log(`  ${String(count).padStart(3)} × ${error}`);
  }
  if (summary.playable === 0 && summary.playableViaTunnel === 0 && summary.corsMissing === 0) {
    console.log('\nAucun flux joignable. Vérifie ta connexion Internet : un bac à sable ou un réseau');
    console.log('d’entreprise peut bloquer tous les hôtes de streaming (GitHub, npm, etc. exceptés).');
  }
}

if (STRICT && summary.playable + summary.playableViaTunnel + summary.corsMissing === 0) process.exit(1);
process.exit(0);
