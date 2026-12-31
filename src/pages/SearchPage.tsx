import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useEffect, useMemo, useState } from 'react';
import { FaKey, FaSearch, FaTv } from 'react-icons/fa';
import type { Channel, MediaItem } from '../types';
import { searchMulti } from '../lib/tmdb';
import { loadLiveChannels } from '../lib/catalog';
import { fetchM3U } from '../lib/m3u';
import { findFreeMedia } from '../lib/freeMedia';
import { fetchFluxoraReleases, fetchFluxoraTvChannels } from '../lib/fluxora';
import { useStore } from '../lib/store';
import { EmptyState, MediaGrid, Spinner, ChannelCard } from '../components/Cards';
import sportsData from '../data/sports.json';
import tvData from '../data/tv.json';

const SPORTS = sportsData as Channel[];
const IPTV = tvData as Channel[];

export function SearchPage({ query, onQueryChange }: { query: string; onQueryChange: (query: string) => void }) {
  const { openDetail, play, tokenMissing, xtream, m3u } = useStore();
  const [results, setResults] = useState<MediaItem[]>([]);
  const [freeResults, setFreeResults] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [freeError, setFreeError] = useState('');
  const [sourceChannels, setSourceChannels] = useState<Channel[]>([]);
  const [fluxoraChannels, setFluxoraChannels] = useState<Channel[]>([]);
  const [fluxoraError, setFluxoraError] = useState('');
  const [fluxoraMedia, setFluxoraMedia] = useState<MediaItem[]>([]);
  const [fluxoraMediaError, setFluxoraMediaError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchFluxoraTvChannels(1, 100)
      .then((result) => { if (!cancelled) setFluxoraChannels(result.channels); })
      .catch((cause) => { if (!cancelled) setFluxoraError(cause instanceof Error ? cause.message : 'Catalogue gratuit injoignable'); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([fetchFluxoraReleases('movie', 100), fetchFluxoraReleases('tv', 100)])
      .then((results) => {
        if (cancelled) return;
        setFluxoraMedia(results.flatMap((result) => result.status === 'fulfilled' ? result.value : []));
        if (results.every((result) => result.status === 'rejected')) {
          setFluxoraMediaError('Catalogue média gratuit injoignable');
        }
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!xtream && !m3u.length) {
      setSourceChannels([]);
      return () => { cancelled = true; };
    }
    const requests: Promise<Channel[]>[] = [];
    if (xtream) requests.push(loadLiveChannels(xtream).catch(() => []));
    for (const source of m3u) requests.push(fetchM3U(source.url).catch(() => []));
    Promise.all(requests).then((lists) => {
      if (!cancelled) setSourceChannels(lists.flat());
    });
    return () => { cancelled = true; };
  }, [xtream, m3u]);

  const localMatches = useMemo(() => {
    const allChannels = [...SPORTS, ...IPTV, ...fluxoraChannels, ...sourceChannels];
    const needle = query.trim().toLowerCase();
    if (!needle) return allChannels.slice(0, 12);
    return allChannels.filter((channel) => `${channel.name} ${channel.cat} ${channel.country}`.toLowerCase().includes(needle)).slice(0, 36);
  }, [query, sourceChannels, fluxoraChannels]);

  const fluxoraResults = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle.length < 2) return [];
    return fluxoraMedia
      .filter((item) => `${item.title} ${item.originalTitle} ${item.year} ${item.season_name ?? ''}`.toLowerCase().includes(needle))
      .slice(0, 36);
  }, [fluxoraMedia, query]);

  useEffect(() => {
    let cancelled = false;
    const needle = query.trim();
    setError('');
    setFreeError('');
    setResults([]);
    setFreeResults([]);
    if (needle.length < 2) {
      setLoading(false);
      return () => { cancelled = true; };
    }
    setLoading(true);
    const timer = setTimeout(() => {
      const tmdbRequest = tokenMissing ? Promise.resolve([]) : searchMulti(needle);
      Promise.allSettled([tmdbRequest, findFreeMedia(needle, 'movie')]).then(([tmdb, free]) => {
        if (cancelled) return;
        if (tmdb.status === 'fulfilled') setResults(tmdb.value);
        else if (!tokenMissing) setError(tmdb.reason instanceof Error ? tmdb.reason.message : 'Erreur de recherche des métadonnées');
        if (free.status === 'fulfilled') setFreeResults(free.value);
        else setFreeError(free.reason instanceof Error ? free.reason.message : 'Erreur Internet Archive');
        setLoading(false);
      });
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, tokenMissing]);

  const playChannel = (channel: Channel) => {
    if (channel.embedUrl) {
      play({ url: channel.embedUrl, embedUrl: channel.embedUrl, title: channel.name, poster: channel.logo || null, type: 'live', isLive: true, downloadName: channel.name });
      return;
    }
    play({ url: channel.url, title: channel.name, poster: channel.logo || null, type: 'live', isLive: true, downloadName: channel.name });
  };

  return (
    <div className="page search-page">
      <div className="page-heading"><div><div className="eyebrow">RECHERCHE</div><h1 className="page-title">Trouver quelque chose</h1><p className="page-sub">Films, séries, vidéos libres et chaînes-TV de tes sources.</p></div></div>

      <Label className="search-page-input" htmlFor="global-search"><FaSearch /><Input id="global-search" autoFocus className="input" value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder="Film, série, chaîne, discipline…" /></Label>

      {tokenMissing ? <div className="banner"><FaKey /><div>Configure ton jeton d’API dans <code>.env</code> pour rechercher les films et séries. La recherche de chaînes et le catalogue gratuit restent disponibles.</div></div> : null}
      {error ? <div className="banner error">{error}</div> : null}
      {freeError ? <div className="banner error">{freeError}</div> : null}
      {fluxoraError ? <div className="banner error">{fluxoraError}</div> : null}
      {fluxoraMediaError ? <div className="banner error">{fluxoraMediaError}</div> : null}
      {loading ? <Spinner label="Recherche des métadonnées et de vidéos sur Internet Archive…" /> : null}

      {results.length ? <section className="row"><div className="row-head"><h2 className="row-title">Films et séries · métadonnées</h2><span className="result-count">{results.length} résultats</span></div><MediaGrid items={results} onOpen={openDetail} /></section> : null}
      {fluxoraResults.length ? <section className="row"><div className="row-head"><h2 className="row-title">Films et séries · catalogue gratuit</h2><span className="result-count">{fluxoraResults.length} résultats</span></div><MediaGrid items={fluxoraResults} onOpen={openDetail} /></section> : null}
      {freeResults.length ? <section className="row"><div className="row-head"><h2 className="row-title">Vidéos libres · Internet Archive</h2><span className="result-count">{freeResults.length} résultats</span></div><MediaGrid items={freeResults} onOpen={openDetail} /></section> : null}

      <section className="row" style={{ marginTop: 26 }}>
        <div className="row-head"><h2 className="row-title"><FaTv className="title-icon" /> Chaînes</h2><span className="result-count">{localMatches.length}</span></div>
        {localMatches.length ? <div className="grid channels">{localMatches.map((channel, index) => <ChannelCard key={`${channel.name}-${index}`} channel={channel} onClick={() => playChannel(channel)} />)}</div> : <EmptyState icon={<FaSearch />} title="Aucune chaîne correspondante" hint="Essaie un nom de chaîne ou une discipline comme “football”." />}
      </section>

      {!loading && query.trim().length >= 2 && !results.length && !fluxoraResults.length && !freeResults.length && !localMatches.length ? <EmptyState icon={<FaSearch />} title="Aucun résultat" hint="Vérifie l’orthographe ou essaie un autre titre. Une version libre peut ne pas exister sur Internet Archive." /> : null}
    </div>
  );
}
