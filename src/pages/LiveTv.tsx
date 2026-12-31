import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useEffect, useMemo, useState } from 'react';
import type { IconType } from 'react-icons';
import {
  FaChild, FaCog, FaFilm, FaListUl, FaLink, FaMusic, FaNewspaper, FaPlay, FaPlug, FaSearch,
  FaServer, FaTv,
} from 'react-icons/fa';
import type { Channel } from '../types';
import { ChannelCard, ChannelRow, EmptyState, Spinner } from '../components/Cards';
import { useStore } from '../lib/store';
import { fetchM3U } from '../lib/m3u';
import { loadLiveChannels } from '../lib/catalog';
import { fetchFluxoraTvChannels } from '../lib/fluxora';
import type { PageId } from '../components/Layout';
import tvData from '../data/tv.json';

const IPTV_CHANNELS = tvData as Channel[];

interface CategoryOption {
  id: string;
  label: string;
  icon: IconType;
  count: number;
}

const CATEGORY_LABELS: Record<string, string> = {
  news: 'Actualités',
  cinema: 'Cinéma',
  divertissement: 'Divertissement',
  documentaire: 'Documentaires',
  musique: 'Musique',
  kids: 'Jeunesse',
  iptv: 'IPTV / Catalogue gratuit',
};

function categoryIcon(category: string): IconType {
  if (category === 'news') return FaNewspaper;
  if (category === 'cinema') return FaFilm;
  if (category === 'musique') return FaMusic;
  if (category === 'kids') return FaChild;
  if (category === 'documentaire') return FaTv;
  return FaListUl;
}

