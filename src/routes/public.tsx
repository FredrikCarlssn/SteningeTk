import { Hono } from 'hono';
import { raw } from 'hono/html';
import type { AppEnv } from '../env';
import { windowFor } from '../lib/bookings';
import { origin, readForm, setFlash } from '../lib/http';
import { activateMembership, audit, memberStatus } from '../lib/members';
import { PaymentsUnavailableError, paymentsMode, startPayment } from '../lib/payments';
import { youthPrice } from '../lib/pricing';
import { formatDate, formatMonthDay, inSeason, localNow, membershipYear } from '../lib/time';
import { kr } from '../lib/util';
import { render } from '../views/layout';
import { CourtArt, Icon, PageHead, PayMethods } from '../views/ui';

const app = new Hono<AppEnv>();

const MAPS_URL = 'https://www.google.com/maps/place/Stensj%C3%B6+Glassvik+Tennisklubb/@56.7882964,12.6253532,176m/data=!3m1!1e3!4m6!3m5!1s0x4651b96c01acbeef:0x1982637625a558e!8m2!3d56.7884727!4d12.6253526';

const pad = (n: number) => String(n).padStart(2, '0');

app.get('/', (c) => {
  const s = c.get('settings');
  const now = localNow();
  const open = inSeason(now.date, s.seasonStart, s.seasonEnd);
  const youth = youthPrice(s.hourPrice, s.youthDiscountPct);
  const season = `${formatMonthDay(s.seasonStart)} – ${formatMonthDay(s.seasonEnd)}`;
  return render(
    c,
    { title: 'Stensjö-Glassvik TK', active: 'hem', bodyClass: 'home' },
    <>
      <section class="hero">
        <div class="hero-bg" aria-hidden="true"></div>
        <div class="container hero-inner">
          <p class="hero-eyebrow">
            <span class="dot" aria-hidden="true"></span>
            {open ? `Säsongen pågår · banorna är öppna ${pad(s.openHour)}–${pad(s.closeHour)}` : `Säsong ${membershipYear(now, s.seasonEnd)} · ${season}`}
          </p>
          <h1 class="display">
            Tennis vid
            <br />
            Kattegatt
          </h1>
          <p class="hero-lead">
            Två banor längs kustvägen mellan Steninge och Ugglarp. En mötesplats för alla som älskar tennis, oavsett ålder eller nivå.
          </p>
          <div class="hero-cta">
            <a class="btn btn-ball btn-lg" href="/boka">
              <Icon name="calendar" /> Boka bana
            </a>
            <a class="btn btn-glass btn-lg" href="/bli-medlem">
              Bli medlem <Icon name="arrow" />
            </a>
          </div>
          <ul class="hero-facts">
            <li>
              <strong>{s.courtNames.length}</strong>
              <span>banor</span>
            </li>
            <li>
              <strong>
                {pad(s.openHour)}–{pad(s.closeHour)}
              </strong>
              <span>speltider</span>
            </li>
            <li>
              <strong>{s.hourPrice} kr</strong>
              <span>per timme</span>
            </li>
          </ul>
        </div>
      </section>

      <section class="section">
        <div class="container">
          <div class="section-head">
            <p class="eyebrow">Priser</p>
            <h2>Enkelt att spela, ännu enklare som medlem</h2>
          </div>
          <div class="price-grid">
            <article class="price-card">
              <div class="price-icon">
                <Icon name="clock" size={22} />
              </div>
              <h3>Spela</h3>
              <p class="price">
                {s.hourPrice} kr <small>/ timme och bana</small>
              </p>
              <p>Boka en eller flera timmar, på en eller båda banorna, i samma bokning.</p>
            </article>
            <article class="price-card">
              <div class="price-icon">
                <Icon name="users" size={22} />
              </div>
              <h3>Ungdom</h3>
              <p class="price">
                {kr(youth)} <small>/ timme och bana</small>
              </p>
              <p>
                {s.youthDiscountPct} % rabatt när minst en av spelarna är under {s.youthAge} år. Kryssa bara i rutan när du bokar.
              </p>
            </article>
            <article class="price-card featured">
              <span class="ribbon">Bäst värde</span>
              <div class="price-icon">
                <Icon name="ball" size={22} />
              </div>
              <h3>Medlem</h3>
              <p class="price">
                {s.membershipFee} kr <small>/ år</small>
              </p>
              <p>
                Inklusive <strong>{s.freeHours} fria bantimmar</strong> per säsong. Du blir registrerad direkt när du betalat.
              </p>
              <a class="btn btn-green" href="/bli-medlem">
                Bli medlem
              </a>
            </article>
          </div>
        </div>
      </section>

      <section class="section section-sand">
        <div class="container split">
          <div>
            <p class="eyebrow">Så bokar du</p>
            <h2>Från soffan till banan på en minut</h2>
            <ol class="steps">
              <li>
                <strong>Välj tider</strong>
                <span>Klicka i de timmar och banor du vill ha – flera går bra i samma bokning.</span>
              </li>
              <li>
                <strong>Logga in och betala</strong>
                <span>
                  Logga in med Google eller e-post och betala med <PayMethods swish={s.swishEnabled} />. Medlemmar får sina fria timmar avdragna automatiskt.
                </span>
              </li>
              <li>
                <strong>Spela!</strong>
                <span>Bekräftelsen kommer på mejlen. Avboka senast {s.cancelHours} timmar innan om planerna ändras.</span>
              </li>
            </ol>
            <a class="btn btn-ball" href="/boka">
              Se lediga tider <Icon name="arrow" />
            </a>
          </div>
          <div class="art-wrap">
            <CourtArt class="court-art" />
          </div>
        </div>
      </section>

      <section class="section">
        <div class="container split">
          <div class="photo-card">
            <img src="/assets/hero.jpeg" alt="Stenstrand vid Kattegatt nära banorna" loading="lazy" width="1024" height="576" />
          </div>
          <div>
            <p class="eyebrow">Hitta hit</p>
            <h2>Mitt i kustlandskapet</h2>
            <p>
              Banorna ligger längs kustvägen mellan Steninge och Ugglarp och är öppna för spel från Valborg till ungefär slutet av september (
              {season}).
            </p>
            <ul class="facts">
              <li>
                <Icon name="bike" /> Lätt att cykla hit via Kattegattleden.
              </li>
              <li>
                <Icon name="parking" /> Bilparkering finns ett tennisslag söder om banorna.
              </li>
              <li>
                <Icon name="pin" /> Kustvägen, 311 69 Ugglarp
              </li>
            </ul>
            <a class="btn btn-outline" href={MAPS_URL} target="_blank" rel="noopener">
              <Icon name="pin" /> Öppna i Google Maps
            </a>
          </div>
        </div>
      </section>

      <section class="section cta-band">
        <div class="container cta-inner">
          <div>
            <h2>Frågor om klubben?</h2>
            <p>Hör av dig så svarar vi så snart vi kan.</p>
          </div>
          <a class="btn btn-ball btn-lg" href={`mailto:${s.clubEmail}`}>
            <Icon name="mail" /> {s.clubEmail}
          </a>
        </div>
      </section>
    </>,
  );
});

