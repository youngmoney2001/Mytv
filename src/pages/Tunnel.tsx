import { useCallback, useEffect, useState } from 'react';
import {
  FaCheck, FaExclamationTriangle, FaGlobeAmericas, FaPlay, FaShieldAlt, FaStop, FaSyncAlt, FaExchangeAlt,
} from 'react-icons/fa';
import { useStore } from '../lib/store';
import { countryName } from '../lib/utils';
import {
  activateProfile,
  checkTunnelExit,
  companionBase,
  companionHasToken,
  setTunnelActive,
  startTunnel,
  stopTunnel,
  suspendTunnel,
  tunnelHealth,
  tunnelScopeLabel,
  type TunnelProfile,
} from '../lib/tunnel';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

type Health = {
  readyz: { status: number; body: string };
  metrics: { lastHandshake: string | null; rxBytes: number | null; txBytes: number | null } | null;
  running: boolean;
} | null;

function formatBytes(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  if (value < 1024) return `${value} o`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} Ko`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} Mo`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} Go`;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'medium' }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function flagOf(country?: string): string {
  const map: Record<string, string> = { US: '🇺🇸', GB: '🇬🇧', CA: '🇨🇦', DE: '🇩🇪', FR: '🇫🇷', NL: '🇳🇱' };
  return country ? map[country] ?? '🌍' : '🌍';
}

export function Tunnel({ go }: { go?: (page: 'settings') => void }) {
  const {
    tunnel, tunnelRunning, tunnelExit, tunnelStatus, setTunnelStatus,
    refreshTunnelStatus, setTunnelRunning, setTunnelExit, saveTunnel, notify,
  } = useStore();
  const [busy, setBusy] = useState<'' | 'start' | 'stop' | 'exit' | 'switch' | 'refresh'>('');
  const [error, setError] = useState('');
  const [health, setHealth] = useState<Health>(null);

  const profiles = tunnelStatus?.profiles ?? [];
  const activeProfile = tunnelStatus?.activeProfile ?? null;

  const refresh = useCallback(async (silent = true) => {
    if (!silent) setBusy('refresh');
    try {
      await refreshTunnelStatus();
      if (tunnelRunning) {
        try {
          const next = await tunnelHealth();
          setHealth(next);
        } catch {
          setHealth(null);
        }
      } else {
        setHealth(null);
      }
    } finally {
      if (!silent) setBusy('');
    }
  }, [refreshTunnelStatus, tunnelRunning]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 15000);
    return () => clearInterval(timer);
  }, [refresh]);

  const handleStart = async () => {
    setBusy('start');
    setError('');
    try {
      const result = await startTunnel({
        httpPort: tunnel.httpPort,
        socks5Port: tunnel.socks5Port,
        healthPort: tunnel.healthPort,
        fullTunnel: tunnel.fullTunnel,
      });
      setTunnelRunning(true);
      setTunnelActive(true);
      if (result.exit) setTunnelExit(result.exit);
      notify(result.message || 'Tunnel démarré.');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setTunnelRunning(false);
      setTunnelActive(false);
    } finally {
      setBusy('');
    }
  };

  const handleStop = async () => {
    setBusy('stop');
    setError('');
    try {
      await stopTunnel();
      // Le tunnel est permanent : un arrêt manuel le suspend deux minutes,
      // puis Yazzy TV le relance automatiquement.
      suspendTunnel(120000);
      setTunnelRunning(false);
      setTunnelExit(null);
      setTunnelActive(false);
      setHealth(null);
      notify('Tunnel arrêté manuellement : Yazzy TV le relance dans deux minutes.');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  };

  const handleExit = async () => {
    setBusy('exit');
    setError('');
    try {
      const exit = await checkTunnelExit();
      setTunnelExit(exit);
      if (exit.error) setError(exit.error);
      else notify(`Sortie confirmée : ${exit.countryName || exit.country} (${exit.ip}).`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  };

  const handleActivate = async (profile: TunnelProfile) => {
    setBusy('switch');
    setError('');
    try {
      const result = await activateProfile(profile.id);
      if (result.exit) setTunnelExit(result.exit);
      const preferred = profile.country === 'GB' ? 'GB' : 'US';
      saveTunnel({ ...tunnel, preferredCountry: preferred, enabled: true });
      setTunnelActive(Boolean(tunnel.enabled));
      notify(`Profil « ${profile.name} » actif${result.started ? ', tunnel relancé' : ''}.`);
      await refresh();
      setTunnelRunning(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  };

  const exitKnown = Boolean(tunnelExit && !tunnelExit.error && tunnelExit.country);
  const state = !tunnelStatus
    ? 'absent'
    : tunnelRunning
      ? exitKnown
        ? `actif:${tunnelExit?.country}`
        : 'actif-inconnu'
      : 'arrete';

  const stateLabel = state === 'absent'
    ? 'Compagnon injoignable'
    : state === 'arrete'
      ? 'Tunnel arrêté'
      : state === 'actif-inconnu'
        ? 'Tunnel actif · sortie non vérifiée'
        : `Tunnel actif · ${tunnelExit?.countryName || countryName(tunnelExit?.country ?? '') || tunnelExit?.country}`;

  const routed = tunnelScopeLabel(tunnel);

  return (
    <div className="page tunnel-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">RÉSEAU</div>
          <h1 className="page-title"><FaGlobeAmericas className="title-icon" /> État du tunnel</h1>
          <p className="page-sub">
            Sortie WireGuard utilisée par Yazzy TV pour les playlists, l’API Xtream et les segments HLS.
            La configuration des profils se fait dans <button type="button" className="link-inline" onClick={() => go?.('settings')}>Paramètres</button>.
          </p>
        </div>
        <Button type="button" variant="secondary" className="btn btn-secondary" onClick={() => void refresh(false)} disabled={busy !== ''}>
          <FaSyncAlt /> {busy === 'refresh' ? 'Actualisation…' : 'Actualiser'}
        </Button>
      </div>

      <Card className={`card-box tunnel-hero shadow-none tunnel-hero-${state.split(':')[0].replace('actif', tunnelExit?.us ? 'us' : 'other')}`}>
        <div className="tunnel-hero-main">
          <span className="tunnel-hero-icon">
            {tunnelRunning ? <FaCheck /> : state === 'absent' ? <FaExclamationTriangle /> : <FaShieldAlt />}
          </span>
          <div>
            <div className="tunnel-hero-state">{stateLabel}</div>
            <div className="tunnel-hero-sub">
              {activeProfile
                ? <>{flagOf(activeProfile.country)} {activeProfile.name} · {activeProfile.endpoint || 'endpoint inconnu'}</>
                : state === 'absent'
                  ? <>Aucune réponse de <code>{companionBase()}</code></>
                  : 'Aucun profil WireGuard actif'}
            </div>
          </div>
        </div>
        <div className="tunnel-hero-actions">
          <Button type="button" variant="default" className="btn btn-primary" onClick={handleStart} disabled={busy !== '' || !tunnelStatus}>
            <FaPlay /> {busy === 'start' ? 'Démarrage…' : 'Démarrer'}
          </Button>
          <Button type="button" variant="ghost" className="btn btn-danger-ghost" onClick={handleStop} disabled={busy !== '' || !tunnelRunning}>
            <FaStop /> Arrêter
          </Button>
          <Button type="button" variant="secondary" className="btn btn-secondary" onClick={handleExit} disabled={busy !== '' || !tunnelRunning}>
            <FaGlobeAmericas /> Vérifier la sortie
          </Button>
        </div>
      </Card>

      {error ? <div className="inline-note tunnel-error"><FaExclamationTriangle /><span>{error}</span></div> : null}
      {tunnelStatus?.companion.demo ? (
        <div className="inline-note tunnel-state tunnel-state-pret">
          <FaExclamationTriangle />
          <span>Compagnon en mode démonstration : proxies directs sans tunnel WireGuard réel.</span>
        </div>
      ) : null}
      {!companionHasToken() && tunnelStatus?.companion.tokenRequired ? (
        <div className="inline-note tunnel-error">
          <FaExclamationTriangle />
          <span>Le compagnon exige un jeton : renseigne <code>VITE_COMPANION_TOKEN</code> au build.</span>
        </div>
      ) : null}

      <div className="tunnel-metrics">
        <Card className="card-box tunnel-metric shadow-none">
          <span className="tunnel-metric-label">IP de sortie</span>
          <span className="tunnel-metric-value">{tunnelExit?.ip || '—'}</span>
          <span className="hint">{exitKnown ? `${tunnelExit?.countryName} (${tunnelExit?.country})` : tunnelRunning ? 'non vérifiée' : 'tunnel arrêté'}</span>
        </Card>
        <Card className="card-box tunnel-metric shadow-none">
          <span className="tunnel-metric-label">Sonde /readyz</span>
          <span className="tunnel-metric-value">
            {health ? (health.readyz.status === 200 ? '200 · OK' : health.readyz.status || 'injoignable') : '—'}
          </span>
          <span className="hint">Wireproxy · port {tunnelStatus?.settings.healthPort ?? tunnel.healthPort}</span>
        </Card>
        <Card className="card-box tunnel-metric shadow-none">
          <span className="tunnel-metric-label">Dernier handshake</span>
          <span className="tunnel-metric-value tunnel-metric-value-sm">{formatDate(health?.metrics?.lastHandshake)}</span>
          <span className="hint">/metrics (clés masquées par Wireproxy)</span>
        </Card>
        <Card className="card-box tunnel-metric shadow-none">
          <span className="tunnel-metric-label">Trafic</span>
          <span className="tunnel-metric-value tunnel-metric-value-sm">
            ↓ {formatBytes(health?.metrics?.rxBytes)} · ↑ {formatBytes(health?.metrics?.txBytes)}
          </span>
          <span className="hint">depuis le démarrage du pair</span>
        </Card>
        <Card className="card-box tunnel-metric shadow-none">
          <span className="tunnel-metric-label">Proxies locaux</span>
          <span className="tunnel-metric-value tunnel-metric-value-sm">
            HTTP {tunnelStatus?.settings.httpPort ?? tunnel.httpPort} · SOCKS5 {tunnelStatus?.settings.socks5Port ?? tunnel.socks5Port}
          </span>
          <span className="hint">pour configurer le navigateur (iframes)</span>
        </Card>
        <Card className="card-box tunnel-metric shadow-none">
          <span className="tunnel-metric-label">Flux routés</span>
          <span className="tunnel-metric-value tunnel-metric-value-sm">{tunnel.fullTunnel ? 'Tous' : 'Sélectif'}</span>
          <span className="hint">{routed}</span>
        </Card>
      </div>

      <Card className="card-box shadow-none">
        <h3><FaExchangeAlt className="title-icon" /> Bascule de serveur</h3>
        <p className="hint">
          Changer de profil réécrit la configuration de Wireproxy et relance le tunnel s’il est actif :
          les flux déjà ouverts doivent être relancés.
        </p>
        {profiles.length ? (
          <div className="tunnel-profiles">
            {profiles.map((profile) => (
              <div className={`tunnel-profile ${profile.id === activeProfile?.id ? 'is-active' : ''}`} key={profile.id}>
                <span className="tunnel-profile-flag">{flagOf(profile.country)}</span>
                <span className="tunnel-profile-main">
                  <strong>{profile.name}</strong>
                  <span className="hint">{profile.country} · {profile.endpoint || 'endpoint inconnu'}</span>
                </span>
                {profile.id === activeProfile?.id ? (
                  <span className="tunnel-profile-badge">Actif</span>
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void handleActivate(profile)}
                    disabled={busy !== ''}
                  >
                    <FaExchangeAlt /> Activer
                  </Button>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="inline-note tunnel-state tunnel-state-pret">
            <FaExclamationTriangle />
            <span>
              Aucun profil enregistré.{' '}
              <button type="button" className="link-inline" onClick={() => go?.('settings')}>Ajoute un serveur États-Unis ou Royaume-Uni</button>.
            </span>
          </div>
        )}
        <div className="form-actions">
          <Button type="button" variant="secondary" className="btn btn-secondary" onClick={() => go?.('settings')}>
            <FaShieldAlt /> Gérer les profils dans Paramètres
          </Button>
        </div>
      </Card>

      <Card className="card-box shadow-none">
        <h3><FaGlobeAmericas className="title-icon" /> Ce qui passe par le tunnel</h3>
        <ul className="tunnel-flow">
          <li>Playlists M3U/M3U8 importées et rafraîchies</li>
          <li>API Xtream (<code>player_api.php</code>) et catalogues du compte</li>
          <li>Manifestes, clés et segments HLS du lecteur (loader hls.js dédié)</li>
          <li>Fichiers MP4 progressifs lus via le relais (requêtes <code>Range</code> conservées)</li>
        </ul>
        <p className="hint">
          Ne passent pas par le tunnel : l’interface, les affiches TMDB et les iframes externes (Fluxora), car un
          navigateur n’applique pas de proxy depuis JavaScript. Pour les iframes, configure le proxy HTTP
          du navigateur sur <code>127.0.0.1:{tunnelStatus?.settings.httpPort ?? tunnel.httpPort}</code>.
        </p>
      </Card>
    </div>
  );
}
