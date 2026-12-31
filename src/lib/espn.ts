import { shiftUtcDay, utcDayKey } from './date';

const ESPN_API = 'https://site.api.espn.com/apis/site/v2/sports';

const LEAGUES = [
  { sport: 'football', league: 'nfl' },
  { sport: 'basketball', league: 'nba' },
  { sport: 'football', league: 'college-football' },
  { sport: 'basketball', league: 'mens-college-basketball' },
  { sport: 'soccer', league: 'eng.1' },
] as const;

interface EspnTeam {
  displayName?: string;
  shortDisplayName?: string;
  abbreviation?: string;
  logo?: string;
  logoDark?: string;
}

interface EspnCompetitor {
  homeAway?: string;
  order?: number;
  team?: EspnTeam;
}

interface EspnLink {
  rel?: string[];
  href?: string;
}

interface EspnHeadline {
  thumbnail?: string;
  headline?: string;
}

interface EspnBroadcast {
  names?: string[];
}

interface EspnGeoBroadcast {
  region?: string;
  media?: { shortName?: string };
}

interface EspnCompetition {
  date?: string;
  venue?: { fullName?: string; address?: { city?: string } };
  competitors?: EspnCompetitor[];
  status?: { type?: { description?: string; shortDetail?: string } };
  broadcasts?: EspnBroadcast[];
  geoBroadcasts?: EspnGeoBroadcast[];
  notes?: { headline?: string }[];
  links?: EspnLink[];
  headlines?: EspnHeadline[];
  videos?: EspnHeadline[];
}

interface EspnEvent {
  id?: string;
  date?: string;
  name?: string;
  competitions?: EspnCompetition[];
  headlines?: EspnHeadline[];
  videos?: EspnHeadline[];
  highlights?: EspnHeadline[];
  links?: EspnLink[];
}

interface EspnLeague {
  name?: string;
  abbreviation?: string;
  slug?: string;
}

interface EspnScoreboard {
  events?: EspnEvent[];
  leagues?: EspnLeague[];
}

export interface SportProgram {
  id: string;
  title: string;
  competition: string;
  date: string;
  venue: string;
  broadcaster: string;
  broadcasters: string[];
  image: string | null;
  imageAlt: string;
  teamLogos: string[];
  sourceUrl: string | null;
  channelNames: string[];
  channelCountries?: string[];
  status: string;
}

export interface DailySportsResult {
  day: string;
  items: SportProgram[];
}

const cache = new Map<string, Promise<DailySportsResult>>();

function httpUrl(value: string | null | undefined): string | null {
  return value && /^https?:\/\//i.test(value) ? value : null;
}

function unique(values: (string | null | undefined)[]): string[] {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value))));
}

async function fetchScoreboard(sport: string, league: string, day: string): Promise<EspnScoreboard> {
  const url = new URL(`${ESPN_API}/${sport}/${league}/scoreboard`);
  url.searchParams.set('dates', day.replaceAll('-', ''));
  url.searchParams.set('limit', '100');
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`ESPN : HTTP ${response.status}`);
    return await response.json() as EspnScoreboard;
  } finally {
    globalThis.clearTimeout(timeout);
  }
}

function thumbnailFor(event: EspnEvent, competition: EspnCompetition): string | null {
  const groups = [event.headlines, event.videos, event.highlights, competition.headlines, competition.videos];
  for (const group of groups) {
    const thumbnail = group?.find((entry) => httpUrl(entry.thumbnail))?.thumbnail;
    const url = httpUrl(thumbnail);
    if (url) return url;
  }
  return null;
}

function sourceFor(event: EspnEvent, competition: EspnCompetition): string | null {
  const links = [...(event.links ?? []), ...(competition.links ?? [])];
  const link = links.find((entry) => entry.rel?.some((rel) => rel === 'summary' || rel === 'event'))
    ?? links.find((entry) => entry.href);
  return httpUrl(link?.href);
}

