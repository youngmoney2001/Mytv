import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  FaBars, FaCog, FaDownload, FaFilm, FaFutbol, FaGlobeAmericas, FaHome, FaSearch,
  FaMagic, FaMusic, FaPause, FaPlay, FaTimes, FaTv, FaVideo, FaVolumeUp,
} from 'react-icons/fa';
import { useStore } from '../lib/store';

export type PageId =
  | 'home' | 'tv' | 'sport' | 'films' | 'series' | 'animes' | 'music'
  | 'downloads' | 'search' | 'settings' | 'tunnel';

const PRIMARY_NAV: { id: PageId; label: string; icon: typeof FaHome }[] = [
  { id: 'home', label: 'Accueil', icon: FaHome },
  { id: 'tv', label: 'TV', icon: FaTv },
  { id: 'sport', label: 'Sport', icon: FaFutbol },
  { id: 'films', label: 'Films', icon: FaFilm },
  { id: 'series', label: 'Séries', icon: FaVideo },
  { id: 'animes', label: 'Animés', icon: FaMagic },
  { id: 'music', label: 'Musique', icon: FaMusic },
];

const MOBILE_NAV: { id: PageId; label: string; icon: typeof FaHome }[] = [
  { id: 'home', label: 'Accueil', icon: FaHome },
  { id: 'tv', label: 'TV', icon: FaTv },
  { id: 'films', label: 'Films', icon: FaFilm },
  { id: 'search', label: 'Recherche', icon: FaSearch },
  { id: 'tunnel', label: 'Tunnel', icon: FaGlobeAmericas },
  { id: 'settings', label: 'Sources', icon: FaCog },
];

interface LayoutProps {
  page: PageId;
  setPage: (page: PageId) => void;
  query: string;
  onQueryChange: (query: string) => void;
  onSearch: () => void;
  children: ReactNode;
}