app.get('/boka', async (c) => {
  const s = c.get('settings');
  const user = c.get('user');
  const now = localNow();
  const win = windowFor(s, now);
  const year = membershipYear(now, s.seasonEnd);
  const status = user ? await memberStatus(c.env.DB, user.id, year) : null;
  const config = {
    courts: s.courtNames,
    openHour: s.openHour,
    closeHour: s.closeHour,
    hourPrice: s.hourPrice,
    youthPrice: youthPrice(s.hourPrice, s.youthDiscountPct) / 100,
    youthAge: s.youthAge,
    youthPct: s.youthDiscountPct,
    maxSlots: s.maxSlotsPerBooking,
    first: win.first,
    last: win.last,
    today: now.date,
    loggedIn: !!user,
    member: status?.member ? { year: status.year, left: status.left, total: status.freeHours } : null,
    payments: paymentsMode(c.env, c.get('devMode')) !== 'none',
    swish: s.swishEnabled,
  };
  const json = JSON.stringify(config).replace(/</g, '\\u003c');
  return render(
    c,
    { title: 'Boka bana', active: 'boka', scripts: ['/assets/book.js?v=1'], wide: true },
    <>
      <PageHead
        title="Boka bana"
        eyebrow={`${s.hourPrice} kr per timme · ${kr(youthPrice(s.hourPrice, s.youthDiscountPct))} för ungdom`}
        lead={
          status?.member ? (
            <>
              Du är medlem {status.year} och har <strong>{status.left} av {status.freeHours}</strong> fria timmar kvar.
            </>
          ) : (
            <>
              Välj en eller flera tider – på en eller båda banorna. Medlemmar spelar {s.freeHours} timmar gratis per säsong.{' '}
              <a href="/bli-medlem">Bli medlem</a>
            </>
          )
        }
      />
      <section class="container booking">
        {win.first ? (
          <div class="booking-layout">
            <div class="booking-main">
              <div class="day-strip-wrap">
                <button class="icon-btn" type="button" id="days-prev" aria-label="Tidigare dagar">
                  <Icon name="back" />
                </button>
                <div class="day-strip" id="days" role="tablist" aria-label="Välj dag"></div>
                <button class="icon-btn" type="button" id="days-next" aria-label="Senare dagar">
                  <Icon name="arrow" />
                </button>
              </div>
              <h2 class="day-title" id="day-title" aria-live="polite"></h2>
              <div class="slot-grid" id="grid" style={`--courts:${s.courtNames.length}`}>
                <p class="muted">Laddar lediga tider …</p>
              </div>
              <ul class="legend">
                <li>
                  <span class="sw sw-free"></span>Ledig
                </li>
                <li>
                  <span class="sw sw-selected"></span>Vald
                </li>
                <li>
                  <span class="sw sw-mine"></span>Din bokning
                </li>
                <li>
                  <span class="sw sw-booked"></span>Bokad
                </li>
                <li>
                  <span class="sw sw-blocked"></span>Reserverad av klubben
                </li>
              </ul>
            </div>
            <aside class="cart card" id="cart" aria-label="Din bokning">
              <h2>Din bokning</h2>
              <div id="cart-body">
                <p class="muted">Inga tider valda ännu. Klicka på en ledig tid i schemat.</p>
              </div>
            </aside>
          </div>
        ) : (
          <div class="card closed-card">
            <div class="big-icon">
              <Icon name="sun" size={34} />
            </div>
            <h2>Banorna har säsongsuppehåll</h2>
            <p>
              Säsongen {win.seasonStart.slice(0, 4)} börjar <strong>{formatDate(win.seasonStart, 'long')}</strong>. Bokningen öppnar{' '}
              <strong>{formatDate(win.opensOn!, 'day')}</strong>, {s.daysAhead} dagar innan.
            </p>
            <p>
              <a class="btn btn-green" href="/bli-medlem">
                Passa på att bli medlem
              </a>
            </p>
          </div>
        )}
      </section>
      <script type="application/json" id="booking-config">
        {raw(json)}
      </script>
    </>,
  );
});

