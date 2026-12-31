import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useMemo, useState } from 'react';
import { FaFutbol, FaGlobe, FaSearch, FaBroadcastTower } from 'react-icons/fa';
import type { Channel } from '../types';
import { ChannelCard, EmptyState } from '../components/Cards';
import { SportsHero } from '../components/SportsHero';
import { useStore } from '../lib/store';
import { countryName } from '../lib/utils';
import sportsData from '../data/sports.json';

const CHANNELS = sportsData as Channel[];

const CATEGORIES = [
  { id: 'all', label: 'Tous les sports' },
  { id: 'football', label: 'Football' },
  { id: 'americain', label: 'Sport américain' },
  { id: 'tennis', label: 'Tennis' },
  { id: 'golf', label: 'Golf' },
  { id: 'cricket-rugby', label: 'Cricket & Rugby' },
  { id: 'motorsport', label: 'Motorsport' },
  { id: 'combat', label: 'Sports de combat' },
  { id: 'autres', label: 'Autres sports' },
];

export function Sport() {
  const { play, player } = useStore();
  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [country, setCountry] = useState('');

  const countries = useMemo(() => Array.from(new Set(CHANNELS.map((channel) => channel.country).filter(Boolean))).sort(), []);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return CHANNELS.filter((channel) => {
      const matchesCategory = category === 'all' || channel.cat === category;
      const matchesCountry = !country || channel.country === country;
      const matchesQuery = !needle || `${channel.name} ${channel.cat}`.toLowerCase().includes(needle);
      return matchesCategory && matchesCountry && matchesQuery;
    });
  }, [category, country, query]);

  const playChannel = (channel: Channel) => {
    if (channel.embedUrl) {
      play({ url: channel.embedUrl, embedUrl: channel.embedUrl, title: channel.name, poster: channel.logo || null, type: 'live', isLive: true, downloadName: channel.name });
      return;
    }
    play({ url: channel.url, title: channel.name, poster: channel.logo || null, type: 'live', isLive: true, downloadName: channel.name });
  };

  return (
    <div className="page sport-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">EN DIRECT</div>
          <h1 className="page-title"><FaFutbol className="title-icon" /> Sport</h1>
          <p className="page-sub">Les grands championnats et les chaînes sportives, sans détour.</p>
        </div>
        <div className="section-summary"><FaBroadcastTower /><span>{CHANNELS.length} chaînes</span></div>
      </div>

      <SportsHero channels={CHANNELS} onPlay={playChannel} paused={player !== null} />

      <Tabs value={category} onValueChange={setCategory}>
        <TabsList className="tabs">
          {CATEGORIES.map((tab) => <TabsTrigger key={tab.id} value={tab.id} className="tab">{tab.label}</TabsTrigger>)}
        </TabsList>
      </Tabs>

      <div className="filter-bar">
        <Label className="filter-search" htmlFor="sport-search"><FaSearch /><Input id="sport-search" className="input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Rechercher un championnat ou une chaîne…" /></Label>
        <Select value={country || 'all'} onValueChange={(value) => setCountry(value === 'all' ? '' : value)}>
          <SelectTrigger className="input country-select" aria-label="Filtrer par pays"><SelectValue placeholder="Tous les pays" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tous les pays</SelectItem>
            {countries.map((code) => <SelectItem key={code} value={code}>{countryName(code)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <div className="results-meta"><span>{filtered.length} résultat{filtered.length > 1 ? 's' : ''}</span><span><FaGlobe /> {countries.length} pays</span></div>

      {filtered.length ? (
        <div className="grid channels sport-grid">
          {filtered.map((channel, index) => <ChannelCard key={`${channel.name}-${channel.country}-${index}`} channel={channel} onClick={() => playChannel(channel)} />)}
        </div>
      ) : (
        <EmptyState icon={<FaFutbol />} title="Aucune chaîne trouvée" hint="Essaie un autre championnat, une autre discipline ou retire le filtre pays." />
      )}

      <div className="disclaimer">Les flux sportifs sont fournis par des listes publiques et peuvent être interrompus ou changer sans préavis. Vérifie les droits de diffusion dans ton pays.</div>
    </div>
  );
}
