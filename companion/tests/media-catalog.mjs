#!/usr/bin/env node
/**
 * Tests du catalogue films/séries : mapping Fluxora, disponibilité VF/VO,
 * pagination TMDB, saisons et épisodes complets.
 *
 * Les modules réels du navigateur (`src/lib/fluxora.ts`, `src/lib/tmdb.ts`)
 * sont compilés par `scripts/build-media-lib.mjs`, puis exécutés ici avec un
 * `fetch` simulé : aucune requête réseau, donc valable dans le build Render.
 *
 *   node scripts/build-media-lib.mjs && node companion/tests/media-catalog.mjs
 */

import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const load = (variant) => import(pathToFileURL(path.join(ROOT, '.tmp/media-lib', variant, 'entry.js')).href);

let checks = 0;
const ok = (message) => { checks += 1; console.log(`✓ ${message}`); };

/* ------------------------------------------------------------------ fetch simulé */
const requests = [];
let routes = [];

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function route(matcher, handler) {
  routes.push({ matcher, handler });
}

globalThis.fetch = async (input, init = {}) => {
  const url = input instanceof URL
    ? input
    : new URL(typeof input === 'string' ? input : input.url);
  requests.push({ url: url.toString(), headers: init.headers || {} });
  for (const entry of routes) {
    if (entry.matcher(url)) return entry.handler(url, init);
  }
  throw new Error(`Requête inattendue : ${url}`);
};

const resetRoutes = () => { routes = []; requests.length = 0; };
const lastRequest = () => requests[requests.length - 1];

/* ------------------------------------------------------------------ données de test */
const fixtures = {
  releasesMovie: {
    ok: true,
    items: [
      { tmdb: 603, type: 'movie', title: 'Matrix', year: 1999, rating: 8.2, overview: 'Un hacker découvre la vérité.', poster: '/matrix.jpg', backdrop: '/matrix-b.jpg' },
      { tmdb: 603, type: 'movie', title: 'Matrix', year: 1999, rating: 8.2, poster: '/matrix.jpg' },
      { tmdb: 27205, type: 'movie', title: 'Inception', year: 2010, rating: 8.4, poster: 'https://cdn.exemple/inception.jpg' },
      { tmdb: null, type: 'movie', title: 'Entrée sans identifiant' },
      { tmdb: 999, type: 'movie', title: '' },
    ],
  },
  releasesTv: {
    ok: true,
    items: [
      { tmdb: 1396, type: 'tv', title: 'Breaking Bad', season: 2, episode: 1, episode_title: 'Seven Thirty-Seven', release_date: '2009-03-08', poster: '/bb.jpg' },
      { tmdb: 1396, type: 'tv', title: 'Breaking Bad', season: 1, episode: 1, episode_title: 'Pilot', release_date: '2008-01-20' },
      { tmdb: 1396, type: 'tv', title: 'Breaking Bad', season: 2, episode: 1, episode_title: 'Seven Thirty-Seven (doublon)' },
      { tmdb: 1399, type: 'tv', title: 'Game of Thrones', season: 1, episode: 1 },
    ],
  },
  tmdbPopularPage2: {
    page: 2,
    total_pages: 500,
    total_results: 10000,
    results: [
      { id: 11, title: 'Star Wars', poster_path: '/sw.jpg', backdrop_path: '/sw-b.jpg', overview: 'Espace', release_date: '1977-05-25', vote_average: 8.2, genre_ids: [12] },
      { id: 12, title: 'Sans affiche', poster_path: null, release_date: '', vote_average: 0, genre_ids: [] },
    ],
  },
  tmdbTvDetail: {
    id: 1396,
    name: 'Breaking Bad',
    original_name: 'Breaking Bad',
    first_air_date: '2008-01-20',
    vote_average: 8.9,
    number_of_seasons: 5,
    number_of_episodes: 62,
    episode_run_time: [47],
    genres: [{ id: 18, name: 'Drame' }],
    seasons: [
      { season_number: 0, name: 'Spéciaux', episode_count: 3 },
      { season_number: 1, name: 'Saison 1', episode_count: 7, air_date: '2008-01-20', poster_path: '/s1.jpg' },
      { season_number: 2, name: 'Saison 2', episode_count: 13, air_date: '2009-03-08' },
      { season_number: 5, name: '', episode_count: 0 },
    ],
  },
  tmdbSeason2: {
    episodes: [
      { season_number: 2, episode_number: 1, name: 'Seven Thirty-Seven', overview: 'Tuco panique.', still_path: '/e1.jpg', air_date: '2009-03-08', runtime: 47, vote_average: 8.7 },
      { season_number: 2, episode_number: 2, name: 'Grilled', overview: '', still_path: null, runtime: null, vote_average: 0 },
    ],
  },
  tmdbGenresMovie: { genres: [{ id: 12, name: 'Aventure' }] },
  tmdbGenresTv: { genres: [{ id: 18, name: 'Drame' }] },
};

