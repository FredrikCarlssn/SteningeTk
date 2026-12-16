import { Hono, type Context } from 'hono';
import type { AppEnv } from '../env';
import { getBooking, insertBooking, parseSlots, releaseExpiredHolds, takenSlots, windowFor } from '../lib/bookings';
import { sendEmail } from '../lib/email';
import { origin, setFlash } from '../lib/http';
import { audit, freeLeftByYear } from '../lib/members';
import { bookingConfirmationEmail, courtName } from '../lib/messages';
import { PaymentsUnavailableError, paymentsMode, siteUrl, startPayment } from '../lib/payments';
import { quote, type SlotRef } from '../lib/pricing';
import { addDays, formatDate, hourLabel, isValidDate, localNow, minutesUntil } from '../lib/time';
import { clampInt } from '../lib/util';

const app = new Hono<AppEnv>();

app.use('*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
});

type CellState = 'free' | 'booked' | 'mine' | 'blocked' | 'past' | 'closed';

app.get('/availability', async (c) => {
  const s = c.get('settings');
  const user = c.get('user');
  const now = localNow();
  const win = windowFor(s, now);
  const fromParam = c.req.query('from') ?? '';
  const from = isValidDate(fromParam) ? fromParam : now.date;
  const days = clampInt(c.req.query('days'), 1, 14, 7);
  const to = addDays(from, days - 1);

  await releaseExpiredHolds(c.env.DB);
  const taken = await takenSlots(c.env.DB, from, to);
  const byKey = new Map(taken.map((t) => [`${t.date}|${t.court}|${t.hour}`, t]));

  const result = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i);
    const open = !!win.first && !!win.last && date >= win.first && date <= win.last;
    const cells: Record<string, CellState> = {};
    const labels: Record<string, string> = {};
    for (let court = 1; court <= s.courtNames.length; court++) {
      for (let hour = s.openHour; hour < s.closeHour; hour++) {
        const key = `${court}-${hour}`;
        const t = byKey.get(`${date}|${court}|${hour}`);
        if (t) {
          if (t.kind === 'block') {
            cells[key] = 'blocked';
            if (t.note) labels[key] = t.note;
          } else cells[key] = user && t.user_id === user.id ? 'mine' : 'booked';
        } else if (!open) cells[key] = 'closed';
        else if (minutesUntil(now, date, hour) < -30) cells[key] = 'past';
        else cells[key] = 'free';
      }
    }
    result.push({ date, open, cells, labels });
  }
  return c.json({ days: result });
});

interface BookingRequest {
  slots?: unknown;
  youth?: unknown;
  useFreeHours?: unknown;
}

async function priceRequest(c: Context<AppEnv>, body: BookingRequest) {
  const s = c.get('settings');
  const user = c.get('user');
  const parsed = parseSlots(body.slots, s, localNow());
  if (parsed.error !== undefined) return { error: parsed.error } as const;
  const years = parsed.slots.map((x) => Number(x.date.slice(0, 4)));
  const freeLeft = user ? await freeLeftByYear(c.env.DB, user.id, years) : {};
  const q = quote({
    slots: parsed.slots,
    youth: body.youth === true,
    useFreeHours: body.useFreeHours !== false,
    freeLeftByYear: freeLeft,
    hourPriceKr: s.hourPrice,
    youthDiscountPct: s.youthDiscountPct,
  });
  return { quote: q, freeLeft } as const;
}

app.post('/quote', async (c) => {
  const body = await c.req.json<BookingRequest>().catch(() => ({}) as BookingRequest);
  const priced = await priceRequest(c, body);
  if ('error' in priced) return c.json({ error: priced.error }, 400);
  const q = priced.quote;
  return c.json({
    lines: q.slots,
    hours: q.hours,
    freeUsed: q.freeUsed,
    slotPrice: q.slotPrice,
    subtotal: q.subtotal,
    total: q.total,
    freeLeft: priced.freeLeft,
  });
});

app.post('/bookings', async (c) => {
  const s = c.get('settings');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Logga in för att boka.', login: '/logga-in?next=/boka' }, 401);
  const body = await c.req.json<BookingRequest>().catch(() => ({}) as BookingRequest);

  await releaseExpiredHolds(c.env.DB);
  const priced = await priceRequest(c, body);
  if ('error' in priced) return c.json({ error: priced.error }, 400);
  const q = priced.quote;
  const mode = paymentsMode(c.env, c.get('devMode'));
  if (q.total > 0 && mode === 'none') return c.json({ error: 'Betalning är inte aktiverad ännu. Kontakta klubben.' }, 503);

  const created = await insertBooking(c.env.DB, {
    userId: user.id,
    kind: 'booking',
    status: q.total > 0 ? 'pending' : 'confirmed',
    slots: q.slots,
    youth: q.youth,
    total: q.total,
    createdBy: user.email,
  });
  if (!created.ok) {
    return c.json({ error: 'Någon hann före – en eller flera tider är inte längre lediga.', conflicts: created.conflicts satisfies SlotRef[] }, 409);
  }

  if (q.total === 0) {
    await audit(c.env.DB, user.email, 'booking.free', { bookingId: created.id, hours: q.hours });
    const booking = await getBooking(c.env.DB, created.id);
    if (booking) await sendEmail(c.env, { ...bookingConfirmationEmail(s, booking, siteUrl(c.env)), to: user.email, idempotencyKey: `booking-${created.id}` });
    setFlash(c, 'ok', `Klart! ${q.hours === 1 ? 'Tiden är bokad' : `${q.hours} timmar är bokade`} med dina fria timmar.`);
    return c.json({ redirect: '/konto' });
  }

  try {
    const paid = q.slots.filter((x) => !x.free);
    const payment = await startPayment(c.env, c.get('devMode'), origin(c), {
      kind: 'booking',
      refId: created.id,
      userId: user.id,
      email: user.email,
      amount: q.total,
      lineItems: paid.map((x) => ({
        name: `${courtName(s, x.court)} · ${formatDate(x.date, 'short')} · ${hourLabel(x.hour)}${q.youth ? ' (ungdom)' : ''}`,
        amount: x.price,
      })),
      description: `Banbokning, ${q.hours} h`,
      expiresInMinutes: 31,
    });
    await c.env.DB.prepare('UPDATE bookings SET payment_id = ? WHERE id = ?').bind(payment.id, created.id).run();
    return c.json({ redirect: payment.url });
  } catch (err) {
    if (!(err instanceof PaymentsUnavailableError)) console.error('Kunde inte starta betalning', err);
    const now = Date.now();
    await c.env.DB.batch([
      c.env.DB.prepare('UPDATE booking_slots SET active = 0 WHERE booking_id = ?').bind(created.id),
      c.env.DB.prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = ?, cancelled_by = 'system', updated_at = ? WHERE id = ?").bind(now, now, created.id),
    ]);
    return c.json({ error: 'Betalningen kunde inte startas. Försök igen om en stund.' }, 502);
  }
});

export default app;
