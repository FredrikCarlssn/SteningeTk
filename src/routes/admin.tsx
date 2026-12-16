import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { superAdminEmails } from '../lib/auth';
import { readForm, setFlash } from '../lib/http';
import { audit } from '../lib/members';
import { courtName } from '../lib/messages';
import { paymentsMode } from '../lib/payments';
import { parseSettingsForm, saveSettings, type Settings } from '../lib/settings';
import { addDays, formatDate, formatTimestamp, hourLabel, localNow, membershipYear } from '../lib/time';
import { isValidEmail, kr, normalizeEmail } from '../lib/util';
import { AdminShell, Stat, StatusBadge } from '../views/admin';
import { render } from '../views/layout';
import { Icon } from '../views/ui';
import bookingsAdmin from './admin-bookings';
import membersAdmin from './admin-members';

const app = new Hono<AppEnv>();

app.use('*', async (c, next) => {
  const user = c.get('user');
  if (!user) {
    const url = new URL(c.req.url);
    return c.redirect(`/logga-in?next=${encodeURIComponent(url.pathname + url.search)}`);
  }
  if (!c.get('isAdmin')) {
    return render(
      c,
      { title: 'Ingen behörighet', status: 403 },
      <section class="container narrow center-page">
        <h1>Ingen behörighet</h1>
        <p class="lead">Du är inloggad som {user.email}, men kontot är inte administratör.</p>
        <p>Be en superadmin att lägga till dig under Admin → Admins.</p>
      </section>,
    );
  }
  await next();
});

app.route('/bokningar', bookingsAdmin);
app.route('/', membersAdmin);