/* ------------------------------------------------------------------ 1. Fluxora */
async function testFluxora() {
  const fluxora = await load('token');
  resetRoutes();

  route((url) => url.pathname === '/api/releases' && url.searchParams.get('type') === 'movie',
    () => json(fixtures.releasesMovie));
  route((url) => url.pathname === '/api/releases' && url.searchParams.get('type') === 'tv',
    () => json(fixtures.releasesTv));

  const movies = await fluxora.fetchFluxoraReleases('movie', 30);
  assert.equal(movies.length, 2, 'deux films valides (doublon et entrées invalides écartés)');
  assert.deepEqual(movies.map((item) => item.id), [603, 27205]);
  assert.equal(movies[0].title, 'Matrix');
  assert.equal(movies[0].poster, 'https://image.tmdb.org/t/p/w500/matrix.jpg');
  assert.equal(movies[1].poster, 'https://cdn.exemple/inception.jpg', 'une URL absolue est conservée');
  assert.equal(movies[0].sourceName, 'Fluxora');
  assert.equal(movies[0].type, 'movie');
  assert.equal(movies[0].year, '1999');
  assert.equal(movies[0].rating, 8.2);
  assert.ok(movies[0].overview.length > 0, 'un résumé complet est repris');
  ok(`films Fluxora : ${movies.length} fiches complètes, doublons et entrées sans identifiant écartés`);

  // Un film ne doit jamais porter de saison/épisode, et son URL doit cibler TMDB.
  const movieUrl = new URL(fluxora.fluxoraEmbedUrl(movies[0].id, 'movie', 'vf'));
  assert.equal(movieUrl.pathname, '/embed/zenix');
  assert.equal(movieUrl.searchParams.get('tmdb'), '603');
  assert.equal(movieUrl.searchParams.get('type'), 'movie');
  assert.equal(movieUrl.searchParams.get('lang'), 'vf');
  assert.equal(movieUrl.searchParams.get('season'), null);
  assert.equal(movieUrl.searchParams.get('episode'), null);
  ok('URL de lecture film : /embed/zenix?tmdb=603&type=movie&lang=vf (sans saison)');

  const episodes = await fluxora.fetchFluxoraReleases('tv', 100);
  assert.equal(episodes.length, 3, 'trois épisodes distincts (doublon saison 2 épisode 1 fusionné)');
  const breakingBad = episodes.filter((item) => item.id === 1396);
  assert.deepEqual(breakingBad.map((item) => `${item.fluxoraSeason}:${item.fluxoraEpisode}`), ['2:1', '1:1']);
  assert.equal(breakingBad[0].type, 'tv');
  assert.match(breakingBad[0].title, /Seven Thirty-Seven/);
  assert.equal(breakingBad[0].originalTitle, 'Breaking Bad');
  ok('séries Fluxora : épisodes dédupliqués par (tmdb, saison, épisode) et titre enrichi');

  const tvUrl = new URL(fluxora.fluxoraEmbedUrl(1396, 'tv', 'vo', 2, 1));
  assert.equal(tvUrl.searchParams.get('season'), '2');
  assert.equal(tvUrl.searchParams.get('episode'), '1');
  assert.equal(tvUrl.searchParams.get('lang'), 'vo');
  assert.equal(tvUrl.searchParams.get('type'), 'tv');
  ok('URL de lecture série : saison et épisode toujours transmis au lecteur Fluxora');

  const announced = await fluxora.fetchFluxoraSeriesEpisodes(1396);
  assert.deepEqual(announced.map((entry) => `${entry.season}:${entry.episode}`), ['1:1', '2:1']);
  assert.equal(announced[1].title, 'Seven Thirty-Seven', 'le doublon le plus riche garde son titre');
  assert.deepEqual(await fluxora.fetchFluxoraSeriesEpisodes(1), [], 'une série absente ne renvoie rien');
  ok('épisodes annoncés par Fluxora filtrés par identifiant TMDB et triés');

  const channels = await (async () => {
    route((url) => url.pathname === '/api/tv/channels', () => json({
      success: true,
      data: [{ slug: 'tf1', name: 'TF1', active: true, country: 'FR', logo: '/tf1.png' }, { slug: 'off', name: 'Off', active: false }],
      pagination: { page: 1, total: 1, total_pages: 1 },
    }));
    return fluxora.fetchFluxoraTvChannels(1, 100);
  })();
  assert.equal(channels.channels.length, 1);
  assert.equal(channels.channels[0].embedUrl, 'https://fluxora.sbs/embed/tv/tf1');
  ok('catalogue TV Fluxora : chaîne inactive écartée, iframe construite');
}