export function LiveTv({ go }: { go: (page: PageId) => void }) {
  const { play, m3u, xtream, notify } = useStore();
  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [visible, setVisible] = useState(60);
  const [extra, setExtra] = useState<Record<string, Channel[]>>({});
  const [loadingPlaylists, setLoadingPlaylists] = useState(false);
  const [sourceLive, setSourceLive] = useState<Channel[]>([]);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState('');
  const [fluxora, setFluxora] = useState<Channel[]>([]);
  const [fluxoraLoading, setFluxoraLoading] = useState(true);
  const [fluxoraMoreLoading, setFluxoraMoreLoading] = useState(false);
  const [fluxoraError, setFluxoraError] = useState('');
  const [fluxoraPage, setFluxoraPage] = useState(1);
  const [fluxoraTotal, setFluxoraTotal] = useState(0);
  const [fluxoraTotalPages, setFluxoraTotalPages] = useState(1);
  const [fluxoraVisible, setFluxoraVisible] = useState(12);
  const [fluxoraAttempt, setFluxoraAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    if (!m3u.length) {
      setExtra({});
      setLoadingPlaylists(false);
      return () => { cancelled = true; };
    }
    setLoadingPlaylists(true);
    Promise.all(m3u.map(async (source) => {
      try {
        return [source.id, await fetchM3U(source.url)] as const;
      } catch (cause) {
        notify(`Playlist « ${source.name} » injoignable : ${cause instanceof Error ? cause.message : 'erreur'}`);
        return [source.id, []] as const;
      }
    })).then((entries) => {
      if (!cancelled) setExtra(Object.fromEntries(entries));
    }).finally(() => { if (!cancelled) setLoadingPlaylists(false); });
    return () => { cancelled = true; };
  }, [m3u, notify]);

  useEffect(() => {
    let cancelled = false;
    setSourceError('');
    if (!xtream) {
      setSourceLive([]);
      setSourceLoading(false);
      return () => { cancelled = true; };
    }
    setSourceLoading(true);
    loadLiveChannels(xtream)
      .then((channels) => { if (!cancelled) setSourceLive(channels); })
      .catch((cause) => { if (!cancelled) setSourceError(cause instanceof Error ? cause.message : 'Source injoignable'); })
      .finally(() => { if (!cancelled) setSourceLoading(false); });
    return () => { cancelled = true; };
  }, [xtream]);

  useEffect(() => {
    let cancelled = false;
    setFluxoraLoading(true);
    setFluxoraError('');
    fetchFluxoraTvChannels(1, 100)
      .then((result) => {
        if (cancelled) return;
        setFluxora(result.channels);
        setFluxoraVisible(12);
        setFluxoraPage(result.page);
        setFluxoraTotal(result.total);
        setFluxoraTotalPages(result.totalPages);
      })
      .catch((cause) => { if (!cancelled) setFluxoraError(cause instanceof Error ? cause.message : 'Catalogue gratuit injoignable'); })
      .finally(() => { if (!cancelled) setFluxoraLoading(false); });
    return () => { cancelled = true; };
  }, [fluxoraAttempt]);

  const loadMoreFluxora = async () => {
    if (fluxoraMoreLoading || fluxoraPage >= fluxoraTotalPages) return;
    setFluxoraMoreLoading(true);
    setFluxoraError('');
    try {
      const result = await fetchFluxoraTvChannels(fluxoraPage + 1, 100);
      setFluxora((current) => [...current, ...result.channels]);
      setFluxoraVisible(fluxora.length + result.channels.length);
      setFluxoraPage(result.page);
      setFluxoraTotal(result.total);
      setFluxoraTotalPages(result.totalPages);
    } catch (cause) {
      setFluxoraError(cause instanceof Error ? cause.message : 'Impossible de charger la page du catalogue');
    } finally {
      setFluxoraMoreLoading(false);
    }
  };

  useEffect(() => setVisible(60), [category, query]);

  const customChannels = useMemo(() => Object.values(extra).flat(), [extra]);
  const allChannels = useMemo(
    () => [...IPTV_CHANNELS, ...fluxora, ...customChannels, ...sourceLive],
    [fluxora, customChannels, sourceLive],
  );
  const categories = useMemo<CategoryOption[]>(() => {
    const counts = new Map<string, number>();
    allChannels.forEach((channel) => {
      const key = (channel.cat || 'TV').toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
    const options: CategoryOption[] = [{ id: 'all', label: 'Toutes les chaînes', icon: FaListUl, count: allChannels.length }];
    Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0])).forEach(([id, count]) => {
      options.push({ id, label: CATEGORY_LABELS[id] ?? id.replace(/^./, (letter) => letter.toUpperCase()), icon: categoryIcon(id), count });
    });
    return options;
  }, [allChannels]);

  const filteredChannels = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return allChannels.filter((channel) => {
      const channelCategory = (channel.cat || 'TV').toLowerCase();
      const matchesCategory = category === 'all' || channelCategory === category;
      const matchesQuery = !needle || `${channel.name} ${channel.cat} ${channel.country}`.toLowerCase().includes(needle);
      return matchesCategory && matchesQuery;
    });
  }, [allChannels, category, query]);

  const playChannel = (channel: Channel) => {
    if (channel.embedUrl) {
      play({
        url: channel.embedUrl,
        embedUrl: channel.embedUrl,
        title: channel.name,
        poster: channel.logo || null,
        type: 'live',
        isLive: true,
        downloadName: channel.name,
      });
      return;
    }
    play({ url: channel.url, title: channel.name, poster: channel.logo || null, type: 'live', isLive: true, downloadName: channel.name });
  };
  const hasUserSources = Boolean(xtream || m3u.length);
  const isLoading = loadingPlaylists || sourceLoading;

  return (
    <div className="page live-tv-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">GUIDE TV</div>
          <h1 className="page-title">Télévision</h1>
          <p className="page-sub">{IPTV_CHANNELS.length} chaînes iptv-org et un catalogue gratuit inclus.</p>
        </div>
        <Button className="btn btn-secondary" onClick={() => go('settings')} variant="secondary" type="button"><FaCog /> Gérer les sources</Button>
      </div>

      <div className="source-bar">
        <div className="source-bar-item"><FaTv /><div><strong>IPTV gratuit</strong><span>{IPTV_CHANNELS.length} chaînes iptv-org</span></div></div>
        <div className="source-bar-item"><FaPlay /><div><strong>Catalogue gratuit</strong><span>{fluxoraLoading ? 'Chargement du catalogue…' : `${fluxoraTotal || fluxora.length} chaînes du catalogue`}</span></div></div>
        <div className="source-bar-item"><FaLink /><div><strong>{xtream ? 'Compte Xtream connecté' : 'Xtream optionnel'}</strong><span>{xtream ? xtream.server.replace(/^https?:\/\//, '') : 'Uniquement si ton fournisseur en fournit un.'}</span></div></div>
        <div className="source-bar-item"><FaServer /><div><strong>{m3u.length} playlist{m3u.length > 1 ? 's' : ''}</strong><span>{allChannels.length} chaînes chargées au total</span></div></div>
      </div>

      {sourceError ? <div className="banner error">{sourceError}</div> : null}

      {!hasUserSources ? (
        <div className="setup-panel compact-setup">
          <div className="setup-icon"><FaPlug /></div>
          <div><h3>Les catalogues gratuits sont déjà configurés</h3><p>IPTV et le catalogue gratuit sont inclus. Les comptes Xtream et tes playlists restent optionnels.</p></div>
          <Button className="btn btn-secondary" onClick={() => go('settings')} variant="secondary" type="button">Gérer mes sources</Button>
        </div>
      ) : null}

      <section className="row fluxora-tv-section">
        <div className="row-head">
          <h2 className="row-title"><FaPlay className="title-icon" /> Catalogue gratuit</h2>
          <span className="result-count">{fluxoraTotal ? `${fluxoraTotal} chaînes` : 'Catalogue gratuit'}</span>
        </div>
        {fluxoraLoading ? <Spinner label="Chargement des chaînes du catalogue…" /> : null}
        {fluxoraError ? (
          <div className="banner error"><span>{fluxoraError}</span><Button className="text-action" onClick={() => setFluxoraAttempt((value) => value + 1)} variant="ghost" size="unstyled" type="button">Réessayer</Button></div>
        ) : null}
        {!fluxoraLoading && fluxora.length ? (
          <>
            <div className="grid channels">{fluxora.slice(0, fluxoraVisible).map((channel, index) => <ChannelCard key={`${channel.embedUrl}-${index}`} channel={channel} onClick={() => playChannel(channel)} />)}</div>
            {fluxoraPage < fluxoraTotalPages ? (
              <div className="load-more"><Button className="btn btn-secondary" onClick={loadMoreFluxora} disabled={fluxoraMoreLoading} variant="secondary" type="button">{fluxoraMoreLoading ? 'Chargement…' : `Charger plus de chaînes (${fluxora.length}/${fluxoraTotal})`}</Button></div>
            ) : null}
          </>
        ) : null}
        {!fluxoraLoading && !fluxoraError && !fluxora.length ? <EmptyState icon={<FaTv />} title="Aucune chaîne du catalogue active" hint="Réessaie plus tard ou utilise le catalogue iptv-org ci-dessous." /> : null}
        <p className="hint fluxora-catalog-note">La présence dans ce catalogue ne garantit pas la lecture. Le lecteur externe affiche son propre message si une chaîne est indisponible ; une publicité peut aussi ouvrir un nouvel onglet.</p>
      </section>

      <div className="tv-workspace">
        <aside className="channel-categories">
          <div className="panel-label">Catégories</div>
          <div className="category-list">
            {categories.map((option) => {
              const Icon = option.icon;
              return (
                <Button key={option.id} className={`category-item ${category === option.id ? 'active' : ''}`} onClick={() => setCategory(option.id)} variant="ghost" size="unstyled" type="button">
                  <Icon /><span>{option.label}</span><small>{option.count}</small>
                </Button>
              );
            })}
          </div>
          <div className="category-note"><FaTv /><span>IPTV et catalogue gratuit inclus. Xtream reste optionnel.</span></div>
        </aside>

        <section className="channel-guide">
          <div className="guide-toolbar">
            <div>
              <h2>{categories.find((option) => option.id === category)?.label ?? 'Chaînes'}</h2>
              <span>{filteredChannels.length} chaîne{filteredChannels.length > 1 ? 's' : ''}</span>
            </div>
            <Label className="guide-search" htmlFor="channel-search"><FaSearch /><Input id="channel-search" className="input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Rechercher une chaîne" aria-label="Rechercher une chaîne" /></Label>
          </div>

          {isLoading ? <Spinner label="Chargement de tes chaînes…" /> : null}
          {!isLoading && filteredChannels.length ? (
            <>
              <div className="channel-list">
                {filteredChannels.slice(0, visible).map((channel, index) => <ChannelRow key={`${channel.url}-${index}`} channel={channel} index={index} onClick={() => playChannel(channel)} />)}
              </div>
              {filteredChannels.length > visible ? <div className="load-more"><Button className="btn btn-secondary" onClick={() => setVisible((value) => value + 60)} variant="secondary" type="button">Afficher plus de chaînes</Button></div> : null}
            </>
          ) : null}

          {!isLoading && !filteredChannels.length ? <EmptyState icon={<FaSearch />} title="Aucune chaîne trouvée" hint="Change de catégorie ou efface la recherche." /> : null}
        </section>
      </div>
    </div>
  );
}
