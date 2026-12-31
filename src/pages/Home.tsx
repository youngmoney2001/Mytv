import { Button } from '@/components/ui/button';
import { useEffect, useState } from 'react';
import {
  FaArrowRight, FaChevronLeft, FaChevronRight, FaInfoCircle, FaFire, FaFutbol, FaKey, FaPlug, FaStar, FaTv, FaExclamationTriangle,
} from 'react-icons/fa';
import type { Channel, MediaItem } from '../types';
import { anime, popular, trending } from '../lib/tmdb';
import { loadLiveChannels } from '../lib/catalog';
import { fetchFluxoraTvChannels } from '../lib/fluxora';
import { ChannelCard, MediaRow, Spinner } from '../components/Cards';
import { useStore } from '../lib/store';
import { mediaKey } from '../lib/utils';
import type { PageId } from '../components/Layout';
import sportsData from '../data/sports.json';
import tvData from '../data/tv.json';

const SPORTS = sportsData as Channel[];
const IPTV = tvData as Channel[];

export function Home({ go }: { go: (page: PageId) => void }) {
  const { openDetail, play, tokenMissing, xtream } = useStore();
  const [featured, setFeatured] = useState<MediaItem[]>([]);
  const [featuredIndex, setFeaturedIndex] = useState(0);
  const [featuredPaused, setFeaturedPaused] = useState(false);
  const [films, setFilms] = useState<MediaItem[]>([]);
  const [series, setSeries] = useState<MediaItem[]>([]);
  const [animes, setAnimes] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sourceChannels, setSourceChannels] = useState<Channel[]>([]);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [fluxoraChannels, setFluxoraChannels] = useState<Channel[]>([]);

  useEffect(() => {
    let cancelled = false;
    if (tokenMissing) {
      setFeatured([]);
      setFeaturedIndex(0);
      setLoading(false);
      return () => { cancelled = true; };
    }
    setLoading(true);
    setError('');
    (async () => {
      const [trend, pop, anim] = await Promise.all([
        trending('movie', 'week').catch(() => []),
        popular('tv').catch(() => []),
        anime('tv').catch(() => []),
      ]);
      if (cancelled) return;
      // Tous les films trending alimentent le carousel, pas seulement le premier.
      setFeatured(trend);
      setFeaturedIndex(0);
      setFeaturedPaused(false);
      setFilms(trend);
      setSeries(pop);
      setAnimes(anim);
      if (!trend.length && !pop.length && !anim.length) setError('Les informations sont momentanément injoignables. Le sport, ta TV et la musique restent disponibles.');
      setLoading(false);
    })().catch((cause) => {
      if (!cancelled) {
        setFeatured([]);
        setError(cause instanceof Error ? cause.message : 'Erreur de chargement des informations');
        setLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [tokenMissing]);

  useEffect(() => {
    if (featuredPaused || featured.length < 2) return;
    const timer = window.setInterval(() => {
      setFeaturedIndex((current) => (current + 1) % featured.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [featured.length, featuredIndex, featuredPaused]);

  useEffect(() => {
    let cancelled = false;
    if (!xtream) {
      setSourceChannels([]);
      setSourceLoading(false);
      return () => { cancelled = true; };
    }
    setSourceLoading(true);
    loadLiveChannels(xtream)
      .then((channels) => { if (!cancelled) setSourceChannels(channels.slice(0, 24)); })
      .catch(() => { if (!cancelled) setSourceChannels([]); })
      .finally(() => { if (!cancelled) setSourceLoading(false); });
    return () => { cancelled = true; };
  }, [xtream]);

  useEffect(() => {
    let cancelled = false;
    fetchFluxoraTvChannels(1, 12)
      .then((result) => { if (!cancelled) setFluxoraChannels(result.channels); })
      .catch(() => { if (!cancelled) setFluxoraChannels([]); });
    return () => { cancelled = true; };
  }, []);

  const playChannel = (channel: Channel) => {
    if (channel.embedUrl) {
      play({ url: channel.embedUrl, embedUrl: channel.embedUrl, title: channel.name, poster: channel.logo || null, type: 'live', isLive: true, downloadName: channel.name });
      return;
    }
    play({ url: channel.url, title: channel.name, poster: channel.logo || null, type: 'live', isLive: true, downloadName: channel.name });
  };
  const homeTvChannels = [...IPTV.slice(0, 8), ...fluxoraChannels.slice(0, 8), ...sourceChannels.slice(0, 8)];
  const previousFeatured = () => setFeaturedIndex((current) => (current - 1 + featured.length) % featured.length);
  const nextFeatured = () => setFeaturedIndex((current) => (current + 1) % featured.length);

  return (
    <div className="home-page">
      {tokenMissing ? (
        <div className="banner"><FaKey /><div><b>Métadonnées non configurées.</b> Ajoute ton jeton d’API dans <code>.env</code>, puis redémarre Vite. Le catalogue gratuit, le sport, ta TV et la musique restent disponibles.</div></div>
      ) : null}
      {loading ? <Spinner label="Chargement des nouveautés…" /> : null}
      {error ? <div className="banner error"><FaExclamationTriangle /><div>{error}</div></div> : null}

      {featured.length ? (
        <div
          className="hero hero-carousel"
          aria-label="Films à la une"
          onMouseEnter={() => setFeaturedPaused(true)}
          onMouseLeave={() => setFeaturedPaused(false)}
          onFocus={() => setFeaturedPaused(true)}
          onBlur={() => setFeaturedPaused(false)}
        >
          <div className="hero-track" style={{ transform: `translate3d(-${featuredIndex * 100}%, 0, 0)` }}>
            {featured.map((item, index) => (
              <div
                className="hero-slide"
                key={mediaKey(item)}
                role="group"
                aria-roledescription="diapositive"
                aria-label={`${index + 1} sur ${featured.length}`}
                aria-hidden={index !== featuredIndex}
              >
                {item.backdrop ? <img className="hero-backdrop" src={item.backdrop} alt="" loading={index === 0 ? 'eager' : 'lazy'} /> : null}
                <div className="hero-fade" />
                <div className="hero-body">
                  <div className="hero-tag"><FaFire /> À la une</div>
                  <h1 className="hero-title">{item.title}</h1>
                  <div className="hero-meta">
                    {item.year ? <span>{item.year}</span> : null}
                    {item.rating ? <span className="rating"><FaStar /> {item.rating.toFixed(1)}</span> : null}
                    {item.genres.slice(0, 3).map((genre) => <span key={genre} className="genre-chip">{genre}</span>)}
                  </div>
                  <p className="hero-overview">{item.overview || 'Aucun synopsis disponible.'}</p>
                  <div className="hero-actions">
                    <Button className="btn btn-primary" onClick={() => openDetail(item)} variant="default" type="button" tabIndex={index === featuredIndex ? 0 : -1}><FaInfoCircle /> Plus d’infos</Button>
                    <Button className="btn btn-secondary" onClick={() => go('films')} variant="secondary" type="button" tabIndex={index === featuredIndex ? 0 : -1}>Voir les films <FaArrowRight /></Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
          {featured.length > 1 ? (
            <div className="hero-controls" aria-label="Navigation du carousel">
              <Button type="button" variant="ghost" size="icon" className="icon-button hero-control" onClick={previousFeatured} aria-label="Film à la une précédent"><FaChevronLeft /></Button>
              <span className="hero-counter">{featuredIndex + 1} / {featured.length}</span>
              <Button type="button" variant="ghost" size="icon" className="icon-button hero-control" onClick={nextFeatured} aria-label="Film à la une suivant"><FaChevronRight /></Button>
            </div>
          ) : null}
        </div>
      ) : null}

      <MediaRow title="Films à découvrir" items={films.slice(0, 20)} onOpen={openDetail} onSeeAll={() => go('films')} />
      <MediaRow title="Séries du moment" items={series.slice(0, 20)} onOpen={openDetail} onSeeAll={() => go('series')} />
      <MediaRow title="Animés" items={animes.slice(0, 20)} onOpen={openDetail} onSeeAll={() => go('animes')} />

      <section className="row">
        <div className="row-head">
          <h2 className="row-title"><FaFutbol className="title-icon" /> Sport en direct</h2>
          <Button className="row-link" onClick={() => go('sport')} variant="ghost" size="unstyled" type="button">Tout le sport <FaArrowRight /></Button>
        </div>
        <div className="grid channels">
          {SPORTS.slice(0, 12).map((channel, index) => <ChannelCard key={`${channel.name}-${index}`} channel={channel} onClick={() => playChannel(channel)} />)}
        </div>
      </section>

      <section className="row">
        <div className="row-head">
          <h2 className="row-title"><FaTv className="title-icon" /> TV gratuite</h2>
          <Button className="row-link" onClick={() => go('tv')} variant="ghost" size="unstyled" type="button">Ouvrir le guide <FaArrowRight /></Button>
        </div>
        <div className="grid channels">{homeTvChannels.map((channel, index) => <ChannelCard key={`${channel.name}-${index}`} channel={channel} onClick={() => playChannel(channel)} />)}</div>
        {xtream && sourceLoading ? <Spinner label="Chargement de ta source…" /> : null}
        {!xtream ? <Button className="btn btn-secondary setup-button" onClick={() => go('settings')} variant="secondary" type="button"><FaPlug /> Ajouter Xtream ou une playlist</Button> : null}
      </section>
    </div>
  );
}
