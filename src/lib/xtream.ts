import type { XtreamCategory, XtreamSeries, XtreamSeriesInfo, XtreamStream, XtreamVod } from '../types';
import { tunnelFetch } from './tunnel';

/**
 * Client Xtream Codes générique (API "player_api.php") pour les comptes fournis
 * par un fournisseur. Le lecteur gratuit Fluxora/Zenix utilise ses iframes publiques.
 * Appelé depuis le navigateur : le serveur doit autoriser CORS, sinon utilise une
 * playlist M3U à la place. Quand le tunnel États-Unis est actif, les appels
 * passent par le relais du compagnon (IP de sortie américaine).
 */
export class XtreamClient {
  readonly server: string;
  readonly username: string;
  readonly password: string;

  constructor(server: string, username: string, password: string) {
    this.server = server.trim().replace(/\/+$/, '');
    this.username = username.trim();
    this.password = password;
  }

  private apiUrl(action = '', params: Record<string, string> = {}): string {
    const url = new URL(`${this.server}/player_api.php`);
    url.searchParams.set('username', this.username);
    url.searchParams.set('password', this.password);
    if (action) url.searchParams.set('action', action);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    return url.toString();
  }

  private async call<T>(action = '', params: Record<string, string> = {}): Promise<T> {
    const res = await tunnelFetch(this.apiUrl(action, params));
    if (!res.ok) throw new Error(`Xtream : HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  async test(): Promise<boolean> {
    const data = await this.call<{ user_info?: { auth?: number | boolean } }>();
    return Number(data?.user_info?.auth) === 1 || data?.user_info?.auth === true;
  }

  liveCategories(): Promise<XtreamCategory[]> {
    return this.call<XtreamCategory[]>('get_live_categories');
  }
  vodCategories(): Promise<XtreamCategory[]> {
    return this.call<XtreamCategory[]>('get_vod_categories');
  }
  seriesCategories(): Promise<XtreamCategory[]> {
    return this.call<XtreamCategory[]>('get_series_categories');
  }
  liveStreams(categoryId = ''): Promise<XtreamStream[]> {
    return this.call<XtreamStream[]>('get_live_streams', categoryId ? { category_id: categoryId } : {});
  }
  vodStreams(categoryId = ''): Promise<XtreamVod[]> {
    return this.call<XtreamVod[]>('get_vod_streams', categoryId ? { category_id: categoryId } : {});
  }
  series(categoryId = ''): Promise<XtreamSeries[]> {
    return this.call<XtreamSeries[]>('get_series', categoryId ? { category_id: categoryId } : {});
  }
  seriesInfo(seriesId: string | number): Promise<XtreamSeriesInfo> {
    return this.call<XtreamSeriesInfo>('get_series_info', { series_id: String(seriesId) });
  }
  shortEpg(streamId: string | number, limit = 4) {
    return this.call('get_short_epg', { stream_id: String(streamId), limit: String(limit) });
  }

  /** URL de lecture d'un flux live (HLS de préférence). */
  liveUrl(streamId: string | number, ext = 'm3u8'): string {
    return `${this.server}/live/${encodeURIComponent(this.username)}/${encodeURIComponent(this.password)}/${streamId}.${ext}`;
  }
  /** URL de lecture d'un film / épisode. */
  vodUrl(streamId: string | number, ext = 'mp4'): string {
    return `${this.server}/movie/${encodeURIComponent(this.username)}/${encodeURIComponent(this.password)}/${streamId}.${ext}`;
  }
  seriesUrl(streamId: string | number, ext = 'mp4'): string {
    return `${this.server}/series/${encodeURIComponent(this.username)}/${encodeURIComponent(this.password)}/${streamId}.${ext}`;
  }
  /** URL du logo / de la jaquette fournie par le serveur. */
  assetUrl(path: string): string {
    if (!path) return '';
    if (/^https?:\/\//i.test(path)) return path;
    return `${this.server}/${path.replace(/^\/+/, '')}`;
  }
}

export function clientFrom(account: { server: string; username: string; password: string }): XtreamClient {
  return new XtreamClient(account.server, account.username, account.password);
}