app.get('/bli-medlem', async (c) => {
  const s = c.get('settings');
  const user = c.get('user');
  const year = membershipYear(localNow(), s.seasonEnd);
  const status = user ? await memberStatus(c.env.DB, user.id, year) : null;
  const unavailable = paymentsMode(c.env, c.get('devMode')) === 'none' && s.membershipFee > 0;
  return render(
    c,
    { title: 'Bli medlem', active: 'medlem' },
    <>
      <PageHead
        eyebrow={`Medlemskap ${year}`}
        title="Bli medlem i SGTK"
        lead={`${s.membershipFee} kr per år – och ${s.freeHours} bantimmar ingår. Du blir registrerad automatiskt så fort betalningen är klar.`}
      />
      <section class="container split membership">
        <div>
          <ul class="benefits">
            <li>
              <span class="benefit-icon">
                <Icon name="ball" size={20} />
              </span>
              <div>
                <strong>{s.freeHours} fria timmar</strong>
                <p>
                  Varje timme per bana räknas – två banor i en timme blir två timmar. De fria timmarna dras automatiskt när du bokar.
                </p>
              </div>
            </li>
            <li>
              <span class="benefit-icon">
                <Icon name="calendar" size={20} />
              </span>
              <div>
                <strong>Boka direkt online</strong>
                <p>
                  Välj flera banor och timmar i samma bokning. Spela {String(s.openHour).padStart(2, '0')}–{s.closeHour} hela säsongen.
                </p>
              </div>
            </li>
            <li>
              <span class="benefit-icon">
                <Icon name="users" size={20} />
              </span>
              <div>
                <strong>Gemenskap och spelglädje</strong>
                <p>Du stöttar klubben och banorna vid Kattegatt – för alla åldrar och nivåer.</p>
              </div>
            </li>
          </ul>
        </div>
        <div class="card form-card">
          {status?.member ? (
            <div class="center">
              <div class="big-icon ok">
                <Icon name="check" size={34} />
              </div>
              <h2>Du är medlem {year}!</h2>
              <p>
                Du har <strong>{status.left}</strong> av {status.freeHours} fria timmar kvar.
              </p>
              <a class="btn btn-ball" href="/boka">
                Boka en tid
              </a>
            </div>
          ) : !user ? (
            <div class="center">
              <h2>Börja med att logga in</h2>
              <p class="muted">Logga in med Google eller e-post – sedan fyller du i dina uppgifter och betalar.</p>
              <a class="btn btn-ball btn-lg btn-block" href="/logga-in?next=/bli-medlem">
                Logga in och bli medlem
              </a>
            </div>
          ) : (
            <form method="post" action="/bli-medlem" class="stack">
              <h2>Dina uppgifter</h2>
              <label class="field">
                <span>Namn</span>
                <input name="name" required maxlength={120} autocomplete="name" value={user.name ?? ''} />
              </label>
              <label class="field">
                <span>E-post</span>
                <input value={user.email} disabled />
              </label>
              <label class="field">
                <span>
                  Telefon <em>(valfritt)</em>
                </span>
                <input name="phone" type="tel" maxlength={40} autocomplete="tel" value={user.phone ?? ''} />
              </label>
              <label class="field">
                <span>
                  Födelseår <em>(valfritt)</em>
                </span>
                <input name="birth_year" inputmode="numeric" pattern="(19|20)[0-9]{2}" maxlength={4} value={user.birth_year ? String(user.birth_year) : ''} />
              </label>
              <label class="check">
                <input type="checkbox" name="terms" required />
                <span>
                  Jag godkänner <a href="/villkor">villkoren</a> och att klubben sparar mina uppgifter i medlemsregistret.
                </span>
              </label>
              <div class="total-row">
                <span>Medlemskap {year}</span>
                <strong>{s.membershipFee} kr</strong>
              </div>
              <button class="btn btn-ball btn-lg btn-block" type="submit" disabled={unavailable}>
                Betala och bli medlem
              </button>
              <p class="fineprint center">
                <PayMethods swish={s.swishEnabled} />
              </p>
              {unavailable && <p class="hint">Betalning är inte aktiverad ännu. Kontakta {s.clubEmail}.</p>}
            </form>
          )}
        </div>
      </section>
    </>,
  );
});

