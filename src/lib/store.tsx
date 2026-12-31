import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DownloadItem, MediaItem, M3uSource, Radio, XtreamAccount } from '../types';
import { uid } from './utils';
import { fluxoraEmbedUrl } from './fluxora';
import {
  checkTunnelExit,
  ensureTunnelStarted,
  isTunnelSuspended,
  loadTunnelPrefs,
  lastTunnelExit,
  onTunnelLost,
  refreshTunnel,
  saveTunnelPrefs,
  setTunnelActive,
  startTunnel,
  type TunnelExit,
  type TunnelPrefs,
  type TunnelStatus,
} from './tunnel';

export interface PlayerTarget {
  url: string;
  /** Si présent, le player affiche cette iframe externe au lieu d’un flux direct. */
  embedUrl?: string;
  title: string;
  poster?: string | null;
  type: 'live' | 'movie' | 'tv' | 'audio';
  isLive?: boolean;
  downloadName?: string;
}

interface State {
  xtream: XtreamAccount | null;
  m3u: M3uSource[];
  favorites: string[];
  downloads: DownloadItem[];
  radios: Radio[];
}

interface StoreValue extends State {
  player: PlayerTarget | null;
  play: (target: PlayerTarget) => void;
  closePlayer: () => void;
  saveXtream: (account: XtreamAccount | null) => void;
  addM3u: (source: M3uSource) => void;
  removeM3u: (id: string) => void;
  toggleFavorite: (key: string) => void;
  isFavorite: (key: string) => boolean;
  addDownload: (item: Omit<DownloadItem, 'id' | 'addedAt'>) => void;
  removeDownload: (id: string) => void;
  clearDownloads: () => void;
  addRadio: (radio: Radio) => void;
  removeRadio: (id: string) => void;
  notify: (message: string) => void;
  toast: string | null;
  tokenMissing: boolean;
  /** Préférences du tunnel WireGuard (Wireproxy) — sans aucun secret. */
  tunnel: TunnelPrefs;
  saveTunnel: (prefs: TunnelPrefs) => void;
  /** Dernier état complet renvoyé par le compagnon (null si injoignable). */
  tunnelStatus: TunnelStatus | null;
  setTunnelStatus: (status: TunnelStatus | null) => void;
  /** Un tunnel Wireproxy est en cours d'exécution sur cet ordinateur. */
  tunnelRunning: boolean;
  setTunnelRunning: (running: boolean) => void;
  tunnelExit: TunnelExit | null;
  setTunnelExit: (exit: TunnelExit | null) => void;
  refreshTunnelStatus: () => Promise<void>;
  detail: MediaItem | null;
  /** Open the detail sheet without starting playback. */
  showDetail: (item: MediaItem) => void;
  /** Start the best available playback for a media item. */
  playMedia: (item: MediaItem) => void;
  openDetail: (item: MediaItem) => void;
  closeDetail: () => void;
}

const KEY = 'yazzy-tv-v1';

const DEFAULT_STATE: State = {
  xtream: null,
  m3u: [],
  favorites: [],
  downloads: [],
  radios: [],
};

function loadState(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw) as Partial<State>;
    return {
      xtream: parsed.xtream ?? null,
      m3u: Array.isArray(parsed.m3u) ? parsed.m3u : [],
      favorites: Array.isArray(parsed.favorites) ? parsed.favorites.map(String) : [],
      downloads: Array.isArray(parsed.downloads) ? parsed.downloads : [],
      radios: Array.isArray(parsed.radios) ? parsed.radios : [],
    };
  } catch {
    return DEFAULT_STATE;
  }
}

