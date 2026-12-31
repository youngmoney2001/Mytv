export interface Channel {
  name: string;
  url: string;
  country: string;
  logo: string;
  tvgId: string;
  cat: string;
  /** Origine de la chaîne : catalogue gratuit, Fluxora, playlist ou Xtream. */
  source?: 'iptv-org' | 'fluxora' | 'playlist' | 'xtream';
  /** Lecture externe Fluxora : l’URL est une iframe, pas un fichier vidéo direct. */
  embedUrl?: string;
}

export type MediaType = 'movie' | 'tv';

export interface MediaItem {
  id: number;
  type: MediaType;
  title: string;
  originalTitle: string;
  poster: string | null;
  backdrop: string | null;
  overview: string;
  year: string;
  /** Original release/air date supplied by the metadata source, when available. */
  releaseDate?: string;
  rating: number;
  genres: string[];
  /** Identifiant / URL fournis par une source Xtream ou une autre source externe. */
  sourceId?: string;
  sourceUrl?: string;
  sourceKind?: 'live' | 'vod' | 'series';
  sourceName?: string;
  sourceLicense?: string;
  /** Saison/épisode éventuellement fournis par un catalogue externe. */
  season?: number;
  episode?: number;
  season_name?: string;
  /** Épisode Fluxora à privilégier dans le lecteur, sans modifier les IDs TMDB. */
  fluxoraSeason?: number;
  fluxoraEpisode?: number;
}

export interface CastMember {
  name: string;
  character: string;
  profile: string | null;
}

export interface MediaDetail extends MediaItem {
  tagline: string;
  /** Série : nombre de saisons et d’épisodes annoncés par la source de métadonnées. */
  seasonCount?: number;
  episodeCount?: number;
  runtime: string;
  status: string;
  cast: CastMember[];
  trailer: string | null;
  similar: MediaItem[];
}

export interface DownloadItem {
  id: string;
  title: string;
  url: string;
  poster: string | null;
  type: MediaType | 'live' | 'audio';
  addedAt: number;
  size: number | null;
  status: 'ready' | 'failed' | 'opened';
}

export interface XtreamAccount {
  server: string;
  username: string;
  password: string;
}

export interface M3uSource {
  id: string;
  name: string;
  url: string;
}

export interface Radio {
  id: string;
  name: string;
  url: string;
  logo?: string;
  tags: string[];
  country?: string;
}

export interface XtreamCategory {
  category_id: string;
  category_name: string;
  parent_id: number;
}

export interface XtreamStream {
  num: number;
  name: string;
  stream_type: string;
  stream_id: number;
  stream_icon: string;
  category_id: string;
  epg_channel_id?: string | null;
}

export interface XtreamVod {
  num: number;
  name: string;
  stream_id: number;
  stream_icon: string;
  category_id: string;
  container_extension?: string;
  rating?: string;
  added?: string;
}

export interface XtreamSeries {
  num: number;
  name: string;
  series_id: number;
  cover: string;
  category_id: string;
  rating?: string;
  last_modified?: string;
}

export interface XtreamSeriesInfo {
  name: string;
  cover: string;
  plot: string;
  genre: string;
  rating: string;
  seasons: { season_number: number; name: string; episode_count: number; air_date?: string }[];
  episodes: Record<string, { id: string; episode_num: string; title: string; container_extension: string; info: { duration: string; plot?: string; movie_image?: string } }[]>;
}
