import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode,
} from 'react';
import { FaChevronLeft, FaChevronRight } from 'react-icons/fa';
import { Button } from '@/components/ui/button';

const AUTOPLAY_MS = 5000;
const SNAP_DURATION_MS = 600;
const DRAG_THRESHOLD_PX = 6;

export interface FeaturedSlideState {
  active: boolean;
  index: number;
}

interface FeaturedCarouselProps<T> {
  items: T[];
  getKey: (item: T) => string;
  getLabel?: (item: T) => string;
  renderItem: (item: T, state: FeaturedSlideState) => ReactNode;
  label: string;
  paused?: boolean;
  className?: string;
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  startPosition: number;
  moved: boolean;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(query.matches);
    update();
    if (query.addEventListener) {
      query.addEventListener('change', update);
      return () => query.removeEventListener('change', update);
    }
    query.addListener(update);
    return () => query.removeListener(update);
  }, []);

  return reduced;
}

function wrapIndex(index: number, count: number): number {
  return ((index % count) + count) % count;
}

/** Shortest distance on a loop, expressed in slide widths. */
function slideDelta(index: number, position: number, count: number, loop: boolean): number {
  const raw = index - position;
  if (!loop || count < 2) return raw;
  const half = count / 2;
  return ((raw + half) % count + count) % count - half;
}

function nearestIndex(position: number, count: number, loop: boolean): number {
  if (count < 1) return 0;
  if (!loop) return Math.max(0, Math.min(count - 1, Math.round(position)));
  return wrapIndex(Math.round(position), count);
}

/** Choose the equivalent loop target closest to the current position. */
function nearbyTarget(position: number, index: number, count: number, loop: boolean): number {
  if (!loop || count < 2) return index;
  const turn = Math.round((position - index) / count);
  const candidates = [index + (turn - 1) * count, index + turn * count, index + (turn + 1) * count];
  return candidates.reduce((best, candidate) => (
    Math.abs(candidate - position) < Math.abs(best - position) ? candidate : best
  ), candidates[0]);
}

function normalizePosition(position: number, count: number, loop: boolean): number {
  return loop && count > 1 ? wrapIndex(position, count) : position;
}

// A monotonic ease-out curve: it reaches the snap exactly once and never overshoots.
function easeOutCubic(progress: number): number {
  return 1 - ((1 - progress) ** 3);
}

