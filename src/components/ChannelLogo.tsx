import { useEffect, useState } from 'react';
import { FaTv } from 'react-icons/fa';
import type { Channel } from '../types';

interface ChannelLogoProps {
  channel: Channel;
  className?: string;
}

export function ChannelLogo({ channel, className = '' }: ChannelLogoProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [channel.logo]);

  const initials = channel.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();

  if (!channel.logo || failed) {
    return (
      <span className={`channel-logo-fallback ${className}`} role="img" aria-label={`Logo de ${channel.name}`}>
        {initials || <FaTv />}
      </span>
    );
  }

  return (
    <img
      className={className}
      src={channel.logo}
      alt={`Logo de ${channel.name}`}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}
