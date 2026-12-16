import { newId } from './util';

export interface Membership {
  id: string;
  user_id: string;
  year: number;
  status: 'active' | 'cancelled';
  free_hours: number;
  amount: number;
  source: string;
  payment_id: string | null;
  created_at: number;
}

export async function getMembership(db: D1Database, userId: string, year: number): Promise<Membership | null> {
  return db
    .prepare("SELECT * FROM memberships WHERE user_id = ? AND year = ? AND status = 'active'")
    .bind(userId, year)
    .first<Membership>();
}

/** Använda fria timmar ett visst år (inkl. reserverade men ännu ej betalda bokningar). */
export async function freeHoursUsed(db: D1Database, userId: string, year: number): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM booking_slots s JOIN bookings b ON b.id = s.booking_id
        WHERE b.user_id = ? AND s.free = 1 AND s.active = 1 AND s.date BETWEEN ? AND ?`,
    )
    .bind(userId, `${year}-01-01`, `${year}-12-31`)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export interface MemberStatus {
  year: number;
  member: boolean;
  freeHours: number;
  used: number;
  left: number;
}

export async function memberStatus(db: D1Database, userId: string, year: number): Promise<MemberStatus> {
  const membership = await getMembership(db, userId, year);
  if (!membership) return { year, member: false, freeHours: 0, used: 0, left: 0 };
  const used = await freeHoursUsed(db, userId, year);
  return { year, member: true, freeHours: membership.free_hours, used, left: Math.max(0, membership.free_hours - used) };
}

export async function freeLeftByYear(db: D1Database, userId: string, years: number[]): Promise<Record<number, number>> {
  const out: Record<number, number> = {};
  for (const year of new Set(years)) out[year] = (await memberStatus(db, userId, year)).left;
  return out;
}

/** Aktiverar (eller återaktiverar) ett medlemskap. Idempotent per användare och år. */
export async function activateMembership(
  db: D1Database,
  args: { userId: string; year: number; freeHours: number; amount: number; source: string; paymentId?: string | null },
): Promise<void> {
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO memberships (id, user_id, year, status, free_hours, amount, source, payment_id, created_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, year) DO UPDATE SET
         status = 'active',
         amount = memberships.amount + excluded.amount,
         source = CASE WHEN memberships.status = 'active' THEN memberships.source ELSE excluded.source END,
         payment_id = COALESCE(excluded.payment_id, memberships.payment_id),
         free_hours = CASE WHEN memberships.status = 'active' THEN memberships.free_hours ELSE excluded.free_hours END,
         updated_at = excluded.updated_at`,
    )
    .bind(newId(), args.userId, args.year, args.freeHours, args.amount, args.source, args.paymentId ?? null, now, now)
    .run();
}

export async function audit(db: D1Database, actor: string | null, action: string, details?: unknown): Promise<void> {
  await db
    .prepare('INSERT INTO audit_log (actor, action, details, created_at) VALUES (?, ?, ?, ?)')
    .bind(actor, action, details === undefined ? null : typeof details === 'string' ? details : JSON.stringify(details), Date.now())
    .run();
}
