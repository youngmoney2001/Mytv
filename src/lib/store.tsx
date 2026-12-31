import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { DownloadItem, MediaItem, M3uSource, Radio, XtreamAccount } from '../types';
import { uid } from './utils';
import { fluxoraEmbedUrl } from './fluxora';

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
  detail: MediaItem | null;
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
  const play = useCallback((target: PlayerTarget) => setPlayer(target), []);
  const closePlayer = useCallback(() => setPlayer(null), []);
  const openDetail = useCallback((item: MediaItem) => {
    setDetail(item);
    // Les films Fluxora s'ouvrent directement dans un onglet au clic.
    // Cela évite de faire passer la demande de pop-up par une iframe imbriquée.
    if (item.type !== 'movie' || item.id <= 0 || item.sourceKind || typeof window === 'undefined') return;
    const embedUrl = fluxoraEmbedUrl(
      item.id,
      item.type,
      'vf',
      item.fluxoraSeason ?? item.season ?? 1,
      item.fluxoraEpisode ?? item.episode ?? 1,
    );
    setPlayer(null);
    const newWindow = window.open(embedUrl, '_blank');
    if (newWindow) {
      try { newWindow.opener = null; } catch { /* certains navigateurs limitent cet accès */ }
    }
  }, []);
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
      detail,
      openDetail,
      closeDetail,
    }),
    [state, player, play, closePlayer, saveXtream, addM3u, removeM3u, toggleFavorite, isFavorite, addDownload, removeDownload, clearDownloads, addRadio, removeRadio, notify, toast, tokenMissing, detail, openDetail, closeDetail],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore doit être utilisé dans <StoreProvider>');
  return ctx;
}
