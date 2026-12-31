import type { ReactNode } from 'react';
import { FaPlay } from 'react-icons/fa';
import { HeroImage } from './FeaturedCarousel';

interface HeroContentProps {
  image: string | null | undefined;
  imageAlt: string;
  fallback: ReactNode;
  eyebrow: ReactNode;
  title: string;
  meta?: ReactNode;
  description?: string;
  actions: ReactNode;
  onVisualClick: () => void;
  visualLabel: string;
  visualCue: string;
  active: boolean;
  className?: string;
  children?: ReactNode;
}

/** Shared, borderless hero composition used by both movies and sports. */
export function HeroContent({
  image,
  imageAlt,
  fallback,
  eyebrow,
  title,
  meta,
  description,
  actions,
  onVisualClick,
  visualLabel,
  visualCue,
  active,
  className = '',
  children,
}: HeroContentProps) {
  return (
    <article className={`featured-hero-card ${active ? 'is-active' : ''} ${className}`.trim()}>
      <button
        type="button"
        className="featured-hero-visual"
        onClick={onVisualClick}
        aria-label={visualLabel}
        tabIndex={active ? 0 : -1}
      >
        <HeroImage src={image} alt={imageAlt} fallback={fallback} active={active} className="featured-hero-image" />
        <span className="featured-hero-shade" aria-hidden="true" />
        <span className="featured-hero-visual-cue"><FaPlay /> {visualCue}</span>
      </button>
      <div className="featured-hero-copy">
        <div className="featured-hero-eyebrow">{eyebrow}</div>
        <h2 className="featured-hero-title">{title}</h2>
        {meta ? <div className="featured-hero-meta">{meta}</div> : null}
        {description ? <p className="featured-hero-description">{description}</p> : null}
        <div className="featured-hero-actions">{actions}</div>
      </div>
      {children}
    </article>
  );
}
