#!/usr/bin/env node
/**
 * Sondage réel du catalogue films/séries : Fluxora (lecture gratuite) et TMDB
 * (métadonnées, saisons, épisodes). À lancer depuis une machine qui a le réseau.
 *
 *   npm run media:check                          # 12 films + 12 séries + animés
 *   npm run media:check -- --limit 40 --tv
 *   npm run media:check -- --tmdb-token "$VITE_TMDB_TOKEN" --expect-complete
 *
 * Verdicts par titre :
 *   lisible VF / VO      → disponibilité confirmée et iframe accessible
 *   indisponible         → Fluxora répond available=false (le lecteur le bloque)
 *   iframe inaccessible  → l'URL /embed/zenix ne répond pas correctement
 *   vérification partielle → l'API n'a pas conclu (202/pending) : nouvel essai conseillé
 *
 * Options : --limit N (défaut 12) --concurrency N (4) --timeout ms (20000)
 *           --movie --tv --anime (défaut : les trois) --json --strict
 *           --tmdb-token JETON (défaut VITE_TMDB_TOKEN) --expect-complete
 *           --fluxora-base URL --tmdb-base URL (tests hors réseau)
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

const FLUXORA = (option('fluxora-base', 'https://fluxora.sbs')).replace(/\/+$/, '');
const TMDB = (option('tmdb-base', 'https://api.themoviedb.org/3')).replace(/\/+$/, '');
const LIMIT = Math.max(1, Number(option('limit', 12)) || 12);
const CONCURRENCY = Math.max(1, Math.min(16, Number(option('concurrency', 4)) || 4));
const TIMEOUT = Math.max(2000, Number(option('timeout', 20000)) || 20000);
const TMDB_TOKEN = option('tmdb-token', process.env.VITE_TMDB_TOKEN || process.env.TMDB_TOKEN || '').trim();
const JSON_OUT = flag('json');
const STRICT = flag('strict');
const EXPECT_COMPLETE = flag('expect-complete');

const types = [];
if (flag('movie') || !(flag('movie') || flag('tv') || flag('anime'))) types.push('movie');
if (flag('tv') || !(flag('movie') || flag('tv') || flag('anime'))) types.push('tv');
if (flag('anime') || !(flag('movie') || flag('tv') || flag('anime'))) types.push('anime');

const C = {
  reset: '\u001b[0m', bold: '\u001b[1m', dim: '\u001b[2m',
  green: '\u001b[32m', red: '\u001b[31m', yellow: '\u001b[33m', cyan: '\u001b[36m',
};

async function get(url, headers = {}, allow202 = false) {
  const response = await fetch(url, {
    headers: { accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (response.status === 202 && allow202) return { status: 202, data: await response.json().catch(() => null) };
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`HTTP ${response.status}${body ? ` · ${body.slice(0, 90)}` : ''}`);
  }
  return { status: response.status, data: await response.json().catch(() => null) };
}

async function pool(items, worker) {
  const queue = [...items];
  const results = [];
  const runners = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    for (;;) {
      const item = queue.shift();
      if (!item) return;
      results.push(await worker(item));
    }
  });
  await Promise.all(runners);
  return results;
}

function embedUrl(item, lang = 'vf') {
  const params = new URLSearchParams({ tmdb: String(item.tmdb), type: item.type, lang });
  if (item.type === 'tv') {
    params.set('season', String(Math.max(1, Number(item.season) || 1)));
    params.set('episode', String(Math.max(1, Number(item.episode) || 1)));
  }
  return `${FLUXORA}/embed/zenix?${params.toString()}`;
}

async function availability(item, lang) {
  const params = new URLSearchParams({ tmdb: String(item.tmdb), type: item.type });
  if (item.type === 'tv') {
    params.set('season', String(Math.max(1, Number(item.season) || 1)));
    params.set('episode', String(Math.max(1, Number(item.episode) || 1)));
  }
  const url = `${FLUXORA}/api/embed-player/availability?${params.toString()}`;
  const first = await get(url, {}, true);
  if (first.status !== 202) return { ...first.data, lang };
  // La documentation demande un nouvel essai après 5 s.
  await new Promise((resolve) => setTimeout(resolve, 5000));
  const retry = await get(url, {}, true);
  return { ...retry.data, lang, retried: true, pending: retry.status === 202 ? true : retry.data?.pending };
}

async function checkItem(item) {
  const record = {
    id: item.tmdb,
    type: item.type,
    title: item.title,
    season: item.season ?? null,
    episode: item.episode ?? null,
    url: embedUrl(item),
    iframe: 'non testée',
    vf: 'inconnu',
    vo: 'inconnu',
    verdict: 'vérification partielle',
    error: '',
  };
  try {
    const response = await fetch(record.url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT) });
    record.iframe = response.ok ? `HTTP ${response.status}` : `HTTP ${response.status}`;
    const html = await response.text().catch(() => '');
    if (!response.ok) record.error = `iframe HTTP ${response.status}`;
    else if (!/<(html|body|div|iframe)/i.test(html)) record.error = 'iframe sans HTML exploitable';
  } catch (cause) {
    record.iframe = `échec (${cause.name === 'TimeoutError' ? 'délai dépassé' : cause.message})`;
    record.error = record.iframe;
  }

  try {
    const vf = await availability(item, 'vf');
    record.vf = vf.available === false || vf.should_embed === false || vf.vf === false
      ? 'indisponible'
      : vf.vf === true ? 'lisible' : 'inconnu';
    record.vo = vf.vo === true ? 'lisible' : vf.vo === false ? 'indisponible' : 'inconnu';
    if (vf.pending) record.error = record.error || 'API en cours (202) : refaire le test plus tard';
  } catch (cause) {
    record.error = record.error || `disponibilité : ${cause.message}`;
  }

  if (record.iframe.startsWith('échec') || record.iframe.startsWith('HTTP 4') || record.iframe.startsWith('HTTP 5')) {
    record.verdict = 'iframe inaccessible';
  } else if (record.vf === 'lisible' || record.vo === 'lisible') {
    record.verdict = record.vf === 'lisible' ? 'lisible VF' : 'lisible VO';
  } else if (record.vf === 'indisponible' && record.vo !== 'lisible') {
    record.verdict = 'indisponible';
  }
  return record;
}

/* ------------------------------------------------------------------ Fluxora */
async function checkFluxora() {
  const report = { releases: [], checks: [], summary: {} };
  for (const type of types) {
    const url = `${FLUXORA}/api/releases?type=${type}&limit=${Math.min(100, LIMIT)}`;
    try {
      const { data } = await get(url);
      const items = (data?.items ?? []).filter((item) => Number(item.tmdb) > 0 && item.title);
      const normalized = [];
      const seen = new Set();
      for (const item of items) {
        const mediaType = item.type === 'movie' || item.type === 'tv' ? item.type : type === 'movie' ? 'movie' : 'tv';
        const key = mediaType === 'tv'
          ? `${item.tmdb}:${item.season ?? 1}:${item.episode ?? 1}`
          : String(item.tmdb);
        if (seen.has(key)) continue;
        seen.add(key);
        normalized.push({
          tmdb: Number(item.tmdb),
          type: mediaType,
          title: String(item.title),
          season: mediaType === 'tv' ? Math.max(1, Number(item.season) || 1) : null,
          episode: mediaType === 'tv' ? Math.max(1, Number(item.episode) || 1) : null,
          poster: item.poster ?? null,
          overview: typeof item.overview === 'string' ? item.overview.length : 0,
        });
      }
      report.releases.push({ type, fetched: items.length, unique: normalized.length });
      if (!JSON_OUT) console.log(`${C.cyan}${type}${C.reset} : ${items.length} entrées, ${normalized.length} titres uniques`);
      const checks = await pool(normalized.slice(0, LIMIT), checkItem);
      report.checks.push(...checks);
    } catch (cause) {
      if (!JSON_OUT) console.error(`${C.red}${type}${C.reset} : ${cause.message}`);
      report.releases.push({ type, error: cause.message });
    }
  }
  return report;
}

