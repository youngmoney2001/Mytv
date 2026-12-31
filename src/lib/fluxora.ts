import type { Channel, MediaItem, MediaType } from '../types';

export const FLUXORA_BASE = 'https://fluxora.sbs';
export type FluxoraLanguage = 'vf' | 'vo';
export type FluxoraReleaseType = 'movie' | 'tv' | 'anime';

interface RawFluxoraChannel {
  slug?: string;
  name?: string;
  category?: string;
  country?: string;
  logo?: string;
  image?: string;
  active?: boolean;
  embed_url?: string;
}

interface RawFluxoraChannelPage {
  success?: boolean;
  data?: RawFluxoraChannel[];
  pagination?: { page?: number; total?: number; total_pages?: number };
}

interface RawFluxoraRelease {
  tmdb?: number;
  type?: string;
  kind?: string;
  title?: string;
  season?: number | null;
  episode?: number | null;
  episode_title?: string | null;
  year?: number | string;
  release_date?: string;
  poster?: string | null;
  backdrop?: string | null;
  overview?: string;
  rating?: number | string | null;
}

interface RawFluxoraReleasePage {
  ok?: boolean;
  items?: RawFluxoraRelease[];
}

export interface FluxoraAvailability {
  ok?: boolean;
  vf?: boolean | null;
  vo?: boolean | null;
  available?: boolean | null;
  pending?: boolean;
  should_embed?: boolean;
  availability_status?: string;
}

/** Épisode annoncé par le catalogue Fluxora pour une série donnée. */
export interface FluxoraEpisodeRef {
  season: number;
  episode: number;
  title?: string;
  airDate?: string;
}

export interface FluxoraChannelPage {
  channels: Channel[];
  page: number;
  total: number;
  totalPages: number;
}

interface RequestResult<T> {
  data: T;
  status: number;
}

// La documentation demande un nouvel essai 5 s après un 202 ; réductible pour les tests.
const RETRY_DELAY_MS = (() => {
  const raw = Number(import.meta.env.VITE_FLUXORA_RETRY_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : 5000;
})();

async function requestWithStatus<T>(path: string, params: Record<string, string> = {}, allow202 = false): Promise<RequestResult<T>> {
  const url = new URL(`${FLUXORA_BASE}${path}`);
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok && !(allow202 && response.status === 202)) {
      throw new Error(`Catalogue : HTTP ${response.status}`);
    }
    return { data: (await response.json()) as T, status: response.status };
  } catch (cause) {
    if (controller.signal.aborted) throw new Error('Délai de réponse du catalogue dépassé');
    throw cause;
  } finally {
    clearTimeout(timeout);
  }
}

async function request<T>(path: string, params: Record<string, string> = {}, allow202 = false): Promise<T> {
  return (await requestWithStatus<T>(path, params, allow202)).data;
}

/** URL officielle du lecteur Zenix pour un film, une série ou un anime TMDB. */
export function fluxoraEmbedUrl(
  tmdb: number,
  type: MediaType,
  lang: FluxoraLanguage = 'vf',
  season = 1,
  episode = 1,
): string {
  const params = new URLSearchParams({
    tmdb: String(tmdb),
    type,
    lang,
  });
  if (type === 'tv') {
    params.set('season', String(Math.max(1, Number(season) || 1)));
    params.set('episode', String(Math.max(1, Number(episode) || 1)));
  }
  return `${FLUXORA_BASE}/embed/zenix?${params.toString()}`;
}

export function fluxoraTvEmbedUrl(slug: string): string {
  return `${FLUXORA_BASE}/embed/tv/${encodeURIComponent(slug)}`;
}

/** Catalogue TV public Fluxora, paginé (100 chaînes maximum par requête). */
export async function fetchFluxoraTvChannels(
  page = 1,
  perPage = 100,
  query = '',
): Promise<FluxoraChannelPage> {
  const data = await request<RawFluxoraChannelPage>('/api/tv/channels', {
    page: String(page),
    per_page: String(Math.min(100, Math.max(1, perPage))),
    ...(query.trim() ? { q: query.trim().slice(0, 80) } : {}),
  });
  if (data.success === false) throw new Error('Catalogue TV refusé');
  const channels = (data.data ?? [])
    .filter((channel) => channel.slug && channel.active !== false)
    .map((channel): Channel => {
      const embedUrl = channel.embed_url || fluxoraTvEmbedUrl(channel.slug ?? '');
      return {
        name: channel.name || channel.slug || 'Chaîne gratuite',
        url: embedUrl,
        embedUrl,
        country: channel.country ?? '',
        logo: channel.logo || channel.image || '',
        tvgId: channel.slug ?? '',
        cat: channel.category || 'TV',
        source: 'fluxora',
      };
    });
  return {
    channels,
    page: Number(data.pagination?.page) || page,
    total: Number(data.pagination?.total) || channels.length,
    totalPages: Number(data.pagination?.total_pages) || 1,
  };
}

function posterUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;
  return `https://image.tmdb.org/t/p/w500${path.startsWith('/') ? path : `/${path}`}`;
}