app.get('/', async (c) => {
  const s = c.get('settings');
  const db = c.env.DB;
  const now = localNow();
  const year = membershipYear(now, s.seasonEnd);
  const yearStart = Date.UTC(year, 0, 1) - 3_600_000 * 2;
  const yearEnd = Date.UTC(year + 1, 0, 1);
  const [members, upcoming, revenue, free, recent, today] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS n FROM memberships WHERE year = ? AND status = 'active'").bind(year).first<{ n: number }>(),
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM booking_slots s JOIN bookings b ON b.id = s.booking_id WHERE s.active = 1 AND b.kind = 'booking' AND s.date BETWEEN ? AND ?",
      )
      .bind(now.date, addDays(now.date, 6))
      .first<{ n: number }>(),
    db
      .prepare("SELECT kind, COALESCE(SUM(amount - refunded_amount), 0) AS net FROM payments WHERE status IN ('paid', 'refunded') AND paid_at BETWEEN ? AND ? GROUP BY kind")
      .bind(yearStart, yearEnd)
      .all<{ kind: string; net: number }>(),
    db.prepare('SELECT COUNT(*) AS n FROM booking_slots WHERE active = 1 AND free = 1 AND date BETWEEN ? AND ?').bind(`${year}-01-01`, `${year}-12-31`).first<{ n: number }>(),
    db
      .prepare(
        `SELECT b.id, b.status, b.total, b.created_at, b.youth, u.name, u.email,
                (SELECT COUNT(*) FROM booking_slots s WHERE s.booking_id = b.id) AS hours,
                (SELECT MIN(date) FROM booking_slots s WHERE s.booking_id = b.id) AS first_date
           FROM bookings b LEFT JOIN users u ON u.id = b.user_id
          WHERE b.kind = 'booking' AND b.status IN ('confirmed', 'pending', 'cancelled')
          ORDER BY b.created_at DESC LIMIT 8`,
      )
      .all<{ id: string; status: string; total: number; created_at: number; youth: number; name: string | null; email: string | null; hours: number; first_date: string }>(),
    db
      .prepare(
        `SELECT s.court, s.hour, b.id, b.kind, b.note, u.name, u.email FROM booking_slots s
           JOIN bookings b ON b.id = s.booking_id LEFT JOIN users u ON u.id = b.user_id
          WHERE s.active = 1 AND s.date = ? ORDER BY s.hour, s.court`,
      )
      .bind(now.date)
      .all<{ court: number; hour: number; id: string; kind: string; note: string | null; name: string | null; email: string | null }>(),
  ]);
  const net = (kind: string) => revenue.results.find((r) => r.kind === kind)?.net ?? 0;
  const mode = paymentsMode(c.env, c.get('devMode'));
  const checklist = [
    { ok: mode === 'stripe', label: 'Stripe (kort/Swish)', hint: mode === 'mock' ? 'Testkassa används lokalt' : 'Sätt STRIPE_SECRET_KEY och STRIPE_WEBHOOK_SECRET' },
    { ok: !!c.env.GOOGLE_CLIENT_ID && !!c.env.GOOGLE_CLIENT_SECRET, label: 'Google-inloggning', hint: 'Sätt GOOGLE_CLIENT_ID och GOOGLE_CLIENT_SECRET' },
    { ok: !!c.env.RESEND_API_KEY, label: 'Mejl (Resend)', hint: 'Sätt RESEND_API_KEY och verifiera sgtk.se i Resend' },
    { ok: superAdminEmails(c.env).size > 0, label: 'Superadmin', hint: 'Sätt SUPERADMIN_EMAILS' },
  ];

  return render(
    c,
    { title: 'Admin', active: 'admin', wide: true },
    <AdminShell
      tab="oversikt"
      title="Översikt"
      actions={
        <>
          <a class="btn btn-small btn-green" href="/admin/medlemmar/ny">
            <Icon name="plus" size={15} /> Lägg till medlem
          </a>
          <a class="btn btn-small btn-outline" href="/admin/bokningar">
            <Icon name="block" size={15} /> Blockera tider
          </a>
        </>
      }
    >
      <div class="stats">
        <Stat label={`Medlemmar ${year}`} value={members?.n ?? 0} sub={<a href="/admin/medlemmar">Visa alla</a>} />
        <Stat label="Bokade timmar, 7 dagar" value={upcoming?.n ?? 0} sub="från och med idag" />
        <Stat label={`Intäkter ${year}`} value={kr(net('booking') + net('membership'))} sub={`Bokningar ${kr(net('booking'))} · Medlemskap ${kr(net('membership'))}`} />
        <Stat label={`Fria timmar använda ${year}`} value={free?.n ?? 0} />
      </div>

      <div class="admin-grid">
        <div class="card">
          <div class="row-between">
            <h2 class="h3">Idag, {formatDate(now.date, 'long')}</h2>
            <a href={`/admin/bokningar?datum=${now.date}`} class="small">
              Öppna dagen
            </a>
          </div>
          {today.results.length ? (
            <ul class="plain list-lines">
              {today.results.map((t) => (
                <li>
                  <span class="mono">{hourLabel(t.hour)}</span> {courtName(s, t.court)} –{' '}
                  <a href={`/admin/bokningar/${t.id}`}>{t.kind === 'block' ? `⛔ ${t.note ?? 'Blockerad'}` : t.name || t.email || 'Okänd'}</a>
                </li>
              ))}
            </ul>
          ) : (
            <p class="empty">Inga bokningar idag.</p>
          )}
        </div>

        <div class="card">
          <h2 class="h3">Senaste bokningarna</h2>
          {recent.results.length ? (
            <table class="table compact">
              <tbody>
                {recent.results.map((b) => (
                  <tr>
                    <td>
                      <a href={`/admin/bokningar/${b.id}`}>{b.name || b.email || '–'}</a>
                      <div class="muted small">
                        {b.first_date ? formatDate(b.first_date, 'short') : ''} · {b.hours} h{b.youth ? ' · ungdom' : ''}
                      </div>
                    </td>
                    <td class="num">{kr(b.total)}</td>
                    <td>
                      <StatusBadge status={b.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p class="empty">Inga bokningar ännu.</p>
          )}
        </div>

        <div class="card">
          <h2 class="h3">Uppsättning</h2>
          <ul class="plain checklist">
            {checklist.map((item) => (
              <li class={item.ok ? 'ok' : 'todo'}>
                <Icon name={item.ok ? 'check' : 'alert'} size={16} />
                <span>
                  <strong>{item.label}</strong>
                  {!item.ok && <span class="muted small"> – {item.hint}</span>}
                </span>
              </li>
            ))}
          </ul>
          <p class="muted small">
            Säsong {s.seasonStart} – {s.seasonEnd}, bokning {s.daysAhead} dagar framåt. <a href="/admin/installningar">Ändra</a>
          </p>
        </div>
      </div>
    </AdminShell>,
  );
});

// ---- Inställningar ---------------------------------------------------------------

function SettingsForm({ s, errors }: { s: Settings; errors: string[] }) {
  const num = (name: keyof Settings, label: string, opts: { min?: number; max?: number; suffix?: string; help?: string } = {}) => (
    <label class="field">
      <span>{label}</span>
      <span class="input-suffix">
        <input type="number" name={name} value={String(s[name])} min={opts.min} max={opts.max} required />
        {opts.suffix && <em>{opts.suffix}</em>}
      </span>
      {opts.help && <small>{opts.help}</small>}
    </label>
  );
  return (
    <form method="post" action="/admin/installningar" class="settings-form">
      {errors.length > 0 && (
        <div class="alert alert-error" role="alert">
          <ul class="plain">
            {errors.map((e) => (
              <li>{e}</li>
            ))}
          </ul>
        </div>
      )}
      <fieldset class="card">
        <legend>Priser</legend>
        <div class="form-grid">
          {num('hourPrice', 'Pris per bana och timme', { min: 0, suffix: 'kr' })}
          {num('youthDiscountPct', 'Ungdomsrabatt', { min: 0, max: 100, suffix: '%' })}
          {num('youthAge', 'Ungdom = minst en spelare under', { min: 1, max: 99, suffix: 'år' })}
          {num('membershipFee', 'Medlemsavgift', { min: 0, suffix: 'kr/år' })}
          {num('freeHours', 'Fria timmar för medlemmar', { min: 0, suffix: 'h/år', help: 'Gäller nya medlemskap. Befintliga justeras per medlem.' })}
        </div>
      </fieldset>
      <fieldset class="card">
        <legend>Banor och tider</legend>
        <div class="form-grid">
          <label class="field">
            <span>Banor (en per rad)</span>
            <textarea name="courtNames" rows={3}>
              {s.courtNames.join('\n')}
            </textarea>
          </label>
          {num('openHour', 'Första starttid', { min: 0, max: 23, suffix: ':00' })}
          {num('closeHour', 'Sista passet slutar', { min: 1, max: 24, suffix: ':00' })}
          {num('maxSlotsPerBooking', 'Max timmar per bokning', { min: 1, max: 100 })}
        </div>
      </fieldset>
      <fieldset class="card">
        <legend>Säsong och bokning</legend>
        <div class="form-grid">
          <label class="field">
            <span>Säsongen börjar (MM-DD)</span>
            <input name="seasonStart" value={s.seasonStart} pattern="\d{2}-\d{2}" required />
          </label>
          <label class="field">
            <span>Säsongen slutar (MM-DD)</span>
            <input name="seasonEnd" value={s.seasonEnd} pattern="\d{2}-\d{2}" required />
          </label>
          {num('daysAhead', 'Går att boka', { min: 1, max: 365, suffix: 'dagar framåt' })}
          {num('cancelHours', 'Avbokning senast', { min: 0, max: 720, suffix: 'timmar innan' })}
        </div>
        <label class="check">
          <input type="checkbox" name="refundOnCancel" checked={s.refundOnCancel} />
          <span>Återbetala automatiskt när medlemmar/gäster avbokar i tid</span>
        </label>
      </fieldset>
      <fieldset class="card">
        <legend>Övrigt</legend>
        <div class="form-grid">
          <label class="field">
            <span>Klubbens e-post</span>
            <input type="email" name="clubEmail" value={s.clubEmail} required />
          </label>
          <label class="field span-2">
            <span>Meddelande överst på sajten (valfritt)</span>
            <input name="notice" value={s.notice} maxlength={300} placeholder="T.ex. Bana 2 stängd för underhåll 12–14 maj" />
          </label>
        </div>
        <label class="check">
          <input type="checkbox" name="swishEnabled" checked={s.swishEnabled} />
          <span>Visa Swish som betalsätt (slå på när Swish är aktiverat i Stripe)</span>
        </label>
      </fieldset>
      <div class="form-actions">
        <button class="btn btn-green" type="submit">
          Spara inställningar
        </button>
      </div>
    </form>
  );
}

app.get('/installningar', (c) =>
  render(
    c,
    { title: 'Inställningar', active: 'admin', wide: true },
    <AdminShell tab="installningar" title="Inställningar">
      <SettingsForm s={c.get('settings')} errors={[]} />
    </AdminShell>,
  ),
);

app.post('/installningar', async (c) => {
  const form = await readForm(c);
  const values: Record<string, string> = {};
  for (const [k, v] of form.raw.entries()) if (typeof v === 'string') values[k] = v;
  const { settings, errors } = parseSettingsForm(values, c.get('settings'));
  if (errors.length) {
    return render(
      c,
      { title: 'Inställningar', active: 'admin', wide: true, status: 400 },
      <AdminShell tab="installningar" title="Inställningar">
        <SettingsForm s={settings} errors={errors} />
      </AdminShell>,
    );
  }
  await saveSettings(c.env.DB, settings);
  await audit(c.env.DB, c.get('user')!.email, 'settings.updated', settings);
  setFlash(c, 'ok', 'Inställningarna är sparade.');
  return c.redirect('/admin/installningar', 303);
});

// ---- Admins -----------------------------------------------------------------------

app.get('/admins', async (c) => {
  const isSuper = c.get('isSuperAdmin');
  const supers = [...superAdminEmails(c.env)];
  const { results } = await c.env.DB.prepare(
    'SELECT a.email, a.added_by, a.created_at, u.name, u.last_login_at FROM admins a LEFT JOIN users u ON u.email = a.email ORDER BY a.email',
  ).all<{ email: string; added_by: string | null; created_at: number; name: string | null; last_login_at: number | null }>();
  return render(
    c,
    { title: 'Admins', active: 'admin', wide: true, scripts: ['/assets/forms.js?v=1'] },
    <AdminShell tab="admins" title="Administratörer">
      <div class="admin-grid two">
        <div class="card">
          <table class="table">
            <thead>
              <tr>
                <th>E-post</th>
                <th>Roll</th>
                <th>Tillagd</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {supers.map((email) => (
                <tr>
                  <td>{email}</td>
                  <td>
                    <span class="badge badge-info">Superadmin</span>
                  </td>
                  <td class="muted small">Konfiguration</td>
                  <td></td>
                </tr>
              ))}
              {results.map((a) => (
                <tr>
                  <td>
                    {a.email}
                    {a.name && <div class="muted small">{a.name}</div>}
                  </td>
                  <td>
                    <span class="badge">Admin</span>
                  </td>
                  <td class="muted small">
                    {formatTimestamp(a.created_at).slice(0, 10)}
                    {a.added_by ? ` av ${a.added_by}` : ''}
                  </td>
                  <td class="num">
                    {isSuper && (
                      <form method="post" action="/admin/admins/ta-bort" data-confirm={`Ta bort ${a.email} som admin?`}>
                        <input type="hidden" name="email" value={a.email} />
                        <button class="btn btn-small btn-ghost" type="submit">
                          Ta bort
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div class="card">
          {isSuper ? (
            <form method="post" action="/admin/admins" class="stack">
              <h2 class="h3">Lägg till admin</h2>
              <p class="muted small">
                Personen loggar in med Google eller e-postlänk med just den här adressen. Admins kan hantera medlemmar, bokningar och inställningar
                – men bara superadmins kan lägga till eller ta bort admins.
              </p>
              <label class="field">
                <span>E-post</span>
                <input type="email" name="email" required placeholder="namn@exempel.se" />
              </label>
              <button class="btn btn-green" type="submit">
                <Icon name="plus" size={15} /> Lägg till
              </button>
            </form>
          ) : (
            <p class="muted">Endast superadmins kan lägga till eller ta bort administratörer.</p>
          )}
        </div>
      </div>
    </AdminShell>,
  );
});

app.post('/admins', async (c) => {
  if (!c.get('isSuperAdmin')) return c.text('Endast superadmin', 403);
  const email = normalizeEmail((await readForm(c)).get('email', 254));
  if (!isValidEmail(email)) {
    setFlash(c, 'error', 'Ange en giltig e-postadress.');
    return c.redirect('/admin/admins', 303);
  }
  await c.env.DB.prepare('INSERT INTO admins (email, added_by, created_at) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING')
    .bind(email, c.get('user')!.email, Date.now())
    .run();
  await audit(c.env.DB, c.get('user')!.email, 'admin.added', { email });
  setFlash(c, 'ok', `${email} är nu admin.`);
  return c.redirect('/admin/admins', 303);
});

app.post('/admins/ta-bort', async (c) => {
  if (!c.get('isSuperAdmin')) return c.text('Endast superadmin', 403);
  const email = normalizeEmail((await readForm(c)).get('email', 254));
  await c.env.DB.prepare('DELETE FROM admins WHERE email = ?').bind(email).run();
  await audit(c.env.DB, c.get('user')!.email, 'admin.removed', { email });
  setFlash(c, 'ok', `${email} är inte längre admin.`);
  return c.redirect('/admin/admins', 303);
});

// ---- Logg -------------------------------------------------------------------------

const ACTIONS: Record<string, string> = {
  'booking.paid': 'Bokning betald',
  'booking.free': 'Bokning med fria timmar',
  'booking.cancelled': 'Bokning avbokad',
  'booking.late_payment_refunded': 'Sen betalning återbetald',
  'block.created': 'Tider blockerade',
  'block.removed': 'Blockering borttagen',
  'membership.paid': 'Medlemskap betalt',
  'membership.free': 'Medlemskap (gratis)',
  'membership.added': 'Medlemskap tillagt',
  'membership.updated': 'Medlemskap ändrat',
  'membership.removed': 'Medlemskap borttaget',
  'member.created': 'Person tillagd',
  'member.updated': 'Person ändrad',
  'member.deleted': 'Person raderad',
  'members.imported': 'Medlemmar importerade',
  'settings.updated': 'Inställningar ändrade',
  'admin.added': 'Admin tillagd',
  'admin.removed': 'Admin borttagen',
};

const DETAIL_LABELS: Record<string, string> = {
  reason: 'Anledning',
  slots: 'Tider',
  from: 'Från',
  until: 'Till',
  email: 'E-post',
  created: 'Nya',
  updated: 'Uppdaterade',
  membership: 'Medlemsår',
  hours: 'Timmar',
  year: 'År',
  amount: 'Belopp',
  method: 'Betalsätt',
  freeHours: 'Fria timmar',
  refunded: 'Återbetald',
};

/** Gör loggens JSON läsbar: "Belopp: 120 kr · Betalsätt: Swish · Visa bokning". */
function LogDetails({ action, details }: { action: string; details: string | null }) {
  if (!details) return null;
  const raw = <span class="mono">{details.length > 160 ? `${details.slice(0, 160)}…` : details}</span>;
  let data: unknown;
  try {
    data = JSON.parse(details);
  } catch {
    return raw;
  }
  if (action === 'settings.updated' || !data || typeof data !== 'object' || Array.isArray(data)) return raw;
  const parts: unknown[] = [];
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (v === null || v === undefined) continue;
    if (k === 'bookingId') parts.push(<a href={`/admin/bokningar/${encodeURIComponent(String(v))}`}>Visa bokning</a>);
    else if (k === 'id') {
      if (action !== 'member.deleted') parts.push(<a href={`/admin/medlemmar/${encodeURIComponent(String(v))}`}>Visa person</a>);
    } else if (k === 'refundFailed') {
      if (v) parts.push(<strong class="text-bad">Återbetalningen misslyckades</strong>);
    } else {
      const value =
        k === 'amount' ? kr(Number(v)) : k === 'method' ? ({ swish: 'Swish', card: 'Kort' } as Record<string, string>)[String(v)] ?? String(v) : typeof v === 'boolean' ? (v ? 'ja' : 'nej') : String(v);
      parts.push(
        <span>
          {DETAIL_LABELS[k] ?? k}: {value}
        </span>,
      );
    }
  }
  return <>{parts.map((p, i) => (i ? [' · ', p] : p))}</>;
}

app.get('/logg', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 200').all<{
    id: number;
    actor: string | null;
    action: string;
    details: string | null;
    created_at: number;
  }>();
  return render(
    c,
    { title: 'Logg', active: 'admin', wide: true },
    <AdminShell tab="logg" title="Händelselogg">
      <div class="card">
        {results.length ? (
          <table class="table compact">
            <thead>
              <tr>
                <th>Tid</th>
                <th>Vem</th>
                <th>Händelse</th>
                <th>Detaljer</th>
              </tr>
            </thead>
            <tbody>
              {results.map((r) => (
                <tr>
                  <td class="mono small nowrap">{formatTimestamp(r.created_at)}</td>
                  <td class="small">{r.actor ?? '–'}</td>
                  <td>{ACTIONS[r.action] ?? r.action}</td>
                  <td class="small details">
                    <LogDetails action={r.action} details={r.details} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p class="empty">Inget har hänt ännu.</p>
        )}
      </div>
    </AdminShell>,
  );
});

export default app;
