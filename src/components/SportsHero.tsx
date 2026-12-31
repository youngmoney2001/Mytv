import { useEffect, useMemo, useState } from 'react';
import {
  FaClock, FaExternalLinkAlt, FaFire, FaFutbol, FaPlay,
} from 'react-icons/fa';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { Channel } from '../types';
import { loadDailySports, type SportProgram } from '../lib/espn';
import { formatProgramTime, formatUtcDay } from '../lib/date';
import { useUtcDay } from '../lib/useUtcDay';
import { countryName } from '../lib/utils';
import { ChannelLogo } from './ChannelLogo';
import { EmptyState, Spinner } from './Cards';
import { FeaturedCarousel } from './FeaturedCarousel';
import { HeroContent } from './HeroContent';

interface SportsHeroProps {
  channels: Channel[];
  onPlay: (channel: Channel) => void;
  paused?: boolean;
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function channelKey(value: string): string {
  return normalize(value)
    .replace(/\b(hd|premium)\b/g, '')
    .replace(/\s+/g, '');
}

function matchesBroadcaster(channelName: string, broadcaster: string): boolean {
  const channel = channelKey(channelName);
  const target = channelKey(broadcaster);
  if (!channel || !target) return false;
  return channel === target || channel === `${target}sports` || target === `${channel}sports`;
}

function channelsForProgram(program: SportProgram, channels: Channel[]): Channel[] {
  const targets = program.channelNames.map(channelKey).filter(Boolean);
  if (!targets.length) return [];
  const preferredCountries = new Set(program.channelCountries ?? []);
  const seen = new Set<string>();
  return channels
    .filter((channel) => targets.some((target) => matchesBroadcaster(channel.name, target)))
    .filter((channel) => {
      const key = channel.embedUrl || channel.url || `${normalize(channel.name)}|${channel.country}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => {
      const aPreferred = preferredCountries.has(a.country) ? 0 : 1;
      const bPreferred = preferredCountries.has(b.country) ? 0 : 1;
      return aPreferred - bPreferred || a.name.localeCompare(b.name);
    });
}

function TeamFallback({ program }: { program: SportProgram }) {
  return (
    <span className="featured-team-fallback" aria-hidden="true">
      {program.teamLogos.length ? program.teamLogos.map((logo, index) => (
        <img key={`${logo}-${index}`} src={logo} alt="" loading="lazy" />
      )) : <FaFutbol />}
    </span>
  );
}

export function SportsHero({ channels, onPlay, paused = false }: SportsHeroProps) {
  const day = useUtcDay();
  const [programs, setPrograms] = useState<SportProgram[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshToken, setRefreshToken] = useState(0);
  const [selectedProgram, setSelectedProgram] = useState<SportProgram | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setPrograms([]);
    loadDailySports(day, refreshToken > 0)
      .then((result) => {
        if (!cancelled) setPrograms(result.items);
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Programmation indisponible.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [day, refreshToken]);

  const channelsByProgram = useMemo(() => Object.fromEntries(
    programs.map((program) => [program.id, channelsForProgram(program, channels)]),
  ) as Record<string, Channel[]>, [programs, channels]);
  const selectedChannels = selectedProgram ? channelsForProgram(selectedProgram, channels) : [];
  const selectedTime = selectedProgram ? formatProgramTime(selectedProgram.date) : null;

  const openProgram = (program: SportProgram) => {
    const available = channelsByProgram[program.id] ?? [];
    if (available.length === 1) onPlay(available[0]);
    else setSelectedProgram(program);
  };

  return (
    <>
      <section className="sport-featured-section" aria-label="Programmes sportifs du jour">
        <div className="sport-programs-head featured-section-head">
          <div>
            <div className="sport-programs-eyebrow"><FaFire /> À la une</div>
            <h2>Programmes du {formatUtcDay(day)}</h2>
            <p>Horaire local et UTC · programmation actualisée chaque jour</p>
          </div>
          {!loading && programs.length ? <span>{programs.length} programme{programs.length > 1 ? 's' : ''}</span> : null}
        </div>

        {loading ? <div className="featured-loading"><Spinner label="Chargement de la programmation du jour…" /></div> : null}
        {!loading && error ? (
          <div className="featured-error-state">
            <EmptyState icon={<FaFutbol />} title="Programmation indisponible" hint={error} />
            <Button type="button" variant="secondary" size="sm" onClick={() => setRefreshToken((value) => value + 1)}>Réessayer</Button>
          </div>
        ) : null}
        {!loading && !error && programs.length ? (
          <FeaturedCarousel
            items={programs}
            getKey={(program) => program.id}
            getLabel={(program) => program.title}
            label={`Programmes sportifs du ${formatUtcDay(day)} en UTC`}
            paused={paused || selectedProgram !== null}
            className="sport-featured-carousel"
            renderItem={(program, { active }) => {
              const available = channelsByProgram[program.id] ?? [];
              const time = formatProgramTime(program.date);
              return (
                <HeroContent
                  image={program.image}
                  imageAlt={program.imageAlt}
                  fallback={<TeamFallback program={program} />}
                  eyebrow={<><FaFire /> À la une · {program.competition}</>}
                  title={program.title}
                  meta={(
                    <>
                      <span><FaClock /> {time.local}</span>
                      <span>{time.utc}</span>
                      <span>{program.status}</span>
                    </>
                  )}
                  description={`${program.venue} · ${program.broadcaster}`}
                  actions={(
                    <Button type="button" variant="default" className="btn btn-primary" onClick={() => openProgram(program)}>
                      <FaPlay /> {available.length === 1 ? 'Regarder la chaîne' : 'Voir les chaînes'}
                    </Button>
                  )}
                  onVisualClick={() => openProgram(program)}
                  visualLabel={`Voir ${program.title} et les chaînes disponibles`}
                  visualCue="Voir +"
                  active={active}
                  className="sport-featured-content"
                >
                  {available.length ? (
                    <div className="featured-hero-channel-logos" aria-label="Chaînes correspondant à ce programme">
                      {available.slice(0, 4).map((channel, index) => (
                        <Button
                          key={`${channel.url}-${index}`}
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="featured-channel-logo-button"
                          title={`Ouvrir ${channel.name}`}
                          aria-label={`Ouvrir ${channel.name}`}
                          onClick={() => onPlay(channel)}
                        >
                          <ChannelLogo channel={channel} className="channel-logo" />
                        </Button>
                      ))}
                    </div>
                  ) : null}
                </HeroContent>
              );
            }}
          />
        ) : null}
        {!loading && !error && !programs.length ? (
          <EmptyState
            icon={<FaFutbol />}
            title="Aucun programme ce jour-là"
            hint="La programmation UTC de ce jour est vide ou pas encore publiée. Réessaie plus tard ou consulte une autre date."
          />
        ) : null}
        <p className="sport-hero-note">
          La présence d’une chaîne ne garantit ni la diffusion de ce programme ni son accès depuis votre pays. Les horaires sont conservés au format ISO par la source.
        </p>
      </section>

      <Dialog open={selectedProgram !== null} onOpenChange={(open) => { if (!open) setSelectedProgram(null); }}>
        <DialogContent className="modal sport-channel-modal">
          <DialogTitle className="modal-title">{selectedProgram?.title ?? 'Programme sportif'}</DialogTitle>
          <DialogDescription className="hint">
            {selectedProgram && selectedTime
              ? `${selectedProgram.competition} · ${selectedTime.local} · ${selectedTime.utc}`
              : 'Chaînes disponibles pour ce programme'}
          </DialogDescription>
          {selectedProgram ? (
            <div className="sport-channel-match-meta">
              <span>{selectedProgram.venue}</span>
              <span>Diffuseur officiel · <strong>{selectedProgram.broadcaster}</strong></span>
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
                  onClick={() => { onPlay(channel); setSelectedProgram(null); }}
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
              Aucune chaîne correspondant exactement au diffuseur indiqué dans le catalogue local.
            </p>
          )}
          {selectedProgram?.sourceUrl ? (
            <Button asChild variant="outline" size="sm" className="sport-source-button">
              <a href={selectedProgram.sourceUrl} target="_blank" rel="noreferrer">
                Consulter la programmation ESPN <FaExternalLinkAlt />
              </a>
            </Button>
          ) : null}
          <p className="hint sport-channel-disclaimer">
            La lecture dépend des droits, de la géolocalisation et des flux publics.
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
}