/** Nouveautés publiques Fluxora, utilisables même sans jeton TMDB. */
export async function fetchFluxoraReleases(type: FluxoraReleaseType = 'movie', limit = 30): Promise<MediaItem[]> {
  const data = await request<RawFluxoraReleasePage>('/api/releases', {
    type,
    limit: String(Math.min(100, Math.max(1, limit))),
  });
  if (data.ok === false) throw new Error('Catalogue média refusé');
  const seenEpisodes = new Set<string>();
  return (data.items ?? []).flatMap((raw): MediaItem[] => {
    const id = Number(raw.tmdb);
    if (!id || !raw.title) return [];
    const mediaType: MediaType = raw.type === 'movie' || raw.type === 'tv'
      ? raw.type
      : type === 'movie' ? 'movie' : 'tv';
    const year = raw.year ? String(raw.year) : raw.release_date?.slice(0, 4) ?? '';
    const hasEpisode = mediaType === 'tv' && (raw.season != null || raw.episode != null);
    const season = hasEpisode ? Math.max(1, Math.trunc(Number(raw.season)) || 1) : undefined;
    const episode = hasEpisode ? Math.max(1, Math.trunc(Number(raw.episode)) || 1) : undefined;
    const episodeKey = mediaType === 'tv' ? `${id}:${season ?? 'title'}:${episode ?? 'title'}` : String(id);
    if (seenEpisodes.has(episodeKey)) return [];
    seenEpisodes.add(episodeKey);
    return [{
      id,
      type: mediaType,
      title: raw.episode_title ? `${raw.title} · ${raw.episode_title}` : raw.title,
      season,
      episode,
      season_name: season && episode ? `Saison ${season} · Épisode ${episode}` : undefined,
      originalTitle: raw.title,
      poster: posterUrl(raw.poster),
      backdrop: posterUrl(raw.backdrop),
      overview: raw.overview ?? '',
      year,
      releaseDate: raw.release_date ?? undefined,
      rating: Number(raw.rating) || 0,
      genres: raw.kind === 'anime' || type === 'anime' ? ['Animé'] : [],
      // Ne pas mettre sourceKind : cette fiche conserve ses IDs TMDB pour Fluxora.
      sourceName: 'Fluxora',
      fluxoraSeason: season,
      fluxoraEpisode: episode,
    }];
  });
}

/**
 * Épisodes qu'annonce Fluxora pour une série, d'après son catalogue public.
 * Sert à distinguer « la série existe » de « cet épisode est annoncé côté
 * Fluxora » : le reste vient de TMDB, avec vérification à la demande.
 */
export async function fetchFluxoraSeriesEpisodes(
  tmdb: number,
  limit = 100,
): Promise<FluxoraEpisodeRef[]> {
  const data = await request<RawFluxoraReleasePage>('/api/releases', {
    type: 'tv',
    limit: String(Math.min(100, Math.max(1, limit))),
  });
  if (data.ok === false) throw new Error('Catalogue média refusé');
  const seen = new Set<string>();
  return (data.items ?? []).flatMap((raw): FluxoraEpisodeRef[] => {
    if (Number(raw.tmdb) !== tmdb) return [];
    const season = Math.max(1, Math.trunc(Number(raw.season)) || 1);
    const episode = Math.max(1, Math.trunc(Number(raw.episode)) || 1);
    const key = `${season}:${episode}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{
      season,
      episode,
      title: raw.episode_title ?? undefined,
      airDate: raw.release_date ?? undefined,
    }];
  }).sort((a, b) => (a.season - b.season) || (a.episode - b.episode));
}

const availabilityCache = new Map<string, FluxoraAvailability>();

export function clearFluxoraAvailabilityCache(): void {
  availabilityCache.clear();
}

/** Vérifie la disponibilité sans masquer le lecteur en cas d’erreur réseau. */
export async function fetchFluxoraAvailability(
  tmdb: number,
  type: MediaType,
  season = 1,
  episode = 1,
  options: { force?: boolean } = {},
): Promise<FluxoraAvailability> {
  const cacheKey = `${type}:${tmdb}:${season}:${episode}`;
  const cached = availabilityCache.get(cacheKey);
  if (cached && !options.force) return cached;
  const fresh = await requestAvailability(tmdb, type, season, episode);
  // Une réponse 202/`pending` n'est pas définitive : on ne la garde pas.
  if (!fresh.pending) availabilityCache.set(cacheKey, fresh);
  return fresh;
}

async function requestAvailability(
  tmdb: number,
  type: MediaType,
  season: number,
  episode: number,
): Promise<FluxoraAvailability> {
  const params = {
    tmdb: String(tmdb),
    type,
    ...(type === 'tv' ? { season: String(season), episode: String(episode) } : {}),
  };
  const first = await requestWithStatus<FluxoraAvailability>('/api/embed-player/availability', params, true);
  // Une première vérification peut répondre 202/null : la documentation demande
  // un nouvel essai après 5 secondes, sans interpréter null comme une absence.
  if (first.status !== 202) return first.data;
  await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  const retry = await requestWithStatus<FluxoraAvailability>('/api/embed-player/availability', params, true);
  return retry.data;
}
