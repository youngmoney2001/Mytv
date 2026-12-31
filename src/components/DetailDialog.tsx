import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useEffect, useMemo, useState } from 'react';
import {
  FaDownload, FaFilm, FaInfoCircle, FaLink, FaPlay, FaRegStar, FaStar, FaTimes, FaExclamationTriangle,
} from 'react-icons/fa';
import type { MediaDetail, MediaItem, XtreamSeriesInfo } from '../types';
import { details, search } from '../lib/tmdb';
import { useStore } from '../lib/store';
import { downloadFile } from '../lib/download';
import { loadCatalog } from '../lib/catalog';
import { findFreeMedia } from '../lib/freeMedia';
import { clientFrom } from '../lib/xtream';
import { isHls, mediaKey } from '../lib/utils';
import { MediaRow, Spinner } from './Cards';
import { FluxoraMediaPlayer } from './FluxoraMediaPlayer';
import { EpisodeBrowser } from './EpisodeBrowser';

function similarity(a: string, b: string): number {
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9àâäéèêëîïôöùûüç]+/gi, ' ').trim();
  const left = new Set(normalize(a).split(' ').filter(Boolean));
  const right = normalize(b).split(' ').filter(Boolean);
  if (!left.size || !right.length) return 0;
  const hits = right.filter((word) => left.has(word)).length;
  return hits / right.length;
}