/* ------------------------------------------------------------------ 2. disponibilité */
async function testAvailability() {
  const fluxora = await load('token');
  resetRoutes();
  fluxora.clearFluxoraAvailabilityCache();

  let availabilityCalls = 0;
  route((url) => url.pathname === '/api/embed-player/availability', (url) => {
    availabilityCalls += 1;
    const season = url.searchParams.get('season');
    if (availabilityCalls === 1) return json({ pending: true, available: null }, 202);
    if (season === '3') return json({ available: false, vf: false, vo: false });
    return json({ available: true, vf: true, vo: false, should_embed: true });
  });

  const started = Date.now();
  const result = await fluxora.fetchFluxoraAvailability(1396, 'tv', 1, 1);
  const elapsed = Date.now() - started;
  assert.equal(availabilityCalls, 2, 'un 202 déclenche exactement un nouvel essai');
  assert.equal(result.vf, true);
  assert.ok(elapsed < 2000, `le nouvel essai respecte le délai configuré (${elapsed} ms)`);
  ok(`202 → nouvel essai → disponibilité VF confirmée (${elapsed} ms, délai réduit pour le test)`);

  const again = await fluxora.fetchFluxoraAvailability(1396, 'tv', 1, 1);
  assert.equal(availabilityCalls, 2, 'le cache évite un second appel réseau');
  assert.equal(again.vf, true);
  ok('cache de disponibilité : un même épisode n’interroge l’API qu’une fois');

  const blocked = await fluxora.fetchFluxoraAvailability(1396, 'tv', 3, 1);
  assert.equal(blocked.available, false);
  assert.equal(blocked.vf, false);
  ok('épisode réellement indisponible : available=false (le lecteur le bloque)');

  resetRoutes();
  route((url) => url.pathname === '/api/embed-player/availability', () => {
    throw new TypeError('réseau coupé');
  });
  fluxora.clearFluxoraAvailabilityCache();
  await assert.rejects(() => fluxora.fetchFluxoraAvailability(1396, 'tv', 4, 1), /réseau coupé/);
  ok('panne de l’API : l’erreur est propagée, la fiche n’est pas déclarée illisible');
}

