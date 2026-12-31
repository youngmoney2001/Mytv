#!/usr/bin/env node
/**
 * Pousse les variables d'environnement locales vers Render, sans jamais
 * committer de secret.
 *
 *   RENDER_API_KEY=rnd_xxx npm run env:render -- --from .env            # simulation
 *   RENDER_API_KEY=rnd_xxx npm run env:render -- --from .env --apply --deploy
 *
 * - les clés `VITE_*` vont sur le service statique (elles sont figées au build) ;
 * - les clés `YAZZY_*` vont sur le service compagnon ;
 * - `--apply` écrit réellement, `--deploy` relance un déploiement si une valeur
 *   a changé (obligatoire pour que les `VITE_*` prennent effet) ;
 * - `--dry-run` est le comportement par défaut : rien n'est modifié.
 *
 * L'API Render est décrite par `--base-url` (par défaut https://api.render.com/v1) :
 * les tests utilisent un faux serveur local.
 */

import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const inline = args.find((value) => value.startsWith(`--${name}=`));
  if (inline) return inline.split('=').slice(1).join('=');
  const index = args.indexOf(`--${name}`);
  if (index >= 0 && args[index + 1] && !args[index + 1].startsWith('--')) return args[index + 1];
  return fallback;
};
const flag = (name) => args.includes(`--${name}`);

const API_BASE = (option('base-url', process.env.RENDER_API_BASE || 'https://api.render.com/v1')).replace(/\/+$/, '');
const API_KEY = option('api-key', process.env.RENDER_API_KEY || '');
const ENV_FILE = option('from', '.env');
const SITE_NAME = option('site', 'yazzy-tv');
const COMPANION_NAME = option('companion', 'yazzy-tv-companion');
const APPLY = flag('apply');
const DEPLOY = flag('deploy');

/* ------------------------------------------------------------------ lecture .env */

export function parseEnv(source) {
  const result = {};
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    // Un commentaire en fin de ligne n'est retiré que s'il est précédé d'un espace
    // (une valeur comme « abc#123 » doit rester intacte).
    value = value.replace(/\s+#.*$/, '');
    result[match[1]] = value;
  }
  return result;
}

/* ------------------------------------------------------------------ API Render */
async function api(path, init = {}) {
  if (!API_KEY) throw new Error('RENDER_API_KEY manquant (clé API Render, à créer dans Account Settings → API Keys).');
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${API_KEY}`,
      accept: 'application/json',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!response.ok) {
    const detail = typeof body === 'string' ? body : body?.message || JSON.stringify(body);
    throw new Error(`${init.method || 'GET'} ${path} → HTTP ${response.status}${detail ? ` : ${detail}` : ''}`);
  }
  return body;
}

async function listServices() {
  const services = [];
  let cursor = '';
  for (let guard = 0; guard < 20; guard += 1) {
    const page = await api(`/services?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    const items = Array.isArray(page) ? page : [];
    for (const entry of items) {
      const service = entry.service || entry;
      services.push({ id: service.id, name: service.name, type: service.type, branch: service.branch });
    }
    const last = items[items.length - 1];
    cursor = last?.cursor || '';
    if (!cursor || items.length < 100) break;
  }
  return services;
}

async function existingEnv(serviceId) {
  const page = await api(`/services/${serviceId}/env-vars?limit=100`);
  const items = Array.isArray(page) ? page : [];
  const map = new Map();
  for (const entry of items) {
    const variable = entry.envVar || entry;
    if (variable?.key) map.set(variable.key, String(variable.value ?? ''));
  }
  return map;
}

async function putEnvVars(serviceId, variables) {
  if (!variables.length) return;
  // Forme groupée d'abord ; certaines versions de l'API n'acceptent que l'unité.
  try {
    await api(`/services/${serviceId}/env-vars`, {
      method: 'PUT',
      body: JSON.stringify(variables),
    });
  } catch {
    for (const variable of variables) {
      await api(`/services/${serviceId}/env-vars/${encodeURIComponent(variable.key)}`, {
        method: 'PUT',
        body: JSON.stringify({ value: variable.value }),
      });
    }
  }
}

async function triggerDeploy(serviceId) {
  return api(`/services/${serviceId}/deploys`, {
    method: 'POST',
    body: JSON.stringify({ clearCache: 'do_not_clear' }),
  });
}

/* ------------------------------------------------------------------ helpers */
export function mask(value) {
  if (!value) return '(vide)';
  if (value.length <= 8) return `${'•'.repeat(value.length)} (${value.length} car.)`;
  return `${value.slice(0, 4)}…${value.slice(-2)} (${value.length} car.)`;
}

export function bucketOf(key) {
  if (key.startsWith('VITE_')) return 'site';
  if (key.startsWith('YAZZY_')) return 'companion';
  return 'ignore';
}

const REQUIRED = {
  site: ['VITE_TMDB_TOKEN', 'VITE_COMPANION_URL', 'VITE_COMPANION_TOKEN'],
  companion: ['YAZZY_COMPANION_TOKEN', 'YAZZY_COMPANION_ALLOWED_ORIGINS', 'YAZZY_PROFILE_US_B64'],
};

