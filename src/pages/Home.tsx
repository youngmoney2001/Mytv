import { Button } from '@/components/ui/button';
import { useEffect, useState } from 'react';
import {
  FaArrowRight, FaExclamationTriangle, FaFire, FaFilm, FaFutbol, FaInfoCircle,
  FaPlay, FaPlug, FaStar, FaTv,
} from 'react-icons/fa';
import type { Channel, MediaItem } from '../types';
import { anime, popular } from '../lib/tmdb';
import { loadLiveChannels } from '../lib/catalog';
import { fetchFluxoraReleases, fetchFluxoraTvChannels } from '../lib/fluxora';
import { loadDailyMovies } from '../lib/dailyFeatured';
import { formatUtcDay } from '../lib/date';
import { useUtcDay } from '../lib/useUtcDay';
import { ChannelCard, MediaRow, Spinner } from '../components/Cards';
import { FeaturedCarousel } from '../components/FeaturedCarousel';
import { HeroContent } from '../components/HeroContent';
import { useStore } from '../lib/store';
import type { PageId } from '../components/Layout';
import sportsData from '../data/sports.json';
import tvData from '../data/tv.json';

const SPORTS = sportsData as Channel[];
const IPTV = tvData as Channel[];

async function seriesForHome(tokenMissing: boolean): Promise<MediaItem[]> {
  if (!tokenMissing) {
    try {
      const items = await popular('tv');
      if (items.length) return items;
    } catch {
      // The public catalogue is a fallback, not a visible technical service.
    }
  }
  return fetchFluxoraReleases('tv', 30);
}

async function animeForHome(tokenMissing: boolean): Promise<MediaItem[]> {
  if (!tokenMissing) {
    try {
      const items = await anime('tv');
      if (items.length) return items;
    } catch {
      // Use the public catalogue when metadata is unavailable.
    }
  }
  return fetchFluxoraReleases('anime', 30);
}

export function Home({ go }: { go: (page: PageId) => void }) {
  const { openDetail, showDetail, playMedia, play, tokenMissing, xtream, detail, player } = useStore();
  const day = useUtcDay();
  const [featured, setFeatured] = useState<MediaItem[]>([]);
  const [films, setFilms] = useState<MediaItem[]>([]);
  const [series, setSeries] = useState<MediaItem[]>([]);
  const [animes, setAnimes] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshToken, setRefreshToken] = useState(0);
  const [sourceChannels, setSourceChannels] = useState<Channel[]>([]);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [fluxoraChannels, setFluxoraChannels] = useState<Channel[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setFeatured([]);
    setFilms([]);
    const load = async () => {
      const [movieResult, seriesResult, animeResult] = await Promise.allSettled([
        loadDailyMovies(day, refreshToken > 0),
        seriesForHome(tokenMissing),
        animeForHome(tokenMissing),
      ]);
      if (cancelled) return;
      if (movieResult.status === 'fulfilled') {
        setFeatured(movieResult.value.items);
        setFilms(movieResult.value.catalog);
      } else {
        setFeatured([]);
        setFilms([]);
      }
      setSeries(seriesResult.status === 'fulfilled' ? seriesResult.value : []);
      setAnimes(animeResult.status === 'fulfilled' ? animeResult.value : []);
      if (movieResult.status === 'rejected') {
        setError('Les films du jour sont momentanément injoignables. Les autres contenus restent disponibles.');
      } else if (movieResult.value.items.length === 0) {
        setError('Aucun film avec une image n’est disponible pour cette date.');
      }
      setLoading(false);
    };
    void load();
    return () => { cancelled = true; };
  }, [day, refreshToken, tokenMissing]);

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
    play({
      url: channel.url,
      title: channel.name,
      poster: channel.logo || null,
      type: 'live',
      isLive: true,
      downloadName: channel.name,
    });
  };

  const homeTvChannels = [...IPTV.slice(0, 8), ...fluxoraChannels.slice(0, 8), ...sourceChannels.slice(0, 8)];

  return (
    <div className="home-page">
      {loading ? <Spinner label="Chargement des nouveautés du jour…" /> : null}
      {error ? (
        <div className="banner error">
          <FaExclamationTriangle />
          <div>{error} <Button type="button" variant="ghost" size="unstyled" className="text-action" onClick={() => setRefreshToken((value) => value + 1)}>Réessayer</Button></div>
        </div>
      ) : null}

      {featured.length ? (
        <FeaturedCarousel
          items={featured}
          getKey={(item) => `${item.type}:${item.id}`}
          getLabel={(item) => item.title}
          label={`Films à la une · ${formatUtcDay(day)}`}
          paused={detail !== null || player !== null}
          className="home-featured-carousel"
          renderItem={(item, { active }) => (
            <HeroContent
              image={item.backdrop || item.poster}
              imageAlt={item.title}
              fallback={<span className="featured-media-fallback"><FaFilm /><span>{item.title}</span></span>}
              eyebrow={<><FaFire /> À la une · Nouveautés du jour</>}
              title={item.title}
              meta={(
                <>
                  {item.year ? <span>{item.year}</span> : null}
                  {item.rating ? <span className="rating"><FaStar /> {item.rating.toFixed(1)}</span> : null}
                  {item.genres.slice(0, 3).map((genre) => <span key={genre} className="genre-chip">{genre}</span>)}
                </>
              )}
              description={item.overview || 'Aucun synopsis disponible pour ce titre.'}
              actions={(
                <>
                  <Button type="button" variant="default" className="btn btn-primary" onClick={() => playMedia(item)}><FaPlay /> Regarder</Button>
                  <Button type="button" variant="secondary" className="btn btn-secondary" onClick={() => showDetail(item)}><FaInfoCircle /> Plus d’infos</Button>
                </>
              )}
              onVisualClick={() => playMedia(item)}
              visualLabel={`Regarder ${item.title}`}
              visualCue="Regarder"
              active={active}
              className="movie-featured-content"
            />
          )}
        />
      ) : null}

      <MediaRow title="Films du jour" items={films.slice(0, 20)} onOpen={openDetail} onSeeAll={() => go('films')} />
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
