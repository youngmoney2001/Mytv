/**
 * Client du compagnon Yazzy TV (dossier `companion/`).
 *
 * Le compagnon pilote Wireproxy (tunnel WireGuard) et expose un relais HTTP :
 *   GET  /companion/status              état du binaire, du processus, des profils
 *   GET  /companion/profiles            profils WireGuard (États-Unis, Royaume-Uni…)
 *   POST /companion/profiles            ajout / mise à jour d'un profil
 *   POST /companion/profiles/activate   bascule US ↔ UK
 *   POST /companion/profiles/delete     suppression d'un profil
 *   POST /companion/start|stop|config   cycle de vie du tunnel
 *   GET  /companion/exit|health         pays de sortie, /readyz, /metrics
 *   GET  /companion/proxy?url=…         relais d'un flux via le tunnel
 *
 * Le navigateur ne peut pas choisir un proxy en JavaScript : c'est le relais du
 * compagnon qui fait sortir les flux Yazzy TV aux États-Unis ou au Royaume-Uni.
 */

export type TunnelExit = {
  ip: string;
  country: string;
  countryName: string;
  city?: string;
  org?: string;
  us: boolean;
  uk?: boolean;
  checkedAt: string;
  error?: string;
};

export type TunnelProfile = {
  id: string;
  name: string;
  country: string;
  countryLabel: string;
  endpoint: string;
  allowedIps: string;
  fullTunnel: boolean;
  updatedAt?: string;
};

export type TunnelStatus = {
  companion: {
    ok: boolean;
    version: string;
    home: string;
    pid: number;
    /** Le compagnon démarre le tunnel tout seul à son lancement (YAZZY_AUTOSTART). */
    autostart?: boolean;
    tokenRequired?: boolean;
    exposed?: boolean;
    /** Le compagnon utilise le faux Wireproxy de démonstration (aucun tunnel réel). */
    demo?: boolean;
  };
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
  profiles: TunnelProfile[];
  activeProfile: TunnelProfile | null;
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
  name?: string;
  country?: string;
  httpPort?: number;
  socks5Port?: number;
  healthPort?: number;
  /** true : tout le trafic sort par le tunnel (États-Unis / Royaume-Uni). */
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
  profile?: TunnelProfile | null;
  activeProfile?: TunnelProfile | null;
  profiles?: TunnelProfile[];
  active?: string | null;
  started?: boolean;
  stopped?: boolean;
  exit?: TunnelExit | null;
  error?: string;
  hint?: string;
};

export type TunnelPrefs = {
  /**
   * Routage des flux par le tunnel. Yazzy TV considère le tunnel comme
   * permanent : cette valeur est toujours `true` (conservée pour la compatibilité
   * des préférences déjà enregistrées dans le navigateur).
   */
  enabled: boolean;
  /** Exiger une sortie américaine. */
  requireUs: boolean;
  /** Pays souhaité pour la bascule rapide US/UK. */
  preferredCountry: 'US' | 'GB';
  /** Le tunnel est relancé automatiquement s'il s'arrête (toujours vrai). */
  autoStart: boolean;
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
  preferredCountry: 'US',
  autoStart: true,
  httpPort: 25345,
  socks5Port: 25344,
  healthPort: 9080,
  fullTunnel: true,
  tunnelDomains: [],
  username: '',
};

const PREFS_KEY = 'yazzy-tunnel-v1';
const TOKEN = ((import.meta.env.VITE_COMPANION_TOKEN as string | undefined) ?? '').trim();

function defaultBase(): string {
  const configured = (import.meta.env.VITE_COMPANION_URL as string | undefined)?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  // Application ouverte depuis un fichier local (Electron/Tauri) : pas de proxy Vite.
  if (typeof location !== 'undefined' && location.protocol === 'file:') return 'http://127.0.0.1:8787';
  // Sinon : relais /companion du serveur Vite en local, ou du reverse proxy en production.
  return '/companion';
}

const BASE = defaultBase();

/** Signale au reste de l'application que les flux doivent passer par le tunnel. */
let active = false;
let lastExit: TunnelExit | null = null;
/** Après un arrêt manuel, on laisse respirer l'utilisateur avant de relancer. */
let suspendedUntil = 0;
let lastError = '';
let lostHandler: (() => void) | null = null;

export function companionBase(): string {
  return BASE;
}

/** Jeton configuré côté build (VITE_COMPANION_TOKEN) — jamais une clé privée. */
export function companionHasToken(): boolean {
  return Boolean(TOKEN);
}

export function isTunnelActive(): boolean {
  return active;
}

/** Suspend le redémarrage automatique (arrêt manuel explicite). */
export function suspendTunnel(ms = 120000): void {
  suspendedUntil = Date.now() + ms;
}

