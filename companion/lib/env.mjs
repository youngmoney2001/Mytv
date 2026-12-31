/**
 * Chargement minimal d'un fichier `.env` pour le compagnon.
 *
 * Le compagnon est déployé en conteneur sur Render : il n'a pas de « tableau de
 * bord » pour lire un `.env` local. Le fichier `.env` versionné est donc copié
 * dans l'image (companion/Dockerfile) et lu ici au démarrage.
 *
 * Règles :
 *   - une variable déjà définie et **non vide** dans l'environnement est
 *     prioritaire (le tableau de bord Render reste maître) ;
 *   - une variable vide est considérée comme absente et remplacée par le fichier ;
 *   - les lignes `#` et les valeurs entre guillemets sont gérées, un `#` interne
 *     (sans espace devant) est conservé.
 */
import { readFileSync } from 'node:fs';

export function parseEnv(source) {
  const result = {};
  for (const rawLine of String(source).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    value = value.replace(/\s+#.*$/, '');
    result[match[1]] = value;
  }
  return result;
}

/**
 * Applique le fichier à `target` (par défaut `process.env`).
 * @returns {{ file: string|null, applied: string[], kept: string[] }}
 */
export function loadDotEnv({ file, target = process.env, silent = false } = {}) {
  const report = { file: null, applied: [], kept: [] };
  if (!file) return report;
  let source;
  try {
    source = readFileSync(file, 'utf8');
  } catch {
    return report;
  }
  report.file = file;
  for (const [key, value] of Object.entries(parseEnv(source))) {
    if (value === '') continue;
    if (target[key] === undefined || target[key] === '') {
      target[key] = value;
      report.applied.push(key);
    } else {
      report.kept.push(key);
    }
  }
  if (!silent && report.applied.length) {
    console.log(`Variables chargées depuis ${file} : ${report.applied.join(', ')}`);
  }
  return report;
}
