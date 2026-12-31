import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FaCheck, FaExchangeAlt, FaExclamationTriangle, FaGlobeAmericas, FaPlay, FaPlus, FaShieldAlt, FaStop, FaSyncAlt, FaTrash,
} from 'react-icons/fa';
import { useStore } from '../lib/store';
import { countryName } from '../lib/utils';
import {
  activateProfile,
  checkTunnelExit,
  companionBase,
  companionHasToken,
  createProfile,
  deleteProfile,
  refreshTunnel,
  saveTunnelConfig,
  setTunnelActive,
  startTunnel,
  stopTunnel,
  tunnelScopeLabel,
  type TunnelConfigInput,
  type TunnelExit,
  type TunnelProfile,
  type TunnelStatus,
} from '../lib/tunnel';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Busy = '' | 'save' | 'start' | 'stop' | 'exit' | 'status' | 'profile' | 'switch';

const PLACEHOLDER = `[Interface]
Address = 10.2.0.2/32
PrivateKey = <clé privée WireGuard>
DNS = 10.2.0.1

[Peer]
PublicKey = <clé publique du serveur>
Endpoint = us1.mon-fournisseur-vpn.example:51820
AllowedIPs = 0.0.0.0/0
PersistentKeepalive = 25`;

const COUNTRIES = [
  { code: 'US', label: '🇺🇸 États-Unis' },
  { code: 'GB', label: '🇬🇧 Royaume-Uni' },
  { code: 'CA', label: '🇨🇦 Canada' },
  { code: 'DE', label: '🇩🇪 Allemagne' },
  { code: 'FR', label: '🇫🇷 France' },
  { code: 'NL', label: '🇳🇱 Pays-Bas' },
];

function countryFlag(code: string): string {
  const map: Record<string, string> = { US: '🇺🇸', GB: '🇬🇧', CA: '🇨🇦', DE: '🇩🇪', FR: '🇫🇷', NL: '🇳🇱' };
  return map[code] ?? '🌍';
}