export function isTunnelSuspended(): boolean {
  return Date.now() < suspendedUntil;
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
      // Le tunnel est permanent : ces deux valeurs ne peuvent pas être désactivées,
      // même si une ancienne session les avait enregistrées à false.
      enabled: true,
      autoStart: true,
      // Les secrets ne sont jamais persistés côté navigateur.
      tunnelDomains: Array.isArray(parsed.tunnelDomains) ? parsed.tunnelDomains.map(String) : [],
      preferredCountry: parsed.preferredCountry === 'GB' ? 'GB' : 'US',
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

function authHeaders(): Record<string, string> {
  return TOKEN ? { 'x-yazzy-token': TOKEN } : {};
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

async function request<T>(pathname: string, init: RequestInit = {}, timeoutMs = 20000): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('accept', 'application/json');
  if (TOKEN) headers.set('x-yazzy-token', TOKEN);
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
  } catch {
    throw new Error(
      `Compagnon Yazzy TV injoignable (${BASE}). Lance « npm run companion » ou vérifie l’URL du compagnon hébergé.`,
    );
  }
  const body = (await response.json().catch(() => ({}))) as T & { error?: string; message?: string; hint?: string };
  if (response.status === 401) {
    throw new Error(
      'Jeton du compagnon refusé. Renseigne VITE_COMPANION_TOKEN avec la valeur de YAZZY_COMPANION_TOKEN.',
    );
  }
  if (!response.ok && response.status !== 409) {
    const detail = body.error || body.message || `HTTP ${response.status}`;
    throw new Error(body.hint ? `${detail} — ${body.hint}` : detail);
  }
  return body;
}

/** Vérifie l'état du compagnon et active/désactive le routage si nécessaire. */
export async function refreshTunnel(prefs: TunnelPrefs = loadTunnelPrefs()): Promise<TunnelStatus | null> {
  try {
    const status = await request<TunnelStatus>('/status', {}, 6000);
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

/* ---------------------------------------------------------------- profils  */

export type ProfileInput = {
  name: string;
  country: string;
  wgQuick: string;
  activate?: boolean;
};

export function listProfiles(): Promise<{ profiles: TunnelProfile[]; active: string | null }> {
  return request('/profiles', {}, 10000);
}

export function createProfile(input: ProfileInput): Promise<TunnelResult> {
  return request<TunnelResult>('/profiles', { method: 'POST', body: JSON.stringify(input) }, 90000);
}

export function activateProfile(id: string): Promise<TunnelResult> {
  return request<TunnelResult>('/profiles/activate', { method: 'POST', body: JSON.stringify({ id }) }, 120000);
}

export function deleteProfile(id: string): Promise<TunnelResult> {
  return request<TunnelResult>('/profiles/delete', { method: 'POST', body: JSON.stringify({ id }) }, 40000);
}

/**
 * Démarrage automatique au lancement de l'application : si le compagnon répond,
 * qu'un profil existe et que le tunnel est arrêté, on le démarre.
 */
export async function ensureTunnelStarted(
  prefs: TunnelPrefs,
): Promise<{ status: TunnelStatus; exit?: TunnelExit | null; started: boolean; error?: string } | null> {
  const status = await refreshTunnel(prefs);
  if (!status) return null;
  if (status.wireproxy.running) return { status, exit: status.exit, started: false };
  if (!prefs.autoStart || !status.wireproxy.installed || !status.activeProfile) {
    return { status, started: false };
  }
  // Mode démonstration (bac à sable, CI) : on n'active pas un tunnel factice qui
  // ferait passer les flux par une machine sans accès aux sources.
  if (status.companion.demo) {
    return { status, started: false };
  }
  try {
    const result = await startTunnel({
      httpPort: prefs.httpPort,
      socks5Port: prefs.socks5Port,
      healthPort: prefs.healthPort,
      fullTunnel: prefs.fullTunnel,
    });
    const refreshed = await refreshTunnel(prefs);
    return { status: refreshed ?? status, exit: result.exit ?? null, started: Boolean(result.started) };
  } catch (cause) {
    return { status, started: false, error: errorMessage(cause) };
  }
}

/** URL de relais à utiliser dans `<video>`, `<img>` ou le loader hls.js. */
export function tunnelUrl(url: string): string {
  if (!/^https?:/i.test(url)) return url;
  const suffix = TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : '';
  return `${BASE}/proxy?url=${encodeURIComponent(url)}${suffix}`;
}

/**
 * `fetch` qui sort TOUJOURS par le tunnel quand il est actif.
 *
 * Aucun repli silencieux en direct : une requête qui échoue après une nouvelle
 * tentative lève une erreur explicite, pour ne jamais exposer l'IP réelle de
 * l'utilisateur à la place du serveur WireGuard choisi.
 */
export async function tunnelFetch(url: string, init?: RequestInit): Promise<Response> {
  if (!active || !/^https?:/i.test(url)) return fetch(url, init);
  const headers = new Headers(init?.headers);
  headers.set('x-yazzy-companion', '1');
  if (TOKEN) headers.set('x-yazzy-token', TOKEN);
  let lastCause: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(tunnelUrl(url), { ...init, headers, mode: 'cors', credentials: 'omit' });
      if (response.status === 401) throw new Error('Jeton du compagnon refusé.');
      if (response.status === 503) throw new Error('Le tunnel n’est plus actif.');
      return response;
    } catch (cause) {
      lastCause = cause;
      if (attempt === 0) await new Promise((resolve) => { setTimeout(resolve, 400); });
    }
  }
  lastError = errorMessage(lastCause);
  setTunnelActive(false);
  lostHandler?.();
  throw new Error(
    `Tunnel indisponible (${lastError}). Yazzy TV ne bascule pas en direct pour ne pas exposer ton IP réelle : `
    + 'vérifie le compagnon puis réessaie.',
  );
}

/** Liste lisible des flux routés par le tunnel, pour l'interface. */
export function tunnelScopeLabel(prefs: TunnelPrefs): string {
  if (prefs.fullTunnel) return 'Tous les flux Yazzy TV sortent par le serveur choisi';
  return prefs.tunnelDomains.length
    ? `Flux limités à ${prefs.tunnelDomains.length} domaine(s)`
    : 'Aucun domaine configuré';
}