export function DetailDialog({ item, onClose }: { item: MediaItem; onClose: () => void }) {
  const { play, player, openDetail, notify, isFavorite, toggleFavorite, xtream, tokenMissing, addDownload } = useStore();
  const [current, setCurrent] = useState<MediaItem>(item);
  const [detail, setDetail] = useState<MediaDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [seriesInfo, setSeriesInfo] = useState<XtreamSeriesInfo | null>(null);
  const [seriesLoading, setSeriesLoading] = useState(false);
  const [seriesError, setSeriesError] = useState('');
  const [selectedSeason, setSelectedSeason] = useState('');
  const [busy, setBusy] = useState(false);
  const [freeMatch, setFreeMatch] = useState<MediaItem | null>(null);
  const [freeLoading, setFreeLoading] = useState(() => Boolean(item.title && !item.sourceKind && !(item.type === 'movie' && item.id > 0)));
  const [freeError, setFreeError] = useState('');

  const isSource = Boolean(current.sourceKind);
  const isFluxoraMovie = !isSource && current.type === 'movie' && current.id > 0;
  const currentKey = `${current.id}:${current.type}:${current.fluxoraSeason ?? current.season ?? 1}:${current.fluxoraEpisode ?? current.episode ?? 1}`;
  // A Fluxora/TMDB movie always uses its own player. Never replace it with
  // an Internet Archive result, including when availability cannot be checked.
  const showArchive = !isSource && !isFluxoraMovie && Boolean(current.title);

  useEffect(() => {
    setCurrent(item);
  }, [item]);

  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    setError('');
    setLoading(true);

    const loadMetadata = async () => {
      if (current.sourceKind || current.sourceName === 'Fluxora') {
        // Les cartes Fluxora ont déjà leurs métadonnées publiques. Leur identifiant
        // TMDB sert au lecteur, pas à exiger une fiche TMDB configurée.
        if (!cancelled) setLoading(false);
        return;
      }
      try {
        if (current.id > 0) {
          const result = await details(current.type, current.id);
          if (!cancelled) setDetail(result);
        } else if (!tokenMissing) {
          const results = await search(current.type, current.title);
          if (results.length && !cancelled) {
            const result = await details(results[0].type, results[0].id);
            if (!cancelled) setDetail(result);
          }
        }
      } catch (cause) {
        if (!cancelled && current.id > 0) setError(cause instanceof Error ? cause.message : 'Erreur de chargement des informations');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void loadMetadata();
    return () => { cancelled = true; };
  }, [current, tokenMissing]);

  useEffect(() => {
    setFreeMatch(null);
    setFreeError('');
    if (!current.title || current.sourceKind || isFluxoraMovie) {
      setFreeLoading(false);
      return;
    }
    let cancelled = false;
    setFreeLoading(true);
    findFreeMedia(current.title, current.type, current.year)
      .then((results) => { if (!cancelled && results.length) setFreeMatch({ ...results[0], sourceKind: 'vod' }); })
      .catch((cause) => { if (!cancelled) setFreeError(cause instanceof Error ? cause.message : 'Recherche Archive injoignable'); })
      .finally(() => { if (!cancelled) setFreeLoading(false); });
    return () => { cancelled = true; };
  }, [current.id, current.title, current.type, current.year, current.sourceKind, isFluxoraMovie]);

  useEffect(() => {
    let cancelled = false;
    setSeriesInfo(null);
    setSeriesError('');
    setSelectedSeason('');
    if (current.sourceKind !== 'series' || !xtream) {
      setSeriesLoading(false);
      return () => { cancelled = true; };
    }
    setSeriesLoading(true);
    clientFrom(xtream).seriesInfo(current.sourceId ?? '')
      .then((info) => {
        if (cancelled) return;
        setSeriesInfo(info);
        const firstSeason = info.seasons[0]?.season_number ?? Object.keys(info.episodes ?? {})[0];
        setSelectedSeason(firstSeason == null ? '' : String(firstSeason));
      })
      .catch((cause) => {
        if (!cancelled) setSeriesError(cause instanceof Error ? cause.message : 'Impossible de charger les épisodes.');
      })
      .finally(() => { if (!cancelled) setSeriesLoading(false); });
    return () => { cancelled = true; };
  }, [current.sourceKind, current.sourceId, xtream]);

  const favorite = isFavorite(mediaKey(current));
  const sourceUrl = current.sourceUrl;

  const playUrl = (url: string, title = current.title) => {
    play({
      url,
      title,
      poster: current.poster ?? detail?.poster,
      type: current.sourceKind === 'live' ? 'live' : current.type,
      isLive: current.sourceKind === 'live',
      downloadName: title,
    });
  };

  const handleDownload = async (url: string, title = current.title) => {
    if (isHls(url)) {
      notify('Flux HLS : utilise un outil dédié (yt-dlp, FFmpeg) pour l’enregistrer.');
      return;
    }
    setBusy(true);
    const result = await downloadFile(url, title);
    setBusy(false);
    if (result === 'ok') {
      addDownload({ title, url, poster: current.poster ?? detail?.poster ?? null, type: current.type, size: null, status: 'ready' });
      notify('Téléchargement terminé ou lancé.');
    } else if (result === 'opened') {
      addDownload({ title, url, poster: current.poster ?? detail?.poster ?? null, type: current.type, size: null, status: 'opened' });
      notify('Le fichier s’ouvre dans un onglet : utilise le menu du navigateur pour l’enregistrer.');
    } else if (result === 'failed') {
      notify('Échec du téléchargement. Vérifie que le serveur autorise l’accès.');
    }
  };

  const findOnSource = async () => {
    if (!xtream) {
      notify('Aucun compte Xtream configuré. Le lecteur externe reste disponible.');
      return;
    }
    setBusy(true);
    try {
      const catalog = await loadCatalog(xtream);
      const pool = current.type === 'movie' ? catalog.vod : catalog.series;
      const match = pool
        .map((media) => ({ media, score: similarity(media.title, current.title) }))
        .filter((entry) => entry.score >= 0.55)
        .sort((a, b) => b.score - a.score)[0];
      if (match) {
        setCurrent(match.media);
        notify('Contenu trouvé sur ta source. Vérifie la fiche avant de lancer la lecture.');
      } else {
        notify('Aucun contenu correspondant trouvé sur ta source.');
      }
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : 'Source injoignable.');
    } finally {
      setBusy(false);
    }
  };

  const seasons = useMemo(() => {
    if (!seriesInfo) return [];
    const fromInfo = seriesInfo.seasons ?? [];
    if (fromInfo.length) return fromInfo;
    return Object.keys(seriesInfo.episodes ?? {}).map((number) => ({
      season_number: Number(number),
      name: `Saison ${number}`,
      episode_count: seriesInfo.episodes[number]?.length ?? 0,
    }));
  }, [seriesInfo]);

  const episodes = seriesInfo && selectedSeason ? seriesInfo.episodes?.[selectedSeason] ?? [] : [];
  const title = current.title;
  const poster = current.poster ?? detail?.poster ?? null;
  const backdrop = detail?.backdrop || current.backdrop || null;

  return (
    <Dialog open={!player} onOpenChange={(open) => { if (!open && !player) onClose(); }}>
      <DialogContent
        className="modal detail-modal !z-[100] !gap-0 !p-0"
        overlayClassName="modal-overlay z-[100]"
        showCloseButton={false}
      >
        <div className="modal-head">
          <DialogTitle className="modal-title">{title}</DialogTitle>
          <DialogDescription className="sr-only">Fiche détaillée de {title}</DialogDescription>
          <Button className="btn btn-secondary btn-sm" onClick={() => toggleFavorite(mediaKey(current))} variant="secondary" size="sm" type="button">
            {favorite ? <FaStar /> : <FaRegStar />} Favori
          </Button>
          <DialogClose asChild>
            <Button className="icon-button" aria-label="Fermer" variant="ghost" size="icon" type="button"><FaTimes /></Button>
          </DialogClose>
        </div>

        <div className="modal-body detail-modal-body">
          {isSource ? (
            <div className="banner info">
              <FaLink /><div>
                Contenu de ta source <b>{current.sourceName === 'Fluxora' ? 'Catalogue gratuit' : current.sourceName ?? 'Xtream'}</b>.
                {current.sourceKind === 'series' ? ' Choisis un épisode pour lancer la lecture.' : ''}
              </div>
            </div>
          ) : null}

          {!isSource && current.id > 0 ? (
            current.type === 'tv'
              // Série : saisons et épisodes complets (TMDB + Fluxora), avec
              // vérification de disponibilité avant de promettre la lecture.
              ? <EpisodeBrowser key={`${current.id}:episodes`} item={current} onPlay={onClose} />
              : <FluxoraMediaPlayer key={currentKey} item={current} autoPlay={false} onPlay={onClose} />
          ) : null}

          {error ? <div className="banner error"><FaExclamationTriangle /><div>{error}</div></div> : null}
          {seriesError ? <div className="banner error"><FaExclamationTriangle /><div>{seriesError}</div></div> : null}

          {loading && !detail ? <Spinner label="Chargement des informations…" /> : null}

          {!loading && !detail && !isSource && !error && current.sourceName !== 'Fluxora' ? (
            <div className="empty-list">
              <FaFilm className="empty-icon" />
              <div>Aucune fiche détaillée pour « {title} ».</div>
              {xtream ? <Button className="btn btn-primary" style={{ marginTop: 16 }} onClick={findOnSource} variant="default" type="button">Rechercher sur ma source</Button> : null}
            </div>
          ) : null}

          {showArchive ? (
            <section className="free-media-panel">
              <div className="free-media-heading"><FaPlay /><div><h3>Versions libres sur Internet Archive</h3><p>Le service de métadonnées fournit les informations et l’affiche, pas le fichier vidéo. Un résultat Archive est proposé seulement avec une licence libre ou domaine public identifiée.</p></div></div>
              {freeLoading ? <Spinner label="Recherche de versions libres…" /> : null}
              {freeError ? <div className="banner error"><FaExclamationTriangle /><div>{freeError}</div></div> : null}
              {freeMatch ? (
                <div className="free-match">
                  {freeMatch.poster ? <img src={freeMatch.poster} alt="" className="free-match-poster" /> : null}
                  <div className="free-match-body"><Badge variant="outline" className="source-tag">Licence libre</Badge><h4>{freeMatch.title}</h4><p>{freeMatch.overview || 'Une vidéo publiquement disponible sur Internet Archive.'}</p><Button className="btn btn-primary" onClick={() => { playUrl(freeMatch.sourceUrl || '', freeMatch.title); onClose(); }} disabled={!freeMatch.sourceUrl} variant="default" type="button"><FaPlay /> Lire dans Yazzy TV</Button><Button className="btn btn-secondary" onClick={() => handleDownload(freeMatch.sourceUrl || '', freeMatch.title)} disabled={busy || !freeMatch.sourceUrl} variant="secondary" type="button"><FaDownload /> Télécharger</Button></div>
                </div>
              ) : null}
              {!freeLoading && !freeError && !freeMatch ? <div className="hint">Aucun résultat libre correspondant trouvé. Une version libre peut ne pas être disponible pour ce titre.</div> : null}
            </section>
          ) : null}

          {detail || isSource || current.sourceName === 'Fluxora' ? (
            <>
              {backdrop || poster ? (
                <div className="detail-hero">
                  {backdrop ? <img className="detail-backdrop" src={backdrop} alt="" decoding="async" /> : null}
                  <div className="detail-fade" />
                  <div className="detail-head">
                    {poster ? <img className="detail-poster" src={poster} alt={`Affiche de ${title}`} decoding="async" /> : null}
                    <div className="detail-head-copy">
                      <h2 className="detail-title">{title}</h2>
                      <div className="detail-meta">
                        {detail?.year || current.year ? <span>{detail?.year || current.year}</span> : null}
                        {detail?.rating || current.rating ? <span className="rating"><FaStar /> {(detail?.rating || current.rating).toFixed(1)}</span> : null}
                        {detail?.runtime ? <span>{detail.runtime}</span> : null}
                        {detail?.seasonCount ? <span>{detail.seasonCount} saison{detail.seasonCount > 1 ? 's' : ''} · {detail.episodeCount ?? '?'} épisode{(detail.episodeCount ?? 0) > 1 ? 's' : ''}</span> : null}
                        {(detail?.genres.length ? detail.genres : current.genres).slice(0, 4).map((genre) => <span key={genre} className="genre-chip">{genre}</span>)}
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="detail-actions">
                {sourceUrl ? <Button className="btn btn-primary" onClick={() => playUrl(sourceUrl)} variant="default" type="button"><FaPlay /> Lire</Button> : null}
                {sourceUrl ? <Button className="btn btn-secondary" onClick={() => handleDownload(sourceUrl)} disabled={busy} variant="secondary" type="button"><FaDownload /> Télécharger</Button> : null}
                {!sourceUrl && !isSource && xtream ? (
                  <Button className="btn btn-primary" onClick={findOnSource} disabled={busy} variant="default" type="button">
                    {busy ? 'Recherche…' : 'Trouver sur ma source'}
                  </Button>
                ) : null}
                {!sourceUrl && isSource && current.sourceKind !== 'series' ? (
                  <span className="hint">Aucune URL directe fournie par la source.</span>
                ) : null}
              </div>

              {detail?.tagline ? <div className="detail-tagline">{detail.tagline}</div> : null}
              <p className="detail-overview">
                {detail?.overview || current.overview || 'Aucun synopsis disponible pour ce titre.'}
              </p>

              {seriesLoading ? <Spinner label="Chargement des saisons et épisodes…" /> : null}
              {seasons.length ? (
                <div className="detail-section detail-episodes">
                  <h3 className="detail-section-title">Épisodes</h3>
                  <Tabs value={selectedSeason} onValueChange={setSelectedSeason}>
                    <TabsList className="tabs">
                      {seasons.map((season) => {
                        const key = String(season.season_number);
                        return <TabsTrigger key={key} value={key} className="tab">{season.name || `Saison ${key}`}</TabsTrigger>;
                      })}
                    </TabsList>
                  </Tabs>
                  <div className="episode-list">
                    {episodes.map((episode) => {
                      const episodeTitle = `${title} · S${selectedSeason} É${episode.episode_num}`;
                      const url = xtream ? clientFrom(xtream).seriesUrl(episode.id, episode.container_extension || 'mp4') : '';
                      return (
                        <div className="episode-item" key={episode.id}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div className="download-title">É{episode.episode_num} · {episode.title || `Épisode ${episode.episode_num}`}</div>
                            <div className="download-meta">{episode.info?.duration ? `${episode.info.duration} min · ` : ''}{episode.info?.plot || 'Épisode de la série'}</div>
                          </div>
                          {url ? <Button className="icon-button" onClick={() => playUrl(url, episodeTitle)} aria-label="Lire l’épisode" variant="ghost" size="icon" type="button"><FaPlay /></Button> : null}
                          {url ? <Button className="icon-button" onClick={() => handleDownload(url, episodeTitle)} disabled={busy} aria-label="Télécharger l’épisode" variant="ghost" size="icon" type="button"><FaDownload /></Button> : null}
                        </div>
                      );
                    })}
                    {!episodes.length && !seriesLoading ? <div className="empty-list">Aucun épisode disponible pour cette saison.</div> : null}
                  </div>
                </div>
              ) : null}

              {detail?.trailer ? (
                <div className="trailer-box detail-section">
                  <h3 className="detail-section-title">Bande-annonce</h3>
                  <iframe className="trailer-frame" src={`https://www.youtube.com/embed/${detail.trailer}`} title="Bande-annonce" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen />
                </div>
              ) : null}

              {detail?.cast.length ? (
                <div className="detail-section detail-cast">
                  <h3 className="detail-section-title">Distribution</h3>
                  <div className="cast-list">
                    {detail.cast.map((member) => (
                      <div className="cast-card" key={`${member.name}-${member.character}`}>
                        {member.profile ? <img className="cast-photo" src={member.profile} alt={member.name} loading="lazy" /> : <div className="cast-photo" />}
                        <div className="cast-name">{member.name}</div>
                        <div className="cast-char">{member.character}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </>
          ) : null}

          {!isSource && !xtream && !tokenMissing && detail ? (
            <div className="banner" style={{ marginTop: 20 }}>
              <FaInfoCircle /><div>Le service de métadonnées ne fournit pas la vidéo. Le lecteur externe est proposé ci-dessus{showArchive ? ' et une version libre d’Internet Archive est disponible en secours' : ''} ; un compte Xtream reste facultatif.</div>
            </div>
          ) : null}

          {detail?.similar.length ? (
            <div className="detail-section detail-similar">
              <MediaRow title="Titres similaires" items={detail.similar} onOpen={openDetail} />
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
