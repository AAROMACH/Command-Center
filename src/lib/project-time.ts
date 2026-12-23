/** Project clock and date helpers, shared by field and office flows. */
export function hasUsableCoordinates(lat: unknown, lng: unknown): boolean {
  return typeof lat === 'number' && typeof lng === 'number' &&
    Number.isFinite(lat) && Number.isFinite(lng) &&
    Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0);
}

export function localInstant(date: string, time: string): string {
  const instant = new Date(`${date}T${time}:00`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time) ||
      !Number.isFinite(instant.getTime()) || localFields(instant, Intl.DateTimeFormat().resolvedOptions().timeZone).date !== date ||
      localFields(instant, Intl.DateTimeFormat().resolvedOptions().timeZone).time !== time) {
    throw new Error('Choose a valid date and time.');
  }
  return instant.toISOString();
}

export function localFields(instant: Date, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant);
  const field = (type: string) => parts.find(p => p.type === type)?.value || '';
  return { date: `${field('year')}-${field('month')}-${field('day')}`, time: `${field('hour')}:${field('minute')}` };
}
export function sessionDuration(start: string, end: string) {
  const minutes = Math.floor((Date.parse(end) - Date.parse(start)) / 60000);
  if (!Number.isFinite(minutes) || minutes < 0) throw new Error('Check-out cannot precede check-in.');
  return { hoursWorked: minutes / 60, totalHours: `${Math.floor(minutes / 60)}h ${minutes % 60}m` };
}

/** Legacy records omitted check-out date; a backwards wall clock denotes next day. */
export function legacyEndDate(date: string, checkIn?: string, checkOut?: string) {
  if (!checkIn || !checkOut || checkOut >= checkIn) return date;
  const noon = new Date(`${date}T12:00:00Z`);
  noon.setUTCDate(noon.getUTCDate() + 1);
  return noon.toISOString().slice(0, 10);
}
