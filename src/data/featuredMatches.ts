export interface FeaturedMatch {
  id: string;
  title: string;
  competition: string;
  date: string;
  startTime: string;
  localStartTime: string;
  venue: string;
  broadcaster: string;
  image: string;
  imageAlt: string;
  imageCredit: string;
  sourceUrl: string;
  teamLogos: [string, string];
  channelNames: string[];
  channelCountries?: string[];
}

export const FEATURED_PROGRAM_DATE = 'mercredi 30 décembre 2026 · UTC';

/**
 * Programmation vérifiée pour la journée du 30 décembre 2026 en UTC.
 * Les sources utilisent l'heure de l'Est (ET) en décembre, soit UTC - 5.
 * Les photos proviennent des pages de match ESPN correspondantes.
 */
export const FEATURED_MATCHES: FeaturedMatch[] = [
  {
    id: 'lsu-new-orleans-kansas',
    title: 'LSU New Orleans @ Kansas',
    competition: 'Basketball universitaire',
    date: '30 décembre 2026',
    startTime: '01:00 UTC',
    localStartTime: '29 déc. · 20:00 ET',
    venue: 'Allen Fieldhouse · Lawrence',
    broadcaster: 'ESPN2',
    image: 'https://espnmedia-cdn.akamaized.net/espn/media/common/wsc/2026/1230/ec3d9127-270b-4272-bc52-577bb69eb338/ec3d9127-270b-4272-bc52-577bb69eb338.jpg',
    imageAlt: 'LSU New Orleans Privateers contre Kansas Jayhawks, programme du 30 décembre 2026 en UTC',
    imageCredit: 'Photo · ESPN',
    sourceUrl: 'https://www.espn.com/mens-college-basketball/game/_/gameId/401909795/lsu-n-orleans-kansas',
    teamLogos: [
      'https://a.espncdn.com/i/teamlogos/ncaa/500/2443.png',
      'https://a.espncdn.com/i/teamlogos/ncaa/500/2305.png',
    ],
    channelNames: ['ESPN 2', 'ESPN 2 HD'],
    channelCountries: ['us'],
  },
  {
    id: 'nc-state-miami',
    title: 'NC State @ Miami',
    competition: 'Basketball universitaire · ACC',
    date: '30 décembre 2026',
    startTime: '01:00 UTC',
    localStartTime: '29 déc. · 20:00 ET',
    venue: 'Watsco Center · Coral Gables',
    broadcaster: 'ACC Network',
    image: 'https://espnmedia-cdn.akamaized.net/espn/media/common/wsc/2026/1230/b4c3bca5-f6cd-48c2-94cc-0fc039b664eb/b4c3bca5-f6cd-48c2-94cc-0fc039b664eb.jpg',
    imageAlt: 'NC State Wolfpack contre Miami Hurricanes, programme du 30 décembre 2026 en UTC',
    imageCredit: 'Photo · ESPN',
    sourceUrl: 'https://www.espn.com/mens-college-basketball/game/_/gameId/401918094/nc-state-miami',
    teamLogos: [
      'https://a.espncdn.com/i/teamlogos/ncaa/500/152.png',
      'https://a.espncdn.com/i/teamlogos/ncaa/500/2390.png',
    ],
    channelNames: ['ACC Network'],
    channelCountries: ['us'],
  },
  {
    id: 'houston-oregon',
    title: 'Houston vs Oregon',
    competition: 'Valero Alamo Bowl',
    date: '30 décembre 2026',
    startTime: '02:00 UTC',
    localStartTime: '29 déc. · 21:00 ET',
    venue: 'Alamodome · San Antonio',
    broadcaster: 'ESPN',
    image: 'https://espnmedia-cdn.akamaized.net/espn/media/common/wsc/2026/1230/e4b30e53-a18c-407a-a343-ead44bd43760/e4b30e53-a18c-407a-a343-ead44bd43760.jpg',
    imageAlt: 'Houston Cougars contre Oregon Ducks, Valero Alamo Bowl',
    imageCredit: 'Photo · ESPN',
    sourceUrl: 'https://www.espn.com/college-football/game/_/gameId/401874426/houston-oregon',
    teamLogos: [
      'https://a.espncdn.com/i/teamlogos/ncaa/500/248.png',
      'https://a.espncdn.com/i/teamlogos/ncaa/500/2483.png',
    ],
    channelNames: ['ESPN', 'ESPN HD'],
    channelCountries: ['us'],
  },
  {
    id: 'air-force-utah',
    title: 'Air Force @ Utah',
    competition: 'Basketball universitaire',
    date: '30 décembre 2026',
    startTime: '03:00 UTC',
    localStartTime: '29 déc. · 22:00 ET',
    venue: 'Jon M. Huntsman Center · Salt Lake City',
    broadcaster: 'ESPN2',
    image: 'https://espnmedia-cdn.akamaized.net/espn/media/common/wsc/2026/1230/ffe82ed8-08de-4d6b-b342-e5ee802d2531/ffe82ed8-08de-4d6b-b342-e5ee802d2531.jpg',
    imageAlt: 'Air Force Falcons contre Utah Utes, programme du 30 décembre 2026 en UTC',
    imageCredit: 'Photo · ESPN',
    sourceUrl: 'https://www.espn.com/mens-college-basketball/game/_/gameId/401911344/air-force-utah',
    teamLogos: [
      'https://a.espncdn.com/i/teamlogos/ncaa/500/2005.png',
      'https://a.espncdn.com/i/teamlogos/ncaa/500/254.png',
    ],
    channelNames: ['ESPN 2', 'ESPN 2 HD'],
    channelCountries: ['us'],
  },
];