function programFromEvent(event: EspnEvent, league: EspnLeague, sport: string, leagueSlug: string, day: string): SportProgram | null {
  const competition = event.competitions?.[0];
  const isoDate = event.date || competition?.date;
  if (!event.id || !isoDate) return null;
  const eventDay = new Date(isoDate);
  if (Number.isNaN(eventDay.getTime()) || eventDay.toISOString().slice(0, 10) !== day) return null;

  const competitors = [...(competition?.competitors ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const away = competitors.find((entry) => entry.homeAway === 'away')?.team;
  const home = competitors.find((entry) => entry.homeAway === 'home')?.team;
  const title = away?.displayName && home?.displayName
    ? `${away.displayName} @ ${home.displayName}`
    : event.name || [away?.displayName, home?.displayName].filter(Boolean).join(' @ ') || 'Rencontre sportive';
  const competitionName = competition?.notes?.find((note) => note.headline)?.headline
    || league.name || league.abbreviation || league.slug || leagueSlug;
  const broadcasters = unique([
    ...(competition?.broadcasts ?? []).flatMap((broadcast) => broadcast.names ?? []),
    ...(competition?.geoBroadcasts ?? []).map((broadcast) => broadcast.media?.shortName),
  ]);
  const countries = unique((competition?.geoBroadcasts ?? []).map((broadcast) => broadcast.region));
  const venue = [competition?.venue?.fullName, competition?.venue?.address?.city].filter(Boolean).join(' · ') || 'Lieu à confirmer';
  const image = thumbnailFor(event, competition ?? {});
  const standardLogos = unique([away?.logo, home?.logo]);
  const teamLogos = standardLogos.length ? standardLogos : unique([away?.logoDark, home?.logoDark]);

  return {
    id: `${sport}/${leagueSlug}/${event.id}`,
    title,
    competition: competitionName,
    date: isoDate,
    venue,
    broadcaster: broadcasters.join(' · ') || 'Diffusion à vérifier',
    broadcasters,
    image,
    imageAlt: `${title} — ${competitionName}`,
    teamLogos,
    sourceUrl: sourceFor(event, competition ?? {}),
    channelNames: broadcasters,
    channelCountries: countries.length ? countries : undefined,
    status: competition?.status?.type?.shortDetail || competition?.status?.type?.description || 'Programmé',
  };
}

async function requestDailySports(day: string): Promise<DailySportsResult> {
  // ESPN scoreboards use the US calendar day. The previous and current US
  // dates together cover every ISO event belonging to this UTC day.
  const scoreboardDays = [shiftUtcDay(day, -1), day];
  const requests = LEAGUES.map(async ({ sport, league }) => {
    const responses = await Promise.all(scoreboardDays.map((scoreboardDay) => fetchScoreboard(sport, league, scoreboardDay)));
    return responses.flatMap((response) => {
      const leagueInfo = response.leagues?.[0] ?? {};
      return (response.events ?? []).flatMap((event) => {
        const program = programFromEvent(event, leagueInfo, sport, league, day);
        return program ? [program] : [];
      });
    });
  });
  const results = await Promise.allSettled(requests);
  if (results.every((result) => result.status === 'rejected')) {
    throw new Error('La programmation sportive est momentanément injoignable.');
  }
  const programs = results.flatMap((result) => result.status === 'fulfilled' ? result.value : []);
  const seen = new Set<string>();
  const items = programs
    .filter((program) => {
      if (seen.has(program.id)) return false;
      seen.add(program.id);
      return true;
    })
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date) || a.title.localeCompare(b.title))
    .slice(0, 10);
  return { day, items };
}

/** Dynamic ESPN programming for one UTC day, with no stored match list. */
export function loadDailySports(day = utcDayKey(), force = false): Promise<DailySportsResult> {
  if (!force) {
    const cached = cache.get(day);
    if (cached) return cached;
  }
  const request = requestDailySports(day);
  cache.set(day, request);
  request.catch(() => {
    if (cache.get(day) === request) cache.delete(day);
  });
  return request;
}
