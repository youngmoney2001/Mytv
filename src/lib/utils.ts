import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Code pays compact pour les interfaces, sans emoji de drapeau. */
export function flag(cc: string): string {
  let code = cc.trim().toUpperCase();
  if (code === 'UK') code = 'GB';
  return /^[A-Z]{2}$/.test(code) ? code : '';
}

export function countryName(cc: string): string {
  let code = cc.trim().toUpperCase();
  if (code === 'UK') code = 'GB';
  if (!/^[A-Z]{2}$/.test(code)) return cc;
  try {
    return new Intl.DisplayNames(['fr'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function debounce<T extends unknown[]>(fn: (...args: T) => void, wait = 350) {
  let t: ReturnType<typeof setTimeout> | undefined;
  return (...args: T) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}

export function formatRuntime(minutes: number | null | undefined): string {
  if (!minutes) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, '0')}`;
}

export function yearOf(date?: string | null): string {
  if (!date) return '';
  return date.slice(0, 4);
}

export function truncate(text: string, n: number): string {
  return text.length > n ? text.slice(0, n - 1).trimEnd() + '…' : text;
}

export function isHls(url: string): boolean {
  return /\.m3u8(\?|$)/i.test(url) || url.includes('m3u8');
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

/** Clé stable pour les favoris TMDB et les contenus d’une source externe. */
export function mediaKey(item: { id: number; type: 'movie' | 'tv'; sourceId?: string; sourceKind?: string; sourceName?: string; fluxoraSeason?: number; fluxoraEpisode?: number }): string {
  if (item.sourceId && item.sourceKind) return `source:${item.sourceKind}:${item.sourceId}`;
  if (item.sourceName === 'Fluxora') {
    return `fluxora:${item.type}:${item.id}:${item.fluxoraSeason ?? 1}:${item.fluxoraEpisode ?? 1}`;
  }
  return `tmdb:${item.type}:${item.id}`;
}
