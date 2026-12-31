import { useEffect, useState } from 'react';
import { utcDayKey } from './date';

/** Keeps an open page on the current UTC day, including after midnight or a background tab. */
export function useUtcDay(): string {
  const [day, setDay] = useState(() => utcDayKey());

  useEffect(() => {
    let timer: number | undefined;
    const schedule = () => {
      const now = new Date();
      const nextMidnight = new Date(now);
      nextMidnight.setUTCHours(24, 0, 0, 0);
      const delay = Math.max(1000, nextMidnight.getTime() - now.getTime() + 1000);
      timer = window.setTimeout(() => {
        setDay(utcDayKey());
        schedule();
      }, delay);
    };
    const refreshWhenVisible = () => {
      if (!document.hidden) setDay(utcDayKey());
    };
    schedule();
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, []);

  return day;
}
