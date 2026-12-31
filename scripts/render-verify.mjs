#!/usr/bin/env node
/**
 * Vérifie un déploiement Render (ou n'importe quel hébergement) après publication.
 *
 * Contrôles :
 *   1. le site répond 200 et sert bien Yazzy TV (SPA) ;
 *   2. /companion/ping répond (health check Render) ;
 *   3. /companion/status accepte le jeton, voit Wireproxy installé et un profil ;
 *   4. le tunnel est démarré (sinon le script le démarre, sauf --no-start) ;
 *   5. la sortie est dans le pays attendu (US par défaut) ;
 *   6. un flux passe réellement par le relais (--probe-url, par défaut ipinfo.io).
 *
 * Exemples :
 *   npm run verify:render -- --site https://yazzy-tv.onrender.com \
 *     --companion https://yazzy-tv-companion.onrender.com --token "$COMPANION_TOKEN"
 *   npm run verify:render -- --site http://localhost:5173 --companion http://127.0.0.1:8787 \
 *     --token secret --expect-country US
 */

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const inline = args.find((value) => value.startsWith(`--${name}=`));
  if (inline) return inline.split('=').slice(1).join('=');
  const index = args.indexOf(`--${name}`);
  if (index >= 0 && args[index + 1] && !args[index + 1].startsWith('--')) return args[index + 1];
  return fallback;
};
const flag = (name) => args.includes(`--${name}`);