app.post('/bli-medlem', async (c) => {
  const user = c.get('user');
  const s = c.get('settings');
  if (!user) return c.redirect('/logga-in?next=/bli-medlem', 303);
  const form = await readForm(c);
  const name = form.get('name', 120);
  const phone = form.get('phone', 40);
  const birthRaw = form.get('birth_year', 4);
  const birthYear = /^(19|20)\d{2}$/.test(birthRaw) ? Number(birthRaw) : null;
  if (!name || !form.has('terms')) {
    setFlash(c, 'error', 'Fyll i namn och godkänn villkoren.');
    return c.redirect('/bli-medlem', 303);
  }
  const year = membershipYear(localNow(), s.seasonEnd);
  if ((await memberStatus(c.env.DB, user.id, year)).member) {
    setFlash(c, 'info', `Du är redan medlem ${year}.`);
    return c.redirect('/konto', 303);
  }
  await c.env.DB.prepare('UPDATE users SET name = ?, phone = ?, birth_year = COALESCE(?, birth_year), updated_at = ? WHERE id = ?')
    .bind(name, phone || null, birthYear, Date.now(), user.id)
    .run();

  if (s.membershipFee === 0) {
    await activateMembership(c.env.DB, { userId: user.id, year, freeHours: s.freeHours, amount: 0, source: 'manual' });
    await audit(c.env.DB, user.email, 'membership.free', { year });
    setFlash(c, 'ok', `Välkommen som medlem ${year}!`);
    return c.redirect('/konto', 303);
  }
  try {
    const payment = await startPayment(c.env, c.get('devMode'), origin(c), {
      kind: 'membership',
      refId: String(year),
      userId: user.id,
      email: user.email,
      amount: s.membershipFee * 100,
      lineItems: [{ name: `Medlemskap ${year} – Stensjö-Glassvik TK (${s.freeHours} fria bantimmar)`, amount: s.membershipFee * 100 }],
      description: `Medlemskap ${year}`,
      expiresInMinutes: 60,
    });
    return c.redirect(payment.url, 303);
  } catch (err) {
    if (!(err instanceof PaymentsUnavailableError)) console.error('Kunde inte starta betalning', err);
    setFlash(c, 'error', 'Betalningen kunde inte startas just nu. Försök igen om en stund.');
    return c.redirect('/bli-medlem', 303);
  }
});

