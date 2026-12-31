import type { MediaItem } from '../types';
import { shiftUtcDay, utcDayKey } from './date';
import { fetchFluxoraReleases } from './fluxora';
import { discover, hasTmdbToken } from './tmdb';

export interface DailyMoviesResult {
  day: string;
  /** A compact selection for the hero. */
  items: MediaItem[];
  /** The complete daily pool for the home row. */
  catalog: MediaItem[];
}

const cache = new Map<string, Promise<DailyMoviesResult>>();

function itemKey(item: MediaItem): string {
  return `${item.type}:${item.id}`;
}

function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

function uniqueItems(items: MediaItem[]): MediaItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = itemKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function rankForDay(items: MediaItem[], day: string): MediaItem[] {
  const order = new Map(items.map((item, index) => [itemKey(item), index]));
  const ranked = [...items].sort((a, b) => {
    const aDate = a.releaseDate ? Date.parse(a.releaseDate) : 0;
    const bDate = b.releaseDate ? Date.parse(b.releaseDate) : 0;
    const dateDifference = (Number.isFinite(bDate) ? bDate : 0) - (Number.isFinite(aDate) ? aDate : 0);
    if (dateDifference) return dateDifference;
    return (order.get(itemKey(a)) ?? 0) - (order.get(itemKey(b)) ?? 0);
  });
  if (ranked.length < 2) return ranked;
  // A stable UTC-day seed changes the selection without storing a featured list.
  const offset = hash(day) % ranked.length;
  return [...ranked.slice(offset), ...ranked.slice(0, offset)];
}

async function requestDailyMovies(day: string): Promise<DailyMoviesResult> {
  const tmdbRequest = hasTmdbToken()
    ? discover('movie', {
      'primary_release_date.gte': shiftUtcDay(day, -60),
      'primary_release_date.lte': shiftUtcDay(day, 60),
      sort_by: 'popularity.desc',
      'vote_count.gte': 5,
    })
    : Promise.resolve([] as MediaItem[]);
  const fluxoraRequest = fetchFluxoraReleases('movie', 100);
  const [tmdbResult, fluxoraResult] = await Promise.allSettled([tmdbRequest, fluxoraRequest]);

  if ((hasTmdbToken() && tmdbResult.status === 'rejected' && fluxoraResult.status === 'rejected')
    || (!hasTmdbToken() && fluxoraResult.status === 'rejected')) {
    throw new Error('Le catalogue du jour est momentanément injoignable.');
  }

  const tmdbItems = tmdbResult.status === 'fulfilled' ? tmdbResult.value : [];
  const fluxoraItems = fluxoraResult.status === 'fulfilled' ? fluxoraResult.value : [];
  const tmdbByKey = new Map(tmdbItems.map((item) => [itemKey(item), item]));
  const fluxoraKeys = new Set(fluxoraItems.map(itemKey));

  // Fluxora IDs keep playback tied to the catalogue. TMDB only enriches the
  // same dynamic entries with landscape artwork and richer metadata.
  const enriched = fluxoraItems.map((item) => {
    const metadata = tmdbByKey.get(itemKey(item));
    if (!metadata) return item;
    return {
      ...item,
      ...metadata,
      poster: metadata.poster || item.poster,
      backdrop: metadata.backdrop || item.backdrop,
      overview: metadata.overview || item.overview,
      genres: metadata.genres.length ? metadata.genres : item.genres,
      releaseDate: metadata.releaseDate || item.releaseDate,
      sourceName: 'Fluxora',
    };
  });
  const tmdbOnly = tmdbItems.filter((item) => !fluxoraKeys.has(itemKey(item)));
  const pool = uniqueItems([...enriched, ...tmdbOnly]).filter((item) => item.poster || item.backdrop);
  const catalog = rankForDay(pool, day);
  return { day, items: catalog.slice(0, 6), catalog };
}

/** Loads and caches one selection per UTC day; no title or image is persisted in source. */
export function loadDailyMovies(day = utcDayKey(), force = false): Promise<DailyMoviesResult> {
  if (!force) {
    const cached = cache.get(day);
    if (cached) return cached;
  }
  const request = requestDailyMovies(day);
  cache.set(day, request);
  request.catch(() => {
    if (cache.get(day) === request) cache.delete(day);
  });
  return request;
}