/* ------------------------------------------------------------------ TMDB */
async function checkTmdb() {
  if (!TMDB_TOKEN) {
    return { skipped: 'VITE_TMDB_TOKEN absent : complétude TMDB non vérifiée.' };
  }
  const report = { token: 'accepté', titles: [], problems: [] };
  try {
    await get(`${TMDB}/configuration`, { authorization: `Bearer ${TMDB_TOKEN}` });
  } catch (cause) {
    return { token: `refusé (${cause.message})`, titles: [], problems: ['Jeton TMDB refusé ou réseau bloqué.'] };
  }
  if (!JSON_OUT) console.log(`${C.cyan}TMDB${C.reset} : jeton accepté`);

  const sample = [];
  for (const path of ['/trending/all/week']) {
    try {
      const { data } = await get(`${TMDB}${path}`, { authorization: `Bearer ${TMDB_TOKEN}` });
      const items = (data?.results ?? []).filter((item) => item.media_type === 'movie' || item.media_type === 'tv');
      sample.push(...items);
    } catch (cause) {
      report.problems.push(`liste ${path} : ${cause.message}`);
    }
  }
  const targets = sample.slice(0, LIMIT);

  for (const item of targets) {
    const type = item.media_type;
    const id = item.id;
    const entry = { id, type, title: item.title || item.name, seasons: null, episodes: null, problems: [] };
    try {
      const { data } = await get(`${TMDB}/${type}/${id}?language=fr-FR`, { authorization: `Bearer ${TMDB_TOKEN}` });
      if (!data?.id) entry.problems.push('fiche vide');
      if (!data?.overview) entry.problems.push('résumé absent');
      if (!data?.poster_path) entry.problems.push('affiche absente');
      if (type === 'tv') {
        const seasons = (data.seasons ?? []).filter((season) => season.season_number > 0 && season.episode_count > 0);
        entry.seasons = seasons.length;
        entry.episodes = data.number_of_episodes ?? null;
        const declared = seasons.reduce((total, season) => total + season.episode_count, 0);
        if (data.number_of_episodes && Math.abs(declared - data.number_of_episodes) > 0) {
          entry.problems.push(`somme des saisons ${declared} ≠ ${data.number_of_episodes} épisodes annoncés`);
        }
        const first = seasons[0];
        if (first) {
          try {
            const seasonData = await get(`${TMDB}/tv/${id}/season/${first.season_number}?language=fr-FR`, { authorization: `Bearer ${TMDB_TOKEN}` });
            const count = seasonData.data?.episodes?.length ?? 0;
            entry.problems.push(...(count === first.episode_count ? [] : [`saison ${first.season_number} : ${count} épisodes reçus / ${first.episode_count} annoncés`]));
          } catch (cause) {
            entry.problems.push(`saison ${first.season_number} illisible : ${cause.message}`);
          }
        }
        if (!seasons.length) entry.problems.push('aucune saison exploitable');
      }
    } catch (cause) {
      entry.problems.push(`fiche illisible : ${cause.message}`);
    }
    report.titles.push(entry);
    report.problems.push(...entry.problems.map((problem) => `${entry.title} (${type} ${id}) : ${problem}`));
  }
  if (!JSON_OUT) {
    const complete = report.titles.filter((entry) => entry.problems.length === 0).length;
    console.log(`${C.cyan}TMDB${C.reset} : ${complete}/${report.titles.length} fiches complètes (résumé, affiche, saisons, épisodes)`);
  }
  return report;
}