const StoreContext = createContext<StoreValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(loadState);
  const [player, setPlayer] = useState<PlayerTarget | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [detail, setDetail] = useState<MediaItem | null>(null);
  const [tunnel, setTunnel] = useState<TunnelPrefs>(loadTunnelPrefs);
  const [tunnelStatus, setTunnelStatus] = useState<TunnelStatus | null>(null);
  const [tunnelRunning, setTunnelRunning] = useState(false);
  const [tunnelExit, setTunnelExit] = useState<TunnelExit | null>(lastTunnelExit);

  const tokenMissing = !((import.meta.env.VITE_TMDB_TOKEN as string | undefined)?.trim());

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* stockage plein ou indisponible : on ignore */
    }
  }, [state]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3600);
    return () => clearTimeout(t);
  }, [toast]);

  const notify = useCallback((message: string) => setToast(message), []);

  const tunnelRequest = useRef(0);
  // Évite d'interroger le service de géolocalisation à chaque rafraîchissement.
  const exitProbe = useRef(0);
  // Évite de relancer le tunnel en boucle si le démarrage échoue.
  const restartAttempt = useRef(0);
  const refreshTunnelStatus = useCallback(async () => {
    const requestId = ++tunnelRequest.current;
    const status = await refreshTunnel(tunnel);
    // Ignore une réponse obsolète (démarrage/arrêt plus récent entre-temps).
    if (requestId !== tunnelRequest.current) return;
    setTunnelStatus(status);
    const running = Boolean(status?.wireproxy.running);
    setTunnelRunning(running);
    let exit = status?.exit ?? lastTunnelExit();
    // Au démarrage, le compagnon ne connaît pas encore le pays de sortie :
    // on le vérifie une fois pour pouvoir avertir si ce n'est pas les États-Unis.
    if (running && tunnel.enabled && !exit && Date.now() - exitProbe.current > 300000) {
      exitProbe.current = Date.now();
      try {
        exit = await checkTunnelExit();
      } catch {
        /* vérification impossible : le tunnel reste utilisable */
      }
    }
    setTunnelExit(exit);
    if (running && tunnel.requireUs && exit && !exit.us && !exit.error) {
      setToast(`Tunnel actif mais sortie en ${exit.countryName || exit.country} : choisis un serveur américain.`);
    }

    // Le tunnel est permanent : s'il s'est arrêté (redémarrage du compagnon,
    // réseau, Wireproxy tué), on le relance, sauf arrêt manuel récent.
    const canRestart = Boolean(
      status
      && !running
      && status.wireproxy.installed
      && status.activeProfile
      && !status.companion.demo
      && !isTunnelSuspended(),
    );
    if (canRestart && Date.now() - restartAttempt.current > 45000) {
      restartAttempt.current = Date.now();
      try {
        await startTunnel({
          httpPort: tunnel.httpPort,
          socks5Port: tunnel.socks5Port,
          healthPort: tunnel.healthPort,
          fullTunnel: tunnel.fullTunnel,
        });
        await refreshTunnel(tunnel);
        setTunnelRunning(true);
        setTunnelActive(true);
      } catch {
        /* nouvelle tentative au prochain rafraîchissement */
      }
    }
  }, [tunnel]);

  useEffect(() => {
    void refreshTunnelStatus();
  }, [refreshTunnelStatus]);

  // Auto-démarrage : au lancement de l'application, on demande au compagnon
  // d'activer le tunnel du profil courant (aucun secret côté navigateur).
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    void (async () => {
      const result = await ensureTunnelStarted(tunnel);
      if (!result) return; // compagnon injoignable : pas de repli en direct, la pastille passe « Hors ligne »
      setTunnelStatus(result.status);
      setTunnelRunning(Boolean(result.status.wireproxy.running));
      setTunnelExit(result.exit ?? result.status.exit ?? null);
      if (result.started) {
        const name = result.status.activeProfile?.name ?? 'profil actif';
        setToast(`Tunnel démarré automatiquement · ${name}.`);
      } else if (result.error) {
        setToast(`Tunnel non démarré : ${result.error}`);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    onTunnelLost(() => {
      setTunnelRunning(false);
      setToast('Tunnel interrompu : Yazzy TV tente de le relancer automatiquement.');
    });
    return () => onTunnelLost(null);
  }, []);

  // Rafraîchit l'état du tunnel en arrière-plan pour la pastille de navigation.
  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void refreshTunnelStatus();
    }, 30000);
    return () => clearInterval(timer);
  }, [refreshTunnelStatus]);

  const saveTunnel = useCallback((prefs: TunnelPrefs) => {
    setTunnel(prefs);
    saveTunnelPrefs(prefs);
    setTunnelActive(Boolean(prefs.enabled) && tunnelRunning);
  }, [tunnelRunning]);

  const play = useCallback((target: PlayerTarget) => setPlayer(target), []);
  const closePlayer = useCallback(() => setPlayer(null), []);
  const showDetail = useCallback((item: MediaItem) => setDetail(item), []);
  const playMedia = useCallback((item: MediaItem) => {
    // A positive TMDB id alone does not prove that Fluxora has this title.
    // Only catalogue entries explicitly supplied by Fluxora go straight to its player.
    if (item.sourceName === 'Fluxora' && !item.sourceKind && item.id > 0) {
      const embedUrl = fluxoraEmbedUrl(
        item.id,
        item.type,
        'vf',
        item.fluxoraSeason ?? item.season ?? 1,
        item.fluxoraEpisode ?? item.episode ?? 1,
      );
      setDetail(null);
      play({
        url: embedUrl,
        embedUrl,
        title: item.title,
        poster: item.poster,
        type: item.type,
        downloadName: item.title,
      });
      return;
    }
    if (item.sourceUrl) {
      setDetail(null);
      play({
        url: item.sourceUrl,
        title: item.title,
        poster: item.poster,
        type: item.type,
        isLive: item.sourceKind === 'live',
        downloadName: item.title,
      });
      return;
    }
    setDetail(item);
  }, [play]);
  const openDetail = useCallback((item: MediaItem) => {
    // A movie explicitly supplied by Fluxora goes straight to its player.
    // TMDB-only results keep their detail sheet so metadata and choices remain visible.
    if (item.type === 'movie' && item.sourceName === 'Fluxora' && !item.sourceKind && item.id > 0) {
      playMedia(item);
      return;
    }
    setDetail(item);
  }, [playMedia]);
  const closeDetail = useCallback(() => setDetail(null), []);

  const saveXtream = useCallback((account: XtreamAccount | null) => {
    setState((s) => ({ ...s, xtream: account }));
  }, []);

  const addM3u = useCallback((source: M3uSource) => {
    setState((s) => ({ ...s, m3u: [...s.m3u.filter((m) => m.url !== source.url), source] }));
  }, []);

  const removeM3u = useCallback((id: string) => {
    setState((s) => ({ ...s, m3u: s.m3u.filter((m) => m.id !== id) }));
  }, []);

  const toggleFavorite = useCallback((key: string) => {
    setState((s) => ({
      ...s,
      favorites: s.favorites.includes(key) ? s.favorites.filter((f) => f !== key) : [...s.favorites, key],
    }));
  }, []);

  const isFavorite = useCallback((key: string) => state.favorites.includes(key), [state.favorites]);

  const addDownload = useCallback((item: Omit<DownloadItem, 'id' | 'addedAt'>) => {
    setState((s) => ({
      ...s,
      downloads: [{ ...item, id: uid(), addedAt: Date.now() }, ...s.downloads],
    }));
  }, []);

  const removeDownload = useCallback((id: string) => {
    setState((s) => ({ ...s, downloads: s.downloads.filter((d) => d.id !== id) }));
  }, []);

  const clearDownloads = useCallback(() => setState((s) => ({ ...s, downloads: [] })), []);

  const addRadio = useCallback((radio: Radio) => {
    setState((s) => ({ ...s, radios: [...s.radios.filter((r) => r.id !== radio.id), radio] }));
  }, []);

  const removeRadio = useCallback((id: string) => {
    setState((s) => ({ ...s, radios: s.radios.filter((r) => r.id !== id) }));
  }, []);

  const value = useMemo<StoreValue>(
    () => ({
      ...state,
      player,
      play,
      closePlayer,
      saveXtream,
      addM3u,
      removeM3u,
      toggleFavorite,
      isFavorite,
      addDownload,
      removeDownload,
      clearDownloads,
      addRadio,
      removeRadio,
      notify,
      toast,
      tokenMissing,
      tunnel,
      saveTunnel,
      tunnelStatus,
      setTunnelStatus,
      tunnelRunning,
      setTunnelRunning,
      tunnelExit,
      setTunnelExit,
      refreshTunnelStatus,
      detail,
      showDetail,
      playMedia,
      openDetail,
      closeDetail,
    }),
    [state, player, play, closePlayer, saveXtream, addM3u, removeM3u, toggleFavorite, isFavorite, addDownload, removeDownload, clearDownloads, addRadio, removeRadio, notify, toast, tokenMissing, tunnel, saveTunnel, tunnelStatus, tunnelRunning, tunnelExit, refreshTunnelStatus, detail, showDetail, playMedia, openDetail, closeDetail],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore doit être utilisé dans <StoreProvider>');
  return ctx;
}