function validate(variables) {
  const problems = [];
  const tmdb = variables.VITE_TMDB_TOKEN || '';
  if (tmdb && tmdb.length < 20) problems.push('VITE_TMDB_TOKEN semble trop court (jeton « API Read Access Token » attendu, pas la clé v3).');
  const companionToken = variables.YAZZY_COMPANION_TOKEN || '';
  if (companionToken && companionToken.length < 24) problems.push('YAZZY_COMPANION_TOKEN devrait faire au moins 24 caractères (openssl rand -hex 32).');
  if (variables.VITE_COMPANION_TOKEN && companionToken && variables.VITE_COMPANION_TOKEN !== companionToken) {
    problems.push('VITE_COMPANION_TOKEN doit être identique à YAZZY_COMPANION_TOKEN (sinon 401).');
  }
  if (variables.VITE_COMPANION_URL && !/^https?:\/\//.test(variables.VITE_COMPANION_URL)) {
    problems.push('VITE_COMPANION_URL doit être une URL absolue (https://…/companion).');
  }
  const wg = variables.YAZZY_PROFILE_US_B64;
  if (wg) {
    try {
      const decoded = Buffer.from(wg, 'base64').toString('utf8');
      if (!/\[Interface\]/.test(decoded) || !/\[Peer\]/.test(decoded)) {
        problems.push('YAZZY_PROFILE_US_B64 ne ressemble pas à un .conf WireGuard encodé en base64.');
      }
    } catch {
      problems.push('YAZZY_PROFILE_US_B64 n’est pas du base64 valide.');
    }
  }
  return problems;
}

/* ------------------------------------------------------------------ main */
async function main() {
  let source = '';
  try {
    source = await readFile(ENV_FILE, 'utf8');
  } catch {
    console.error(`Fichier introuvable : ${ENV_FILE}`);
    console.error('Crée-le à partir de .env.production.example (il est ignoré par Git).');
    process.exit(2);
  }

  const variables = { ...parseEnv(source) };
  for (const [key, value] of Object.entries(process.env)) {
    if (bucketOf(key) !== 'ignore' && !(key in variables)) variables[key] = value;
  }

  const site = {};
  const companion = {};
  for (const [key, value] of Object.entries(variables)) {
    const bucket = bucketOf(key);
    if (bucket === 'site') site[key] = value;
    else if (bucket === 'companion') companion[key] = value;
  }

  console.log(`Fichier   : ${ENV_FILE}`);
  console.log(`API Render: ${API_BASE}`);
  console.log(`Mode      : ${APPLY ? 'APPLICATION RÉELLE' : 'simulation (--apply pour écrire)'}\n`);

  const warnings = validate(variables);
  const missing = [
    ...REQUIRED.site.filter((key) => !site[key]).map((key) => `${key} (site)`),
    ...REQUIRED.companion.filter((key) => !companion[key]).map((key) => `${key} (compagnon)`),
  ];
  if (missing.length) console.warn(`Variables absentes : ${missing.join(', ')}\n`);
  for (const warning of warnings) console.warn(`⚠️  ${warning}`);
  if (warnings.length) console.warn('');

  const services = await listServices();
  const targets = [
    { bucket: 'site', name: SITE_NAME, variables: site, wanted: REQUIRED.site },
    { bucket: 'companion', name: COMPANION_NAME, variables: companion, wanted: REQUIRED.companion },
  ];

  const toDeploy = [];
  for (const target of targets) {
    const service = services.find((entry) => entry.name === target.name)
      || services.find((entry) => entry.name?.startsWith(target.name));
    if (!service) {
      console.error(`✗ Service « ${target.name} » introuvable (services vus : ${services.map((s) => s.name).join(', ') || 'aucun'}).`);
      process.exitCode = 1;
      continue;
    }
    console.log(`\n${target.bucket === 'site' ? 'Site' : 'Compagnon'} : ${service.name} (${service.id})`);
    const current = await existingEnv(service.id);
    const changed = [];
    for (const [key, value] of Object.entries(target.variables)) {
      const previous = current.get(key);
      const state = previous === undefined ? 'ajout' : previous === value ? 'inchangé' : 'mise à jour';
      console.log(`  ${state.padEnd(11)} ${key.padEnd(34)} ${mask(value)}`);
      if (state !== 'inchangé') changed.push({ key, value });
    }
    for (const key of target.wanted) {
      if (!(key in target.variables)) console.log(`  ${'absent'.padEnd(11)} ${key}`);
    }
    if (!changed.length) {
      console.log('  → rien à modifier');
      continue;
    }
    if (!APPLY) {
      console.log(`  → ${changed.length} variable(s) seraient écrites (simulation)`);
      continue;
    }
    await putEnvVars(service.id, changed);
    console.log(`  ✓ ${changed.length} variable(s) écrites`);
    toDeploy.push(service);
  }

  if (DEPLOY && toDeploy.length) {
    for (const service of toDeploy) {
      const deploy = await triggerDeploy(service.id);
      console.log(`↻ Déploiement relancé : ${service.name}${deploy?.id ? ` (${deploy.id})` : ''}`);
    }
  } else if (DEPLOY) {
    console.log('\nAucun changement : aucun déploiement déclenché.');
  } else if (APPLY) {
    console.log('\nLes VITE_* sont figées au build : relance un déploiement (--deploy) ou clique « Manual Deploy ».');
  }

  console.log('\nRappel : ne committe jamais .env ni ces valeurs, même dans un dépôt privé.');
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`\n✗ ${error.message}`);
    if (/HTTP 401|HTTP 403/.test(error.message)) console.error('Vérifie RENDER_API_KEY (Account Settings → API Keys).');
    process.exit(1);
  });
}