app.get('/villkor', (c) => {
  const s = c.get('settings');
  return render(
    c,
    { title: 'Villkor & integritet' },
    <>
      <PageHead title="Villkor & integritet" lead="Kort och tydligt om bokningar, betalning och hur vi hanterar dina uppgifter." />
      <section class="container prose">
        <h2>Bokningsvillkor</h2>
        <ul>
          <li>En bokning gäller när betalningen är klar. Obetalda tider släpps automatiskt efter ca 30 minuter.</li>
          <li>
            Priset är {s.hourPrice} kr per bana och timme. Om minst en av spelarna är under {s.youthAge} år är priset{' '}
            {kr(youthPrice(s.hourPrice, s.youthDiscountPct))}.
          </li>
          <li>
            Medlemskapet kostar {s.membershipFee} kr per år och ger {s.freeHours} fria bantimmar per säsong. En timme på en bana räknas som en timme.
          </li>
          <li>
            Avbokning kan göras under Mina sidor senast {s.cancelHours} timmar före speltid.{' '}
            {s.refundOnCancel ? 'Betalningen återbetalas då automatiskt och fria timmar läggs tillbaka.' : 'Fria timmar läggs tillbaka.'}
          </li>
          <li>Klubben kan reservera tider för träning, tävling eller underhåll.</li>
        </ul>
        <h2>Personuppgifter</h2>
        <p>
          Stensjö-Glassvik Tennisklubb (org.nr 802524-6987) är personuppgiftsansvarig. Vi sparar namn, e-post, telefon och födelseår (om du anger
          det) samt dina bokningar och betalningar. Uppgifterna används för bokning, medlemsregister och bokföring, och delas inte med andra än
          de tjänster som krävs för att driva sajten:
        </p>
        <ul>
          <li>Stripe – hanterar kort- och Swishbetalningar. Vi ser aldrig dina kortuppgifter.</li>
          <li>Google – om du väljer att logga in med Google.</li>
          <li>Cloudflare – driftar sajten och databasen.</li>
          <li>Resend – skickar bekräftelser och inloggningslänkar via e-post.</li>
        </ul>
        <p>
          Du har rätt att få veta vilka uppgifter vi har om dig, få dem rättade eller raderade. Skriv till{' '}
          <a href={`mailto:${s.clubEmail}`}>{s.clubEmail}</a>.
        </p>
        <h2>Cookies</h2>
        <p>Vi använder bara en nödvändig cookie som håller dig inloggad. Inga spårnings- eller marknadsföringscookies.</p>
      </section>
    </>,
  );
});

export default app;
