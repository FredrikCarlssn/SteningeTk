import type { Settings } from './settings';
import { bookingWindow, isValidDate, minutesUntil, type BookingWindow, type LocalNow } from './time';
import { compareSlots, slotKey, type PricedSlot, type SlotRef } from './pricing';
import { newId } from './util';

/** Hur länge en obetald bokning håller tiderna (Stripe Checkout löper ut efter 31 min). */
export const HOLD_MINUTES = 35;
/** Tidslucka går att boka till och med 30 min efter start. */
const LATE_BOOKING_MINUTES = 30;

export interface BookingRow {
  id: string;
  user_id: string | null;
  kind: 'booking' | 'block';
  status: 'pending' | 'confirmed' | 'cancelled' | 'expired';
  youth: number;
  total: number;
  free_hours_used: number;
  note: string | null;
  payment_id: string | null;
  hold_expires_at: number | null;
  created_by: string | null;
  cancelled_by: string | null;
  cancelled_at: number | null;
  created_at: number;
}

export interface BookingWithSlots extends BookingRow {
  slots: PricedSlot[];
  user_name?: string | null;
  user_email?: string | null;
}

export function windowFor(settings: Settings, now: LocalNow): BookingWindow {
  return bookingWindow(now, settings.seasonStart, settings.seasonEnd, settings.daysAhead);
}

/** Kontrollerar att en tidslucka finns och går att boka just nu. Returnerar felmeddelande eller null. */
export function slotProblem(s: SlotRef, settings: Settings, now: LocalNow, win: BookingWindow): string | null {
  if (!Number.isInteger(s.court) || s.court < 1 || s.court > settings.courtNames.length) return 'Okänd bana.';
  if (!Number.isInteger(s.hour) || s.hour < settings.openHour || s.hour >= settings.closeHour) return 'Tiden ligger utanför öppettiderna.';
  if (!isValidDate(s.date)) return 'Ogiltigt datum.';
  if (!win.first || !win.last || s.date < win.first || s.date > win.last) return 'Datumet går inte att boka just nu.';
  if (minutesUntil(now, s.date, s.hour) < -LATE_BOOKING_MINUTES) return 'Tiden har redan passerat.';
  return null;
}

export function parseSlots(
  input: unknown,
  settings: Settings,
  now: LocalNow,
): { slots: SlotRef[]; error?: undefined } | { error: string; slots?: undefined } {
  if (!Array.isArray(input) || input.length === 0) return { error: 'Välj minst en tid.' };
  if (input.length > settings.maxSlotsPerBooking) return { error: `Du kan boka högst ${settings.maxSlotsPerBooking} timmar åt gången.` };
  const win = windowFor(settings, now);
  const seen = new Map<string, SlotRef>();
  for (const raw of input) {
    const r = raw as Record<string, unknown>;
    const slot: SlotRef = { court: Number(r?.court), date: String(r?.date ?? ''), hour: Number(r?.hour) };
    const problem = slotProblem(slot, settings, now, win);
    if (problem) return { error: problem };
    seen.set(slotKey(slot), slot);
  }
  return { slots: [...seen.values()].sort(compareSlots) };
}

export async function releaseExpiredHolds(db: D1Database, now = Date.now()): Promise<void> {
  const expired = "SELECT id FROM bookings WHERE status = 'pending' AND hold_expires_at < ?";
  await db.batch([
    db.prepare(`UPDATE booking_slots SET active = 0 WHERE active = 1 AND booking_id IN (${expired})`).bind(now),
    db.prepare(`UPDATE payments SET status = 'expired', updated_at = ? WHERE status = 'pending' AND kind = 'booking' AND ref_id IN (${expired})`).bind(now, now),
    db.prepare("UPDATE bookings SET status = 'expired', updated_at = ? WHERE status = 'pending' AND hold_expires_at < ?").bind(now, now),
  ]);
}

export interface TakenSlot extends SlotRef {
  booking_id: string;
  user_id: string | null;
  kind: string;
  status: string;
  note: string | null;
  free: number;
  price: number;
  youth: number;
  name: string | null;
  email: string | null;
}

export async function takenSlots(db: D1Database, from: string, to: string): Promise<TakenSlot[]> {
  const { results } = await db
    .prepare(
      `SELECT s.court, s.date, s.hour, s.free, s.price, b.id AS booking_id, b.user_id, b.kind, b.status, b.note, b.youth,
              u.name, u.email
         FROM booking_slots s
         JOIN bookings b ON b.id = s.booking_id
         LEFT JOIN users u ON u.id = b.user_id
        WHERE s.active = 1 AND s.date BETWEEN ? AND ?`,
    )
    .bind(from, to)
    .all<TakenSlot>();
  return results;
}

