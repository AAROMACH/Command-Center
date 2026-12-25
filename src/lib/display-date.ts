import { format } from 'date-fns';
import { parseLocalDate } from './jobs';

/**
 * A stored date for reading: "Oct 6, 2026". Accepts every way the app has
 * saved one (2026-10-06, 10-06-2026, ISO timestamps) and never throws.
 */
export function displayDate(value: string | null | undefined, empty = '—'): string {
  if (!value) return empty;
  const d = parseLocalDate(value);
  return d ? format(d, 'MMM d, yyyy') : String(value);
}