export function Layout({ page, setPage, query, onQueryChange, onSearch, children }: LayoutProps) {
  const { toast, xtream, downloads, m3u, tunnel, tunnelStatus, tunnelRunning, tunnelExit } = useStore();
  const [menuOpen, setMenuOpen] = useState(false);

  // Pastille d'état du tunnel : visible en permanence dans la barre de navigation.
  const tunnelPill = (() => {
    if (!tunnelStatus) {
      return {
        state: 'off',
        label: 'Hors ligne',
        title: 'Compagnon Wireproxy injoignable : aucune lecture possible, Yazzy TV ne bascule pas en direct. Clique pour l’état du tunnel.',
      };
    }
    if (!tunnelRunning) {
      return {
        state: 'idle',
        label: 'Relance…',
        title: `Tunnel arrêté${tunnelStatus.activeProfile ? ` (profil ${tunnelStatus.activeProfile.name})` : ''} : Yazzy TV le relance automatiquement, aucune bascule en direct.`,
      };
    }
    const country = tunnelExit?.country;
    const flags: Record<string, string> = { US: '🇺🇸', GB: '🇬🇧', CA: '🇨🇦', DE: '🇩🇪', FR: '🇫🇷', NL: '🇳🇱' };
    if (country) {
      return {
        state: tunnelExit?.us ? 'us' : tunnelExit?.uk ? 'uk' : 'other',
        label: `${flags[country] ?? '🌍'} ${country}`,
        title: `Tunnel actif · sortie ${tunnelExit?.countryName || country}${tunnelExit?.ip ? ` (${tunnelExit.ip})` : ''}`,
      };
    }
    return {
      state: 'on',
      label: tunnelStatus.activeProfile ? tunnelStatus.activeProfile.country : 'Tunnel',
      title: `Tunnel actif${tunnelStatus.activeProfile ? ` via ${tunnelStatus.activeProfile.name}` : ''} — sortie non vérifiée`,
    };
  })();

  const navigate = (next: PageId) => {
    setPage(next);
    setMenuOpen(false);
  };

  return (
    <div className="app">
      <header className="topbar">
        <Button className="brand" onClick={() => navigate('home')} aria-label="Yazzy TV · Accueil" variant="ghost" size="unstyled" type="button">
          <span className="brand-mark">
            <img className="brand-logo" src="/yazzy-tv-logo.png" alt="" width="34" height="34" />
          </span>
          <span className="brand-name">Yazzy <span>TV</span></span>
        </Button>

        <Button className="menu-button" onClick={() => setMenuOpen((open) => !open)} aria-label="Ouvrir le menu" variant="ghost" size="unstyled" type="button">
          <FaBars />
        </Button>

        <nav className={`primary-nav ${menuOpen ? 'open' : ''}`} aria-label="Navigation principale">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <Button key={item.id} className={`nav-link ${page === item.id ? 'active' : ''}`} onClick={() => navigate(item.id)} variant="ghost" size="unstyled" type="button">
                <Icon className="nav-icon" />
                <span>{item.label}</span>
              </Button>
            );
          })}
        </nav>

        <div className="topbar-actions">
          <form className="search-box" onSubmit={(event) => { event.preventDefault(); onSearch(); }}>
            <FaSearch />
            <Input
              className="input"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder="Rechercher…"
              aria-label="Rechercher"
            />
            {query ? <Button type="button" className="search-clear" onClick={() => onQueryChange('')} aria-label="Effacer" variant="ghost" size="unstyled"><FaTimes /></Button> : null}
          </form>
          <Button className="icon-button download-button" onClick={() => navigate('downloads')} title="Téléchargements" aria-label="Téléchargements" variant="ghost" size="icon" type="button">
            <FaDownload />
            {downloads.length ? <span className="download-count">{downloads.length}</span> : null}
          </Button>
          <Button
            className={`tunnel-pill tunnel-pill-${tunnelPill.state}`}
            onClick={() => navigate('tunnel')}
            title={tunnelPill.title}
            aria-label={`État du tunnel : ${tunnelPill.title}`}
            variant="ghost"
            size="unstyled"
            type="button"
          >
            <span className="tunnel-pill-dot" />
            <span className="tunnel-pill-label">{tunnelPill.label}</span>
          </Button>
          <Button className="icon-button settings-button" onClick={() => navigate('settings')} title="Paramètres" aria-label="Paramètres" variant="ghost" size="icon" type="button">
            <FaCog />
          </Button>
          <div className={`source-status ${xtream ? 'connected' : ''}`} title={xtream ? `Source : ${xtream.server}` : 'IPTV, catalogue gratuit et sport inclus'}>
            <span className="status-dot" />
            <span>{xtream ? 'Source connectée' : m3u.length ? `${m3u.length} playlist${m3u.length > 1 ? 's' : ''}` : 'TV, catalogue gratuit & sport'}</span>
          </div>
          <Button className="avatar" onClick={() => navigate('settings')} title="Mon espace" aria-label="Mon espace" variant="ghost" size="unstyled" type="button">Y</Button>
        </div>
      </header>

      <main className={`content ${page === 'home' ? 'content-home' : ''}`}>{children}</main>

      <nav className="mobile-nav" aria-label="Navigation mobile">
        {MOBILE_NAV.map((item) => {
          const Icon = item.icon;
          return (
            <Button key={item.id} className={`mobile-nav-item ${page === item.id ? 'active' : ''}`} onClick={() => navigate(item.id)} variant="ghost" size="unstyled" type="button">
              <Icon />
              <small>{item.label}</small>
            </Button>
          );
        })}
      </nav>
      <AudioDock />
      {toast ? <div className="toast" role="status">{toast}</div> : null}
    </div>
  );
}

function AudioDock() {
  const { player, closePlayer } = useStore();
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(0.8);
  const isAudio = player?.type === 'audio';

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !isAudio || !player) return;
    audio.volume = volume;
    setPlaying(false);
    audio.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    return () => {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    };
    // Le volume est géré séparément pour ne pas relancer la radio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAudio, player?.url]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
  }, [volume]);

  if (!isAudio || !player) return null;

  return (
    <div className="player-dock">
      <div className="radio-disc"><FaMusic /></div>
      <div className="dock-info">
        <div className="dock-title">{player.title}</div>
        <div className="dock-sub">Radio · {playing ? 'lecture en cours' : 'lecture en attente'}</div>
      </div>
      <div className="dock-controls">
        <Button
          className="icon-button"
          onClick={() => {
            const audio = audioRef.current;
            if (!audio) return;
            if (audio.paused) { audio.play().then(() => setPlaying(true)).catch(() => undefined); }
            else { audio.pause(); setPlaying(false); }
          }}
          aria-label={playing ? 'Mettre en pause' : 'Lire'}
         variant="ghost" size="icon" type="button">
          {playing ? <FaPause /> : <FaPlay />}
        </Button>
        <FaVolumeUp className="volume-icon" />
        <Slider className="vol" min={0} max={1} step={0.01} value={[volume]} onValueChange={(values) => setVolume(values[0] ?? 0)} thumbLabel="Volume" />
        <Button className="icon-button" onClick={closePlayer} aria-label="Fermer" variant="ghost" size="icon" type="button"><FaTimes /></Button>
      </div>
      <audio ref={audioRef} src={player.url} autoPlay onError={() => setPlaying(false)} />
    </div>
  );
}
