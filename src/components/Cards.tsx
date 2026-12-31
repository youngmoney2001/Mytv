import type { ReactNode } from 'react';
import {
  FaChevronRight, FaCircleNotch, FaFilm, FaInbox, FaPlay, FaRegStar, FaStar,
} from 'react-icons/fa';
import type { Channel, MediaItem } from '../types';
import { useStore } from '../lib/store';
import { countryName, flag, mediaKey } from '../lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ChannelLogo } from './ChannelLogo';

export function Spinner({ label = 'Chargement…' }: { label?: string }) {
  return (
    <div className="state">
      <FaCircleNotch className="spinner-icon" />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({ icon, title, hint }: { icon?: ReactNode; title: string; hint?: string }) {
  return (
    <div className="state empty-state">
      <div className="empty-icon">{icon ?? <FaInbox />}</div>
      <div className="empty-title">{title}</div>
      {hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

export function MediaCard({ item, onClick }: { item: MediaItem; onClick?: () => void }) {
  const { isFavorite, toggleFavorite } = useStore();
  const key = mediaKey(item);
  const favorite = isFavorite(key);
  return (
    <Card className="media-card shadow-none" onClick={onClick} role="button" tabIndex={0}
      onKeyDown={(event) => { if (event.key === 'Enter') onClick?.(); }}>
      <div className="media-poster-wrap">
        {item.poster ? (
          <img className="media-poster" src={item.poster} alt={item.title} loading="lazy" />
        ) : (
          <div className="media-poster-fallback"><FaFilm /><span>{item.title}</span></div>
        )}
        <div className="media-hover"><span><FaPlay /></span></div>
        <Button
          type="button"
          variant="ghost"
          size="unstyled"
          className={`media-fav ${favorite ? 'on' : ''}`}
          title={favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
          onClick={(event) => { event.stopPropagation(); toggleFavorite(key); }}
        >
          {favorite ? <FaStar /> : <FaRegStar />}
        </Button>
      </div>
      <div className="media-info">
        <div className="media-title">{item.title}</div>
        <div className="media-meta">
          {item.year ? <span>{item.year}</span> : null}
          {item.rating ? <span className="rating"><FaStar /> {item.rating.toFixed(1)}</span> : null}
          <span className="media-type">{item.sourceName === 'Fluxora' ? 'Catalogue gratuit' : item.sourceKind ? item.sourceName === 'Internet Archive' ? 'Libre Archive' : 'Source' : item.type === 'movie' ? 'Film' : 'Série'}</span>
        </div>
      </div>
    </Card>
  );
}

export function MediaGrid({ items, onOpen }: { items: MediaItem[]; onOpen: (item: MediaItem) => void }) {
  return (
    <div className="grid">
      {items.map((item) => <MediaCard key={mediaKey(item)} item={item} onClick={() => onOpen(item)} />)}
    </div>
  );
}

export function MediaRow({ title, items, onSeeAll, onOpen }: { title: string; items: MediaItem[]; onSeeAll?: () => void; onOpen: (item: MediaItem) => void }) {
  if (!items.length) return null;
  return (
    <section className="row">
      <div className="row-head">
        <h2 className="row-title">{title}</h2>
        {onSeeAll ? <Button variant="ghost" size="unstyled" className="row-link" onClick={onSeeAll} type="button">Tout voir <FaChevronRight /></Button> : null}
      </div>
      <div className="row-scroller">
        {items.map((item) => (
          <MediaCard key={mediaKey(item)} item={item} onClick={() => onOpen(item)} />
        ))}
      </div>
    </section>
  );
}

export function ChannelCard({ channel, onClick }: { channel: Channel; onClick?: () => void }) {
  return (
    <Card className="channel-card shadow-none" onClick={onClick} role="button" tabIndex={0}
      onKeyDown={(event) => { if (event.key === 'Enter') onClick?.(); }}>
      <div className="channel-logo-wrap">
        <ChannelLogo channel={channel} className="channel-logo" />
      </div>
      <div className="channel-card-body">
        <div className="channel-name">{channel.name}</div>
        <div className="channel-cat">
          <span>{channel.cat || 'TV'}</span>
          {channel.source ? <Badge variant="outline" className="source-tag">{channel.source === 'iptv-org' ? 'IPTV gratuit' : channel.source === 'fluxora' ? 'Catalogue gratuit' : channel.source === 'xtream' ? 'Xtream' : 'Playlist'}</Badge> : null}
          {channel.country ? <span className="country-code">{flag(channel.country)}</span> : null}
          {channel.country ? <span>{countryName(channel.country)}</span> : null}
        </div>
      </div>
      <span className="channel-play"><FaPlay /></span>
    </Card>
  );
}

export function ChannelRow({ channel, index, onClick }: { channel: Channel; index: number; onClick: () => void }) {
  const { isFavorite, toggleFavorite } = useStore();
  const favoriteKey = `channel:${channel.url}`;
  const favorite = isFavorite(favoriteKey);
  return (
    <Card className="channel-row shadow-none">
      <span className="channel-number">{String(index + 1).padStart(2, '0')}</span>
      <div className="channel-row-logo">
        <ChannelLogo channel={channel} className="channel-logo" />
      </div>
      <div className="channel-row-main">
        <div className="channel-row-name">{channel.name}</div>
        <div className="channel-row-meta">{channel.source === 'iptv-org' ? 'IPTV gratuit · ' : channel.source === 'fluxora' ? 'Catalogue gratuit · ' : ''}{channel.cat || 'Chaîne TV'}{channel.country ? ` · ${countryName(channel.country)}` : ''}</div>
      </div>
      <span className="live-label"><span className="live-dot" />Direct</span>
      <Button variant="ghost" size="icon" className={`icon-button favorite-channel ${favorite ? 'on' : ''}`} onClick={() => toggleFavorite(favoriteKey)} aria-label={favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'} type="button">
        {favorite ? <FaStar /> : <FaRegStar />}
      </Button>
      <Button variant="default" size="sm" className="btn btn-primary btn-sm channel-watch" onClick={onClick} type="button"><FaPlay /> Regarder</Button>
    </Card>
  );
}
