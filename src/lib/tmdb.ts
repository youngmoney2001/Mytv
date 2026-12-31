import type { CastMember, MediaDetail, MediaItem, MediaType } from '../types';
import { formatRuntime, yearOf } from './utils';

const BASE = 'https://api.themoviedb.org/3';
export const IMG_BASE = 'https://image.tmdb.org/t/p';

const TOKEN = (import.meta.env.VITE_TMDB_TOKEN as string | undefined)?.trim();

export class TmdbError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TmdbError';
  }
}

export interface TmdbGenre {
  id: number;
  name: string;
}

export function hasTmdbToken(): boolean {
  return Boolean(TOKEN);
}

export function img(path: string | null | undefined, size: 'w200' | 'w300' | 'w500' | 'w780' | 'original' = 'w500'): string | null {
  return path ? `${IMG_BASE}/${size}${path}` : null;
}

interface RawMedia {
  id: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  overview?: string;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  genre_ids?: number[];
  genres?: TmdbGenre[];
  media_type?: string;
}

interface RawMovie extends RawMedia {
  runtime?: number | null;
  tagline?: string;
  status?: string;
}

interface RawTv extends RawMedia {
  episode_run_time?: number[];
  number_of_seasons?: number;
  number_of_episodes?: number;
  tagline?: string;
  status?: string;
}

interface RawCredit {
  cast?: { name: string; character: string; profile_path: string | null }[];
}

interface RawVideoResult {
  key: string;
  site: string;
  type: string;
  name: string;
}

interface RawVideo {
  videos?: { results?: RawVideoResult[] };
}

interface Paged<T> {
  results: T[];
  page: number;
  total_pages: number;
  total_results?: number;
}

/** Une page de résultats TMDB, avec le total pour piloter « Afficher plus ». */
export interface PagedItems {
  items: MediaItem[];
  page: number;
  totalPages: number;
  totalResults: number;
}

export interface TmdbSeason {
  seasonNumber: number;
  name: string;
  episodeCount: number;
  poster: string | null;
  airDate?: string;
  overview?: string;
}

export interface TmdbEpisode {
  seasonNumber: number;
  episodeNumber: number;
  name: string;
  overview: string;
  still: string | null;
  airDate?: string;
  runtime: number | null;
  rating: number;
}

interface RawSeason {
  season_number: number;
  name?: string;
  episode_count?: number;
  poster_path?: string | null;
  air_date?: string | null;
  overview?: string;
}

interface RawEpisode {
  season_number?: number;
  episode_number: number;
  name?: string;
  overview?: string;
  still_path?: string | null;
  air_date?: string | null;
  runtime?: number | null;
  vote_average?: number;
}

type GenreMap = Record<MediaType, Record<number, string>>;
let genreCache: GenreMap | null = null;

async function api<T>(path: string, params: Record<string, string | number | boolean> = {}): Promise<T> {
  if (!TOKEN) throw new TmdbError('Aucun jeton d’API configuré (variable d’environnement requise).');
  const url = new URL(BASE + path);
  url.searchParams.set('language', 'fr-FR');
  url.searchParams.set('include_adult', 'false');
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json' },
  });
  if (res.status === 401) throw new TmdbError('Jeton d’API refusé (401). Vérifie la configuration.');
  if (!res.ok) throw new TmdbError(`Erreur du service de métadonnées ${res.status}`);
  return (await res.json()) as T;
}

function toItem(raw: RawMedia, fallbackType: MediaType, genres: GenreMap): MediaItem {
  const type: MediaType = raw.media_type === 'movie' || raw.media_type === 'tv' ? raw.media_type : fallbackType;
  const title = raw.title ?? raw.name ?? raw.original_title ?? raw.original_name ?? 'Sans titre';
  const genreNames = raw.genres?.map((genre) => genre.name) ?? (raw.genre_ids ?? []).map((id) => genres[type][id]).filter(Boolean);
  return {
    id: raw.id,
    type,
    title,
    originalTitle: raw.original_title ?? raw.original_name ?? title,
    poster: img(raw.poster_path),
    backdrop: img(raw.backdrop_path, 'w780'),
    overview: raw.overview ?? '',
    year: yearOf(raw.release_date ?? raw.first_air_date),
    releaseDate: raw.release_date ?? raw.first_air_date ?? undefined,
    rating: Math.round((raw.vote_average ?? 0) * 10) / 10,
    genres: genreNames,
  };
}

