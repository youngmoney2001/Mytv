import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FaCheck, FaExclamationTriangle, FaGlobeAmericas, FaPlay, FaShieldAlt, FaStop, FaSyncAlt,
} from 'react-icons/fa';
import { useStore } from '../lib/store';
import { countryName } from '../lib/utils';
import {
  checkTunnelExit,
  companionBase,
  refreshTunnel,
  saveTunnelConfig,
  setTunnelActive,
  startTunnel,
  stopTunnel,
  tunnelScopeLabel,
  type TunnelConfigInput,
  type TunnelExit,
  type TunnelStatus,
} from '../lib/tunnel';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Busy = '' | 'save' | 'start' | 'stop' | 'exit' | 'status';

const PLACEHOLDER = `[Interface]
Address = 10.2.0.2/32
PrivateKey = <clé privée WireGuard>
DNS = 10.2.0.1

[Peer]
PublicKey = <clé publique du serveur>
Endpoint = us1.mon-fournisseur-vpn.example:51820
AllowedIPs = 0.0.0.0/0
PersistentKeepalive = 25`;

export function TunnelCard() {
  const {
    tunnel, saveTunnel, tunnelRunning, setTunnelRunning, tunnelExit, setTunnelExit, notify,
  } = useStore();

  const [status, setStatus] = useState<TunnelStatus | null>(null);
  const [reachable, setReachable] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<Busy>('');
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');
  const [wgQuick, setWgQuick] = useState('');
  const [password, setPassword] = useState('');
  const [domainText, setDomainText] = useState(tunnel.tunnelDomains.join('\n'));
  const [httpPort, setHttpPort] = useState(String(tunnel.httpPort));
  const [socksPort, setSocksPort] = useState(String(tunnel.socks5Port));
  const [healthPort, setHealthPort] = useState(String(tunnel.healthPort));
  const [username, setUsername] = useState(tunnel.username);
  const fileRef = useRef<HTMLInputElement>(null);

  const loadStatus = async (silent = false) => {
    if (!silent) setBusy('status');
    try {
      const next = await refreshTunnel(tunnel);
      setReachable(Boolean(next));
      setStatus(next);
      if (next) {
        setTunnelRunning(next.wireproxy.running);
        if (next.exit) setTunnelExit(next.exit);
        setHttpPort(String(next.settings.httpPort));
        setSocksPort(String(next.settings.socks5Port));
        setHealthPort(String(next.settings.healthPort));
        setUsername(next.settings.username);
        if (next.settings.tunnelDomains?.length) setDomainText(next.settings.tunnelDomains.join('\n'));
      }
      if (!silent && !next) setReachable(false);
    } catch (cause) {
      setReachable(false);
      if (!silent) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (!silent) setBusy('');
    }
  };

  useEffect(() => {
    void loadStatus(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const payload = useMemo<TunnelConfigInput>(() => ({
    wgQuick: wgQuick.trim() || undefined,
    httpPort: Number(httpPort),
    socks5Port: Number(socksPort),
    healthPort: Number(healthPort),
    fullTunnel: tunnel.fullTunnel,
    tunnelDomains: tunnel.fullTunnel
      ? []
      : domainText.split(/[\n,;]+/).map((value) => value.trim()).filter(Boolean),
    username: username.trim(),
    password: password || undefined,
    logDomains: !tunnel.fullTunnel,
  }), [wgQuick, httpPort, socksPort, healthPort, tunnel.fullTunnel, domainText, username, password]);

  const persistPorts = () => {
    saveTunnel({
      ...tunnel,
      httpPort: Number(httpPort) || tunnel.httpPort,
      socks5Port: Number(socksPort) || tunnel.socks5Port,
      healthPort: Number(healthPort) || tunnel.healthPort,
      tunnelDomains: domainText.split(/[\n,;]+/).map((value) => value.trim()).filter(Boolean),
      username: username.trim(),
    });
  };

  const handleSave = async () => {
    setBusy('save');
    setError('');
    setOutput('');
    try {
      persistPorts();
      const result = await saveTunnelConfig(payload);
      setOutput(result.output || '');
      if (result.ok) {
        notify('Configuration WireGuard enregistrée et validée par Wireproxy.');
        setPassword('');
        setWgQuick('');
      } else {
        setError(result.message || 'Configuration refusée par Wireproxy.');
      }
      await loadStatus(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  };

  const handleStart = async () => {
    setBusy('start');
    setError('');
    setOutput('');
    try {
      persistPorts();
      const result = await startTunnel(payload);
      setTunnelRunning(true);
      setPassword('');
      setWgQuick('');
      if (result.exit) {
        setTunnelExit(result.exit);
        if (tunnel.requireUs && !result.exit.us) {
          setError(
            `Le tunnel fonctionne, mais la sortie est en ${result.exit.countryName || result.exit.country || 'pays inconnu'}. `
            + 'Choisis un serveur américain dans ta configuration WireGuard.',
          );
        }
      }
      saveTunnel({ ...tunnel, enabled: true });
      setTunnelActive(true);
      notify(result.message || 'Tunnel WireGuard démarré.');
      await loadStatus(true);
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
      setTunnelRunning(false);
      setTunnelExit(null);
      setTunnelActive(false);
      notify('Tunnel arrêté : les flux repassent en direct.');
      await loadStatus(true);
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
      else if (exit.us) notify('Sortie confirmée : États-Unis.');
      else setError(`Sortie actuelle : ${exit.countryName || exit.country} (${exit.country || '—'}). Ce n’est pas les États-Unis.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setWgQuick(await file.text());
      notify(`Fichier « ${file.name} » chargé : vérifie-le puis démarre le tunnel.`);
    } catch {
      setError('Impossible de lire ce fichier.');
    }
  };

  const exitLabel = useMemo(() => {
    const exit: TunnelExit | null = tunnelExit;
    if (!exit) return '';
    if (exit.error) return 'Sortie non vérifiée';
    const name = exit.countryName || countryName(exit.country) || exit.country || 'inconnue';
    return `${name}${exit.ip ? ` · ${exit.ip}` : ''}`;
  }, [tunnelExit]);

  const usOk = Boolean(tunnelExit?.us);
  const exitKnown = Boolean(tunnelExit && !tunnelExit.error && tunnelExit.country);
  const state: 'absent' | 'pret' | 'actif' | 'actif-inconnu' | 'actif-hors-us' = tunnelRunning
    ? usOk
      ? 'actif'
      : exitKnown
        ? 'actif-hors-us'
        : 'actif-inconnu'
    : reachable
      ? 'pret'
      : 'absent';

  return (
    <Card className="card-box tunnel-settings shadow-none">
      <h3><FaGlobeAmericas className="title-icon" /> Tunnel États-Unis (Wireproxy)</h3>
      <p className="hint">
        Le compagnon local lance Wireproxy et fait sortir les flux Yazzy TV par un serveur WireGuard américain.
        L’interface, elle, reste servie depuis ce navigateur : seuls les flux vidéo, les playlists et l’API Xtream passent par le tunnel.
      </p>

      <div className={`inline-note tunnel-state tunnel-state-${state}`}>
        {state === 'absent' ? <FaExclamationTriangle /> : state === 'actif' ? <FaCheck /> : <FaShieldAlt />}
        <span>
          {state === 'absent'
            ? <>Compagnon injoignable sur <code>{companionBase()}</code>. Lance <code>npm run companion</code> sur cet ordinateur.</>
            : state === 'pret'
              ? 'Compagnon prêt · tunnel arrêté.'
              : state === 'actif'
                ? <>Tunnel actif · sortie États-Unis {exitLabel ? <>· <strong>{exitLabel}</strong></> : null}</>
                : state === 'actif-inconnu'
                  ? 'Tunnel actif · pays de sortie non vérifié. Clique sur « Vérifier la sortie US ».'
                  : <>Tunnel actif, mais la sortie est en <strong>{tunnelExit?.countryName || tunnelExit?.country}</strong>. Choisis un serveur américain dans ta configuration WireGuard.</>}
        </span>
      </div>

      <div className="field">
        <Label htmlFor="tunnel-wg">Configuration WireGuard (.conf de ton fournisseur)</Label>
        <textarea
          id="tunnel-wg"
          className="input tunnel-textarea"
          value={wgQuick}
          onChange={(event) => setWgQuick(event.target.value)}
          placeholder={PLACEHOLDER}
          spellCheck={false}
          rows={8}
        />
        <div className="form-actions tunnel-file-row">
          <input
            ref={fileRef}
            type="file"
            accept=".conf,.txt,text/plain"
            className="sr-only"
            onChange={(event) => void handleFile(event.target.files?.[0])}
          />
          <Button type="button" variant="secondary" size="sm" className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}>
            Importer un fichier .conf
          </Button>
          <span className="hint">La clé privée reste sur cet ordinateur : elle n’est jamais enregistrée dans le navigateur ni dans Git.</span>
        </div>
      </div>

      <div className="form-row">
        <div className="field"><Label htmlFor="tunnel-http">Proxy HTTP local</Label><Input id="tunnel-http" className="input" value={httpPort} onChange={(event) => setHttpPort(event.target.value)} inputMode="numeric" /></div>
        <div className="field"><Label htmlFor="tunnel-socks">Proxy SOCKS5 local</Label><Input id="tunnel-socks" className="input" value={socksPort} onChange={(event) => setSocksPort(event.target.value)} inputMode="numeric" /></div>
        <div className="field"><Label htmlFor="tunnel-health">Santé (/readyz)</Label><Input id="tunnel-health" className="input" value={healthPort} onChange={(event) => setHealthPort(event.target.value)} inputMode="numeric" /></div>
      </div>

      <div className="form-row">
        <div className="field"><Label htmlFor="tunnel-user">Utilisateur proxy (optionnel)</Label><Input id="tunnel-user" className="input" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="off" placeholder="yazzy" /></div>
        <div className="field"><Label htmlFor="tunnel-pass">Mot de passe proxy (optionnel)</Label><Input id="tunnel-pass" className="input" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" placeholder="••••••" /></div>
      </div>

      <label className="tunnel-toggle">
        <input
          type="checkbox"
          checked={tunnel.fullTunnel}
          onChange={(event) => saveTunnel({ ...tunnel, fullTunnel: event.target.checked })}
        />
        <span><strong>Tout le trafic Yazzy TV sort aux États-Unis</strong> — décoche pour ne tunneliser que certains domaines (split routing).</span>
      </label>

      {!tunnel.fullTunnel ? (
        <div className="field">
          <Label htmlFor="tunnel-domains">Domaines à tunneliser (un par ligne)</Label>
          <textarea
            id="tunnel-domains"
            className="input tunnel-textarea tunnel-textarea-sm"
            value={domainText}
            onChange={(event) => setDomainText(event.target.value)}
            placeholder={'mon-fournisseur.example\ncdn-flux.example'}
            spellCheck={false}
            rows={3}
          />
          <span className="hint">Wireproxy accepte une expression par ligne ; Yazzy TV ajoute les sous-domaines automatiquement.</span>
        </div>
      ) : null}

      <label className="tunnel-toggle">
        <input
          type="checkbox"
          checked={tunnel.enabled}
          onChange={(event) => {
            const enabled = event.target.checked;
            saveTunnel({ ...tunnel, enabled });
            setTunnelActive(enabled && tunnelRunning);
          }}
        />
        <span><strong>Router les flux par le tunnel</strong> — {tunnelScopeLabel({ ...tunnel, tunnelDomains: payload.tunnelDomains ?? [] })}.</span>
      </label>

      <div className="form-actions">
        <Button type="button" variant="default" className="btn btn-primary" onClick={handleStart} disabled={busy !== ''}>
          <FaPlay /> {busy === 'start' ? 'Démarrage…' : 'Démarrer le tunnel'}
        </Button>
        <Button type="button" variant="secondary" className="btn btn-secondary" onClick={handleSave} disabled={busy !== ''}>
          <FaShieldAlt /> {busy === 'save' ? 'Validation…' : 'Enregistrer et vérifier'}
        </Button>
        <Button type="button" variant="secondary" className="btn btn-secondary" onClick={handleExit} disabled={busy !== '' || !tunnelRunning}>
          <FaGlobeAmericas /> {busy === 'exit' ? 'Vérification…' : 'Vérifier la sortie US'}
        </Button>
        <Button type="button" variant="ghost" className="btn btn-danger-ghost" onClick={handleStop} disabled={busy !== '' || !tunnelRunning}>
          <FaStop /> Arrêter
        </Button>
        <Button type="button" variant="ghost" className="btn btn-secondary" onClick={() => void loadStatus()} disabled={busy !== ''}>
          <FaSyncAlt /> {busy === 'status' ? 'Actualisation…' : 'Actualiser'}
        </Button>
      </div>

      {error ? <div className="inline-note tunnel-error"><FaExclamationTriangle /><span>{error}</span></div> : null}
      {tunnelRunning ? (
        <div className="connected-source">
          <span className="status-dot" />
          <span>
            Proxy HTTP <code>127.0.0.1:{status?.settings.httpPort ?? httpPort}</code> · SOCKS5 <code>127.0.0.1:{status?.settings.socks5Port ?? socksPort}</code>
            {status?.wireproxy.version ? <> · {status.wireproxy.version}</> : null}
          </span>
        </div>
      ) : null}
      {output || status?.wireproxy.logs?.length ? (
        <details className="tunnel-log">
          <summary>Journal Wireproxy</summary>
          <pre>{[output, ...(status?.wireproxy.logs ?? [])].filter(Boolean).join('\n')}</pre>
        </details>
      ) : null}
      <p className="hint">
        Les iframes (lecteur Fluxora) ne peuvent pas être redirigées par du JavaScript : pour les tunneliser aussi,
        configure ton navigateur sur le proxy HTTP ci-dessus (extension de conteneur, ou paramètres réseau).
      </p>
    </Card>
  );
}
