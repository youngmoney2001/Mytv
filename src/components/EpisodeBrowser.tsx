import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FaCheckCircle, FaExclamationTriangle, FaPlay, FaSyncAlt } from 'react-icons/fa';
import type { MediaItem } from '../types';
import {
  fetchFluxoraAvailability,
  fetchFluxoraSeriesEpisodes,
  fluxoraEmbedUrl,
  type FluxoraAvailability,
  type FluxoraEpisodeRef,
  type FluxoraLanguage,
} from '../lib/fluxora';
import { hasTmdbToken, tvSeasonEpisodes, tvSeasons, type TmdbSeason } from '../lib/tmdb';
import { useStore } from '../lib/store';

interface EpisodeBrowserProps {
  item: MediaItem;
  onPlay?: () => void;
}

type AvailabilityState = 'unknown' | 'checking' | 'playable' | 'unavailable';

/** Ligne d'épisode unifiée (TMDB, Fluxora, ou saisie manuelle). */
interface EpisodeRow {
  season: number;
  episode: number;
  name: string;
  overview: string;
  still: string | null;
  runtime: number | null;
  rating: number;
}

const CONCURRENCY = 3;

/**
 * Série complète : saisons et épisodes TMDB (quand un jeton est configuré),
 * épisodes réellement annoncés par Fluxora, et disponibilité VF/VO vérifiée
 * épisode par épisode. Chaque « Lire » ouvre le lecteur Fluxora avec le bon
 * `season`/`episode` : aucune fiche n'est présentée comme lisible sans preuve.
 */