async function loadGenres(): Promise<GenreMap> {
  if (!genreCache) {
    const [movie, tv] = await Promise.all([
      api<{ genres: TmdbGenre[] }>('/genre/movie/list'),
      api<{ genres: TmdbGenre[] }>('/genre/tv/list'),
    ]);
    genreCache = {
      movie: Object.fromEntries(movie.genres.map((genre) => [genre.id, genre.name])),
      tv: Object.fromEntries(tv.genres.map((genre) => [genre.id, genre.name])),
    };
  }
  return genreCache;
}

export async function getGenres(type: MediaType): Promise<TmdbGenre[]> {
  const all = await loadGenres();
  return Object.entries(all[type]).map(([id, name]) => ({ id: Number(id), name }));
}

async function list(type: MediaType, path: string, params: Record<string, string | number | boolean> = {}): Promise<MediaItem[]> {
  const genres = await loadGenres();
  const data = await api<Paged<RawMedia>>(path, params);
  return data.results.map((item) => toItem(item, type, genres));
}

/** Une page de catalogue (pour « Afficher plus » sans recharger la première). */
export async function listPage(
  type: MediaType,
  path: string,
  params: Record<string, string | number | boolean> = {},
): Promise<PagedItems> {
  const genres = await loadGenres();
  const data = await api<Paged<RawMedia>>(path, params);
  return {
    items: data.results.map((item) => toItem(item, type, genres)),
    page: data.page ?? (Number(params.page) || 1),
    totalPages: Math.min(data.total_pages ?? 1, MAX_PAGES),
    totalResults: data.total_results ?? data.results.length,
  };
}

/**
 * TMDB n'expose que les 500 premières pages de chaque liste ; au-delà, l'API
 * renvoie 422. On plafonne pour ne jamais casser « Afficher plus ».
 */
const MAX_PAGES = 500;

export function popularPage(type: MediaType, page = 1): Promise<PagedItems> {
  return listPage(type, `/${type}/popular`, { page });
}

export function topRatedPage(type: MediaType, page = 1): Promise<PagedItems> {
  return listPage(type, `/${type}/top_rated`, { page });
}

export function discoverPage(
  type: MediaType,
  params: Record<string, string | number | boolean> = {},
  page = 1,
): Promise<PagedItems> {
  return listPage(type, `/discover/${type}`, { ...params, page });
}

export function searchPage(type: MediaType, query: string, page = 1): Promise<PagedItems> {
  return listPage(type, `/search/${type}`, { query, page });
}

/** Saisons déclarées par TMDB, pour proposer une série complète. */
export async function tvSeasons(id: number): Promise<{
  seasons: TmdbSeason[];
  seasonCount: number;
  episodeCount: number;
}> {
  const raw = await api<RawTv & { seasons?: RawSeason[] }>(`/tv/${id}`);
  const seasons = (raw.seasons ?? [])
    .filter((season) => season.season_number > 0 && (season.episode_count ?? 0) > 0)
    .map((season): TmdbSeason => ({
      seasonNumber: season.season_number,
      name: season.name || `Saison ${season.season_number}`,
      episodeCount: season.episode_count ?? 0,
      poster: img(season.poster_path),
      airDate: season.air_date ?? undefined,
      overview: season.overview || undefined,
    }));
  return {
    seasons,
    seasonCount: raw.number_of_seasons ?? seasons.length,
    episodeCount: raw.number_of_episodes ?? seasons.reduce((total, season) => total + season.episodeCount, 0),
  };
}

