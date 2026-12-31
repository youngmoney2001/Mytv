import type { Channel, MediaItem, XtreamAccount, XtreamCategory } from '../types';
import { clientFrom } from './xtream';

export interface Catalog {
  live: Channel[];
  vod: MediaItem[];
  series: MediaItem[];
  liveCats: XtreamCategory[];
  vodCats: XtreamCategory[];
  seriesCats: XtreamCategory[];
  loadedAt: number;
}

let cache: { account: XtreamAccount; catalog: Catalog } | null = null;

function sameAccount(a: XtreamAccount, b: XtreamAccount): boolean {
  return a.server === b.server && a.username === b.username && a.password === b.password;
}

function categoryName(categories: XtreamCategory[], id: string): string {
  return categories.find((category) => String(category.category_id) === String(id))?.category_name ?? '';
}

/** Charge uniquement les chaînes live, sans récupérer les gros catalogues VOD/séries. */
export async function loadLiveChannels(account: XtreamAccount): Promise<Channel[]> {
  const client = clientFrom(account);
  const [categories, streams] = await Promise.all([
    client.liveCategories().catch(() => [] as XtreamCategory[]),
    client.liveStreams().catch(() => []),
  ]);
  return streams.map((stream) => ({
    name: stream.name,
    url: client.liveUrl(stream.stream_id),
    country: '',
    logo: client.assetUrl(stream.stream_icon || ''),
    tvgId: stream.epg_channel_id || '',
    cat: categoryName(categories, stream.category_id) || 'TV',
    source: 'xtream',
  }));
}

/** Charge une seule fois le catalogue Xtream d’un compte et le réutilise dans les vues. */
export async function loadCatalog(account: XtreamAccount, force = false): Promise<Catalog> {
  if (cache && !force && sameAccount(cache.account, account)) return cache.catalog;
  const client = clientFrom(account);

  const [liveCats, vodCats, seriesCats, live, vod, series] = await Promise.all([
    client.liveCategories().catch(() => [] as XtreamCategory[]),
    client.vodCategories().catch(() => [] as XtreamCategory[]),
    client.seriesCategories().catch(() => [] as XtreamCategory[]),
    client.liveStreams().catch(() => []),
    client.vodStreams().catch(() => []),
    client.series().catch(() => []),
  ]);

  const liveChannels: Channel[] = live.map((stream) => ({
    name: stream.name,
    url: client.liveUrl(stream.stream_id),
    country: '',
    logo: client.assetUrl(stream.stream_icon || ''),
    tvgId: stream.epg_channel_id || '',
    cat: categoryName(liveCats, stream.category_id) || 'TV',
    source: 'xtream',
  }));

  const vodItems: MediaItem[] = vod.map((item) => ({
    id: 0,
    type: 'movie',
    title: item.name,
    originalTitle: item.name,
    poster: client.assetUrl(item.stream_icon || '') || null,
    backdrop: null,
    overview: '',
    year: item.added ? String(item.added).slice(0, 4) : '',
    rating: Number(item.rating) || 0,
    genres: [categoryName(vodCats, item.category_id)].filter(Boolean),
    sourceId: String(item.stream_id),
    sourceUrl: client.vodUrl(item.stream_id, item.container_extension || 'mp4'),
    sourceKind: 'vod',
    sourceName: account.server,
  }));

  const seriesItems: MediaItem[] = series.map((item) => ({
    id: 0,
    type: 'tv',
    title: item.name,
    originalTitle: item.name,
    poster: client.assetUrl(item.cover || '') || null,
    backdrop: client.assetUrl(item.cover || '') || null,
    overview: '',
    year: '',
    rating: Number(item.rating) || 0,
    genres: [categoryName(seriesCats, item.category_id)].filter(Boolean),
    sourceId: String(item.series_id),
    sourceKind: 'series',
    sourceName: account.server,
  }));

  const catalog: Catalog = {
    live: liveChannels,
    vod: vodItems,
    series: seriesItems,
    liveCats,
    vodCats,
    seriesCats,
    loadedAt: Date.now(),
  };
  cache = { account, catalog };
  return catalog;
}

export function cachedCatalog(): Catalog | null {
  return cache?.catalog ?? null;
}
