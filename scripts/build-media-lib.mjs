#!/usr/bin/env node
/**
 * Compile les modules du navigateur (Fluxora, TMDB) en ESM lisible par Node,
 * pour pouvoir tester la logique réelle — pas une copie — avec `fetch` simulé.
 *
 *   node scripts/build-media-lib.mjs
 *
 * Deux variantes sont produites :
 *   .tmp/media-lib/token/entry.js    avec un jeton TMDB de test
 *   .tmp/media-lib/notoken/entry.js  sans jeton (dégradation attendue)
 */
import { build } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const entryDir = resolve(root, '.tmp/media-entry');
const outRoot = resolve(root, '.tmp/media-lib');

mkdirSync(entryDir, { recursive: true });

const entryFile = resolve(entryDir, 'entry.js');
writeFileSync(entryFile, [
  "export * from '../../src/lib/fluxora.ts';",
  "export * from '../../src/lib/tmdb.ts';",
  '',
].join('\n'));

const variants = [
  { name: 'token', token: 'jeton-tmdb-de-test-0123456789' },
  { name: 'notoken', token: '' },
];

for (const variant of variants) {
  process.env.VITE_TMDB_TOKEN = variant.token;
  await build({
    root,
    logLevel: 'warn',
    define: {
      // Le délai d'attente après un 202 devient instantané dans les tests.
      'import.meta.env.VITE_FLUXORA_RETRY_MS': JSON.stringify(process.env.MEDIA_RETRY_MS || '20'),
      // Le jeton est figé ici : sans cela, un `.env` réel (celui du dépôt) ferait
      // échouer la variante « sans jeton » et rendrait les tests dépendants du
      // contenu du fichier de configuration de production.
      'import.meta.env.VITE_TMDB_TOKEN': JSON.stringify(variant.token),
    },
    build: {
      ssr: entryFile,
      outDir: resolve(outRoot, variant.name),
      emptyOutDir: true,
      minify: false,
      copyPublicDir: false,
      rollupOptions: { external: ['clsx', 'tailwind-merge'] },
    },
  });
  console.log(`✓ .tmp/media-lib/${variant.name}/entry.js`);
}
