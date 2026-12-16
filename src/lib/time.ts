/** Tidshjälp: allt som visas och bokas är svensk lokal tid. Workers kör i UTC. */
export const TZ = 'Europe/Stockholm';

const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export interface LocalNow {
  date: string; // YYYY-MM-DD
  hour: number;
  minute: number;
  year: number;
  md: string; // MM-DD
}

export function localNow(at: Date = new Date()): LocalNow {
  const p: Record<string, string> = {};
  for (const part of formatter.formatToParts(at)) p[part.type] = part.value;
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    hour: Number(p.hour) % 24,
    minute: Number(p.minute),
    year: Number(p.year),
    md: `${p.month}-${p.day}`,
  };
}

export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function isValidMonthDay(s: string): boolean {
  return /^\d{2}-\d{2}$/.test(s) && isValidDate(`2024-${s}`); // 2024 = skottår, tillåter 02-29
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** 0 = måndag … 6 = söndag */
export function weekdayIndex(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/** Minuter från "nu" till en tidslucka (väggklocka; sommartidsskiften ignoreras). */
export function minutesUntil(now: LocalNow, date: string, hour: number): number {
  return daysBetween(now.date, date) * 1440 + hour * 60 - (now.hour * 60 + now.minute);
}

const WEEKDAYS = ['måndag', 'tisdag', 'onsdag', 'torsdag', 'fredag', 'lördag', 'söndag'];
const WEEKDAYS_SHORT = ['mån', 'tis', 'ons', 'tors', 'fre', 'lör', 'sön'];
const MONTHS = ['januari', 'februari', 'mars', 'april', 'maj', 'juni', 'juli', 'augusti', 'september', 'oktober', 'november', 'december'];
const MONTHS_SHORT = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

export function formatDate(date: string, style: 'long' | 'short' | 'day' = 'long', withYear = false): string {
  const [y, m, d] = date.split('-').map(Number);
  const wd = weekdayIndex(date);
  if (style === 'day') return `${d} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ''}`;
  if (style === 'short') return `${WEEKDAYS_SHORT[wd]} ${d} ${MONTHS_SHORT[m - 1]}${withYear ? ` ${y}` : ''}`;
  return `${WEEKDAYS[wd]} ${d} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ''}`;
}

export function formatMonthDay(md: string): string {
  const [m, d] = md.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

export function hourLabel(hour: number): string {
  return `${pad(hour)}:00–${pad(hour + 1)}:00`;
}

export function formatTimestamp(ms: number | null | undefined): string {
  if (!ms) return '–';
  const n = localNow(new Date(ms));
  return `${n.date} ${pad(n.hour)}:${pad(n.minute)}`;
}

/** Ligger datumet inom säsongen (MM-DD till MM-DD, båda inklusive)? */
export function inSeason(date: string, start: string, end: string): boolean {
  const md = date.slice(5);
  return start <= end ? md >= start && md <= end : md >= start || md <= end;
}

/** Medlemsåret: efter säsongens slut räknas nästa års säsong. */
export function membershipYear(now: LocalNow, seasonEnd: string): number {
  return now.md > seasonEnd ? now.year + 1 : now.year;
}

export interface BookingWindow {
  /** Första och sista bokningsbara datum, eller null om inget går att boka just nu. */
  first: string | null;
  last: string | null;
  seasonStart: string; // nästa/pågående säsongs startdatum
  seasonEnd: string;
  /** Datum då bokningen öppnar om fönstret är tomt. */
  opensOn: string | null;
}

export function bookingWindow(now: LocalNow, seasonStart: string, seasonEnd: string, daysAhead: number): BookingWindow {
  const year = membershipYear(now, seasonEnd);
  const start = `${year}-${seasonStart}`;
  const end = `${year}-${seasonEnd}`;
  const first = now.date > start ? now.date : start;
  const horizon = addDays(now.date, daysAhead);
  const last = horizon < end ? horizon : end;
  if (first > last) {
    return { first: null, last: null, seasonStart: start, seasonEnd: end, opensOn: addDays(start, -daysAhead) };
  }
  return { first, last, seasonStart: start, seasonEnd: end, opensOn: null };
}