const SITE = option('site', 'http://localhost:5173').replace(/\/+$/, '');
const COMPANION_RAW = option('companion', process.env.VITE_COMPANION_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const COMPANION = COMPANION_RAW.endsWith('/companion') ? COMPANION_RAW : `${COMPANION_RAW}/companion`;
const TOKEN = option('token', process.env.YAZZY_COMPANION_TOKEN || process.env.VITE_COMPANION_TOKEN || '');
const EXPECT_COUNTRY = (option('expect-country', 'US') || '').toUpperCase();
const PROBE_URL = option('probe-url', 'https://ipinfo.io/json');
const NO_START = flag('no-start');
const TIMEOUT = Number(option('timeout', 20000));

const results = [];
let failed = 0;

function pass(name, detail = '') {
  results.push({ name, ok: true, detail });
  console.log(`✓ ${name}${detail ? ` — ${detail}` : ''}`);
}
function fail(name, detail = '') {
  results.push({ name, ok: false, detail });
  failed += 1;
  console.error(`✗ ${name}${detail ? ` — ${detail}` : ''}`);
}

const auth = () => (TOKEN ? { 'x-yazzy-token': TOKEN } : {});

async function get(pathname, headers = {}) {
  return fetch(`${COMPANION}${pathname}`, {
    headers: { accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(TIMEOUT),
  });
}

async function post(pathname, body = {}) {
  return fetch(`${COMPANION}${pathname}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-yazzy-companion': '1', ...auth() },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120000),
  });
}

console.log(`Site      : ${SITE}`);
console.log(`Compagnon : ${COMPANION}`);
console.log(`Pays      : ${EXPECT_COUNTRY || 'non vérifié'}${TOKEN ? ' · jeton fourni' : ' · sans jeton'}\n`);

/* 1. Site */
try {
  const response = await fetch(SITE, { signal: AbortSignal.timeout(TIMEOUT) });
  const html = await response.text();
  if (!response.ok) fail('site accessible', `HTTP ${response.status}`);
  else if (!/Yazzy/i.test(html)) fail('site Yazzy TV', 'HTML inattendu (index.html non servi ?)');
  else pass('site accessible', `HTTP ${response.status} · ${html.length} octets`);
} catch (cause) {
  fail('site accessible', cause.message);
}

/* 2. Ping public */
try {
  const response = await get('/ping');
  const body = await response.json().catch(() => ({}));
  if (!response.ok) fail('/companion/ping', `HTTP ${response.status}`);
  else pass('/companion/ping', `wireproxy ${body.wireproxy ? 'présent' : 'absent'} · tunnel ${body.running ? 'actif' : 'arrêté'}`);
} catch (cause) {
  fail('/companion/ping', cause.message);
}

/* 3. Statut authentifié */
let status = null;
try {
  const response = await get('/status', auth());
  if (response.status === 401) {
    fail('jeton du compagnon', 'X-Failed 401 : VITE_COMPANION_TOKEN doit être identique à YAZZY_COMPANION_TOKEN');
  } else if (!response.ok) {
    fail('statut du compagnon', `HTTP ${response.status}`);
  } else {
    status = await response.json();
    pass('statut du compagnon', `v${status.companion.version} · ${status.companion.home}`);
    if (status.wireproxy.installed) pass('Wireproxy installé', status.wireproxy.version || status.wireproxy.bin);
    else fail('Wireproxy installé', 'binaire absent dans le conteneur (voir companion/Dockerfile)');
    if (status.profiles?.length) pass('profil WireGuard', `${status.profiles.length} profil(s) · actif ${status.activeProfile?.country ?? '—'}`);
    else fail('profil WireGuard', 'aucun profil : ajoute un .conf US dans Paramètres ou YAZZY_PROFILE_US_B64');
    if (status.companion.autostart) pass('auto-démarrage activé', 'YAZZY_AUTOSTART');
    else console.warn('! auto-démarrage désactivé (YAZZY_AUTOSTART=0) : le tunnel dépendra de l’application');
  }
} catch (cause) {
  fail('statut du compagnon', cause.message);
}

/* 4. Tunnel démarré */
if (status) {
  if (!status.wireproxy.running && !NO_START && status.profiles?.length && status.wireproxy.installed) {
    try {
      const response = await post('/start');
      const body = await response.json().catch(() => ({}));
      if (response.ok) pass('tunnel démarré par la vérification', body.message || '');
      else fail('tunnel démarré par la vérification', body.error || `HTTP ${response.status}`);
    } catch (cause) {
      fail('tunnel démarré par la vérification', cause.message);
    }
    status = await (await get('/status', auth())).json().catch(() => status);
  }
  if (status.wireproxy.running) pass('tunnel actif', `profil ${status.activeProfile?.name ?? '—'}`);
  else fail('tunnel actif', 'le tunnel doit rester actif en permanence (YAZZY_AUTOSTART + POST /start)');
}

/* 5. Pays de sortie */
if (status?.wireproxy.running) {
  try {
    const response = await get('/exit', auth());
    const exit = await response.json();
    if (exit.error) {
      fail('pays de sortie', exit.error);
    } else if (EXPECT_COUNTRY && exit.country !== EXPECT_COUNTRY) {
      fail('pays de sortie', `${exit.country || '—'} au lieu de ${EXPECT_COUNTRY} (${exit.ip || 'IP inconnue'})`);
    } else {
      pass('pays de sortie', `${exit.country} · ${exit.ip}${exit.city ? ` · ${exit.city}` : ''}`);
    }
  } catch (cause) {
    fail('pays de sortie', cause.message);
  }

  /* 6. Relais réel */
  if (PROBE_URL) {
    try {
      const response = await fetch(`${COMPANION}/proxy?url=${encodeURIComponent(PROBE_URL)}`, {
        headers: { ...auth(), accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT),
      });
      const text = await response.text();
      if (!response.ok) fail('relais de flux', `HTTP ${response.status} ${text.slice(0, 120)}`);
      else pass('relais de flux', `${PROBE_URL} → ${text.length} octets via ${response.headers.get('x-yazzy-tunnel') || 'tunnel'}`);
    } catch (cause) {
      fail('relais de flux', cause.message);
    }
  }
}

console.log('');
if (failed === 0) {
  console.log(`Déploiement vérifié : ${results.length} contrôles réussis.`);
  process.exit(0);
}
console.error(`Déploiement incomplet : ${failed} contrôle(s) en échec sur ${results.length}.`);
process.exit(1);
