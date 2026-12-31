import { createPortal } from 'react-dom';
import {
  useCallback, useEffect, useLayoutEffect, useRef, useState,
  type ReactNode, type RefObject,
} from 'react';

/** Shared hover intent with a short grace period for moving into the preview. */
export function useHoverPreview() {
  const anchorRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const timerRef = useRef<number | null>(null);

  const cancelClose = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const show = useCallback(() => {
    cancelClose();
    setOpen(true);
  }, [cancelClose]);

  const hide = useCallback(() => {
    cancelClose();
    timerRef.current = window.setTimeout(() => {
      setOpen(false);
      timerRef.current = null;
    }, 160);
  }, [cancelClose]);

  const close = useCallback(() => {
    cancelClose();
    setOpen(false);
  }, [cancelClose]);

  useEffect(() => () => cancelClose(), [cancelClose]);

  return { anchorRef, open, show, hide, close };
}

interface HoverPreviewProps {
  anchorRef: RefObject<HTMLDivElement | null>;
  open: boolean;
  onShow: () => void;
  onHide: () => void;
  onClose: () => void;
  label: string;
  className?: string;
  children: ReactNode;
}

/**
 * A viewport-positioned preview escaped from scrolling/card clipping containers.
 * It follows its anchor while the page or a horizontal row is scrolled.
 */
export function HoverPreview({
  anchorRef, open, onShow, onHide, onClose, label, className = '', children,
}: HoverPreviewProps) {
  const previewRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    const anchor = anchorRef.current;
    const preview = previewRef.current;
    if (!anchor || !preview) return;
    const update = () => {
      const anchorRect = anchor.getBoundingClientRect();
      // Ignore the entrance transform when measuring: it would make a tall
      // preview appear slightly smaller and place its final box off-screen.
      const previewWidth = preview.offsetWidth;
      const previewHeight = preview.offsetHeight;
      if (!previewWidth || !previewHeight) return;
      const margin = 12;
      const gap = 12;
      const maxLeft = Math.max(margin, window.innerWidth - previewWidth - margin);
      let left = Math.min(
        Math.max(anchorRect.left + anchorRect.width / 2 - previewWidth / 2, margin),
        maxLeft,
      );
      const below = anchorRect.bottom + gap;
      const above = anchorRect.top - previewHeight - gap;
      let top = below;
      if (below + previewHeight > window.innerHeight - margin && above >= margin) top = above;
      top = Math.max(margin, Math.min(top, Math.max(margin, window.innerHeight - previewHeight - margin)));

      // A tall preview must not cover the card's favorite/play controls. If
      // neither vertical position fits, use the roomier horizontal side.
      const overlapsAnchor = top < anchorRect.bottom + gap
        && top + previewHeight > anchorRect.top - gap
        && left < anchorRect.right + gap
        && left + previewWidth > anchorRect.left - gap;
      if (overlapsAnchor) {
        const rightLeft = anchorRect.right + gap;
        const leftLeft = anchorRect.left - gap - previewWidth;
        const rightFits = rightLeft + previewWidth <= window.innerWidth - margin;
        const leftFits = leftLeft >= margin;
        if (rightFits || leftFits) {
          const rightSpace = window.innerWidth - margin - rightLeft;
          const leftSpace = anchorRect.left - gap - margin;
          left = rightFits && (!leftFits || rightSpace >= leftSpace) ? rightLeft : leftLeft;
          top = Math.max(margin, Math.min(
            anchorRect.top + anchorRect.height / 2 - previewHeight / 2,
            Math.max(margin, window.innerHeight - previewHeight - margin),
          ));
        }
      }
      setPosition({ top, left });
    };
    update();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    observer?.observe(anchor);
    observer?.observe(preview);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [anchorRef, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose, open]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={previewRef}
      className={`hover-preview ${className}`.trim()}
      role="region"
      aria-label={label}
      data-hover-preview
      style={{
        top: position?.top ?? 0,
        left: position?.left ?? 0,
        visibility: position ? 'visible' : 'hidden',
      }}
      onMouseEnter={onShow}
      onMouseLeave={onHide}
      onFocus={onShow}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onHide();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
