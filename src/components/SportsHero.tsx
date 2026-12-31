import { useEffect, useMemo, useState } from 'react';
import { FaClock, FaExternalLinkAlt, FaFire, FaPlay } from 'react-icons/fa';
import { Button } from '@/components/ui/button';
import {
  Carousel, CarouselContent, CarouselItem, type CarouselApi,
} from '@/components/ui/carousel';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { Channel } from '../types';
import { FEATURED_MATCHES, FEATURED_PROGRAM_DATE, type FeaturedMatch } from '../data/featuredMatches';
import { countryName } from '../lib/utils';
import { ChannelLogo } from './ChannelLogo';

interface SportsHeroProps {
  channels: Channel[];
  onPlay: (channel: Channel) => void;
}

const AUTOPLAY_MS = 6000;

function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function channelsForMatch(match: FeaturedMatch, channels: Channel[]): Channel[] {
  const names = new Set(match.channelNames.map(normalize));
  const countries = new Set(match.channelCountries ?? []);
  const seen = new Set<string>();

  return channels
    .filter((channel) => {
      if (!names.has(normalize(channel.name))) return false;
      if (countries.size && !countries.has(channel.country)) return false;
      const key = channel.embedUrl || channel.url || `${normalize(channel.name)}|${channel.country}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function ProgramImage({ match }: { match: FeaturedMatch }) {
  const [imageFailed, setImageFailed] = useState(false);

  return (
    <span className="sport-program-media">
      {imageFailed ? (
        <span className="sport-program-logo-fallback" aria-hidden="true">
          {match.teamLogos.map((logo) => <img key={logo} src={logo} alt="" />)}
        </span>
      ) : (
        <img
          className="sport-program-image"
          src={match.image}
          alt={match.imageAlt}
          loading="lazy"
          decoding="async"
          onError={() => setImageFailed(true)}
        />
      )}
      <span className="sport-program-photo-credit">{match.imageCredit}</span>
      <span className="sport-program-view"><FaPlay /> Voir +</span>
    </span>
  );
}

export function SportsHero({ channels, onPlay }: SportsHeroProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [snapCount, setSnapCount] = useState(FEATURED_MATCHES.length);
  const [paused, setPaused] = useState(false);
  const [selectedMatch, setSelectedMatch] = useState<FeaturedMatch | null>(null);
  const [carouselApi, setCarouselApi] = useState<CarouselApi>();

  const channelsByMatch = useMemo(() => Object.fromEntries(
    FEATURED_MATCHES.map((match) => [match.id, channelsForMatch(match, channels)]),
  ) as Record<string, Channel[]>, [channels]);

  const selectedChannels = selectedMatch ? channelsByMatch[selectedMatch.id] ?? [] : [];

  useEffect(() => {
    if (!carouselApi) return;
    const onSelect = () => setActiveIndex(carouselApi.selectedScrollSnap());
    const onReInit = () => {
      setSnapCount(carouselApi.scrollSnapList().length);
      onSelect();
    };
    onReInit();
    carouselApi.on('select', onSelect);
    carouselApi.on('reInit', onReInit);
    return () => {
      carouselApi.off('select', onSelect);
      carouselApi.off('reInit', onReInit);
    };
  }, [carouselApi]);

  useEffect(() => {
    if (!carouselApi || paused || selectedMatch || FEATURED_MATCHES.length < 2) return;
    const timer = window.setTimeout(() => carouselApi.scrollNext(), AUTOPLAY_MS);
    return () => window.clearTimeout(timer);
  }, [carouselApi, paused, selectedMatch, activeIndex]);

  const openMatch = (match: FeaturedMatch) => {
    const available = channelsByMatch[match.id] ?? [];
    if (available.length === 1) onPlay(available[0]);
    else setSelectedMatch(match);
  };

  const goTo = (index: number) => {
    setActiveIndex(index);
    carouselApi?.scrollTo(index);
  };

  return (
    <>
      <section
        className="sport-hero"
        aria-label="Programmes sportifs du jour"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocus={() => setPaused(true)}
        onBlur={() => setPaused(false)}
      >
        <div className="sport-programs-head">
          <div>
            <div className="sport-programs-eyebrow"><FaFire /> Programmes du jour</div>
            <h2>{FEATURED_PROGRAM_DATE}</h2>
            <p>Horaires UTC · heure locale ET entre parenthèses</p>
          </div>
          <span>{FEATURED_MATCHES.length} programmes</span>
        </div>

        <Carousel
          opts={{ loop: true, align: 'start', slidesToScroll: 1 }}
          setApi={setCarouselApi}
          className="sport-carousel"
          aria-label="Programmes sportifs du 30 décembre 2026 en UTC"
        >
          <CarouselContent className="sport-carousel-track">
            {FEATURED_MATCHES.map((match, index) => {
              const available = channelsByMatch[match.id] ?? [];
              return (
                <CarouselItem key={match.id} className="sport-carousel-item">
                  <Button
                    type="button"
                    variant="ghost"
                    size="unstyled"
                    className={`sport-program-card ${index === activeIndex ? 'active' : ''}`}
                    aria-label={`Voir ${match.title}, ${match.startTime}, ${match.broadcaster}`}
                    onClick={() => { goTo(index); openMatch(match); }}
                  >
                    <ProgramImage key={match.id} match={match} />
                    <span className="sport-program-card-body">
                      <span className="sport-program-card-competition">{match.competition}</span>
                      <strong className="sport-program-card-title">{match.title}</strong>
                      <span className="sport-program-card-meta">
                        <FaClock /> {match.startTime} <span>· {match.localStartTime}</span>
                      </span>
                      <span className="sport-program-card-venue">{match.venue}</span>
                      <span className="sport-program-card-broadcaster">
                        {match.broadcaster} · {available.length} chaîne{available.length > 1 ? 's' : ''} dans le catalogue
                      </span>
                    </span>
                  </Button>
                </CarouselItem>
              );
            })}
          </CarouselContent>
          <div className="sport-carousel-controls">
            <div className="sport-carousel-dots" role="group" aria-label="Choisir un programme">
              {Array.from({ length: snapCount }, (_, index) => {
                const match = FEATURED_MATCHES[index % FEATURED_MATCHES.length];
                const isActive = index === activeIndex;
                return (
                  <Button
                    key={`${match.id}-${index}`}
                    type="button"
                    variant="ghost"
                    size="unstyled"
                    className={`sport-carousel-dot ${isActive ? 'active' : ''}`}
                    aria-label={`Afficher ${match.title}`}
                    aria-pressed={isActive}
                    onClick={() => goTo(index)}
                  >
                    <span className="sport-carousel-dot-track">
                      {isActive ? (
                        <span
                          key={`${index}-${activeIndex}-${paused}-${selectedMatch?.id ?? 'closed'}`}
                          className="sport-carousel-dot-progress"
                          style={{
                            animationDuration: `${AUTOPLAY_MS}ms`,
                            animationPlayState: paused || selectedMatch ? 'paused' : 'running',
                          }}
                        />
                      ) : null}
                    </span>
                  </Button>
                );
              })}
            </div>
            <span className="sport-carousel-status">{activeIndex + 1} / {snapCount}</span>
          </div>
        </Carousel>
        <p className="sport-hero-note">
          Programmation du {FEATURED_PROGRAM_DATE}. La présence d’une chaîne dans le catalogue ne garantit ni sa diffusion de ce match ni son accès depuis votre pays.
        </p>
      </section>

      <Dialog open={selectedMatch !== null} onOpenChange={(open) => { if (!open) setSelectedMatch(null); }}>
        <DialogContent className="modal sport-channel-modal">
          <DialogTitle className="modal-title">{selectedMatch?.title ?? 'Programme sportif'}</DialogTitle>
          <DialogDescription className="hint">
            {selectedMatch ? `${selectedMatch.competition} · ${selectedMatch.startTime} · ${selectedMatch.localStartTime}` : 'Choisis une chaîne'}
          </DialogDescription>
          {selectedMatch ? (
            <div className="sport-channel-match-meta">
              <span>{selectedMatch.venue}</span>
              <span>Diffuseur officiel · <strong>{selectedMatch.broadcaster}</strong></span>
            </div>
          ) : null}
          {selectedChannels.length ? (
            <div className="sport-channel-list">
              {selectedChannels.map((channel, index) => (
                <Button
                  key={`${channel.url}-${index}`}
                  type="button"
                  variant="ghost"
                  size="unstyled"
                  className="sport-channel-option"
                  onClick={() => { onPlay(channel); setSelectedMatch(null); }}
                >
                  <span className="sport-channel-option-logo"><ChannelLogo channel={channel} className="channel-logo" /></span>
                  <span className="sport-channel-option-copy">
                    <strong>{channel.name}</strong>
                    <small>{channel.country ? countryName(channel.country) : channel.cat || 'Chaîne sportive'}</small>
                  </span>
                  <FaPlay />
                </Button>
              ))}
            </div>
          ) : (
            <p className="hint sport-channel-empty">
              Aucune chaîne {selectedMatch?.broadcaster} correspondant exactement dans le catalogue local.
            </p>
          )}
          {selectedMatch ? (
            <Button asChild variant="outline" size="sm" className="sport-source-button">
              <a href={selectedMatch.sourceUrl} target="_blank" rel="noreferrer">
                Consulter la programmation ESPN <FaExternalLinkAlt />
              </a>
            </Button>
          ) : null}
          <p className="hint sport-channel-disclaimer">
            Le diffuseur officiel est indiqué pour information. La lecture dépend des droits, de la géolocalisation et des flux publics.
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
}
