export const DAY_MS = 24 * 60 * 60 * 1000;

/** The programming day is always the UTC calendar day, never the US scoreboard day. */
export function utcDayKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function shiftUtcDay(day: string, amount: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return utcDayKey(date);
}

export function formatUtcDay(day: string): string {
  const label = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T12:00:00.000Z`));
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function formatProgramTime(isoDate: string): { local: string; utc: string } {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return { local: 'Horaire à confirmer', utc: 'UTC' };
  const local = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
  const utc = new Intl.DateTimeFormat('fr-FR', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  }).format(date);
  return { local, utc };
}