/* ------------------------------------------------------------------ résumé */
function summarize(fluxora) {
  const counts = fluxora.checks.reduce((acc, entry) => {
    acc[entry.verdict] = (acc[entry.verdict] ?? 0) + 1;
    return acc;
  }, {});
  return {
    checked: fluxora.checks.length,
    playable: (counts['lisible VF'] ?? 0) + (counts['lisible VO'] ?? 0),
    unavailable: counts.indisponible ?? 0,
    iframeErrors: counts['iframe inaccessible'] ?? 0,
    partial: counts['vérification partielle'] ?? 0,
    counts,
  };
}

function printReport(fluxora, tmdb) {
  const summary = summarize(fluxora);
  console.log(`\n${C.bold}Catalogue Fluxora${C.reset}`);
  for (const entry of fluxora.checks) {
    const color = entry.verdict.startsWith('lisible') ? C.green
      : entry.verdict === 'indisponible' ? C.yellow
        : C.red;
    const episode = entry.type === 'tv' ? ` S${entry.season}É${entry.episode}` : '';
    console.log(`  ${color}${entry.verdict.padEnd(22)}${C.reset} ${String(entry.title).slice(0, 42)}${episode} ${C.dim}· VF ${entry.vf} · VO ${entry.vo} · iframe ${entry.iframe}${C.reset}`);
  }
  console.log(`\n  ${summary.playable}/${summary.checked} lisibles · ${summary.unavailable} indisponibles · ${summary.iframeErrors} iframes en échec · ${summary.partial} non concluants`);

  if (tmdb) {
    console.log(`\n${C.bold}Catalogue TMDB${C.reset}`);
    if (tmdb.skipped) console.log(`  ${C.yellow}${tmdb.skipped}${C.reset}`);
    else {
      console.log(`  jeton : ${tmdb.token}`);
      for (const title of tmdb.titles) {
        const status = title.problems.length ? `${C.yellow}incomplet${C.reset}` : `${C.green}complet${C.reset}`;
        const extra = title.type === 'tv' ? ` · ${title.seasons ?? '?'} saisons / ${title.episodes ?? '?'} épisodes` : '';
        console.log(`  ${status} ${String(title.title).slice(0, 42)} (${title.type} ${title.id})${extra}`);
        for (const problem of title.problems) console.log(`      ${C.red}✗ ${problem}${C.reset}`);
      }
      if (tmdb.problems.length === 0) console.log(`  ${C.green}Aucun manque détecté sur l’échantillon.${C.reset}`);
    }
  }
}

const fluxoraReport = await checkFluxora();
const tmdbReport = await checkTmdb();
const summary = summarize(fluxoraReport);

if (JSON_OUT) {
  console.log(JSON.stringify({ fluxora: { ...fluxoraReport, summary }, tmdb: tmdbReport }, null, 2));
} else {
  printReport(fluxoraReport, tmdbReport);
  console.log('\nRappel : une entrée de catalogue n’est pas une preuve de lecture. Relance après 5 s si des lignes restent « vérification partielle ».');
}

const failures = [];
if (!fluxoraReport.checks.length) failures.push('aucun titre Fluxora n’a pu être vérifié');
if (summary.iframeErrors > 0) failures.push(`${summary.iframeErrors} iframe(s) inaccessible(s)`);
if (STRICT && summary.playable === 0 && summary.checked > 0) failures.push('aucun titre lisible détecté');
if (EXPECT_COMPLETE && tmdbReport.problems?.length) failures.push(`${tmdbReport.problems.length} manque(s) côté TMDB`);

if (failures.length) {
  console.error(`\n${C.red}Échec : ${failures.join(' · ')}${C.reset}`);
  process.exit(1);
}
console.log(`\n${C.green}Sondage terminé.${C.reset}`);