export function TunnelCard({ onOpenTunnel }: { onOpenTunnel?: () => void }) {
  const {
    tunnel, saveTunnel, tunnelRunning, setTunnelRunning, tunnelExit, setTunnelExit, notify,
  } = useStore();

  const [status, setStatus] = useState<TunnelStatus | null>(null);
  const [reachable, setReachable] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<Busy>('');
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');
  const [wgQuick, setWgQuick] = useState('');
  const [profileName, setProfileName] = useState('');
  const [profileCountry, setProfileCountry] = useState(tunnel.preferredCountry);
  const [password, setPassword] = useState('');
  const [domainText, setDomainText] = useState(tunnel.tunnelDomains.join('\n'));
  const [httpPort, setHttpPort] = useState(String(tunnel.httpPort));
  const [socksPort, setSocksPort] = useState(String(tunnel.socks5Port));
  const [healthPort, setHealthPort] = useState(String(tunnel.healthPort));
  const [username, setUsername] = useState(tunnel.username);
  const fileRef = useRef<HTMLInputElement>(null);

  const profiles: TunnelProfile[] = status?.profiles ?? [];
  const activeProfile = status?.activeProfile ?? null;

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

  const settingsPayload = useMemo<TunnelConfigInput>(() => ({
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
  }), [httpPort, socksPort, healthPort, tunnel.fullTunnel, domainText, username, password]);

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

  const handleAddProfile = async () => {
    setBusy('profile');
    setError('');
    setOutput('');
    try {
      persistPorts();
      const result = await createProfile({
        name: profileName.trim() || `Serveur ${profileCountry}`,
        country: profileCountry,
        wgQuick,
        activate: true,
      });
      setOutput(result.output ?? '');
      setWgQuick('');
      setProfileName('');
      setPassword('');
      notify(result.message || 'Profil enregistré et activé.');
      await loadStatus(true);
      if (tunnelRunning) {
        setTunnelRunning(true);
        setTunnelActive(true);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  };

  const handleActivate = async (target: TunnelProfile) => {
    setBusy('switch');
    setError('');
    try {
      const wasRunning = tunnelRunning;
      const result = await activateProfile(target.id);
      const preferred = target.country === 'GB' ? 'GB' : target.country === 'US' ? 'US' : tunnel.preferredCountry;
      saveTunnel({ ...tunnel, preferredCountry: preferred, enabled: true });
      setTunnelActive(true);
      if (result.exit) setTunnelExit(result.exit);
      const label = target.country === 'US' ? '🇺🇸 États-Unis' : target.country === 'GB' ? '🇬🇧 Royaume-Uni' : countryFlag(target.country);
      notify(`${label} : profil « ${target.name} » actif${wasRunning ? ', tunnel relancé' : ''}.`);
      await loadStatus(true);
      setTunnelRunning(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  };

  const handleSwitch = async (country: 'US' | 'GB') => {
    const target = profiles.find((profile) => profile.country === country);
    if (!target) {
      setError(
        country === 'US'
          ? 'Aucun profil américain enregistré : ajoute un serveur WireGuard situé aux États-Unis.'
          : 'Aucun profil britannique enregistré : ajoute un serveur WireGuard situé au Royaume-Uni.',
      );
      return;
    }
    await handleActivate(target);
  };

  const handleDeleteProfile = async (profile: TunnelProfile) => {
    setBusy('profile');
    setError('');
    try {
      const result = await deleteProfile(profile.id);
      notify(`Profil « ${profile.name} » supprimé.`);
      if (result.activeProfile) setTunnelExit(null);
      await loadStatus(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  };

  const handleSave = async () => {
    setBusy('save');
    setError('');
    setOutput('');
    try {
      persistPorts();
      const result = await saveTunnelConfig(settingsPayload);
      setOutput(result.output || '');
      if (result.ok) {
        notify('Réglages du proxy enregistrés et validés par Wireproxy.');
        setPassword('');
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
      const result = await startTunnel(settingsPayload);
      setTunnelRunning(true);
      setPassword('');
      if (result.exit) {
        setTunnelExit(result.exit);
        if (tunnel.requireUs && !result.exit.us && !result.exit.error) {
          setError(
            `Le tunnel fonctionne, mais la sortie est en ${result.exit.countryName || result.exit.country || 'pays inconnu'}. `
            + 'Bascule sur un profil américain.',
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
      else if (exit.uk) notify('Sortie confirmée : Royaume-Uni.');
      else setError(`Sortie actuelle : ${exit.countryName || exit.country} (${exit.country || '—'}).`);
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
      if (!profileName) setProfileName(file.name.replace(/\.(conf|txt)$/i, ''));
      notify(`Fichier « ${file.name} » chargé : vérifie le pays puis ajoute le profil.`);
    } catch {
      setError('Impossible de lire ce fichier.');
    }
  };

  const exitLabel = useMemo(() => {
    const exit: TunnelExit | null = tunnelExit;
    if (!exit || exit.error) return '';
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
      <h3><FaGlobeAmericas className="title-icon" /> Tunnel multi-serveurs (Wireproxy)</h3>
      <p className="hint">
        Le compagnon Yazzy TV lance Wireproxy et fait sortir les flux par un serveur WireGuard
        américain ou britannique. Garde plusieurs profils et bascule d’un pays à l’autre sans
        quitter l’application : playlists, API Xtream et segments HLS suivent le profil actif.
      </p>

      <div className={`inline-note tunnel-state tunnel-state-${state}`}>
        {state === 'absent' ? <FaExclamationTriangle /> : state === 'actif' ? <FaCheck /> : <FaShieldAlt />}
        <span>
          {state === 'absent'
            ? <>Compagnon injoignable sur <code>{companionBase()}</code>. Lance <code>npm run companion</code> ou vérifie <code>VITE_COMPANION_URL</code>.</>
            : state === 'pret'
              ? <>Compagnon prêt · tunnel arrêté{activeProfile ? <> · profil actif <strong>{activeProfile.name}</strong> ({activeProfile.country})</> : ' · aucun profil'}.</>
              : state === 'actif'
                ? <>Tunnel actif · sortie États-Unis {exitLabel ? <>· <strong>{exitLabel}</strong></> : null}</>
                : state === 'actif-inconnu'
                  ? <>Tunnel actif · pays de sortie non vérifié{activeProfile ? <> · <strong>{activeProfile.name}</strong></> : null}. Clique sur « Vérifier la sortie ».</>
                  : <>Tunnel actif, mais la sortie est en <strong>{tunnelExit?.countryName || tunnelExit?.country}</strong>.</>}
        </span>
      </div>

      <div className="tunnel-switch">
        <span className="tunnel-switch-label">Bascule rapide</span>
        {(['US', 'GB'] as const).map((code) => {
          const available = profiles.some((profile) => profile.country === code);
          const isActive = activeProfile?.country === code;
          return (
            <Button
              key={code}
              type="button"
              variant={isActive ? 'default' : 'secondary'}
              size="sm"
              className={`btn btn-sm ${isActive ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => void handleSwitch(code)}
              disabled={busy !== '' || !available}
              title={available
                ? `Activer le profil ${code === 'US' ? 'États-Unis' : 'Royaume-Uni'}`
                : `Ajoute d’abord un profil ${code === 'US' ? 'américain' : 'britannique'}`}
            >
              {code === 'US' ? '🇺🇸' : '🇬🇧'} {code === 'US' ? 'États-Unis' : 'Royaume-Uni'}
              {isActive ? ' · actif' : ''}
            </Button>
          );
        })}
        {busy === 'switch' ? <span className="hint">Bascule et redémarrage du tunnel…</span> : null}
      </div>

      {profiles.length ? (
        <div className="tunnel-profiles">
          {profiles.map((profile) => (
            <div className={`tunnel-profile ${profile.id === activeProfile?.id ? 'is-active' : ''}`} key={profile.id}>
              <span className="tunnel-profile-flag">{countryFlag(profile.country)}</span>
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
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="icon-button"
                aria-label={`Supprimer ${profile.name}`}
                onClick={() => void handleDeleteProfile(profile)}
                disabled={busy !== ''}
              >
                <FaTrash />
              </Button>
            </div>
          ))}
        </div>
      ) : null}

      <div className="field">
        <Label htmlFor="tunnel-wg">Ajouter un serveur (.conf de ton fournisseur WireGuard)</Label>
        <div className="form-row">
          <div className="field">
            <Input
              id="tunnel-profile-name"
              className="input"
              value={profileName}
              onChange={(event) => setProfileName(event.target.value)}
              placeholder="Nom du profil (ex. ProtonVPN US-Est)"
            />
          </div>
          <div className="field">
            <select
              id="tunnel-profile-country"
              className="input"
              value={profileCountry}
              onChange={(event) => setProfileCountry(event.target.value as 'US' | 'GB')}
            >
              {COUNTRIES.map((country) => (
                <option key={country.code} value={country.code}>{country.label}</option>
              ))}
            </select>
          </div>
        </div>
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
          <Button type="button" variant="default" size="sm" className="btn btn-primary btn-sm" onClick={handleAddProfile} disabled={busy !== '' || !wgQuick.trim()}>
            <FaPlus /> {busy === 'profile' ? 'Enregistrement…' : 'Enregistrer et activer ce profil'}
          </Button>
          <span className="hint">La clé privée reste côté compagnon : jamais dans le navigateur ni dans Git.</span>
        </div>
      </div>

      <details className="tunnel-advanced">
        <summary>Réglages du proxy local</summary>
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
          <span><strong>Tout le trafic Yazzy TV sort par le serveur choisi</strong> — décoche pour ne tunneliser que certains domaines.</span>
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
          </div>
        ) : null}
        <div className="form-actions">
          <Button type="button" variant="secondary" className="btn btn-secondary" onClick={handleSave} disabled={busy !== ''}>
            <FaShieldAlt /> {busy === 'save' ? 'Validation…' : 'Enregistrer et vérifier'}
          </Button>
        </div>
      </details>

      <label className="tunnel-toggle">
        <input
          type="checkbox"
          checked={tunnel.autoStart}
          onChange={(event) => saveTunnel({ ...tunnel, autoStart: event.target.checked })}
        />
        <span>
          <strong>Démarrer le tunnel au lancement de l’application</strong> — l’application appelle le compagnon
          dès l’ouverture pour activer le profil {tunnel.preferredCountry === 'GB' ? '🇬🇧 britannique' : '🇺🇸 américain'}.
          {status?.companion.autostart ? ' Le compagnon hébergé démarre aussi son tunnel tout seul (YAZZY_AUTOSTART).' : ''}
        </span>
      </label>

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
        <span><strong>Router les flux par le tunnel</strong> — {tunnelScopeLabel({ ...tunnel, tunnelDomains: settingsPayload.tunnelDomains ?? [] })}.</span>
      </label>

      <div className="form-actions">
        <Button type="button" variant="default" className="btn btn-primary" onClick={handleStart} disabled={busy !== ''}>
          <FaPlay /> {busy === 'start' ? 'Démarrage…' : 'Démarrer le tunnel'}
        </Button>
        <Button type="button" variant="secondary" className="btn btn-secondary" onClick={handleExit} disabled={busy !== '' || !tunnelRunning}>
          <FaGlobeAmericas /> {busy === 'exit' ? 'Vérification…' : 'Vérifier la sortie'}
        </Button>
        <Button type="button" variant="ghost" className="btn btn-danger-ghost" onClick={handleStop} disabled={busy !== '' || !tunnelRunning}>
          <FaStop /> Arrêter
        </Button>
        <Button type="button" variant="ghost" className="btn btn-secondary" onClick={() => void loadStatus()} disabled={busy !== ''}>
          <FaSyncAlt /> {busy === 'status' ? 'Actualisation…' : 'Actualiser'}
        </Button>
        {onOpenTunnel ? (
          <Button type="button" variant="ghost" className="btn btn-secondary" onClick={onOpenTunnel}>
            <FaGlobeAmericas /> État du tunnel
          </Button>
        ) : null}
      </div>

      {error ? <div className="inline-note tunnel-error"><FaExclamationTriangle /><span>{error}</span></div> : null}
      {status?.companion.demo ? (
        <div className="inline-note tunnel-state tunnel-state-pret">
          <FaShieldAlt />
          <span>
            Mode démonstration : le compagnon utilise <code>companion/bin/wireproxy-demo.mjs</code> (aucun tunnel
            WireGuard réel, auto-démarrage désactivé). Installe Wireproxy pour un vrai tunnel.
          </span>
        </div>
      ) : null}
      {!companionHasToken() && status?.companion.tokenRequired ? (
        <div className="inline-note tunnel-error">
          <FaExclamationTriangle />
          <span>Le compagnon exige un jeton : renseigne <code>VITE_COMPANION_TOKEN</code> au build.</span>
        </div>
      ) : null}
      {tunnelRunning ? (
        <div className="connected-source">
          <span className="status-dot" />
          <span>
            HTTP <code>127.0.0.1:{status?.settings.httpPort ?? httpPort}</code> · SOCKS5 <code>127.0.0.1:{status?.settings.socks5Port ?? socksPort}</code>
            {activeProfile ? <> · {activeProfile.country} · {activeProfile.endpoint}</> : null}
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
