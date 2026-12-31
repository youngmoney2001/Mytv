import { useEffect, useState } from 'react';
import {
  FaCheck, FaCog, FaEye, FaEyeSlash, FaKey, FaLink, FaPlay, FaPlug, FaServer, FaTrash,
} from 'react-icons/fa';
import type { XtreamAccount } from '../types';
import { useStore } from '../lib/store';
import { clientFrom } from '../lib/xtream';
import { fetchM3U, tryHostName } from '../lib/m3u';
import { uid } from '../lib/utils';
import { TunnelCard } from '../components/TunnelCard';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function Settings({ go }: { go?: (page: 'tunnel') => void }) {
  const { xtream, saveXtream, tokenMissing, m3u, addM3u, removeM3u, notify } = useStore();
  const [server, setServer] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sourceName, setSourceName] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');

  useEffect(() => {
    setServer(xtream?.server ?? '');
    setUsername(xtream?.username ?? '');
    setPassword(xtream?.password ?? '');
  }, [xtream]);

  const account = (): XtreamAccount => ({ server: server.trim().replace(/\/+$/, ''), username: username.trim(), password });

  const validateAccount = () => {
    const value = account();
    if (!/^https?:\/\//i.test(value.server) || !value.username || !value.password) {
      notify('Renseigne l’URL du serveur, le nom d’utilisateur et le mot de passe.');
      return null;
    }
    return value;
  };

  const testAndSave = async () => {
    const value = validateAccount();
    if (!value) return;
    setBusy(true);
    try {
      const valid = await clientFrom(value).test();
      if (!valid) throw new Error('Le serveur a refusé ces identifiants.');
      saveXtream(value);
      notify('Connexion Xtream vérifiée et enregistrée.');
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : 'Impossible de tester la connexion. Le serveur doit autoriser CORS.');
    } finally {
      setBusy(false);
    }
  };

  const saveWithoutTest = () => {
    const value = validateAccount();
    if (!value) return;
    saveXtream(value);
    notify('Source enregistrée. Tu pourras la tester depuis cette page.');
  };

  const addPlaylist = async () => {
    const url = sourceUrl.trim();
    if (!/^https?:\/\//i.test(url)) {
      notify('Colle une URL HTTP(S) vers une playlist M3U/M3U8.');
      return;
    }
    setBusy(true);
    try {
      const channels = await fetchM3U(url);
      addM3u({ id: uid(), name: sourceName.trim() || tryHostName(url) || 'Ma playlist', url });
      setSourceName('');
      setSourceUrl('');
      notify(`${channels.length} chaînes importées depuis cette playlist.`);
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : 'Playlist injoignable ou illisible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page settings-page">
      <div className="page-heading">
        <div><div className="eyebrow">CONFIGURATION</div><h1 className="page-title"><FaCog className="title-icon" /> Paramètres</h1><p className="page-sub">Connecte tes sources, garde tes préférences dans ce navigateur et pilote le tunnel États-Unis.</p></div>
      </div>

      <div className="settings-grid">
        <div className="settings-main">
          <Card className="card-box shadow-none">
            <h3><FaKey className="title-icon" /> Métadonnées</h3>
            <p className="hint">{tokenMissing ? 'Le jeton d’API est absent : les métadonnées seront vides, mais le catalogue gratuit et Internet Archive restent utilisables.' : 'Le jeton d’API est configuré dans .env. Les affiches, synopsis et distributions sont chargés depuis le service de métadonnées ; la vidéo vient des lecteurs de sources.'}</p>
            <div className="inline-note"><FaCheck /><span>Le fichier <code>.env</code> reste exclu de Git.</span></div>
          </Card>

          <Card className="card-box fluxora-settings shadow-none">
            <h3><FaPlay className="title-icon" /> Lecture gratuite</h3>
            <p className="hint">Intégré automatiquement pour les films, séries, animés et la TV. Aucune inscription, aucun identifiant et aucune clé publique à configurer.</p>
            <div className="inline-note"><FaCheck /><span>Lecture par iframe et catalogues publics accessibles depuis Yazzy TV.</span></div>
            <a className="text-action fluxora-doc-link" href="https://fluxora.sbs/docs" target="_blank" rel="noreferrer">Consulter la documentation du catalogue</a>
          </Card>

          <Card className="card-box source-settings shadow-none">
            <h3><FaServer className="title-icon" /> Compte Xtream Codes optionnel</h3>
            <p className="hint">Si un fournisseur ou un autre service fournit un accès Xtream Codes avec <code>player_api.php</code>, utilise ces champs. Le lecteur gratuit ci-dessus ne demande pas ces informations.</p>
            <div className="form-row">
              <div className="field"><Label htmlFor="xtream-server">URL du serveur</Label><Input id="xtream-server" className="input" value={server} onChange={(event) => setServer(event.target.value)} placeholder="https://serveur.exemple.com" /></div>
              <div className="field"><Label htmlFor="xtream-username">Nom d’utilisateur</Label><Input id="xtream-username" className="input" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" /></div>
            </div>
            <div className="field">
              <Label htmlFor="xtream-password">Mot de passe</Label>
              <div className="password-field">
                <Input id="xtream-password" className="input" type={showPassword ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
                <Button type="button" variant="secondary" className="btn btn-secondary" onClick={() => setShowPassword((value) => !value)}>{showPassword ? <FaEyeSlash /> : <FaEye />} {showPassword ? 'Masquer' : 'Afficher'}</Button>
              </div>
            </div>
            <div className="form-actions">
              <Button type="button" variant="default" className="btn btn-primary" onClick={testAndSave} disabled={busy}><FaPlug /> {busy ? 'Connexion…' : 'Tester et enregistrer'}</Button>
              <Button type="button" variant="secondary" className="btn btn-secondary" onClick={saveWithoutTest} disabled={busy}>Enregistrer sans tester</Button>
              {xtream ? <Button type="button" variant="ghost" className="btn btn-danger-ghost" onClick={() => { saveXtream(null); notify('Source déconnectée.'); }}><FaTrash /> Déconnecter</Button> : null}
            </div>
            {xtream ? <div className="connected-source"><span className="status-dot" /><span>Source active : <strong>{xtream.server}</strong> · {xtream.username}</span></div> : null}
          </Card>

          <TunnelCard onOpenTunnel={() => go?.('tunnel')} />

          <Card className="card-box shadow-none">
            <h3><FaLink className="title-icon" /> Playlists M3U</h3>
            <p className="hint">La playlist doit être accessible en CORS depuis le navigateur. Les catalogues publics iptv-org de TV et de sport sont déjà embarqués.</p>
            <div className="form-row">
              <div className="field"><Label htmlFor="playlist-name">Nom</Label><Input id="playlist-name" className="input" value={sourceName} onChange={(event) => setSourceName(event.target.value)} placeholder="Ma playlist" /></div>
              <div className="field"><Label htmlFor="playlist-url">URL M3U/M3U8</Label><Input id="playlist-url" className="input" value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} placeholder="https://exemple.com/playlist.m3u" /></div>
            </div>
            <Button type="button" variant="default" size="sm" className="btn btn-primary btn-sm" onClick={addPlaylist} disabled={busy}><FaLink /> Valider et ajouter</Button>

            {m3u.length ? (
              <div className="playlist-list">
                {m3u.map((source) => (
                  <Card className="download-item shadow-none" key={source.id}>
                    <div className="download-item-main"><div className="download-title">{source.name}</div><div className="download-meta download-url">{source.url}</div></div>
                    <Button type="button" variant="ghost" size="icon" className="icon-button danger-icon" onClick={() => removeM3u(source.id)} aria-label="Retirer la playlist"><FaTrash /></Button>
                  </Card>
                ))}
              </div>
            ) : <div className="empty-list">Aucune playlist personnalisée.</div>}
          </Card>
        </div>

        <aside className="settings-aside">
          <Card className="card-box aside-card shadow-none"><div className="aside-icon"><FaServer /></div><h3>Sources gratuites incluses</h3><p>IPTV et sport utilisent iptv-org. Le catalogue gratuit est intégré pour la TV et les médias, et Internet Archive propose des vidéos libres. Les comptes Xtream et tes playlists restent facultatifs.</p><div className="aside-status"><span className={`status-dot on`} />Sources gratuites actives</div></Card>
          <div className="disclaimer">Yazzy TV est une interface de lecture. Utilise uniquement des sources et des contenus pour lesquels tu as les droits.</div>
        </aside>
      </div>
    </div>
  );
}
