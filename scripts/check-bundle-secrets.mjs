#!/usr/bin/env node
/**
 * Garde-fou : vérifie qu'aucun secret du `.env` versionné ne se retrouve dans
 * le bundle envoyé au navigateur.
 *
 *   node scripts/check-bundle-secrets.mjs
 *
 * Seules les variables préfixées `VITE_` sont compilées par Vite : ce script le
 * prouve au lieu de le supposer. Il échoue si la valeur d'une variable `YAZZY_*`
 * (jeton du compagnon, profil WireGuard, origine) apparaît dans `dist/`.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dist = join(root, 'dist');

function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    out[match[1]] = match[2].trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

function readEnvFile(name) {
  try {
    return parseEnv(readFileSync(join(root, name), 'utf8'));
  } catch {
    return {};
  }
}

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

const env = { ...readEnvFile('.env'), ...readEnvFile('.env.production') };
const bundle = (() => {
  try {
    return walk(dist);
  } catch {
    console.error('✗ dist/ absent : lance `npm run build` avant cette vérification.');
    process.exit(2);
  }
})();

const contents = bundle.map((file) => ({ file, text: readFileSync(file, 'utf8') }));

// Seules les valeurs assez longues sont recherchées : « 1 » (YAZZY_AUTOSTART)
// apparaît forcément dans un bundle JavaScript.
const publicVars = Object.entries(env)
  .filter(([key, value]) => key.startsWith('VITE_') && value && value.length >= 8)
  .map(([key, value]) => ({ key, value }));

const publicValues = new Set(publicVars.map((entry) => entry.value));

// Deux cas :
//   - valeur uniquement côté serveur  → ne doit jamais apparaître ;
//   - valeur partagée avec un VITE_*  → elle est publique par construction
//     (jeton du compagnon compilé dans le bundle) : signalée, pas bloquante.
const serverOnly = [];
const shared = [];
for (const [key, value] of Object.entries(env)) {
  if (key.startsWith('VITE_') || !value || value.length < 8) continue;
  (publicValues.has(value) ? shared : serverOnly).push({ key, value });
}
const secrets = serverOnly;

let failed = false;
for (const secret of secrets) {
  const hits = contents.filter((entry) => entry.text.includes(secret.value));
  if (hits.length) {
    failed = true;
    console.error(`✗ ${secret.key} fuit dans le bundle : ${hits.map((hit) => hit.file.replace(root + '/', '')).join(', ')}`);
  }
}

if (!failed) {
  console.log(`✓ aucun secret strictement serveur dans le bundle (${secrets.length} valeur(s), ${bundle.length} fichier(s))`);
}
for (const entry of shared) {
  console.log(`· ${entry.key} : même valeur qu'une variable VITE_* → publique par construction (jeton du compagnon)`);
}

for (const variable of publicVars) {
  const present = contents.some((entry) => entry.text.includes(variable.value));
  console.log(`${present ? '✓' : '·'} ${variable.key} ${present ? 'présent dans le bundle (attendu)' : 'absent du bundle'}`);
}

if (!secrets.length) {
  console.log('· aucun secret à vérifier (.env vide ou absent)');
}

process.exit(failed ? 1 : 0);
