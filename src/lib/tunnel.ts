/**
 * Client du compagnon local Yazzy TV (dossier `companion/`).
 *
 * Le compagnon pilote Wireproxy (tunnel WireGuard) et expose un relais HTTP :
 *   GET  /companion/status   état du binaire, du processus et de la sortie
 *   POST /companion/config   enregistre + valide la configuration WireGuard
 *   POST /companion/start    démarre le tunnel
 *   POST /companion/stop     arrête le tunnel
 *   GET  /companion/exit     IP/pays de sortie (doit être US)
 *   GET  /companion/health   /readyz + /metrics de Wireproxy
 *   GET  /companion/proxy?url=…  relais d'un flux via le tunnel
 *
 * Le navigateur ne peut pas choisir un proxy en JavaScript : c'est le relais du
 * compagnon qui fait sortir les flux Yazzy TV aux États-Unis.
 */

export type TunnelExit = {
  ip: string;
  country: string;
  countryName: string;
  city?: string;
  org?: string;
  us: boolean;
  checkedAt: string;
  error?: string;
};

export type TunnelStatus = {
  companion: { ok: boolean; version: string; home: string };
  wireproxy: {
    installed: boolean;
    version: string;
    bin: string;
    running: boolean;
    pid: number | null;
    lastError: string;
    logs: string[];
  };
  config: { exists: boolean; wgExists: boolean; path: string };
  settings: {
    httpPort: number;
    socks5Port: number;
    healthPort: number;
    fullTunnel: boolean;
    tunnelDomains: string[];
    username: string;
    logDomains: boolean;
    updatedAt: string | null;
  };
  ports: { http: number; socks5: number; health: number };
  exit: TunnelExit | null;
  ready: boolean;
};

export type TunnelConfigInput = {
  /** Configuration WireGuard au format `wg-quick` (fichier .conf du fournisseur). */
  wgQuick?: string;
  httpPort?: number;
  socks5Port?: number;
  healthPort?: number;
  /** true : tout le trafic sort par le tunnel (États-Unis). */
  fullTunnel?: boolean;
  tunnelDomains?: string[];
  username?: string;
  password?: string;
  logDomains?: boolean;
  resolveStrategy?: 'auto' | 'ipv4' | 'ipv6';
};

export type TunnelResult = {
  ok?: boolean;
  validated?: boolean;
  output?: string;
  warning?: string;
  message: string;
  ports?: { http: number; socks5: number; health: number };
  exit?: TunnelExit | null;
  started?: boolean;
  stopped?: boolean;
  error?: string;
  hint?: string;
};

export type TunnelPrefs = {
  /** Routage des flux par le tunnel activé (persisté, sans secret). */
  enabled: boolean;
  /** Exiger une sortie américaine. */
  requireUs: boolean;
  httpPort: number;
  socks5Port: number;
  healthPort: number;
  fullTunnel: boolean;
  tunnelDomains: string[];
  username: string;
};

export const DEFAULT_TUNNEL_PREFS: TunnelPrefs = {
  enabled: true,
  requireUs: true,
  httpPort: 25345,
  socks5Port: 25344,
  healthPort: 9080,
  fullTunnel: true,
  tunnelDomains: [],
  username: '',
};

const PREFS_KEY = 'yazzy-tunnel-v1';

function defaultBase(): string {
  const configured = (import.meta.env.VITE_COMPANION_URL as string | undefined)?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  // Application ouverte depuis un fichier local (Electron/Tauri) : pas de proxy Vite.
  if (typeof location !== 'undefined' && location.protocol === 'file:') return 'http://127.0.0.1:8787';
  return '/companion';
}

const BASE = defaultBase();

/** Signale au reste de l'application que les flux doivent passer par le tunnel. */
let active = false;
let lastExit: TunnelExit | null = null;
let lastError = '';
let lostHandler: (() => void) | null = null;

export function companionBase(): string {
  return BASE;
}

export function isTunnelActive(): boolean {
  return active;
}

export function setTunnelActive(next: boolean): void {
  active = next;
  if (!next) lastExit = null;
}

export function lastTunnelExit(): TunnelExit | null {
  return lastExit;
}

export function lastTunnelError(): string {
  return lastError;
}

/** Callback appelé si le tunnel tombe pendant une requête (pour prévenir l'UI). */
export function onTunnelLost(handler: (() => void) | null): void {
  lostHandler = handler;
}