export async function findConflicts(db: D1Database, slots: SlotRef[]): Promise<SlotRef[]> {
  if (slots.length === 0) return [];
  const dates = slots.map((s) => s.date).sort();
  const taken = await takenSlots(db, dates[0], dates[dates.length - 1]);
  const keys = new Set(taken.map((t) => slotKey(t)));
  return slots.filter((s) => keys.has(slotKey(s)));
}

/**
 * Skapar bokningen och reserverar tiderna i en transaktion. Det unika indexet på
 * (bana, datum, timme) gör att två personer aldrig kan få samma tid.
 */
export async function insertBooking(
  db: D1Database,
  args: {
    userId: string | null;
    kind: 'booking' | 'block';
    status: 'pending' | 'confirmed';
    slots: PricedSlot[];
    youth?: boolean;
    total?: number;
    note?: string | null;
    createdBy?: string | null;
  },
): Promise<{ ok: true; id: string } | { ok: false; conflicts: SlotRef[] }> {
  const id = newId();
  const now = Date.now();
  const freeUsed = args.slots.filter((s) => s.free).length;
  const statements = [
    db
      .prepare(
        `INSERT INTO bookings (id, user_id, kind, status, youth, total, free_hours_used, note, hold_expires_at, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        args.userId,
        args.kind,
        args.status,
        args.youth ? 1 : 0,
        args.total ?? 0,
        freeUsed,
        args.note ?? null,
        args.status === 'pending' ? now + HOLD_MINUTES * 60_000 : null,
        args.createdBy ?? null,
        now,
        now,
      ),
    ...args.slots.map((s) =>
      db
        .prepare('INSERT INTO booking_slots (booking_id, court, date, hour, price, free) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, s.court, s.date, s.hour, s.price, s.free ? 1 : 0),
    ),
  ];
  try {
    await db.batch(statements);
    return { ok: true, id };
  } catch (err) {
    if (/UNIQUE/i.test(String(err))) return { ok: false, conflicts: await findConflicts(db, args.slots) };
    throw err;
  }
}

export async function getBooking(db: D1Database, id: string): Promise<BookingWithSlots | null> {
  const booking = await db
    .prepare('SELECT b.*, u.name AS user_name, u.email AS user_email FROM bookings b LEFT JOIN users u ON u.id = b.user_id WHERE b.id = ?')
    .bind(id)
    .first<BookingWithSlots>();
  if (!booking) return null;
  const { results } = await db
    .prepare('SELECT court, date, hour, price, free FROM booking_slots WHERE booking_id = ? ORDER BY date, hour, court')
    .bind(id)
    .all<{ court: number; date: string; hour: number; price: number; free: number }>();
  booking.slots = results.map((s) => ({ ...s, free: !!s.free }));
  return booking;
}

export async function userBookings(db: D1Database, userId: string, limit = 50): Promise<BookingWithSlots[]> {
  const { results: bookings } = await db
    .prepare("SELECT * FROM bookings WHERE user_id = ? AND kind = 'booking' AND status IN ('pending', 'confirmed', 'cancelled') ORDER BY created_at DESC LIMIT ?")
    .bind(userId, limit)
    .all<BookingWithSlots>();
  if (bookings.length === 0) return [];
  const { results: slots } = await db
    .prepare(
      `SELECT booking_id, court, date, hour, price, free FROM booking_slots
        WHERE booking_id IN (SELECT id FROM bookings WHERE user_id = ? ORDER BY created_at DESC LIMIT ?)
        ORDER BY date, hour, court`,
    )
    .bind(userId, limit)
    .all<{ booking_id: string; court: number; date: string; hour: number; price: number; free: number }>();
  const byBooking = new Map<string, PricedSlot[]>();
  for (const s of slots) {
    const list = byBooking.get(s.booking_id) ?? [];
    list.push({ court: s.court, date: s.date, hour: s.hour, price: s.price, free: !!s.free });
    byBooking.set(s.booking_id, list);
  }
  return bookings.map((b) => ({ ...b, slots: byBooking.get(b.id) ?? [] }));
}

/** Första tiden i bokningen, för avbokningsgräns och sortering. */
export function firstSlot(b: { slots: SlotRef[] }): SlotRef | null {
  return [...b.slots].sort(compareSlots)[0] ?? null;
}

export function canUserCancel(b: BookingWithSlots, settings: Settings, now: LocalNow): boolean {
  const first = firstSlot(b);
  return b.status === 'confirmed' && !!first && minutesUntil(now, first.date, first.hour) >= settings.cancelHours * 60;
}

export function isUpcoming(b: { slots: SlotRef[] }, now: LocalNow): boolean {
  return b.slots.some((s) => minutesUntil(now, s.date, s.hour) > -60);
}
