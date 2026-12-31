import type { Channel } from '../types';
import { tunnelFetch } from './tunnel';

/** Parse un contenu M3U / M3U8 en liste de chaînes. */
export function parseM3U(text: string, fallbackCountry = ''): Channel[] {
  const lines = text.split(/\r?\n/);
  const out: Channel[] = [];
  let meta: { name: string; logo: string; tvgId: string; cat: string } | null = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.toUpperCase().startsWith('#EXTINF')) {
      const name = line.slice(line.lastIndexOf(',') + 1).trim();
      meta = {
        name: name || 'Chaîne sans nom',
        logo: /tvg-logo="([^"]*)"/i.exec(line)?.[1] ?? '',
        tvgId: /tvg-id="([^"]*)"/i.exec(line)?.[1] ?? '',
        cat: /group-title="([^"]*)"/i.exec(line)?.[1] ?? 'Général',
      };
    } else if (!line.startsWith('#') && meta) {
      out.push({
        name: meta.name,
        url: line,
        country: fallbackCountry,
        logo: meta.logo,
        tvgId: meta.tvgId,
        cat: meta.cat,
        source: 'playlist',
      });
      meta = null;
    }
  }
  return out;
}

/**
 * Charge une playlist M3U depuis une URL (depuis le navigateur).
 * Passe par le tunnel WireGuard quand il est actif : la playlist est alors
 * téléchargée depuis l'IP américaine, ce que certains fournisseurs exigent.
 */
export async function fetchM3U(url: string): Promise<Channel[]> {
  const res = await tunnelFetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} en chargeant la playlist`);
  const text = await res.text();
  if (!text.includes('#EXTM3U') && !text.includes('#EXTINF')) {
    throw new Error('Le fichier ne ressemble pas à une playlist M3U');
  }
  const name = tryHostName(url);
  return parseM3U(text, name);
}

export function tryHostName(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').split('.')[0];
  } catch {
    return '';
  }
}

/** Détecte si une URL est une playlist M3U distante. */
export function looksLikeM3U(url: string): boolean {
  return /\.m3u8?(\?|#|$)/i.test(url);
}
