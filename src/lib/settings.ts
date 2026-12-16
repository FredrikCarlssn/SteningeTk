import { isValidMonthDay } from './time';
import { isValidEmail } from './util';

export interface Settings {
  hourPrice: number; // kr per bana och timme
  youthDiscountPct: number;
  youthAge: number; // rabatt om minst en spelare är under denna ålder
  membershipFee: number; // kr per år
  freeHours: number; // fria bantimmar per medlem och år
  courtNames: string[];
  openHour: number; // första starttid
  closeHour: number; // stängning (sista passet slutar då)
  seasonStart: string; // MM-DD
  seasonEnd: string; // MM-DD
  daysAhead: number;
  cancelHours: number;
  refundOnCancel: boolean;
  swishEnabled: boolean; // visas som betalsätt (aktiveras i Stripe)
  maxSlotsPerBooking: number;
  clubEmail: string;
  notice: string; // valfritt meddelande högst upp på sajten
}

export const DEFAULT_SETTINGS: Settings = {
  hourPrice: 80,
  youthDiscountPct: 50,
  youthAge: 20,
  membershipFee: 200,
  freeHours: 8,
  courtNames: ['Bana 1', 'Bana 2'],
  openHour: 5,
  closeHour: 24,
  seasonStart: '04-30',
  seasonEnd: '09-30',
  daysAhead: 30,
  cancelHours: 24,
  refundOnCancel: true,
  swishEnabled: true,
  maxSlotsPerBooking: 12,
  clubEmail: 'sgtennisklubb@gmail.com',
  notice: '',
};

type Kind = 'int' | 'str' | 'bool' | 'list';
const KINDS: Record<keyof Settings, Kind> = {
  hourPrice: 'int',
  youthDiscountPct: 'int',
  youthAge: 'int',
  membershipFee: 'int',
  freeHours: 'int',
  courtNames: 'list',
  openHour: 'int',
  closeHour: 'int',
  seasonStart: 'str',
  seasonEnd: 'str',
  daysAhead: 'int',
  cancelHours: 'int',
  refundOnCancel: 'bool',
  swishEnabled: 'bool',
  maxSlotsPerBooking: 'int',
  clubEmail: 'str',
  notice: 'str',
};

function decode(kind: Kind, raw: string): unknown {
  switch (kind) {
    case 'int':
      return Number.parseInt(raw, 10);
    case 'bool':
      return raw === 'true';
    case 'list':
      return raw.split('\n').map((s) => s.trim()).filter(Boolean);
    default:
      return raw;
  }
}

function encode(kind: Kind, value: unknown): string {
  if (kind === 'list') return (value as string[]).join('\n');
  return String(value);
}

export async function loadSettings(db: D1Database): Promise<Settings> {
  const { results } = await db.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
  const settings: Settings = { ...DEFAULT_SETTINGS, courtNames: [...DEFAULT_SETTINGS.courtNames] };
  for (const row of results) {
    const key = row.key as keyof Settings;
    if (!(key in KINDS)) continue;
    const value = decode(KINDS[key], row.value);
    if (typeof value === 'number' && !Number.isFinite(value)) continue;
    (settings as unknown as Record<string, unknown>)[key] = value;
  }
  if (settings.courtNames.length === 0) settings.courtNames = [...DEFAULT_SETTINGS.courtNames];
  return settings;
}

export async function saveSettings(db: D1Database, settings: Settings): Promise<void> {
  const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  await db.batch(
    (Object.keys(KINDS) as (keyof Settings)[]).map((key) => stmt.bind(key, encode(KINDS[key], settings[key]))),
  );
}

/** Tolkar adminformuläret. Returnerar fel på svenska. */
export function parseSettingsForm(form: Record<string, string>, current: Settings): { settings: Settings; errors: string[] } {
  const errors: string[] = [];
  const s: Settings = { ...current };

  const int = (key: keyof Settings, label: string, min: number, max: number) => {
    const n = Number.parseInt(form[key] ?? '', 10);
    if (!Number.isFinite(n) || n < min || n > max) errors.push(`${label} måste vara ett heltal mellan ${min} och ${max}.`);
    else (s as unknown as Record<string, unknown>)[key] = n;
  };

  int('hourPrice', 'Pris per timme', 0, 10000);
  int('youthDiscountPct', 'Ungdomsrabatt', 0, 100);
  int('youthAge', 'Åldersgräns för ungdom', 1, 99);
  int('membershipFee', 'Medlemsavgift', 0, 100000);
  int('freeHours', 'Fria timmar', 0, 1000);
  int('openHour', 'Öppnar', 0, 23);
  int('closeHour', 'Stänger', 1, 24);
  int('daysAhead', 'Boka dagar framåt', 1, 365);
  int('cancelHours', 'Avbokningsgräns', 0, 720);
  int('maxSlotsPerBooking', 'Max timmar per bokning', 1, 100);

  if (s.closeHour <= s.openHour) errors.push('Stängningstiden måste vara senare än öppningstiden.');

  const courts = (form.courtNames ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
  if (courts.length < 1 || courts.length > 10) errors.push('Ange mellan 1 och 10 banor, en per rad.');
  else s.courtNames = courts.map((c) => c.slice(0, 40));

  for (const [key, label] of [['seasonStart', 'Säsongsstart'], ['seasonEnd', 'Säsongsslut']] as const) {
    const v = (form[key] ?? '').trim();
    if (!isValidMonthDay(v)) errors.push(`${label} ska skrivas som MM-DD, t.ex. 04-30.`);
    else s[key] = v;
  }

  const email = (form.clubEmail ?? '').trim();
  if (!isValidEmail(email)) errors.push('Ange en giltig e-postadress för klubben.');
  else s.clubEmail = email;

  s.refundOnCancel = form.refundOnCancel === 'on' || form.refundOnCancel === 'true';
  s.swishEnabled = form.swishEnabled === 'on' || form.swishEnabled === 'true';
  s.notice = (form.notice ?? '').trim().slice(0, 300);

  return { settings: s, errors };
}
