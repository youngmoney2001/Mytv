/**
 * Loader hls.js qui fait passer manifestes, clés et segments par le relais du
 * compagnon, donc par le tunnel WireGuard (sortie américaine).
 *
 * On réutilise le loader XHR de hls.js (`Hls.DefaultConfig.loader`) en
 * remplaçant l'URL de la requête par celle du compagnon ; `onSuccess` reçoit
 * l'URL d'origine pour que la résolution des URI relatives des playlists reste
 * correcte.
 */

import Hls from 'hls.js';
import { isTunnelActive, tunnelUrl } from './tunnel';

type LoaderContextLike = { url: string } & Record<string, unknown>;
type LoaderCallbacksLike = {
  onSuccess: (response: { url: string } & Record<string, unknown>, stats: unknown) => void;
} & Record<string, unknown>;

type LoaderConstructor = new (config: unknown) => {
  load(context: LoaderContextLike, config: unknown, callbacks: LoaderCallbacksLike): void;
  destroy(): void;
  abort(): void;
};

const BaseLoader = Hls.DefaultConfig.loader as unknown as LoaderConstructor;

export class TunnelLoader extends BaseLoader {
  load(context: LoaderContextLike, config: unknown, callbacks: LoaderCallbacksLike): void {
    const originalUrl = context.url;
    if (!isTunnelActive() || !/^https?:/i.test(originalUrl)) {
      super.load(context, config, callbacks);
      return;
    }
    super.load(
      { ...context, url: tunnelUrl(originalUrl) },
      config,
      {
        ...callbacks,
        onSuccess: (response, stats) => {
          callbacks.onSuccess({ ...response, url: originalUrl }, stats);
        },
      },
    );
  }
}

/** Options hls.js : le tunnel est utilisé seulement lorsqu'il est actif. */
export function hlsOptions() {
  return isTunnelActive()
    ? { enableWorker: true, loader: TunnelLoader as unknown as typeof Hls.DefaultConfig.loader }
    : { enableWorker: true };
}
