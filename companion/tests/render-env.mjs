#!/usr/bin/env node
/**
 * Tests de `scripts/render-env.mjs` contre un faux serveur Render local :
 * lecture de `.env`, répartition site/compagnon, écriture réelle des variables,
 * déclenchement du déploiement, masquage des secrets et validation des valeurs.
 *
 *   node companion/tests/render-env.mjs
 */

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

const run = promisify(execFile);
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'scripts/render-env.mjs');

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

const SERVICES = [
  { service: { id: 'srv-site', name: 'yazzy-tv', type: 'static_site' } },
  { service: { id: 'srv-comp', name: 'yazzy-tv-companion', type: 'web_service' } },
];

const TOKEN = 'jeton-companion-0123456789abcdef';
const state = { writes: [], deploys: [], existing: new Map([['srv-site', new Map([['VITE_COMPANION_URL', 'https://ancien.example/companion']])]]) };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const send = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };
  if (url.pathname === '/services' && req.method === 'GET') return send(200, SERVICES);
  const envMatch = /^\/services\/([^/]+)\/env-vars$/.exec(url.pathname);
  if (envMatch && req.method === 'GET') {
    const map = state.existing.get(envMatch[1]) ?? new Map();
    return send(200, [...map.entries()].map(([key, value]) => ({ envVar: { key, value } })));
  }
  if (envMatch && req.method === 'PUT') {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const vars = JSON.parse(raw);
      state.writes.push({ serviceId: envMatch[1], vars });
      // Le vrai Render persiste : on simule la relecture pour tester l'idempotence.
      const map = state.existing.get(envMatch[1]) ?? new Map();
      for (const entry of vars) map.set(entry.key, entry.value);
      state.existing.set(envMatch[1], map);
      send(200, vars.map((entry) => ({ envVar: entry })));
    });
    return undefined;
  }
  const deployMatch = /^\/services\/([^/]+)\/deploys$/.exec(url.pathname);
  if (deployMatch && req.method === 'POST') {
    state.deploys.push(deployMatch[1]);
    return send(201, { id: 'dep-123' });
  }
  return send(404, { message: `route inconnue ${req.method} ${url.pathname}` });
});