export function EpisodeBrowser({ item, onPlay }: EpisodeBrowserProps) {
  const { play, notify } = useStore();
  const [lang, setLang] = useState<FluxoraLanguage>('vf');
  const [seasons, setSeasons] = useState<TmdbSeason[]>([]);
  const [season, setSeason] = useState(item.fluxoraSeason ?? item.season ?? 1);
  const [episodes, setEpisodes] = useState<EpisodeRow[]>([]);
  const [fluxoraEpisodes, setFluxoraEpisodes] = useState<FluxoraEpisodeRef[]>([]);
  const [availability, setAvailability] = useState<Record<string, AvailabilityState>>({});
  const [detail, setDetail] = useState('');
  const [loading, setLoading] = useState(true);
  const [episodesLoading, setEpisodesLoading] = useState(false);
  const [checkingSeason, setCheckingSeason] = useState(false);
  const [error, setError] = useState('');

  const key = (s: number, e: number) => `${s}:${e}`;
  const tmdbReady = item.id > 0 && hasTmdbToken();

  // 1. Saisons : TMDB quand le jeton est là, sinon les épisodes annoncés par Fluxora.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setAvailability({});
    const load = async () => {
      const announced = await fetchFluxoraSeriesEpisodes(item.id).catch(() => [] as FluxoraEpisodeRef[]);
      if (!cancelled) setFluxoraEpisodes(announced);
      if (tmdbReady) {
        const result = await tvSeasons(item.id);
        if (cancelled) return;
        setSeasons(result.seasons);
        setDetail(`${result.seasonCount} saison(s) · ${result.episodeCount} épisode(s) annoncés par TMDB`);
        if (result.seasons.length && !result.seasons.some((entry) => entry.seasonNumber === season)) {
          setSeason(result.seasons[0].seasonNumber);
        }
      } else {
        const fromFluxora = [...new Set(announced.map((entry) => entry.season))].sort((a, b) => a - b);
        setSeasons(fromFluxora.map((number) => ({
          seasonNumber: number,
          name: `Saison ${number}`,
          episodeCount: announced.filter((entry) => entry.season === number).length,
          poster: null,
        })));
        setDetail(fromFluxora.length
          ? `${announced.length} épisode(s) annoncés par Fluxora · jeton TMDB absent, liste limitée au catalogue Fluxora`
          : 'Jeton TMDB absent : impossible de lister toutes les saisons. Saisis un numéro d’épisode ci-dessous.');
        if (fromFluxora.length && !fromFluxora.includes(season)) setSeason(fromFluxora[0]);
      }
    };
    void load()
      .catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Liste des saisons indisponible'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, tmdbReady]);

  // 2. Épisodes de la saison choisie.
  useEffect(() => {
    let cancelled = false;
    const fromFluxora = fluxoraEpisodes.filter((entry) => entry.season === season);
    if (!tmdbReady) {
      setEpisodes(fromFluxora.map((entry) => ({
        season: entry.season,
        episode: entry.episode,
        name: entry.title || `Épisode ${entry.episode}`,
        overview: '',
        still: null,
        runtime: null,
        rating: 0,
      })));
      setEpisodesLoading(false);
      return () => { cancelled = true; };
    }
    setEpisodesLoading(true);
    tvSeasonEpisodes(item.id, season)
      .then((list) => {
        if (cancelled) return;
        setEpisodes(list.map((entry): EpisodeRow => ({
          season: entry.seasonNumber,
          episode: entry.episodeNumber,
          name: entry.name,
          overview: entry.overview,
          still: entry.still,
          runtime: entry.runtime,
          rating: entry.rating,
        })));
      })
      .catch((cause) => {
        if (cancelled) return;
        // TMDB peut ne pas connaître une saison qu'annonce Fluxora : on garde
        // au moins les épisodes Fluxora au lieu d'afficher une liste vide.
        setError(cause instanceof Error ? cause.message : 'Épisodes indisponibles');
        setEpisodes(fromFluxora.map((entry) => ({
          season: entry.season,
          episode: entry.episode,
          name: entry.title || `Épisode ${entry.episode}`,
          overview: '',
          still: null,
          runtime: null,
          rating: 0,
        })));
      })
      .finally(() => { if (!cancelled) setEpisodesLoading(false); });
    return () => { cancelled = true; };
  }, [item.id, season, tmdbReady, fluxoraEpisodes]);

  const announcedSet = useMemo(
    () => new Set(fluxoraEpisodes.map((entry) => key(entry.season, entry.episode))),
    [fluxoraEpisodes],
  );

  const verify = useCallback(async (targets: { season: number; episode: number }[]) => {
    const queue = [...targets];
    setAvailability((current) => {
      const next = { ...current };
      queue.forEach((target) => { next[key(target.season, target.episode)] = 'checking'; });
      return next;
    });
    const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      for (;;) {
        const target = queue.shift();
        if (!target) return;
        let state: AvailabilityState = 'unknown';
        try {
          const result: FluxoraAvailability = await fetchFluxoraAvailability(item.id, 'tv', target.season, target.episode);
          const languageOk = result[lang];
          const blocked = result.available === false || result.should_embed === false || languageOk === false;
          state = blocked ? 'unavailable' : languageOk === true ? 'playable' : 'unknown';
        } catch {
          state = 'unknown';
        }
        setAvailability((current) => ({ ...current, [key(target.season, target.episode)]: state }));
      }
    });
    await Promise.all(workers);
  }, [item.id, lang]);

  const checkSeason = async () => {
    if (!episodes.length) return;
    setCheckingSeason(true);
    await verify(episodes.map((entry) => ({ season: entry.season, episode: entry.episode })));
    setCheckingSeason(false);
  };

  const playEpisode = (s: number, e: number, title: string) => {
    const embedUrl = fluxoraEmbedUrl(item.id, 'tv', lang, s, e);
    play({
      url: embedUrl,
      embedUrl,
      title: `${item.title} · S${s} É${e}${title && !title.startsWith('Épisode') ? ` · ${title}` : ''}`,
      poster: item.poster,
      type: 'tv',
      downloadName: item.title,
    });
    onPlay?.();
  };

  const verified = Object.values(availability);
  const playableCount = verified.filter((state) => state === 'playable').length;
  const unavailableCount = verified.filter((state) => state === 'unavailable').length;

  return (
    <section className="episode-browser">
      <div className="episode-browser-head">
        <div>
          <h3><FaPlay className="title-icon" /> Épisodes</h3>
          <p className="hint">
            {detail || 'Sélectionne une saison puis un épisode.'}
            {fluxoraEpisodes.length ? ` · ${fluxoraEpisodes.length} épisode(s) explicitement annoncés par Fluxora` : ''}
          </p>
        </div>
        <div className="episode-browser-controls">
          <Select value={lang} onValueChange={(value) => { setLang(value as FluxoraLanguage); setAvailability({}); }}>
            <SelectTrigger className="input" aria-label="Langue des épisodes"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="vf">VF</SelectItem>
              <SelectItem value="vo">VO</SelectItem>
            </SelectContent>
          </Select>
          {seasons.length > 1 ? (
            <Select value={String(season)} onValueChange={(value) => { setSeason(Number(value)); setAvailability({}); }}>
              <SelectTrigger className="input" aria-label="Saison"><SelectValue /></SelectTrigger>
              <SelectContent>
                {seasons.map((entry) => (
                  <SelectItem key={entry.seasonNumber} value={String(entry.seasonNumber)}>
                    {entry.name} ({entry.episodeCount})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <Button
            type="button"
            className="btn btn-secondary btn-sm"
            variant="secondary"
            size="sm"
            onClick={checkSeason}
            disabled={checkingSeason || !episodes.length}
          >
            {checkingSeason ? <FaSyncAlt className="spin" /> : <FaCheckCircle />} Vérifier la saison
          </Button>
        </div>
      </div>

      {error ? <div className="banner error"><FaExclamationTriangle /><div>{error}</div></div> : null}
      {loading ? <div className="hint">Chargement des saisons…</div> : null}

      {verified.length ? (
        <p className="hint episode-browser-summary">
          {playableCount} lisible(s) en {lang.toUpperCase()} · {unavailableCount} indisponible(s) ·{' '}
          {verified.length - playableCount - unavailableCount} non concluant(s) (l’API peut répondre plus tard).
        </p>
      ) : null}

      <div className="episode-grid">
        {episodesLoading ? <div className="hint">Chargement des épisodes…</div> : null}
        {!episodesLoading && !episodes.length ? (
          <div className="empty-list">Aucun épisode listé pour cette saison. Change de saison ou vérifie le jeton TMDB.</div>
        ) : null}
        {episodes.map((entry) => {
          const state = availability[key(entry.season, entry.episode)] ?? 'unknown';
          const announced = announcedSet.has(key(entry.season, entry.episode));
          return (
            <article className={`episode-card episode-card-${state}`} key={key(entry.season, entry.episode)}>
              <div className="episode-still">
                {entry.still ? <img src={entry.still} alt="" loading="lazy" decoding="async" /> : <span className="episode-still-fallback">S{entry.season} É{entry.episode}</span>}
              </div>
              <div className="episode-card-body">
                <div className="episode-card-title">É{entry.episode} · {entry.name}</div>
                <div className="episode-card-meta">
                  {entry.runtime ? `${entry.runtime} min` : null}
                  {entry.rating ? ` · ★ ${entry.rating.toFixed(1)}` : null}
                </div>
                {entry.overview ? <p className="episode-card-overview">{entry.overview}</p> : null}
                <div className="episode-card-actions">
                  <Button
                    type="button"
                    className="btn btn-primary btn-sm"
                    variant="default"
                    size="sm"
                    onClick={() => playEpisode(entry.season, entry.episode, entry.name)}
                    disabled={state === 'unavailable'}
                  >
                    <FaPlay /> {state === 'unavailable' ? 'Indisponible' : 'Lire'}
                  </Button>
                  <Button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    variant="secondary"
                    size="sm"
                    onClick={() => verify([{ season: entry.season, episode: entry.episode }])}
                    disabled={state === 'checking'}
                    title="Vérifier la disponibilité de cet épisode"
                  >
                    <FaSyncAlt className={state === 'checking' ? 'spin' : undefined} />
                  </Button>
                  {announced ? <Badge variant="outline" className="source-tag">Annoncé Fluxora</Badge> : null}
                  {state === 'playable' ? <Badge variant="outline" className="badge-ok">{lang.toUpperCase()} OK</Badge> : null}
                  {state === 'unavailable' ? <Badge variant="outline" className="badge-ko">Indisponible</Badge> : null}
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {!tmdbReady ? (
        <p className="hint">
          Sans jeton TMDB (<code>VITE_TMDB_TOKEN</code>), seules les saisons annoncées par Fluxora sont listées :
          ajoute le jeton dans les variables d’environnement pour obtenir la série complète.
          <Button
            type="button"
            variant="ghost"
            size="unstyled"
            className="text-action"
            onClick={() => {
              playEpisode(season, Math.max(1, item.fluxoraEpisode ?? item.episode ?? 1), '');
              notify('Épisode lancé depuis le catalogue Fluxora.');
            }}
          >
            Lire l’épisode du catalogue
          </Button>
        </p>
      ) : null}
    </section>
  );
}
