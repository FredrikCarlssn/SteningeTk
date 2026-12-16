import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { findConflicts, getBooking, insertBooking, takenSlots } from '../lib/bookings';
import { cancelBooking } from '../lib/cancel';
import { readForm, setFlash } from '../lib/http';
import { audit } from '../lib/members';
import { courtName } from '../lib/messages';
import { getPayment } from '../lib/payments';
import { slotKey, type PricedSlot } from '../lib/pricing';
import { addDays, daysBetween, formatDate, formatTimestamp, hourLabel, isValidDate, localNow, weekdayIndex } from '../lib/time';
import { kr } from '../lib/util';
import { AdminShell, StatusBadge, sourceLabel } from '../views/admin';
import { render } from '../views/layout';
import { Icon } from '../views/ui';
import { SlotsByDay } from './account';

const app = new Hono<AppEnv>();

app.get('/', async (c) => {
  const s = c.get('settings');
  const db = c.env.DB;
  const now = localNow();
  const q = c.req.query('datum') ?? '';
  const date = isValidDate(q) ? q : now.date;
  const weekStart = addDays(date, -weekdayIndex(date));
  const [taken, counts, blocks] = await Promise.all([
    takenSlots(db, date, date),
    db
      .prepare(
        "SELECT s.date, COUNT(*) AS n FROM booking_slots s JOIN bookings b ON b.id = s.booking_id WHERE s.active = 1 AND b.kind = 'booking' AND s.date BETWEEN ? AND ? GROUP BY s.date",
      )
      .bind(weekStart, addDays(weekStart, 6))
      .all<{ date: string; n: number }>(),
    db
      .prepare(
        `SELECT b.id, b.note, b.created_by, COUNT(s.id) AS n, MIN(s.date) AS first, MAX(s.date) AS last
           FROM bookings b JOIN booking_slots s ON s.booking_id = b.id
          WHERE b.kind = 'block' AND b.status = 'confirmed' AND s.active = 1
          GROUP BY b.id HAVING MAX(s.date) >= ? ORDER BY first LIMIT 50`,
      )
      .bind(now.date)
      .all<{ id: string; note: string | null; created_by: string | null; n: number; first: string; last: string }>(),
  ]);
  const byCell = new Map(taken.map((t) => [`${t.court}-${t.hour}`, t]));
  const hours = Array.from({ length: s.closeHour - s.openHour }, (_, i) => s.openHour + i);
  const countFor = (d: string) => counts.results.find((r) => r.date === d)?.n ?? 0;

  return render(
    c,
    { title: 'Bokningar', active: 'admin', wide: true, scripts: ['/assets/forms.js?v=1'] },
    <AdminShell tab="bokningar" title="Bokningar">
      <div class="admin-daynav card">
        <a class="icon-btn" href={`/admin/bokningar?datum=${addDays(date, -7)}`} aria-label="Föregående vecka">
          <Icon name="back" />
        </a>
        <div class="week">
          {Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)).map((d) => (
            <a href={`/admin/bokningar?datum=${d}`} class={`week-day ${d === date ? 'active' : ''} ${d === now.date ? 'today' : ''}`}>
              <span>{formatDate(d, 'short').split(' ')[0]}</span>
              <strong>{Number(d.slice(8))}</strong>
              <small>{countFor(d) ? `${countFor(d)} h` : '–'}</small>
            </a>
          ))}
        </div>
        <a class="icon-btn" href={`/admin/bokningar?datum=${addDays(date, 7)}`} aria-label="Nästa vecka">
          <Icon name="arrow" />
        </a>
        <form method="get" action="/admin/bokningar" class="date-jump">
          <input type="date" name="datum" value={date} aria-label="Gå till datum" />
          <button class="btn btn-small btn-ghost" type="submit">
            Visa
          </button>
          {date !== now.date && (
            <a class="btn btn-small btn-ghost" href="/admin/bokningar">
              Idag
            </a>
          )}
        </form>
      </div>

      <form method="post" action="/admin/bokningar/blockera" class="admin-day">
        <input type="hidden" name="date" value={date} />
        <h2 class="h3">{formatDate(date, 'long', true)}</h2>
        <div class="ag" style={`--courts:${s.courtNames.length}`}>
          <div class="ag-head"></div>
          {s.courtNames.map((name) => (
            <div class="ag-head">{name}</div>
          ))}
          {hours.map((h) => (
            <>
              <div class="ag-time">{hourLabel(h)}</div>
              {s.courtNames.map((_, i) => {
                const t = byCell.get(`${i + 1}-${h}`);
                if (!t) {
                  return (
                    <label class="ag-cell free">
                      <input type="checkbox" name="slot" value={`${i + 1}-${h}`} />
                      <span>Ledig</span>
                    </label>
                  );
                }
                if (t.kind === 'block') {
                  return (
                    <a class="ag-cell block" href={`/admin/bokningar/${t.booking_id}`}>
                      <Icon name="block" size={14} /> {t.note ?? 'Blockerad'}
                    </a>
                  );
                }
                return (
                  <a class={`ag-cell taken ${t.status}`} href={`/admin/bokningar/${t.booking_id}`}>
                    <strong>{t.name || t.email || 'Okänd'}</strong>
                    <small>
                      {t.status === 'pending' ? 'väntar på betalning' : t.free ? 'fri timme' : kr(t.price)}
                      {t.youth ? ' · ungdom' : ''}
                    </small>
                  </a>
                );
              })}
            </>
          ))}
        </div>
        <fieldset class="card block-form">
          <legend>Blockera markerade tider</legend>
          <p class="muted small">
            Kryssa i lediga tider ovan, t.ex. för träning, tävling eller underhåll. Blockerade tider syns som "Reserverad av klubben" för andra.
          </p>
          <div class="form-grid">
            <label class="field">
              <span>Anledning</span>
              <input name="reason" value="Träning" maxlength={60} required />
            </label>
            <label class="field">
              <span>
                Upprepa varje {formatDate(date, 'long').split(' ')[0]} till och med <em>(valfritt)</em>
              </span>
              <input type="date" name="repeat_until" min={date} />
            </label>
          </div>
          <button class="btn btn-green" type="submit">
            <Icon name="block" size={15} /> Blockera
          </button>
        </fieldset>
      </form>

      <div class="card">
        <h2 class="h3">Kommande blockeringar</h2>
        {blocks.results.length ? (
          <table class="table compact">
            <thead>
              <tr>
                <th>Anledning</th>
                <th>Period</th>
                <th class="num">Timmar</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {blocks.results.map((b) => (
                <tr>
                  <td>
                    <a href={`/admin/bokningar/${b.id}`}>{b.note ?? 'Blockerad'}</a>
                  </td>
                  <td class="small">
                    {formatDate(b.first, 'short')}
                    {b.last !== b.first ? ` – ${formatDate(b.last, 'short')}` : ''}
                  </td>
                  <td class="num">{b.n}</td>
                  <td class="num">
                    <form method="post" action={`/admin/bokningar/${b.id}/avboka`} data-confirm="Ta bort hela blockeringen?">
                      <input type="hidden" name="back" value={`/admin/bokningar?datum=${date}`} />
                      <button class="btn btn-small btn-ghost" type="submit">
                        Ta bort
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p class="empty">Inga kommande blockeringar.</p>
        )}
      </div>
    </AdminShell>,
  );
});

app.post('/blockera', async (c) => {
  const s = c.get('settings');
  const admin = c.get('user')!;
  const form = await readForm(c);
  const date = form.get('date', 10);
  const reason = form.get('reason', 60) || 'Blockerad';
  const until = form.get('repeat_until', 10);
  const back = `/admin/bokningar?datum=${isValidDate(date) ? date : ''}`;
  if (!isValidDate(date)) return c.redirect('/admin/bokningar', 303);

  const cells = form
    .all('slot')
    .map((v) => v.split('-').map(Number))
    .filter(([court, hour]) => court >= 1 && court <= s.courtNames.length && hour >= s.openHour && hour < s.closeHour);
  if (!cells.length) {
    setFlash(c, 'error', 'Markera minst en ledig tid att blockera.');
    return c.redirect(back, 303);
  }
  const dates = [date];
  if (isValidDate(until) && until > date) {
    for (let d = addDays(date, 7); d <= until && dates.length < 40; d = addDays(d, 7)) dates.push(d);
  }
  const wanted: PricedSlot[] = dates.flatMap((d) => cells.map(([court, hour]) => ({ court, date: d, hour, price: 0, free: false })));
  const conflicts = new Set((await findConflicts(c.env.DB, wanted)).map(slotKey));
  const slots = wanted.filter((w) => !conflicts.has(slotKey(w)));
  if (!slots.length) {
    setFlash(c, 'error', 'Alla markerade tider är redan bokade.');
    return c.redirect(back, 303);
  }
  const result = await insertBooking(c.env.DB, { userId: null, kind: 'block', status: 'confirmed', slots, note: reason, createdBy: admin.email });
  if (!result.ok) {
    setFlash(c, 'error', 'Någon bokade en av tiderna precis nu. Försök igen.');
    return c.redirect(back, 303);
  }
  await audit(c.env.DB, admin.email, 'block.created', { reason, slots: slots.length, from: date, until: dates[dates.length - 1] });
  setFlash(
    c,
    'ok',
    `${slots.length} ${slots.length === 1 ? 'tid' : 'tider'} blockerade (${reason}).${conflicts.size ? ` ${conflicts.size} hoppades över eftersom de redan var bokade.` : ''}`,
  );
  return c.redirect(back, 303);
});

app.get('/:id', async (c) => {
  const s = c.get('settings');
  const b = await getBooking(c.env.DB, c.req.param('id'));
  if (!b) return c.notFound();
  const payment = b.payment_id ? await getPayment(c.env.DB, b.payment_id) : null;
  const first = b.slots[0];
  const active = b.status === 'confirmed' || b.status === 'pending';
  return render(
    c,
    { title: 'Bokning', active: 'admin', wide: true, scripts: ['/assets/forms.js?v=1'] },
    <AdminShell
      tab="bokningar"
      title={b.kind === 'block' ? `Blockering: ${b.note ?? ''}` : `Bokning – ${b.user_name || b.user_email || 'okänd'}`}
      actions={
        first && (
          <a class="btn btn-small btn-ghost" href={`/admin/bokningar?datum=${first.date}`}>
            <Icon name="back" size={15} /> Till dagen
          </a>
        )
      }
    >
      <div class="admin-grid two">
        <div class="card stack">
          <div class="row-between">
            <StatusBadge status={b.status} />
            <span class="muted small">Skapad {formatTimestamp(b.created_at)}{b.created_by ? ` av ${b.created_by}` : ''}</span>
          </div>
          {b.slots.length > 0 && daysBetween(b.slots[0].date, b.slots[b.slots.length - 1].date) > 60 ? (
            <p>
              {b.slots.length} tider från {formatDate(b.slots[0].date, 'short', true)} till {formatDate(b.slots[b.slots.length - 1].date, 'short', true)}
            </p>
          ) : (
            <SlotsByDay booking={b} settings={s} />
          )}
          {b.kind === 'booking' && (
            <dl class="dl">
              <dt>Bokad av</dt>
              <dd>{b.user_id ? <a href={`/admin/medlemmar/${b.user_id}`}>{b.user_name || b.user_email}</a> : '–'}</dd>
              <dt>Timmar</dt>
              <dd>
                {b.slots.length} ({b.free_hours_used} fria){b.youth ? ' · ungdomspris' : ''}
              </dd>
              <dt>Att betala</dt>
              <dd>{kr(b.total)}</dd>
              {payment && (
                <>
                  <dt>Betalning</dt>
                  <dd>
                    <StatusBadge status={payment.status} /> {sourceLabel(payment.provider, payment.method)}
                    {payment.paid_at ? ` · ${formatTimestamp(payment.paid_at)}` : ''}
                    {payment.refunded_amount > 0 ? ` · återbetalt ${kr(payment.refunded_amount)}` : ''}
                  </dd>
                </>
              )}
              {b.cancelled_at && (
                <>
                  <dt>Avbokad</dt>
                  <dd>
                    {formatTimestamp(b.cancelled_at)}
                    {b.cancelled_by ? ` av ${b.cancelled_by}` : ''}
                  </dd>
                </>
              )}
            </dl>
          )}
          {b.note && b.kind === 'booking' && <p class="muted small">{b.note}</p>}
        </div>
        {active && (
          <form method="post" action={`/admin/bokningar/${b.id}/avboka`} class="card stack" data-confirm={b.kind === 'block' ? 'Ta bort blockeringen?' : 'Avboka bokningen?'}>
            <h2 class="h3">{b.kind === 'block' ? 'Ta bort blockering' : 'Avboka'}</h2>
            {b.kind === 'booking' && (
              <>
                <p class="muted small">Tiderna släpps direkt och eventuella fria timmar läggs tillbaka hos medlemmen.</p>
                {payment?.status === 'paid' && (
                  <label class="check">
                    <input type="checkbox" name="refund" checked />
                    <span>Återbetala {kr(payment.amount - payment.refunded_amount)}</span>
                  </label>
                )}
                <label class="check">
                  <input type="checkbox" name="notify" checked />
                  <span>Mejla en avbokningsbekräftelse</span>
                </label>
              </>
            )}
            <button class="btn btn-danger" type="submit">
              <Icon name="x" size={15} /> {b.kind === 'block' ? 'Ta bort' : 'Avboka'}
            </button>
          </form>
        )}
      </div>
    </AdminShell>,
  );
});

app.post('/:id/avboka', async (c) => {
  const form = await readForm(c);
  const id = c.req.param('id');
  const result = await cancelBooking(c.env, c.get('settings'), id, {
    actor: c.get('user')!.email,
    refund: form.has('refund'),
    notify: form.has('notify'),
  });
  if (!result.ok) setFlash(c, 'error', result.error ?? 'Det gick inte.');
  else if (result.refundFailed) setFlash(c, 'error', 'Avbokad, men återbetalningen misslyckades. Gör den manuellt i Stripe.');
  else setFlash(c, 'ok', result.refunded ? 'Avbokad och återbetald.' : 'Klart.');
  const back = form.get('back');
  return c.redirect(back.startsWith('/admin/') ? back : `/admin/bokningar/${id}`, 303);
});

export default app;