/* ------------------------------------------------------------------ 3. TMDB */
async function testTmdb() {
  const tmdb = await load('token');
  resetRoutes();
  route((url) => url.pathname === '/3/genre/movie/list', () => json(fixtures.tmdbGenresMovie));
  route((url) => url.pathname === '/3/genre/tv/list', () => json(fixtures.tmdbGenresTv));
  route((url) => url.pathname === '/3/movie/popular', () => json(fixtures.tmdbPopularPage2));
  route((url) => url.pathname === '/3/tv/1396', () => json(fixtures.tmdbTvDetail));
  route((url) => url.pathname === '/3/tv/1396/season/2', () => json(fixtures.tmdbSeason2));

  assert.equal(tmdb.hasTmdbToken(), true);

  const page = await tmdb.popularPage('movie', 2);
  assert.equal(page.page, 2);
  assert.equal(page.totalPages, 500);
  assert.equal(page.totalResults, 10000);
  assert.equal(page.items.length, 2);
  assert.equal(page.items[0].poster, 'https://image.tmdb.org/t/p/w500/sw.jpg');
  assert.deepEqual(page.items[0].genres, ['Aventure']);
  const popularRequest = lastRequest();
  assert.match(popularRequest.url, /page=2/, 'la page demandée est transmise');
  assert.match(popularRequest.url, /language=fr-FR/);
  const authHeader = popularRequest.headers.authorization ?? popularRequest.headers.Authorization;
  assert.equal(authHeader, 'Bearer jeton-tmdb-de-test-0123456789');
  ok('pagination TMDB : page, total et affiches transmis (« Afficher plus » réel)');

  const seasons = await tmdb.tvSeasons(1396);
  assert.equal(seasons.seasonCount, 5);
  assert.equal(seasons.episodeCount, 62);
  assert.deepEqual(seasons.seasons.map((entry) => entry.seasonNumber), [1, 2], 'saison 0 (spéciaux) et saison vide écartées');
  assert.equal(seasons.seasons[0].name, 'Saison 1');
  assert.equal(seasons.seasons[0].episodeCount, 7);
  assert.ok(seasons.seasons[0].poster?.endsWith('/s1.jpg'));
  assert.equal(seasons.seasons[1].name, 'Saison 2', 'un nom vide est remplacé par « Saison n »');
  ok(`série complète : ${seasons.seasonCount} saisons / ${seasons.episodeCount} épisodes annoncés, saisons vides écartées`);

  const episodes = await tmdb.tvSeasonEpisodes(1396, 2);
  assert.equal(episodes.length, 2);
  assert.equal(episodes[0].episodeNumber, 1);
  assert.equal(episodes[0].seasonNumber, 2);
  assert.equal(episodes[0].name, 'Seven Thirty-Seven');
  assert.ok(episodes[0].still?.endsWith('/e1.jpg'));
  assert.equal(episodes[0].runtime, 47);
  assert.equal(episodes[1].still, null, 'un visuel absent reste null, sans casser la liste');
  assert.equal(episodes[1].runtime, null);
  ok('épisodes d’une saison : numéros, titres, visuels et durées complets');

  route((url) => url.pathname === '/3/movie/603', () => json({
    id: 603, title: 'Matrix', original_title: 'The Matrix', release_date: '1999-03-31',
    vote_average: 8.2, overview: 'Néo.', runtime: 136, genres: [{ id: 12, name: 'Aventure' }],
    credits: { cast: [{ name: 'Keanu Reeves', character: 'Néo', profile_path: '/k.jpg' }] },
    videos: { results: [{ key: 'abc', site: 'YouTube', type: 'Trailer', name: 'Bande-annonce' }] },
    recommendations: { results: [] }, similar: { results: [{ id: 604, title: 'Matrix Reloaded', release_date: '2003-05-15' }] },
  }));
  const movieDetail = await tmdb.details('movie', 603);
  assert.equal(movieDetail.runtime, '2 h 16');
  assert.equal(movieDetail.cast.length, 1);
  assert.equal(movieDetail.trailer, 'abc');
  assert.equal(movieDetail.similar.length, 1);
  ok('fiche film TMDB : durée, casting, bande-annonce et suggestions');

  const tvDetail = await tmdb.details('tv', 1396);
  assert.equal(tvDetail.seasonCount, 5);
  assert.equal(tvDetail.episodeCount, 62);
  assert.match(tvDetail.runtime, /5 saisons/);
  ok('fiche série TMDB : nombre de saisons et d’épisodes exposé à l’interface');
}

/* ------------------------------------------------------------------ 4. sans jeton */
async function testWithoutToken() {
  const tmdb = await load('notoken');
  resetRoutes();
  route((url) => url.pathname === '/3/genre/movie/list', () => json(fixtures.tmdbGenresMovie));
  route((url) => url.pathname === '/3/movie/popular', () => json(fixtures.tmdbPopularPage2));

  assert.equal(tmdb.hasTmdbToken(), false);
  await assert.rejects(() => tmdb.popularPage('movie', 1), /Aucun jeton d’API configuré/);
  ok('sans VITE_TMDB_TOKEN : message explicite, aucune requête TMDB envoyée');

  const fluxora = await load('token');
  resetRoutes();
  route((url) => url.pathname === '/api/releases', () => json(fixtures.releasesTv));
  const episodes = await fluxora.fetchFluxoraReleases('tv', 100);
  assert.ok(episodes.every((item) => item.id > 0 && item.title.trim() && item.fluxoraSeason >= 1 && item.fluxoraEpisode >= 1));
  assert.ok(episodes.every((item) => fluxora.fluxoraEmbedUrl(item.id, 'tv', 'vf', item.fluxoraSeason, item.fluxoraEpisode).includes(`tmdb=${item.id}`)));
  ok('le catalogue Fluxora reste lisible et complet sans jeton TMDB');
}

/* ------------------------------------------------------------------ exécution */
try {
  await testFluxora();
  await testAvailability();
  await testTmdb();
  await testWithoutToken();
  console.log(`\n${checks} vérifications du catalogue films/séries réussies.`);
  process.exit(0);
} catch (error) {
  console.error(`\n✗ ${error.message}`);
  if (process.env.MEDIA_TEST_DEBUG) console.error(error.stack);
  process.exit(1);
}
