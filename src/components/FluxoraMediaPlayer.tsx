import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FaExclamationTriangle, FaExternalLinkAlt, FaInfoCircle, FaPlay } from 'react-icons/fa';
import type { MediaItem } from '../types';
import { fetchFluxoraAvailability, fluxoraEmbedUrl, type FluxoraAvailability, type FluxoraLanguage } from '../lib/fluxora';
import { useStore } from '../lib/store';

interface FluxoraMediaPlayerProps {
  item: MediaItem;
  /** Ouvre directement le lecteur à l’ouverture d’une fiche, par exemple pour un film. */
  autoPlay?: boolean;
  /** Permet à la fiche de n’afficher Archive qu’en cas d’indisponibilité confirmée. */
  onUnavailableChange?: (unavailable: boolean) => void;
  /** Ferme la fiche lorsque le lecteur inline est ouvert manuellement. */
  onPlay?: () => void;
}

/** Lecture gratuite Fluxora/Zenix pour une fiche possédant un identifiant TMDB. */
export function FluxoraMediaPlayer({ item, autoPlay = false, onUnavailableChange, onPlay }: FluxoraMediaPlayerProps) {
  const { play, player, closePlayer } = useStore();
  const [lang, setLang] = useState<FluxoraLanguage>('vf');
  const [season, setSeason] = useState('1');
  const [episode, setEpisode] = useState('1');
  const [availability, setAvailability] = useState<FluxoraAvailability | null>(null);
  const [checking, setChecking] = useState(item.id > 0);
  const [error, setError] = useState('');
  const autoPlayedUrlRef = useRef('');

  const seasonNumber = Math.max(1, Math.trunc(Number(season)) || item.fluxoraSeason || item.season || 1);
  const episodeNumber = Math.max(1, Math.trunc(Number(episode)) || item.fluxoraEpisode || item.episode || 1);
  const requestKey = `${item.id}:${item.type}:${seasonNumber}:${episodeNumber}`;

  useEffect(() => {
    setLang('vf');
    setSeason(String(item.fluxoraSeason ?? item.season ?? 1));
    setEpisode(String(item.fluxoraEpisode ?? item.episode ?? 1));
    setAvailability(null);
    setChecking(item.id > 0);
    setError('');
    autoPlayedUrlRef.current = '';
  }, [item.id, item.type, item.fluxoraSeason, item.fluxoraEpisode, item.season, item.episode]);

  const embedUrl = useMemo(
    () => fluxoraEmbedUrl(item.id, item.type, lang, seasonNumber, episodeNumber),
    [item.id, item.type, lang, seasonNumber, episodeNumber],
  );

  useEffect(() => {
    if (item.id <= 0) {
      setChecking(false);
      return;
    }
    let cancelled = false;
    setChecking(true);
    setAvailability(null);
    setError('');
    fetchFluxoraAvailability(item.id, item.type, seasonNumber, episodeNumber)
      .then((result) => {
        if (cancelled) return;
        setAvailability(result);
        // Si la VF est absente mais que l’autre version peut être essayée,
        // on bascule automatiquement pour ne pas bloquer la lecture du film.
        if (autoPlay && result.available !== false && result.should_embed !== false) {
          setLang((currentLang) => {
            const otherLang: FluxoraLanguage = currentLang === 'vf' ? 'vo' : 'vf';
            return result[currentLang] === false && result[otherLang] !== false ? otherLang : currentLang;
          });
        }
      })
      .catch((cause) => {
        if (cancelled) return;
        // Une panne de l’API ne doit pas empêcher d’ouvrir le lecteur.
        setError(cause instanceof Error ? cause.message : 'Vérification de la disponibilité impossible');
      })
      .finally(() => { if (!cancelled) setChecking(false); });
    return () => { cancelled = true; };
  }, [item.id, item.type, seasonNumber, episodeNumber, requestKey, autoPlay]);

  const languageStatus = availability?.[lang];
  const confirmedUnavailable = availability?.available === false
    || languageStatus === false
    || availability?.should_embed === false;
  const status = checking
    ? 'Vérification de la disponibilité…'
    : confirmedUnavailable
      ? 'Indisponibilité confirmée pour ce choix.'
      : error
        ? 'Vérification indisponible · le lecteur reste utilisable.'
        : availability?.pending
          ? 'Vérification en cours · le lecteur reste disponible.'
          : languageStatus === true
            ? `Version ${lang.toUpperCase()} confirmée sur au moins une source.`
            : 'Disponibilité non vérifiée pour le moment.';

  const start = useCallback((closeDetail = true) => {
    if (confirmedUnavailable) return;
    play({
      url: embedUrl,
      embedUrl,
      title: item.title,
      poster: item.poster,
      type: item.type,
      downloadName: item.title,
    });
    if (closeDetail) onPlay?.();
  }, [confirmedUnavailable, embedUrl, item.title, item.poster, item.type, onPlay, play]);

  useEffect(() => {
    onUnavailableChange?.(confirmedUnavailable);
  }, [confirmedUnavailable, onUnavailableChange]);

  useEffect(() => {
    // Ne pas attendre l’API avant d’ouvrir l’iframe : cela perd le geste
    // utilisateur et le navigateur peut bloquer le lecteur ou sa publicité.
    if (!autoPlay || item.id <= 0 || confirmedUnavailable) return;
    if (autoPlayedUrlRef.current === embedUrl) return;
    // Si l’utilisateur a fermé le lecteur, ne pas le rouvrir automatiquement.
    if (autoPlayedUrlRef.current && !player) return;
    autoPlayedUrlRef.current = embedUrl;
    start(false);
  }, [autoPlay, item.id, confirmedUnavailable, embedUrl, player, start]);

  useEffect(() => {
    // Si Fluxora confirme ensuite une absence, laisser la fiche et son secours
    // Archive visible au lieu de conserver un lecteur qui ne peut pas jouer.
    if (!autoPlay || !confirmedUnavailable || !player?.embedUrl) return;
    if (autoPlayedUrlRef.current === player.embedUrl) closePlayer();
  }, [autoPlay, confirmedUnavailable, player?.embedUrl, closePlayer]);

  return (
    <section className="fluxora-media-panel">
      <div className="fluxora-panel-heading">
        <FaPlay />
        <div><h3>Lecture gratuite</h3><p>Lecture inline, sans compte ni clé. Choisis la version et le numéro d’épisode. Les publicités du service externe ne peuvent pas être bloquées de façon fiable.</p></div>
        <Badge variant="outline" className="source-tag">Lecteur externe</Badge>
      </div>
      <div className="fluxora-controls">
        <Label>Langue
          <Select value={lang} onValueChange={(value) => setLang(value as FluxoraLanguage)}>
            <SelectTrigger className="input" aria-label="Langue du lecteur"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="vf">VF</SelectItem>
              <SelectItem value="vo">VO</SelectItem>
            </SelectContent>
          </Select>
        </Label>
        {item.type === 'tv' ? (
          <>
            <Label>Saison<Input className="input" type="number" min="1" step="1" value={season} onChange={(event) => setSeason(event.target.value)} /></Label>
            <Label>Épisode<Input className="input" type="number" min="1" step="1" value={episode} onChange={(event) => setEpisode(event.target.value)} /></Label>
          </>
        ) : null}
        <Button type="button" variant="default" className="btn btn-primary" onClick={() => start()} disabled={confirmedUnavailable}><FaPlay /> {confirmedUnavailable ? 'Indisponible pour ce choix' : 'Lire'}</Button>
        <Button asChild variant="secondary" className="btn btn-secondary">
          <a href={embedUrl} target="_blank" rel="noopener noreferrer"><FaExternalLinkAlt /> Ouvrir dans un nouvel onglet</a>
        </Button>
      </div>
      <div className={`fluxora-availability ${error ? 'error' : ''}`}>
        {error ? <FaExclamationTriangle /> : <FaInfoCircle />}<span>{status}</span>
      </div>
    </section>
  );
}
