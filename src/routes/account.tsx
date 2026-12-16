import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { canUserCancel, firstSlot, isUpcoming, userBookings, type BookingWithSlots } from '../lib/bookings';
import { cancelBooking } from '../lib/cancel';
import { readForm, requireUser, setFlash } from '../lib/http';
import { memberStatus } from '../lib/members';
import { courtName } from '../lib/messages';
import { compareSlots } from '../lib/pricing';
import type { Settings } from '../lib/settings';
import { formatDate, formatTimestamp, hourLabel, localNow, membershipYear, type LocalNow } from '../lib/time';
import { kr, safeNext } from '../lib/util';
import { render } from '../views/layout';
import { Icon, PageHead } from '../views/ui';

const app = new Hono<AppEnv>();

app.use('/konto', requireUser);
app.use('/konto/*', requireUser);

export function SlotsByDay({ booking, settings }: { booking: { slots: { court: number; date: string; hour: number; free?: boolean }[] }; settings: Settings }) {
  const days = new Map<string, typeof booking.slots>();
  for (const s of [...booking.slots].sort(compareSlots)) days.set(s.date, [...(days.get(s.date) ?? []), s]);
  return (
    <ul class="slot-days">
      {[...days.entries()].map(([date, slots]) => (
        <li>
          <strong>{formatDate(date, 'long')}</strong>
          <span>
            {slots.map((s) => (
              <span class="slot-pill">
                {courtName(settings, s.court)} {hourLabel(s.hour)}
                {s.free ? ' · fri' : ''}
              </span>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

function BookingCard({ b, settings, now }: { b: BookingWithSlots; settings: Settings; now: LocalNow }) {
  const cancellable = canUserCancel(b, settings, now);
  return (
    <article class={`booking-card status-${b.status}`}>
      <div class="booking-card-head">
        {b.status === 'confirmed' && <span class="badge badge-ok">Bekräftad</span>}
        {b.status === 'pending' && <span class="badge badge-warn">Väntar på betalning</span>}
        {b.status === 'cancelled' && <span class="badge">Avbokad</span>}
        <span class="muted small">
          {b.slots.length} {b.slots.length === 1 ? 'timme' : 'timmar'}
          {b.total > 0 ? ` · ${kr(b.total)}` : ''}
          {b.free_hours_used ? ` · ${b.free_hours_used} fria` : ''}
          {b.youth ? ' · ungdom' : ''}
        </span>
      </div>
      <SlotsByDay booking={b} settings={settings} />
      {b.status === 'confirmed' &&
        (cancellable ? (
          <form method="post" action={`/konto/bokningar/${b.id}/avboka`} class="inline-form" data-confirm="Vill du avboka hela bokningen?">
            <button class="btn btn-small btn-outline" type="submit">
              <Icon name="x" size={15} /> Avboka
            </button>
            <span class="muted small">
              {b.total > 0 && settings.refundOnCancel ? 'Pengarna återbetalas automatiskt.' : ''}
              {b.free_hours_used ? ' Fria timmar läggs tillbaka.' : ''}
            </span>
          </form>
        ) : (
          <p class="muted small">Avbokning går inte längre (senast {settings.cancelHours} timmar före speltid).</p>
        ))}
      {b.status === 'pending' && (
        <form method="post" action={`/konto/bokningar/${b.id}/avboka`} class="inline-form">
          <button class="btn btn-small btn-outline" type="submit">
            Släpp tiderna
          </button>
          <span class="muted small">Tiderna släpps automatiskt {b.hold_expires_at ? formatTimestamp(b.hold_expires_at).slice(11) : ''} om betalningen inte blir klar.</span>
        </form>
      )}
      {b.note && <p class="muted small">{b.note}</p>}
    </article>
  );
}

app.get('/konto', async (c) => {
  const user = c.get('user')!;
  const s = c.get('settings');
  const now = localNow();
  const year = membershipYear(now, s.seasonEnd);
  const [status, bookings] = await Promise.all([memberStatus(c.env.DB, user.id, year), userBookings(c.env.DB, user.id)]);
  const upcoming = bookings
    .filter((b) => b.status !== 'cancelled' && isUpcoming(b, now))
    .sort((a, b) => compareSlots(firstSlot(a)!, firstSlot(b)!));
  const past = bookings.filter((b) => !upcoming.includes(b)).slice(0, 15);
  const firstName = user.name?.split(' ')[0];

  return render(
    c,
    { title: 'Mina sidor', active: 'konto', scripts: ['/assets/forms.js?v=1'] },
    <>
      <PageHead eyebrow="Mina sidor" title={firstName ? `Hej ${firstName}!` : 'Hej!'} lead={user.email} />
      <section class="container account-grid">
        <div class="stack-lg">
          <div class={`card member-card ${status.member ? 'is-member' : ''}`}>
            {status.member ? (
              <>
                <p class="eyebrow">Medlem {year}</p>
                <h2>
                  {status.left} av {status.freeHours} fria timmar kvar
                </h2>
                <div class="hours-meter" role="img" aria-label={`${status.used} av ${status.freeHours} fria timmar använda`}>
                  {Array.from({ length: Math.min(status.freeHours, 40) }, (_, i) => (
                    <span class={i < status.used ? 'used' : ''}></span>
                  ))}
                </div>
                <p class="muted small">De fria timmarna dras automatiskt när du bokar. En timme på en bana räknas som en timme.</p>
                <a class="btn btn-ball" href="/boka">
                  <Icon name="calendar" /> Boka bana
                </a>
              </>
            ) : (
              <>
                <p class="eyebrow">Inte medlem {year}</p>
                <h2>Spela {s.freeHours} timmar gratis</h2>
                <p class="muted">
                  Medlemskapet kostar {s.membershipFee} kr per år och ger {s.freeHours} fria bantimmar.
                </p>
                <a class="btn btn-ball" href="/bli-medlem">
                  Bli medlem
                </a>
              </>
            )}
          </div>

          <div>
            <div class="row-between">
              <h2 class="h3">Kommande bokningar</h2>
              <a class="btn btn-small btn-green" href="/boka">
                <Icon name="plus" size={15} /> Ny bokning
              </a>
            </div>
            {upcoming.length ? (
              <div class="stack">
                {upcoming.map((b) => (
                  <BookingCard b={b} settings={s} now={now} />
                ))}
              </div>
            ) : (
              <p class="empty">Du har inga kommande bokningar.</p>
            )}
          </div>

          {past.length > 0 && (
            <details class="past">
              <summary>Tidigare och avbokade ({past.length})</summary>
              <div class="stack">
                {past.map((b) => (
                  <BookingCard b={b} settings={s} now={now} />
                ))}
              </div>
            </details>
          )}
        </div>

        <aside class="stack-lg">
          <form class="card stack" method="post" action="/konto/profil">
            <h2 class="h3">Mina uppgifter</h2>
            <label class="field">
              <span>Namn</span>
              <input name="name" required maxlength={120} value={user.name ?? ''} autocomplete="name" />
            </label>
            <label class="field">
              <span>Telefon</span>
              <input name="phone" type="tel" maxlength={40} value={user.phone ?? ''} autocomplete="tel" />
            </label>
            <label class="field">
              <span>Födelseår</span>
              <input name="birth_year" inputmode="numeric" pattern="(19|20)[0-9]{2}" maxlength={4} value={user.birth_year ? String(user.birth_year) : ''} />
            </label>
            <button class="btn btn-green" type="submit">
              Spara
            </button>
          </form>
          <form method="post" action="/logga-ut">
            <button class="btn btn-ghost btn-block" type="submit">
              <Icon name="logout" /> Logga ut
            </button>
          </form>
        </aside>
      </section>
    </>,
  );
});

app.post('/konto/profil', async (c) => {
  const user = c.get('user')!;
  const form = await readForm(c);
  const name = form.get('name', 120);
  const birthRaw = form.get('birth_year', 4);
  if (!name) {
    setFlash(c, 'error', 'Namn måste fyllas i.');
    return c.redirect('/konto', 303);
  }
  await c.env.DB.prepare('UPDATE users SET name = ?, phone = ?, birth_year = ?, updated_at = ? WHERE id = ?')
    .bind(name, form.get('phone', 40) || null, /^(19|20)\d{2}$/.test(birthRaw) ? Number(birthRaw) : null, Date.now(), user.id)
    .run();
  setFlash(c, 'ok', 'Dina uppgifter är sparade.');
  return c.redirect('/konto', 303);
});

app.get('/konto/valkommen', (c) => {
  const next = safeNext(c.req.query('next'), '/konto');
  return render(
    c,
    { title: 'Välkommen' },
    <section class="container auth-page">
      <form class="auth-card card stack" method="post" action="/konto/valkommen">
        <div class="auth-ball" aria-hidden="true"></div>
        <h1>Välkommen till SGTK!</h1>
        <p class="muted">Vad heter du? Namnet syns bara för klubbens administratörer.</p>
        <input type="hidden" name="next" value={next} />
        <label class="field">
          <span>Namn</span>
          <input name="name" required maxlength={120} autocomplete="name" autofocus />
        </label>
        <label class="field">
          <span>
            Telefon <em>(valfritt)</em>
          </span>
          <input name="phone" type="tel" maxlength={40} autocomplete="tel" />
        </label>
        <button class="btn btn-ball btn-block" type="submit">
          Fortsätt <Icon name="arrow" />
        </button>
      </form>
    </section>,
  );
});

app.post('/konto/valkommen', async (c) => {
  const user = c.get('user')!;
  const form = await readForm(c);
  const name = form.get('name', 120);
  const next = safeNext(form.get('next'), '/konto');
  if (!name) return c.redirect(`/konto/valkommen?next=${encodeURIComponent(next)}`, 303);
  await c.env.DB.prepare('UPDATE users SET name = ?, phone = COALESCE(?, phone), updated_at = ? WHERE id = ?')
    .bind(name, form.get('phone', 40) || null, Date.now(), user.id)
    .run();
  return c.redirect(next, 303);
});

app.post('/konto/bokningar/:id/avboka', async (c) => {
  const user = c.get('user')!;
  const s = c.get('settings');
  const id = c.req.param('id');
  const bookings = await userBookings(c.env.DB, user.id, 200);
  const b = bookings.find((x) => x.id === id);
  if (!b) {
    setFlash(c, 'error', 'Bokningen hittades inte.');
    return c.redirect('/konto', 303);
  }
  if (b.status === 'confirmed' && !canUserCancel(b, s, localNow())) {
    setFlash(c, 'error', `Avbokning måste ske senast ${s.cancelHours} timmar före speltid. Kontakta klubben om något särskilt har hänt.`);
    return c.redirect('/konto', 303);
  }
  const result = await cancelBooking(c.env, s, id, { actor: user.email, refund: s.refundOnCancel, notify: true });
  if (!result.ok) setFlash(c, 'error', result.error ?? 'Det gick inte att avboka.');
  else if (b.status === 'pending') setFlash(c, 'ok', 'Tiderna är släppta.');
  else if (result.refundFailed) setFlash(c, 'info', 'Bokningen är avbokad. Återbetalningen kunde inte göras automatiskt – klubben återkommer.');
  else setFlash(c, 'ok', result.refunded ? `Avbokat. ${kr(b.total)} återbetalas till samma betalsätt.` : 'Avbokat.');
  return c.redirect('/konto', 303);
});

export default app;