const port = await freePort();
await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${port}`;

const tmp = await mkdtemp(path.join(os.tmpdir(), 'yazzy-env-'));
const envFile = path.join(tmp, '.env');
await writeFile(envFile, [
  '# commentaire ignoré',
  'VITE_TMDB_TOKEN=eyJhbGciOiJIUzI1NiJ9.jeton-de-test-tmdb',
  'VITE_COMPANION_URL="https://yazzy-tv-companion.onrender.com/companion"',
  `YAZZY_COMPANION_TOKEN=${TOKEN}`,
  `VITE_COMPANION_TOKEN=${TOKEN}`,
  'YAZZY_COMPANION_ALLOWED_ORIGINS=https://yazzy-tv.onrender.com # origine du site',
  'YAZZY_PROFILE_US_B64=W0ludGVyZmFjZV0KUHJpdmF0ZUtleSA9IGFiYwoKW1BlZXJdClB1YmxpY0tleSA9IGNkZQo=',
  'AUTRE_VARIABLE=ignoree',
  '',
].join('\n'));

const call = (extra = []) => run(process.execPath, [SCRIPT, '--from', envFile, '--base-url', baseUrl, '--api-key', 'cle-de-test', ...extra], {
  cwd: ROOT,
  env: { ...process.env, RENDER_API_KEY: '' },
});

let checks = 0;
const ok = (message) => { checks += 1; console.log(`✓ ${message}`); };

try {
  /* 1. parseEnv directement */
  const module = await import(pathToFileURL(SCRIPT).href);
  const parsed = module.parseEnv([
    '# commentaire',
    'A=1',
    'export B="deux mots"',
    "C='simple'",
    'D=valeur#interne',
    'E=valeur # commentaire de fin',
  ].join('\n'));
  assert.deepEqual(parsed, { A: '1', B: 'deux mots', C: 'simple', D: 'valeur#interne', E: 'valeur' });
  ok('lecture .env : commentaires, guillemets, export et « # » interne préservés');

  assert.equal(module.bucketOf('VITE_TMDB_TOKEN'), 'site');
  assert.equal(module.bucketOf('YAZZY_COMPANION_TOKEN'), 'companion');
  assert.equal(module.bucketOf('PATH'), 'ignore');
  assert.equal(module.mask('abcdefghijklmnop'), 'abcd…op (16 car.)');
  assert.equal(module.mask(''), '(vide)');
  ok('répartition site/compagnon et masquage des valeurs');

  /* 2. simulation par défaut */
  const dry = await call();
  assert.equal(state.writes.length, 0, 'aucune écriture en simulation');
  assert.match(dry.stdout, /simulation/);
  assert.match(dry.stdout, /VITE_TMDB_TOKEN/);
  assert.match(dry.stdout, /YAZZY_PROFILE_US_B64/);
  assert.ok(!dry.stdout.includes(TOKEN), 'le jeton complet ne doit jamais être affiché');
  assert.ok(!dry.stdout.includes('jeton-de-test-tmdb'), 'le jeton TMDB complet ne doit jamais être affiché');
  ok('simulation : aucun appel d’écriture, secrets masqués dans la sortie');

  /* 3. écriture réelle */
  const applied = await call(['--apply']);
  assert.equal(state.writes.length, 2, 'un PUT par service');
  const siteWrite = state.writes.find((entry) => entry.serviceId === 'srv-site');
  const companionWrite = state.writes.find((entry) => entry.serviceId === 'srv-comp');
  assert.ok(siteWrite && companionWrite);
  assert.deepEqual(siteWrite.vars.map((entry) => entry.key).sort(), ['VITE_COMPANION_TOKEN', 'VITE_COMPANION_URL', 'VITE_TMDB_TOKEN']);
  assert.deepEqual(companionWrite.vars.map((entry) => entry.key).sort(), ['YAZZY_COMPANION_ALLOWED_ORIGINS', 'YAZZY_COMPANION_TOKEN', 'YAZZY_PROFILE_US_B64']);
  assert.equal(companionWrite.vars.find((entry) => entry.key === 'YAZZY_COMPANION_TOKEN').value, TOKEN);
  assert.equal(
    siteWrite.vars.find((entry) => entry.key === 'VITE_COMPANION_URL').value,
    'https://yazzy-tv-companion.onrender.com/companion',
    'les guillemets du .env sont retirés',
  );
  assert.ok(companionWrite.vars.every((entry) => !entry.key.startsWith('VITE_')));
  assert.ok(!JSON.stringify(state.writes).includes('AUTRE_VARIABLE'), 'les variables étrangères ne sont pas poussées');
  ok('écriture réelle : VITE_* sur le site, YAZZY_* sur le compagnon, valeurs exactes');

  /* 4. déploiement déclenché seulement après un changement */
  state.writes.length = 0;
  state.deploys.length = 0;
  await call(['--apply', '--deploy']);
  assert.equal(state.writes.length, 0, 'les valeurs sont déjà identiques côté serveur');
  assert.equal(state.deploys.length, 0, 'aucun déploiement inutile');
  ok('idempotence : second passage sans écriture ni déploiement');

  state.existing.delete('srv-comp');
  state.writes.length = 0;
  state.deploys.length = 0;
  const redeploy = await call(['--apply', '--deploy']);
  assert.equal(state.writes.length, 1, 'seul le compagnon a perdu ses valeurs dans le faux serveur');
  assert.deepEqual(state.deploys, ['srv-comp'], 'un déploiement pour le seul service modifié');
  assert.match(redeploy.stdout, /Déploiement relancé/);
  ok('--deploy : un déploiement par service modifié (les VITE_* sont figées au build)');

  /* 5. valeurs incohérentes détectées */
  const badFile = path.join(tmp, 'bad.env');
  await writeFile(badFile, [
    'VITE_TMDB_TOKEN=court',
    'YAZZY_COMPANION_TOKEN=abc',
    'VITE_COMPANION_TOKEN=autre-jeton',
    'VITE_COMPANION_URL=yazzy-tv-companion.onrender.com',
    'YAZZY_PROFILE_US_B64=cGFzLXVuLXByb2ZpbA==',
    '',
  ].join('\n'));
  const bad = await run(process.execPath, [SCRIPT, '--from', badFile, '--base-url', baseUrl, '--api-key', 'cle-de-test'], { cwd: ROOT });
  const badOutput = `${bad.stdout}${bad.stderr}`;
  assert.match(badOutput, /VITE_TMDB_TOKEN semble trop court/);
  assert.match(badOutput, /identique à YAZZY_COMPANION_TOKEN/);
  assert.match(badOutput, /URL absolue/);
  assert.match(badOutput, /ne ressemble pas à un \.conf WireGuard/);
  ok('validation : jeton TMDB court, jetons divergents, URL relative et profil invalide signalés');

  /* 6. service absent */
  const missing = await run(process.execPath, [SCRIPT, '--from', envFile, '--base-url', baseUrl, '--api-key', 'cle-de-test', '--site', 'service-inconnu'], { cwd: ROOT })
    .then((result) => ({ ...result, code: 0 }))
    .catch((error) => ({ stdout: error.stdout || '', stderr: error.stderr || '', code: error.code }));
  assert.equal(missing.code, 1, 'un service introuvable doit faire échouer la commande');
  assert.match(`${missing.stdout}${missing.stderr}`, /introuvable/);
  ok('service introuvable : code de sortie 1 et message explicite');

  /* 7. chargement du .env par le compagnon (image Docker) */
  const { loadDotEnv, parseEnv: parseCompanionEnv } = await import(pathToFileURL(path.join(ROOT, 'companion/lib/env.mjs')).href);
  const envFixture = path.join(tmp, 'companion.env');
  await writeFile(envFixture, [
    'YAZZY_COMPANION_TOKEN=jeton-du-fichier-0123456789',
    'YAZZY_AUTOSTART=1',
    'YAZZY_PROFILE_US_B64=',
    '',
  ].join('\n'));
  const target = { YAZZY_AUTOSTART: '0', YAZZY_PROFILE_US_B64: '' };
  const loaded = loadDotEnv({ file: envFixture, target, silent: true });
  assert.deepEqual(loaded.applied, ['YAZZY_COMPANION_TOKEN'], 'seules les valeurs absentes ou vides sont reprises');
  assert.deepEqual(loaded.kept, ['YAZZY_AUTOSTART'], 'une variable Render non vide reste prioritaire');
  assert.equal(target.YAZZY_COMPANION_TOKEN, 'jeton-du-fichier-0123456789');
  assert.equal(target.YAZZY_AUTOSTART, '0');
  assert.equal('YAZZY_PROFILE_US_B64' in target && target.YAZZY_PROFILE_US_B64, '', 'une valeur vide du fichier ne remplace rien');
  assert.deepEqual(parseCompanionEnv('# c\nA = "x y"\nB=v#2'), { A: 'x y', B: 'v#2' });
  const absent = loadDotEnv({ file: path.join(tmp, 'inexistant.env'), target, silent: true });
  assert.equal(absent.file, null, 'un .env absent ne casse pas le démarrage du compagnon');
  ok('le compagnon charge .env au démarrage : Render prioritaire, fichier en secours');

  /* 8. YAZZY_ENV_FILE=none rend le compagnon hermétique au .env du dépôt */
  const port = await freePort();
  const sandbox = path.join(tmp, 'home-hermetique');
  const child = spawn(process.execPath, [path.join(ROOT, 'companion/server.mjs')], {
    cwd: ROOT,
    env: {
      ...process.env,
      YAZZY_ENV_FILE: 'none',
      YAZZY_COMPANION_PORT: String(port),
      YAZZY_COMPANION_HOME: sandbox,
      YAZZY_COMPANION_TOKEN: '',
      YAZZY_AUTOSTART: '0',
      YAZZY_WIREPROXY_BIN: path.join(ROOT, 'companion/bin/wireproxy-demo.mjs'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  try {
    const deadline = Date.now() + 8000;
    while (!/Compagnon Yazzy TV/.test(output) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => { child.once('exit', resolve); setTimeout(resolve, 2000); });
  }
  assert.match(output, /Compagnon Yazzy TV/, 'le serveur démarre même sans .env');
  assert.doesNotMatch(output, /Variables chargées depuis/, 'YAZZY_ENV_FILE=none n’ouvre aucun fichier');
  assert.doesNotMatch(output, /Jeton du compagnon : activé/, 'aucun jeton hérité du .env du dépôt');
  ok('YAZZY_ENV_FILE=none : le compagnon ignore le .env du dépôt (tests hermétiques)');

  console.log(`\n${checks} vérifications de l’injection des variables Render réussies.`);
} finally {
  server.close();
  await rm(tmp, { recursive: true, force: true });
}
process.exit(0);
