import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FaKey, FaLink, FaPlug, FaPlay, FaExclamationTriangle,
} from 'react-icons/fa';
import type { MediaItem, MediaType } from '../types';
import type { Catalog } from '../lib/catalog';
import { loadCatalog } from '../lib/catalog';
import { fetchFluxoraReleases } from '../lib/fluxora';
import { discoverPage, popularPage, topRatedPage, type PagedItems } from '../lib/tmdb';
import { useStore } from '../lib/store';
import { EmptyState, MediaGrid, Spinner } from '../components/Cards';
import { FreeMediaLibrary } from '../components/FreeMediaLibrary';
import type { PageId } from '../components/Layout';

type CatalogKind = 'films' | 'series' | 'animes';

const COPY: Record<CatalogKind, { title: string; subtitle: string; type: MediaType }> = {
  films: { title: 'Films', subtitle: 'Les nouveautés, les classiques et les valeurs sûres.', type: 'movie' },
  series: { title: 'Séries', subtitle: 'Les séries à suivre, avec leurs saisons et leurs épisodes.', type: 'tv' },
  animes: { title: 'Animés', subtitle: 'Animés japonais et séries d’animation, avec leurs fiches détaillées.', type: 'tv' },
};

export function MediaCatalog({ kind, go }: { kind: CatalogKind; go: (page: PageId) => void }) {
  const { openDetail, xtream, tokenMissing } = useStore();
  const copy = COPY[kind];
  const [sort, setSort] = useState<'popular' | 'top'>('popular');
  const [items, setItems] = useState<MediaItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalResults, setTotalResults] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<Catalog | null>(null);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState('');
  const [fluxoraItems, setFluxoraItems] = useState<MediaItem[]>([]);
  const [fluxoraLoading, setFluxoraLoading] = useState(true);
  const [fluxoraError, setFluxoraError] = useState('');

  // Charge une page TMDB : la première remplace la liste, les suivantes s'ajoutent.
  const loadPage = useCallback(async (targetPage: number, replace: boolean): Promise<void> => {
    const animeParams = { with_genres: 16, sort_by: 'popularity.desc', vote_count_gte: 5 } as const;
    const load = async (): Promise<PagedItems> => {
      if (kind === 'animes') {
        const [shows, movies] = await Promise.all([
          discoverPage('tv', animeParams, targetPage),
          discoverPage('movie', animeParams, targetPage),
        ]);
        const merged = [...shows.items, ...movies.items];
        const seen = new Set<string>();
        return {
          items: merged.filter((item) => {
            const key = `${item.type}:${item.id}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          }),
          page: targetPage,
          totalPages: Math.max(shows.totalPages, movies.totalPages),
          totalResults: shows.totalResults + movies.totalResults,
        };
      }
      return sort === 'top' ? topRatedPage(copy.type, targetPage) : popularPage(copy.type, targetPage);
    };
    if (replace) setLoading(true);
    else setLoadingMore(true);
    setError('');
    try {
      const result = await load();
      setItems((current) => {
        if (replace) return result.items;
        const seen = new Set(current.map((item) => `${item.type}:${item.id}`));
        return [...current, ...result.items.filter((item) => !seen.has(`${item.type}:${item.id}`))];
      });
      setPage(result.page);
      setTotalPages(result.totalPages);
      setTotalResults(result.totalResults);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Erreur de chargement des informations');
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [kind, copy.type, sort]);

  useEffect(() => {
    if (tokenMissing) {
      setItems([]);
      setLoading(false);
      return;
    }
    void loadPage(1, true);
  }, [loadPage, tokenMissing]);

  useEffect(() => {
    let cancelled = false;
    const releaseType = kind === 'films' ? 'movie' : kind === 'animes' ? 'anime' : 'tv';
    setFluxoraItems([]);
    setFluxoraError('');
    setFluxoraLoading(true);
    // 100 = maximum accepté par l'API publique de Fluxora.
    fetchFluxoraReleases(releaseType, 100)
      .then((items) => { if (!cancelled) setFluxoraItems(items); })
      .catch((cause) => { if (!cancelled) setFluxoraError(cause instanceof Error ? cause.message : 'Catalogue gratuit injoignable'); })
      .finally(() => { if (!cancelled) setFluxoraLoading(false); });
    return () => { cancelled = true; };
  }, [kind]);

  useEffect(() => {
    let cancelled = false;
    setSource(null);
    setSourceError('');
    if (!xtream) {
      setSourceLoading(false);
      return () => { cancelled = true; };
    }
    setSourceLoading(true);
    loadCatalog(xtream)
      .then((catalog) => { if (!cancelled) setSource(catalog); })
      .catch((cause) => { if (!cancelled) setSourceError(cause instanceof Error ? cause.message : 'Source injoignable'); })
      .finally(() => { if (!cancelled) setSourceLoading(false); });
    return () => { cancelled = true; };
  }, [xtream]);

  const sourceItems = useMemo(() => {
    if (!source) return [];
    const pool = kind === 'films' ? source.vod : source.series;
    if (kind !== 'animes') return pool;
    return pool.filter((item) => /anim|animation|anime|manga|cartoon/i.test(`${item.title} ${item.genres.join(' ')}`));
  }, [source, kind]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((item) => `${item.title} ${item.originalTitle} ${item.genres.join(' ')}`.toLowerCase().includes(needle));
  }, [items, query]);

  const filteredSource = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return sourceItems;
    return sourceItems.filter((item) => `${item.title} ${item.genres.join(' ')}`.toLowerCase().includes(needle));
  }, [sourceItems, query]);

  const filteredFluxora = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return fluxoraItems;
    return fluxoraItems.filter((item) => `${item.title} ${item.originalTitle} ${item.year}`.toLowerCase().includes(needle));
  }, [fluxoraItems, query]);

  return (
    <div className="page media-catalog-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">CATALOGUE</div>
          <h1 className="page-title">{copy.title}</h1>
          <p className="page-sub">{copy.subtitle}</p>
        </div>
      </div>

      {tokenMissing ? <div className="banner"><FaKey /><div><b>Métadonnées non configurées.</b> Les fiches et affiches seront vides, mais la TV, la musique et la bibliothèque Internet Archive restent utilisables.</div></div> : null}
      {!xtream ? <div className="banner info"><FaPlug /><div>Un catalogue et un lecteur gratuits sont proposés ci-dessous. Un compte Xtream Codes ou une playlist M3U est facultatif si tu veux aussi les médias de ton fournisseur. Les versions libres d’Internet Archive sont également disponibles. <Button variant="ghost" size="unstyled" className="text-action" onClick={() => go('settings')} type="button">Gérer mes sources</Button></div></div> : null}

      {kind !== 'animes' ? (
        <Tabs value={sort} onValueChange={(value) => setSort(value as 'popular' | 'top')}>
          <TabsList className="tabs">
            <TabsTrigger value="popular" className="tab">Populaires</TabsTrigger>
            <TabsTrigger value="top" className="tab">Les mieux notés</TabsTrigger>
          </TabsList>
        </Tabs>
      ) : null}

      <div className="catalog-filter"><Input className="input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Filtrer les ${kind}…`} /></div>

      {loading ? <Spinner label="Chargement du catalogue de métadonnées…" /> : null}
      {error ? <div className="banner error"><FaExclamationTriangle /><div>{error}</div></div> : null}

      {!loading && !error && filtered.length ? (
        <section className="row">
          <div className="row-head">
            <h2 className="row-title">Catalogue de métadonnées</h2>
            <span className="result-count">
              {filtered.length} affiché(s){totalResults ? ` sur ${totalResults.toLocaleString('fr-FR')}` : ''} · page {page}/{totalPages}
            </span>
          </div>
          <MediaGrid items={filtered} onOpen={openDetail} />
          {page < totalPages ? (
            <div className="load-more">
              <Button
                className="btn btn-secondary"
                onClick={() => { void loadPage(page + 1, false); }}
                disabled={loadingMore}
                variant="secondary"
                type="button"
              >
                {loadingMore ? 'Chargement…' : `Afficher plus · page ${page}/${totalPages}`}
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}

      {!loading && !error && !filtered.length && !tokenMissing ? <EmptyState title="Aucun titre trouvé" hint="Essaie un autre mot-clé ou recharge la page." /> : null}

      <section className="row fluxora-catalog">
        <div className="row-head"><h2 className="row-title"><FaPlay className="title-icon" /> Catalogue gratuit</h2><span className="result-count">{filteredFluxora.length} titres du catalogue</span></div>
        {fluxoraLoading ? <Spinner label="Chargement du catalogue gratuit…" /> : null}
        {fluxoraError ? <div className="banner error"><FaExclamationTriangle /><div>{fluxoraError}</div></div> : null}
        {!fluxoraLoading && !fluxoraError && filteredFluxora.length ? <MediaGrid items={filteredFluxora} onOpen={openDetail} /> : null}
        {!fluxoraLoading && !fluxoraError && !filteredFluxora.length ? <EmptyState icon={<FaPlay />} title="Aucun titre du catalogue correspondant" hint="Essaie un autre filtre ou ouvre une fiche détaillée pour vérifier sa disponibilité." /> : null}
        <p className="hint fluxora-catalog-note">Lecture par iframe externe, sans compte. Une entrée de catalogue ou une annonce ne prouve pas la lecture : la disponibilité est vérifiée séparément et peut varier selon la langue et l’épisode.</p>
      </section>

      <FreeMediaLibrary
        type={copy.type}
        onOpen={openDetail}
        autoLoad={kind === 'films'}
        title={kind === 'films' ? 'Vidéos libres · Internet Archive' : 'Chercher une vidéo libre'}
      />

      {xtream ? (
        <section className="row source-catalog">
          <div className="row-head"><h2 className="row-title"><FaLink className="title-icon" /> Ma source</h2>{source ? <span className="result-count">{filteredSource.length} titres</span> : null}</div>
          {sourceLoading ? <Spinner label="Chargement de ta source…" /> : null}
          {sourceError ? <div className="banner error"><FaExclamationTriangle /><div>{sourceError}</div></div> : null}
          {source && filteredSource.length ? <MediaGrid items={filteredSource} onOpen={openDetail} /> : null}
          {source && !filteredSource.length && !sourceLoading ? <EmptyState title={kind === 'animes' ? 'Aucune série d’animation trouvée' : 'Aucun média dans ta source'} hint="Vérifie le compte, les catégories ou utilise une playlist M3U." /> : null}
        </section>
      ) : null}
    </div>
  );
}