export function loadTunnelPrefs(): TunnelPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_TUNNEL_PREFS };
    const parsed = JSON.parse(raw) as Partial<TunnelPrefs>;
    return {
      ...DEFAULT_TUNNEL_PREFS,
      ...parsed,
      // Les secrets ne sont jamais persistés côté navigateur.
      tunnelDomains: Array.isArray(parsed.tunnelDomains) ? parsed.tunnelDomains.map(String) : [],
    };
  } catch {
    return { ...DEFAULT_TUNNEL_PREFS };
  }
}

export function saveTunnelPrefs(prefs: TunnelPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...prefs, enabled: prefs.enabled !== false }));
  } catch {
    /* stockage indisponible : on ignore */
  }
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

async function request<T>(pathname: string, init: RequestInit = {}, timeoutMs = 20000): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.method === 'POST') {
    headers.set('content-type', 'application/json');
    headers.set('x-yazzy-companion', '1');
  }
  let response: Response;
  try {
    response = await fetch(`${BASE}${pathname}`, {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(timeoutMs),
    });
  } catch (cause) {
    throw new Error(
      `Compagnon local injoignable (${BASE}). Lance « npm run companion » sur cet ordinateur pour activer le tunnel États-Unis.`,
    );
  }
  const body = (await response.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (!response.ok && response.status !== 409) {
    throw new Error(body.error || body.message || `Le compagnon a répondu HTTP ${response.status}.`);
  }
  return body;
}

/** Vérifie l'état du compagnon et active/désactive le routage si nécessaire. */
export async function refreshTunnel(prefs: TunnelPrefs = loadTunnelPrefs()): Promise<TunnelStatus | null> {
  try {
    const status = await request<TunnelStatus>('/status', {}, 5000);
    lastExit = status.exit ?? lastExit;
    lastError = '';
    setTunnelActive(Boolean(prefs.enabled) && status.wireproxy.running);
    return status;
  } catch (cause) {
    lastError = errorMessage(cause);
    setTunnelActive(false);
    return null;
  }
}

export function saveTunnelConfig(input: TunnelConfigInput): Promise<TunnelResult> {
  return request<TunnelResult>('/config', { method: 'POST', body: JSON.stringify(input) }, 40000);
}

export function startTunnel(input?: TunnelConfigInput): Promise<TunnelResult> {
  return request<TunnelResult>('/start', { method: 'POST', body: JSON.stringify(input ?? {}) }, 90000);
}

export function stopTunnel(): Promise<TunnelResult> {
  return request<TunnelResult>('/stop', { method: 'POST', body: '{}' }, 20000);
}

export async function checkTunnelExit(): Promise<TunnelExit> {
  const exit = await request<TunnelExit>('/exit', {}, 30000);
  lastExit = exit;
  return exit;
}

export function tunnelHealth(): Promise<{
  readyz: { status: number; body: string };
  metrics: { lastHandshake: string | null; rxBytes: number | null; txBytes: number | null } | null;
  running: boolean;
  exit: TunnelExit | null;
}> {
  return request('/health', {}, 15000);
}

/** URL de relais à utiliser dans `<video>`, `<img>` ou le loader hls.js. */
export function tunnelUrl(url: string): string {
  if (!/^https?:/i.test(url)) return url;
  return `${BASE}/proxy?url=${encodeURIComponent(url)}`;
}

/**
 * `fetch` qui sort par le tunnel américain quand il est actif.
 * En cas de panne du compagnon, on revient en direct et on prévient l'UI.
 */
export async function tunnelFetch(url: string, init?: RequestInit): Promise<Response> {
  if (!active || /^\/tunnel-proxy/.test(url) || !/^https?:/i.test(url)) return fetch(url, init);
  const headers = new Headers(init?.headers);
  headers.set('x-yazzy-companion', '1');
  try {
    const response = await fetch(tunnelUrl(url), { ...init, headers, mode: 'cors', credentials: 'omit' });
    if (response.status === 503) throw new Error('Le tunnel n’est plus actif.');
    return response;
  } catch (cause) {
    lastError = errorMessage(cause);
    setTunnelActive(false);
    lostHandler?.();
    return fetch(url, init);
  }
}

/** Liste lisible des flux routés par le tunnel, pour l'interface. */
export function tunnelScopeLabel(prefs: TunnelPrefs): string {
  if (!prefs.enabled) return 'Flux en direct (tunnel désactivé)';
  if (prefs.fullTunnel) return 'Tous les flux Yazzy TV sortent aux États-Unis';
  return prefs.tunnelDomains.length
    ? `Flux limités à ${prefs.tunnelDomains.length} domaine(s)`
    : 'Aucun domaine configuré';
}