/** Tous les épisodes d'une saison, avec leurs visuels. */
export async function tvSeasonEpisodes(id: number, seasonNumber: number): Promise<TmdbEpisode[]> {
  const raw = await api<{ episodes?: RawEpisode[] }>(`/tv/${id}/season/${seasonNumber}`);
  return (raw.episodes ?? []).map((episode): TmdbEpisode => ({
    seasonNumber: episode.season_number ?? seasonNumber,
    episodeNumber: episode.episode_number,
    name: episode.name || `Épisode ${episode.episode_number}`,
    overview: episode.overview ?? '',
    still: img(episode.still_path, 'w300'),
    airDate: episode.air_date ?? undefined,
    runtime: episode.runtime ?? null,
    rating: Math.round((episode.vote_average ?? 0) * 10) / 10,
  }));
}

export function trending(type: MediaType, window: 'day' | 'week' = 'week'): Promise<MediaItem[]> {
  return list(type, `/trending/${type}/${window}`);
}

export function popular(type: MediaType): Promise<MediaItem[]> {
  return list(type, `/${type}/popular`);
}

export function topRated(type: MediaType): Promise<MediaItem[]> {
  return list(type, `/${type}/top_rated`);
}

export function upcoming(): Promise<MediaItem[]> {
  return list('movie', '/movie/upcoming');
}

export function discover(type: MediaType, params: Record<string, string | number | boolean> = {}): Promise<MediaItem[]> {
  return list(type, `/discover/${type}`, params);
}

export function anime(type: MediaType = 'tv'): Promise<MediaItem[]> {
  return discover(type, { with_genres: 16, sort_by: 'popularity.desc', vote_count_gte: 5 });
}

export async function searchMulti(query: string): Promise<MediaItem[]> {
  const genres = await loadGenres();
  const data = await api<Paged<RawMedia>>('/search/multi', { query, page: 1 });
  return data.results
    .filter((item) => item.media_type === 'movie' || item.media_type === 'tv')
    .map((item) => toItem(item, item.media_type === 'tv' ? 'tv' : 'movie', genres));
}

export async function search(type: MediaType, query: string, page = 1): Promise<MediaItem[]> {
  return list(type, `/search/${type}`, { query, page });
}

export async function details(type: MediaType, id: number): Promise<MediaDetail> {
  const genres = await loadGenres();
  const append = 'credits,videos,recommendations,similar';
  type RawDetail = RawMovie & RawTv & RawCredit & RawVideo & {
    credits?: RawCredit;
    recommendations?: Paged<RawMedia>;
    similar?: Paged<RawMedia>;
  };
  const raw = await api<RawDetail>(`/${type}/${id}`, { append_to_response: append });
  const base = toItem(raw, type, genres);

  let runtime = '';
  if (type === 'movie') {
    runtime = formatRuntime(raw.runtime);
  } else {
    const minutes = raw.episode_run_time?.[0];
    runtime = raw.number_of_seasons
      ? `${raw.number_of_seasons} saison${raw.number_of_seasons > 1 ? 's' : ''}${minutes ? ` · ${minutes} min` : ''}`
      : minutes ? `${minutes} min / épisode` : '';
  }

  // `append_to_response=credits` place le casting sous `credits` : sans cette
  // lecture, aucune fiche ne montrait d'acteurs.
  const cast: CastMember[] = (raw.credits?.cast ?? raw.cast ?? []).slice(0, 14).map((member) => ({
    name: member.name,
    character: member.character,
    profile: img(member.profile_path, 'w200'),
  }));

  const videos = (raw.videos?.results ?? []).filter((video) => video.site === 'YouTube');
  const trailer = videos.find((video) => video.type === 'Trailer')?.key ?? videos[0]?.key ?? null;
  const recommendations = raw.recommendations?.results?.length ? raw.recommendations.results : raw.similar?.results ?? [];
  const similar = recommendations.slice(0, 20).map((item) => toItem(item, type, genres));

  return {
    ...base,
    tagline: raw.tagline ?? '',
    runtime,
    status: raw.status ?? '',
    seasonCount: type === 'tv' ? raw.number_of_seasons : undefined,
    episodeCount: type === 'tv' ? raw.number_of_episodes : undefined,
    cast,
    trailer,
    similar,
  };
}

export function youtubeUrl(key: string): string {
  return `https://www.youtube.com/watch?v=${key}`;
}
