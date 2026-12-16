import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { getBooking } from '../lib/bookings';
import { readForm, setFlash } from '../lib/http';
import { courtName } from '../lib/messages';
import { abandonPayment, fulfillPayment, getPayment, handleStripeWebhook, syncStripePayment } from '../lib/payments';
import { formatDate, hourLabel } from '../lib/time';
import { kr } from '../lib/util';
import { render } from '../views/layout';
import { Icon } from '../views/ui';
import { SlotsByDay } from './account';

const app = new Hono<AppEnv>();

app.post('/stripe/webhook', async (c) => {
  const signature = c.req.header('stripe-signature');
  if (!signature) return c.text('Saknar signatur', 400);
  const result = await handleStripeWebhook(c.env, c.get('settings'), await c.req.text(), signature);
  return c.text(result.message, result.status as 200 | 400 | 503);
});

app.get('/betalning/klar', async (c) => {
  const user = c.get('user');
  const s = c.get('settings');
  let payment = await getPayment(c.env.DB, c.req.query('pid') ?? '');
  if (!payment || !user || payment.user_id !== user.id) return c.redirect('/konto');
  if (payment.status === 'pending') {
    try {
      await syncStripePayment(c.env, s, payment);
    } catch (err) {
      console.error('Kunde inte läsa betalningen från Stripe', err);
    }
    payment = (await getPayment(c.env.DB, payment.id))!;
  }

  if (payment.status === 'pending') {
    return render(
      c,
      { title: 'Väntar på betalning' },
      <section class="container auth-page">
        <meta http-equiv="refresh" content="3" />
        <div class="auth-card card center">
          <div class="spinner" aria-hidden="true"></div>
          <h1>Vi väntar på bekräftelse …</h1>
          <p class="muted">Det brukar ta några sekunder. Sidan uppdateras automatiskt.</p>
        </div>
      </section>,
    );
  }
  if (payment.status !== 'paid') {
    setFlash(c, 'error', 'Betalningen blev inte av. Inget har dragits från ditt konto.');
    return c.redirect(payment.kind === 'membership' ? '/bli-medlem' : '/boka');
  }

  if (payment.kind === 'membership') {
    return render(
      c,
      { title: 'Välkommen som medlem' },
      <section class="container auth-page">
        <div class="auth-card card center">
          <div class="big-icon ok">
            <Icon name="check" size={34} />
          </div>
          <h1>Välkommen som medlem {payment.ref_id}!</h1>
          <p class="muted">
            Betalningen på {kr(payment.amount)} är klar och du är registrerad. Du har {s.freeHours} fria timmar att boka.
          </p>
          <a class="btn btn-ball btn-lg" href="/boka">
            <Icon name="calendar" /> Boka din första tid
          </a>
        </div>
      </section>,
    );
  }

  const booking = await getBooking(c.env.DB, payment.ref_id!);
  return render(
    c,
    { title: 'Bokningen är klar' },
    <section class="container auth-page">
      <div class="auth-card card">
        <div class="center">
          <div class="big-icon ok">
            <Icon name="check" size={34} />
          </div>
          <h1>{booking?.status === 'confirmed' ? 'Tack – bokningen är klar!' : 'Betalningen är mottagen'}</h1>
          {booking?.status !== 'confirmed' && booking?.note && <p class="alert alert-info">{booking.note}</p>}
        </div>
        {booking && booking.status === 'confirmed' && (
          <>
            <SlotsByDay booking={booking} settings={s} />
            <div class="total-row">
              <span>Betalt</span>
              <strong>{kr(payment.amount)}</strong>
            </div>
          </>
        )}
        <p class="muted small center">En bekräftelse skickas till {user.email}.</p>
        <div class="row-center">
          <a class="btn btn-green" href="/konto">
            Mina bokningar
          </a>
          <a class="btn btn-ghost" href="/boka">
            Boka fler tider
          </a>
        </div>
      </div>
    </section>,
  );
});

app.get('/betalning/avbruten', async (c) => {
  const user = c.get('user');
  const payment = await getPayment(c.env.DB, c.req.query('pid') ?? '');
  if (payment && user && payment.user_id === user.id && payment.status === 'pending') {
    await abandonPayment(c.env, payment.id, 'cancelled');
    setFlash(c, 'info', payment.kind === 'booking' ? 'Betalningen avbröts och tiderna släpptes. Dina val finns kvar om du vill försöka igen.' : 'Betalningen avbröts.');
  }
  return c.redirect(payment?.kind === 'membership' ? '/bli-medlem' : '/boka');
});

// ---- Testkassa: endast lokalt (DEV_MODE + localhost) när Stripe inte är konfigurerat ----

app.get('/dev/betalning/:id', async (c) => {
  if (!c.get('devMode')) return c.notFound();
  const s = c.get('settings');
  const payment = await getPayment(c.env.DB, c.req.param('id'));
  if (!payment || payment.provider !== 'mock') return c.notFound();
  const booking = payment.kind === 'booking' && payment.ref_id ? await getBooking(c.env.DB, payment.ref_id) : null;
  return render(
    c,
    { title: 'Testkassa' },
    <section class="container auth-page">
      <form class="auth-card card stack mock-checkout" method="post" action={`/dev/betalning/${payment.id}`}>
        <p class="eyebrow">Testkassa – inga riktiga pengar</p>
        <h1>Att betala: {kr(payment.amount)}</h1>
        {booking ? (
          <ul class="plain">
            {booking.slots
              .filter((x) => !x.free)
              .map((x) => (
                <li>
                  {courtName(s, x.court)} · {formatDate(x.date, 'short')} · {hourLabel(x.hour)} – {kr(x.price)}
                </li>
              ))}
          </ul>
        ) : (
          <p>Medlemskap {payment.ref_id}</p>
        )}
        <button class="btn btn-ball btn-block" name="action" value="swish" type="submit">
          <Icon name="phone" /> Betala med Swish (test)
        </button>
        <button class="btn btn-green btn-block" name="action" value="card" type="submit">
          <Icon name="card" /> Betala med kort (test)
        </button>
        <button class="btn btn-ghost btn-block" name="action" value="cancel" type="submit">
          Avbryt
        </button>
        <p class="fineprint">I produktion är det här Stripes kassa med kort och Swish.</p>
      </form>
    </section>,
  );
});

app.post('/dev/betalning/:id', async (c) => {
  if (!c.get('devMode')) return c.notFound();
  const payment = await getPayment(c.env.DB, c.req.param('id'));
  if (!payment || payment.provider !== 'mock') return c.notFound();
  const action = (await readForm(c)).get('action');
  if (action === 'cancel') return c.redirect(`/betalning/avbruten?pid=${payment.id}`, 303);
  await fulfillPayment(c.env, c.get('settings'), payment.id, { providerPayment: `mock_${payment.id}`, method: action === 'swish' ? 'swish' : 'card' });
  return c.redirect(`/betalning/klar?pid=${payment.id}`, 303);
});

export default app;