/** A lightweight image with a dynamic, source-provided fallback instead of a static asset. */
export function HeroImage({
  src,
  alt,
  fallback,
  active,
  className = '',
}: {
  src: string | null | undefined;
  alt: string;
  fallback: ReactNode;
  active: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [src]);

  if (!src || failed) {
    return <span className={`featured-image-fallback ${className}`}>{fallback}</span>;
  }
  return (
    <img
      className={className}
      src={src}
      alt={alt}
      loading={active ? 'eager' : 'lazy'}
      decoding="async"
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}

/**
 * Shared coverflow hero. Pointer movement updates the continuous position;
 * releasing or navigating runs a bounded 600 ms snap with no overshoot.
 */
export function FeaturedCarousel<T>({
  items,
  getKey,
  getLabel,
  renderItem,
  label,
  paused = false,
  className = '',
}: FeaturedCarouselProps<T>) {
  const reducedMotion = useReducedMotion();
  const [activeIndex, setActiveIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [pageHidden, setPageHidden] = useState(() => typeof document !== 'undefined' && document.hidden);
  const viewportRef = useRef<HTMLDivElement>(null);
  const slideRefs = useRef<(HTMLDivElement | null)[]>([]);
  const positionRef = useRef(0);
  const activeIndexRef = useRef(0);
  const animationRef = useRef<number | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<number | null>(null);
  const previousSignatureRef = useRef('');
  const count = items.length;
  const loop = count > 1;
  const interactionPaused = paused || hovered || focused || dragging || pageHidden;
  const itemKeys = useMemo(() => items.map(getKey), [items, getKey]);
  const itemSignature = itemKeys.join('|');

  const cancelAnimation = useCallback(() => {
    if (animationRef.current !== null) {
      cancelAnimationFrame(animationRef.current);
      animationRef.current = null;
    }
  }, []);

  const paint = useCallback(() => {
    const selected = activeIndexRef.current;
    slideRefs.current.forEach((node, index) => {
      if (!node) return;
      const inner = node.querySelector<HTMLElement>('.featured-3d-slide');
      if (!inner) return;
      const isActive = index === selected;

      if (reducedMotion) {
        // All cards share the same centered stage; only opacity changes.
        node.style.transform = 'translateX(-50%)';
        node.style.zIndex = isActive ? '100' : '1';
        node.setAttribute('aria-hidden', isActive ? 'false' : 'true');
        inner.style.transform = 'none';
        inner.style.transformOrigin = 'center';
        inner.style.opacity = isActive ? '1' : '0';
        // Keep invisible slides rendered so the old and new cards can cross-fade.
        inner.style.visibility = 'visible';
        inner.style.pointerEvents = isActive ? 'auto' : 'none';
        inner.toggleAttribute('inert', !isActive);
        inner.style.setProperty('--featured-copy-opacity', isActive ? '1' : '0');
        inner.style.setProperty('--featured-dim', '1');
        return;
      }

      const delta = slideDelta(index, positionRef.current, count, loop);
      const distance = Math.abs(delta);
      const proximity = Math.min(distance, 1);
      const side = delta < 0 ? -1 : 1;
      const scale = 1 - 0.2 * proximity;
      const rotation = side * -40 * proximity;
      const inwardTranslation = -side * 36 * proximity;
      const depth = -180 * proximity;
      const opacity = distance > 1.35 ? 0 : distance > 1 ? Math.max(0, 1 - (distance - 1) / 0.35) : 1;
      const copyOpacity = Math.max(0, 1 - distance * 1.65);

      // The outer element handles layout; the inner element owns the 3D pose.
      node.style.transform = `translate3d(${delta * 100}%, 0, 0) translateX(-50%)`;
      node.style.zIndex = String(100 - Math.round(distance * 10));
      node.setAttribute('aria-hidden', isActive ? 'false' : 'true');
      inner.style.transform = `translate3d(${inwardTranslation}%, 0, ${depth}px) scale(${scale}) rotateY(${rotation}deg)`;
      inner.style.transformOrigin = side < 0 ? '100% 50%' : '0% 50%';
      inner.style.opacity = String(opacity);
      inner.style.visibility = opacity === 0 ? 'hidden' : 'visible';
      inner.style.pointerEvents = isActive ? 'auto' : 'none';
      inner.toggleAttribute('inert', !isActive);
      inner.style.setProperty('--featured-copy-opacity', String(copyOpacity));
      inner.style.setProperty('--featured-dim', String(1 - 0.52 * proximity));
    });
  }, [count, loop, reducedMotion]);

  const goTo = useCallback((index: number) => {
    if (count < 1) return;
    cancelAnimation();
    dragRef.current = null;
    setDragging(false);
    const normalized = wrapIndex(index, count);
    const target = reducedMotion ? normalized : nearbyTarget(positionRef.current, normalized, count, loop);
    activeIndexRef.current = normalized;
    setActiveIndex(normalized);

    if (reducedMotion || Math.abs(target - positionRef.current) < 0.001) {
      positionRef.current = normalizePosition(target, count, loop);
      paint();
      return;
    }

    const start = positionRef.current;
    const startedAt = performance.now();
    const tick = (now: number) => {
      const progress = Math.max(0, Math.min(1, (now - startedAt) / SNAP_DURATION_MS));
      positionRef.current = start + (target - start) * easeOutCubic(progress);
      if (progress < 1) {
        animationRef.current = requestAnimationFrame(tick);
        paint();
        return;
      }
      animationRef.current = null;
      positionRef.current = normalizePosition(target, count, loop);
      paint();
    };
    paint();
    animationRef.current = requestAnimationFrame(tick);
  }, [cancelAnimation, count, loop, paint, reducedMotion]);

  // Paint after React updates as well as during pointer and animation frames.
  useLayoutEffect(() => {
    if (previousSignatureRef.current !== itemSignature) {
      previousSignatureRef.current = itemSignature;
      cancelAnimation();
      positionRef.current = 0;
      activeIndexRef.current = 0;
      setActiveIndex(0);
    }
    paint();
  });

  useEffect(() => () => {
    cancelAnimation();
    dragRef.current = null;
    if (suppressTimerRef.current !== null) window.clearTimeout(suppressTimerRef.current);
  }, [cancelAnimation]);

  useEffect(() => {
    if (reducedMotion) positionRef.current = activeIndexRef.current;
    paint();
  }, [paint, reducedMotion]);

  useEffect(() => {
    const onVisibility = () => setPageHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    if (count < 2 || interactionPaused) return;
    const timer = window.setTimeout(() => goTo(activeIndexRef.current + 1), AUTOPLAY_MS);
    return () => window.clearTimeout(timer);
  }, [activeIndex, count, goTo, interactionPaused]);

  const slideWidth = useCallback(() => {
    const slide = slideRefs.current[0];
    const measured = slide?.getBoundingClientRect().width || slide?.offsetWidth || 0;
    if (measured > 0) return measured;
    return (viewportRef.current?.clientWidth || 1000) * 0.72;
  }, []);

  const suppressNextClick = useCallback(() => {
    suppressClickRef.current = true;
    if (suppressTimerRef.current !== null) window.clearTimeout(suppressTimerRef.current);
    suppressTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = false;
      suppressTimerRef.current = null;
    }, 300);
  }, []);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.isPrimary === false) return;
    const target = event.target as HTMLElement;
    if (target.closest('input, textarea, select, a')) return;
    cancelAnimation();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startPosition: positionRef.current,
      moved: false,
    };
    setDragging(true);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD_PX) return;
    if (!drag.moved && Math.abs(deltaY) > Math.abs(deltaX)) {
      dragRef.current = null;
      setDragging(false);
      return;
    }
    drag.moved = true;
    // Capture only after a real drag so an ordinary button click keeps its target.
    try { event.currentTarget.setPointerCapture?.(event.pointerId); } catch { /* synthetic or older browsers */ }
    const nextPosition = drag.startPosition - deltaX / slideWidth();
    positionRef.current = loop
      ? nextPosition
      : Math.max(0, Math.min(count - 1, nextPosition));
    const nearest = nearestIndex(positionRef.current, count, loop);
    if (nearest !== activeIndexRef.current) {
      activeIndexRef.current = nearest;
      setActiveIndex(nearest);
    }
    paint();
    event.preventDefault();
  };

  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch { /* synthetic or older browsers */ }
    if (drag.moved) suppressNextClick();
    // Always settle, including when a gesture interrupts an in-flight snap.
    goTo(nearestIndex(positionRef.current, count, loop));
  };

  const onClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    if (suppressTimerRef.current !== null) {
      window.clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = null;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  if (!items.length) return null;

  const previous = () => goTo(activeIndexRef.current - 1);
  const next = () => goTo(activeIndexRef.current + 1);

  return (
    <section
      className={`featured-carousel ${reducedMotion ? 'is-reduced' : ''} ${className}`.trim()}
      aria-label={label}
      aria-roledescription="carrousel"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          previous();
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          next();
        }
      }}
    >
      <div
        ref={viewportRef}
        className="featured-carousel-viewport"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClickCapture={onClickCapture}
      >
        <div className="featured-carousel-track">
          {items.map((item, index) => {
            const delta = reducedMotion ? 0 : slideDelta(index, positionRef.current, count, loop);
            return (
              <div
                ref={(node) => { slideRefs.current[index] = node; }}
                className="featured-carousel-slide"
                key={itemKeys[index]}
                role="group"
                aria-roledescription="diapositive"
                aria-label={`${index + 1} sur ${items.length}`}
                aria-hidden={index !== activeIndex}
                style={{ transform: reducedMotion ? 'translateX(-50%)' : `translate3d(${delta * 100}%, 0, 0) translateX(-50%)` }}
              >
                <div
                  className="featured-3d-slide"
                  inert={index !== activeIndex}
                  style={reducedMotion ? { opacity: index === activeIndex ? 1 : 0 } : undefined}
                >
                  {renderItem(item, { active: index === activeIndex, index })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {items.length > 1 ? (
        <div className="featured-carousel-controls">
          <Button type="button" variant="ghost" size="icon" className="icon-button featured-carousel-arrow" onClick={previous} aria-label="Diapositive précédente">
            <FaChevronLeft />
          </Button>
          <div className="featured-carousel-dots" role="group" aria-label="Choisir une diapositive">
            {items.map((item, index) => {
              const isActive = index === activeIndex;
              return (
                <Button
                  key={itemKeys[index]}
                  type="button"
                  variant="ghost"
                  size="unstyled"
                  className={`featured-carousel-dot ${isActive ? 'active' : ''}`}
                  aria-label={`Afficher ${getLabel?.(item) ?? `la diapositive ${index + 1}`}`}
                  aria-pressed={isActive}
                  onClick={() => goTo(index)}
                >
                  <span className="featured-carousel-dot-track">
                    {isActive && !reducedMotion ? (
                      <span
                        className="featured-carousel-dot-progress"
                        style={{ animationPlayState: interactionPaused ? 'paused' : 'running' }}
                      />
                    ) : null}
                  </span>
                </Button>
              );
            })}
          </div>
          <span className="featured-carousel-counter" aria-live="polite">{activeIndex + 1} / {items.length}</span>
          <Button type="button" variant="ghost" size="icon" className="icon-button featured-carousel-arrow" onClick={next} aria-label="Diapositive suivante">
            <FaChevronRight />
          </Button>
        </div>
      ) : null}
    </section>
  );
}
