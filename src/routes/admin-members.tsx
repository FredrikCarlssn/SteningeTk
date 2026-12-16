import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { userBookings } from '../lib/bookings';
import { FIELD_LABELS, guessMapping, mapRows, parseCsv, toCsv, type FieldKey, type ImportRow } from '../lib/csv';
import { readForm, setFlash } from '../lib/http';
import { activateMembership, audit } from '../lib/members';
import { formatDate, formatTimestamp, localNow, membershipYear } from '../lib/time';
import { clampInt, isValidEmail, kr, newId, normalizeEmail } from '../lib/util';
import { AdminShell, StatusBadge, sourceLabel } from '../views/admin';
import { render } from '../views/layout';
import { Icon } from '../views/ui';
import { SlotsByDay } from './account';

const app = new Hono<AppEnv>();

interface MemberRow {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  birth_year: number | null;
  source: string;
  last_login_at: number | null;
  created_at: number;
  m_status: string | null;
  free_hours: number | null;
  m_source: string | null;
  m_amount: number | null;
  method: string | null;
  free_used: number;
}

async function listMembers(db: D1Database, year: number, all: boolean): Promise<MemberRow[]> {
  const { results } = await db
    .prepare(
      `SELECT u.id, u.email, u.name, u.phone, u.birth_year, u.source, u.last_login_at, u.created_at,
              m.status AS m_status, m.free_hours, m.source AS m_source, m.amount AS m_amount, p.method,
              (SELECT COUNT(*) FROM booking_slots s JOIN bookings b ON b.id = s.booking_id
                WHERE b.user_id = u.id AND s.free = 1 AND s.active = 1 AND s.date BETWEEN ?2 AND ?3) AS free_used
         FROM users u
         LEFT JOIN memberships m ON m.user_id = u.id AND m.year = ?1 AND m.status = 'active'
         LEFT JOIN payments p ON p.id = m.payment_id
        WHERE ?4 = 1 OR m.id IS NOT NULL
        ORDER BY COALESCE(NULLIF(u.name, ''), u.email) COLLATE NOCASE
        LIMIT 2000`,
    )
    .bind(year, `${year}-01-01`, `${year}-12-31`, all ? 1 : 0)
    .all<MemberRow>();
  return results;
}

function filterMembers(rows: MemberRow[], q: string): MemberRow[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return rows;
  return rows.filter((r) => [r.name, r.email, r.phone].some((v) => v?.toLowerCase().includes(needle)));
}

function yearOptions(current: number): number[] {
  return [current + 1, current, current - 1, current - 2];
}

app.get('/medlemmar', async (c) => {
  const s = c.get('settings');
  const current = membershipYear(localNow(), s.seasonEnd);
  const year = clampInt(c.req.query('year'), 2000, 2100, current);
  const all = c.req.query('visa') === 'alla';
  const q = (c.req.query('q') ?? '').slice(0, 80);
  const rows = filterMembers(await listMembers(c.env.DB, year, all), q);
  const memberCount = rows.filter((r) => r.m_status).length;
  return render(
    c,
    { title: 'Medlemmar', active: 'admin', wide: true },
    <AdminShell
      tab="medlemmar"
      title="Medlemmar"
      actions={
        <>
          <a class="btn btn-small btn-green" href="/admin/medlemmar/ny">
            <Icon name="plus" size={15} /> Lägg till
          </a>
          <a class="btn btn-small btn-outline" href="/admin/import">
            <Icon name="upload" size={15} /> Importera
          </a>
          <a class="btn btn-small btn-outline" href={`/admin/medlemmar.csv?year=${year}${all ? '&visa=alla' : ''}`}>
            <Icon name="download" size={15} /> Exportera
          </a>
        </>
      }
    >
      <form method="get" action="/admin/medlemmar" class="toolbar card">
        <label class="field inline">
          <span>År</span>
          <select name="year">
            {yearOptions(current).map((y) => (
              <option value={String(y)} selected={y === year}>
                {y}
              </option>
            ))}
          </select>
        </label>
        <label class="field grow">
          <span class="sr-only">Sök</span>
          <input type="search" name="q" value={q} placeholder="Sök namn, e-post eller telefon" />
        </label>
        <label class="check">
          <input type="checkbox" name="visa" value="alla" checked={all} />
          <span>Visa även personer utan medlemskap</span>
        </label>
        <button class="btn btn-small btn-green" type="submit">
          Filtrera
        </button>
      </form>
      <p class="muted small">
        {memberCount} medlemmar {year}
        {all ? ` · ${rows.length} personer totalt` : ''}
        {q ? ` som matchar "${q}"` : ''}
      </p>
      <div class="card table-wrap">
        {rows.length ? (
          <table class="table">
            <thead>
              <tr>
                <th>Namn</th>
                <th>E-post</th>
                <th>Telefon</th>
                <th>Medlemskap {year}</th>
                <th class="num">Fria timmar</th>
                <th>Senast inloggad</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr>
                  <td>
                    <a href={`/admin/medlemmar/${r.id}`}>
                      <strong>{r.name || '(namn saknas)'}</strong>
                    </a>
                    {r.birth_year && <div class="muted small">f. {r.birth_year}</div>}
                  </td>
                  <td class="small">{r.email}</td>
                  <td class="small nowrap">{r.phone ?? ''}</td>
                  <td>
                    {r.m_status ? (
                      <>
                        <span class="badge badge-ok">Medlem</span> <span class="muted small">{sourceLabel(r.m_source, r.method)}</span>
                      </>
                    ) : (
                      <span class="muted small">–</span>
                    )}
                  </td>
                  <td class="num">{r.m_status ? `${r.free_used} / ${r.free_hours}` : ''}</td>
                  <td class="small muted nowrap">{r.last_login_at ? formatTimestamp(r.last_login_at).slice(0, 10) : 'aldrig'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p class="empty">
            Inga {all ? 'personer' : `medlemmar för ${year}`} hittades. <a href="/admin/import">Importera medlemmar</a> eller{' '}
            <a href="/admin/medlemmar/ny">lägg till en</a>.
          </p>
        )}
      </div>
    </AdminShell>,
  );
});

app.get('/medlemmar.csv', async (c) => {
  const s = c.get('settings');
  const year = clampInt(c.req.query('year'), 2000, 2100, membershipYear(localNow(), s.seasonEnd));
  const rows = await listMembers(c.env.DB, year, c.req.query('visa') === 'alla');
  const csv = toCsv([
    ['Namn', 'E-post', 'Telefon', 'Födelseår', `Medlem ${year}`, 'Betalsätt', 'Betalt (kr)', 'Fria timmar', 'Använda fria timmar', 'Registrerad'],
    ...rows.map((r) => [
      r.name,
      r.email,
      r.phone,
      r.birth_year,
      r.m_status ? 'Ja' : 'Nej',
      r.m_status ? sourceLabel(r.m_source, r.method) : '',
      r.m_amount != null ? r.m_amount / 100 : '',
      r.free_hours ?? '',
      r.m_status ? r.free_used : '',
      formatTimestamp(r.created_at).slice(0, 10),
    ]),
  ]);
  return c.body(csv, 200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="sgtk-medlemmar-${year}.csv"`,
  });
});

// ---- Ny medlem / redigera -------------------------------------------------------------

app.get('/medlemmar/ny', (c) => {
  const s = c.get('settings');
  const year = membershipYear(localNow(), s.seasonEnd);
  return render(
    c,
    { title: 'Ny medlem', active: 'admin', wide: true },
    <AdminShell tab="medlemmar" title="Lägg till medlem">
      <form method="post" action="/admin/medlemmar/ny" class="card stack narrow-form">
        <div class="form-grid">
          <label class="field">
            <span>Namn</span>
            <input name="name" required maxlength={120} />
          </label>
          <label class="field">
            <span>E-post</span>
            <input type="email" name="email" required maxlength={254} />
          </label>
          <label class="field">
            <span>Telefon</span>
            <input name="phone" type="tel" maxlength={40} />
          </label>
          <label class="field">
            <span>Födelseår</span>
            <input name="birth_year" inputmode="numeric" pattern="(19|20)[0-9]{2}" maxlength={4} />
          </label>
        </div>
        <fieldset class="subtle">
          <legend>Medlemskap</legend>
          <label class="check">
            <input type="checkbox" name="membership" checked />
            <span>Registrera som medlem</span>
          </label>
          <div class="form-grid">
            <label class="field">
              <span>År</span>
              <select name="year">
                {yearOptions(year).map((y) => (
                  <option value={String(y)} selected={y === year}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
            <label class="field">
              <span>Fria timmar</span>
              <input type="number" name="free_hours" value={String(s.freeHours)} min={0} max={1000} />
            </label>
            <label class="field">
              <span>Betalt belopp (kr)</span>
              <input type="number" name="amount" value={String(s.membershipFee)} min={0} />
              <small>T.ex. om medlemmen betalat kontant eller till bankgiro.</small>
            </label>
          </div>
        </fieldset>
        <label class="field">
          <span>Anteckning (syns bara för admins)</span>
          <textarea name="notes" rows={2} maxlength={500}></textarea>
        </label>
        <div class="form-actions">
          <button class="btn btn-green" type="submit">
            Spara
          </button>
          <a class="btn btn-ghost" href="/admin/medlemmar">
            Avbryt
          </a>
        </div>
      </form>
    </AdminShell>,
  );
});

app.post('/medlemmar/ny', async (c) => {
  const admin = c.get('user')!;
  const s = c.get('settings');
  const form = await readForm(c);
  const email = normalizeEmail(form.get('email', 254));
  const name = form.get('name', 120);
  if (!isValidEmail(email) || !name) {
    setFlash(c, 'error', 'Namn och giltig e-post krävs.');
    return c.redirect('/admin/medlemmar/ny', 303);
  }
  const birth = form.get('birth_year', 4);
  const now = Date.now();
  let user = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: string }>();
  if (user) {
    await c.env.DB.prepare(
      "UPDATE users SET name = COALESCE(NULLIF(name, ''), ?), phone = COALESCE(NULLIF(phone, ''), ?), birth_year = COALESCE(birth_year, ?), updated_at = ? WHERE id = ?",
    )
      .bind(name, form.get('phone', 40) || null, /^(19|20)\d{2}$/.test(birth) ? Number(birth) : null, now, user.id)
      .run();
  } else {
    user = { id: newId() };
    await c.env.DB.prepare(
      "INSERT INTO users (id, email, name, phone, birth_year, notes, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'admin', ?, ?)",
    )
      .bind(user.id, email, name, form.get('phone', 40) || null, /^(19|20)\d{2}$/.test(birth) ? Number(birth) : null, form.get('notes', 500) || null, now, now)
      .run();
    await audit(c.env.DB, admin.email, 'member.created', { email });
  }
  if (form.has('membership')) {
    const year = clampInt(form.get('year'), 2000, 2100, membershipYear(localNow(), s.seasonEnd));
    await activateMembership(c.env.DB, {
      userId: user.id,
      year,
      freeHours: clampInt(form.get('free_hours'), 0, 1000, s.freeHours),
      amount: clampInt(form.get('amount'), 0, 1_000_000, 0) * 100,
      source: 'manual',
    });
    await audit(c.env.DB, admin.email, 'membership.added', { email, year });
  }
  setFlash(c, 'ok', `${name} är sparad.`);
  return c.redirect(`/admin/medlemmar/${user.id}`, 303);
});

app.get('/medlemmar/:id', async (c) => {
  const s = c.get('settings');
  const db = c.env.DB;
  const user = await db.prepare('SELECT * FROM users WHERE id = ?').bind(c.req.param('id')).first<MemberRow & { notes: string | null; google_sub: string | null }>();
  if (!user) return c.notFound();
  const current = membershipYear(localNow(), s.seasonEnd);
  const [memberships, bookings] = await Promise.all([
    db
      .prepare(
        `SELECT m.*, p.method,
                (SELECT COUNT(*) FROM booking_slots s JOIN bookings b ON b.id = s.booking_id
                  WHERE b.user_id = m.user_id AND s.free = 1 AND s.active = 1 AND substr(s.date, 1, 4) = CAST(m.year AS TEXT)) AS used
           FROM memberships m LEFT JOIN payments p ON p.id = m.payment_id
          WHERE m.user_id = ? ORDER BY m.year DESC`,
      )
      .bind(user.id)
      .all<{ year: number; status: string; free_hours: number; amount: number; source: string; method: string | null; used: number; created_at: number }>(),
    userBookings(db, user.id, 20),
  ]);
  const hasCurrent = memberships.results.some((m) => m.year === current && m.status === 'active');
  return render(
    c,
    { title: user.name ?? user.email, active: 'admin', wide: true, scripts: ['/assets/forms.js?v=1'] },
    <AdminShell
      tab="medlemmar"
      title={user.name || user.email}
      actions={
        <a class="btn btn-small btn-ghost" href="/admin/medlemmar">
          <Icon name="back" size={15} /> Alla medlemmar
        </a>
      }
    >
      <div class="admin-grid two">
        <form method="post" action={`/admin/medlemmar/${user.id}`} class="card stack">
          <h2 class="h3">Uppgifter</h2>
          <div class="form-grid">
            <label class="field">
              <span>Namn</span>
              <input name="name" value={user.name ?? ''} maxlength={120} />
            </label>
            <label class="field">
              <span>E-post</span>
              <input type="email" name="email" value={user.email} required maxlength={254} />
            </label>
            <label class="field">
              <span>Telefon</span>
              <input name="phone" value={user.phone ?? ''} maxlength={40} />
            </label>
            <label class="field">
              <span>Födelseår</span>
              <input name="birth_year" value={user.birth_year ? String(user.birth_year) : ''} inputmode="numeric" pattern="(19|20)[0-9]{2}" maxlength={4} />
            </label>
          </div>
          <label class="field">
            <span>Anteckning</span>
            <textarea name="notes" rows={2} maxlength={500}>
              {user.notes ?? ''}
            </textarea>
          </label>
          <p class="muted small">
            Registrerad {formatTimestamp(user.created_at).slice(0, 10)} ({sourceLabel(user.source)}) · Senast inloggad{' '}
            {user.last_login_at ? formatTimestamp(user.last_login_at) : 'aldrig'}
            {user.google_sub ? ' · Google kopplat' : ''}
          </p>
          <div class="form-actions">
            <button class="btn btn-green" type="submit">
              Spara
            </button>
          </div>
        </form>

        <div class="stack-lg">
          <div class="card stack">
            <h2 class="h3">Medlemskap</h2>
            {memberships.results.length ? (
              <table class="table compact">
                <thead>
                  <tr>
                    <th>År</th>
                    <th>Status</th>
                    <th>Fria timmar</th>
                    <th>Betalt</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {memberships.results.map((m) => (
                    <tr>
                      <td>
                        <strong>{m.year}</strong>
                      </td>
                      <td>
                        {m.status === 'active' ? <span class="badge badge-ok">Aktiv</span> : <span class="badge">Borttagen</span>}
                        <div class="muted small">{sourceLabel(m.source, m.method)}</div>
                      </td>
                      <td>
                        {m.status === 'active' ? (
                          <form method="post" action={`/admin/medlemmar/${user.id}/medlemskap`} class="inline-form">
                            <input type="hidden" name="year" value={String(m.year)} />
                            <input type="hidden" name="mode" value="hours" />
                            <span class="muted small">{m.used} av</span>
                            <input type="number" name="free_hours" value={String(m.free_hours)} min={0} max={1000} class="tiny" aria-label="Fria timmar" />
                            <button class="btn btn-small btn-ghost" type="submit">
                              Spara
                            </button>
                          </form>
                        ) : (
                          '–'
                        )}
                      </td>
                      <td class="nowrap">{kr(m.amount)}</td>
                      <td class="num">
                        {m.status === 'active' && (
                          <form method="post" action={`/admin/medlemmar/${user.id}/medlemskap/${m.year}/ta-bort`} data-confirm={`Ta bort medlemskapet ${m.year}?`}>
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
            ) : (
              <p class="empty">Inga medlemskap.</p>
            )}
            <form method="post" action={`/admin/medlemmar/${user.id}/medlemskap`} class="subtle stack">
              <input type="hidden" name="mode" value="add" />
              <strong>{hasCurrent ? 'Lägg till ett annat år' : `Registrera medlemskap`}</strong>
              <div class="form-grid">
                <label class="field">
                  <span>År</span>
                  <select name="year">
                    {yearOptions(current).map((y) => (
                      <option value={String(y)} selected={y === (hasCurrent ? current + 1 : current)}>
                        {y}
                      </option>
                    ))}
                  </select>
                </label>
                <label class="field">
                  <span>Fria timmar</span>
                  <input type="number" name="free_hours" value={String(s.freeHours)} min={0} max={1000} />
                </label>
                <label class="field">
                  <span>Betalt (kr)</span>
                  <input type="number" name="amount" value={String(s.membershipFee)} min={0} />
                </label>
              </div>
              <button class="btn btn-small btn-green" type="submit">
                <Icon name="plus" size={15} /> Registrera
              </button>
            </form>
          </div>

          <div class="card">
            <h2 class="h3">Bokningar</h2>
            {bookings.length ? (
              <ul class="plain stack">
                {bookings.map((b) => (
                  <li class="row-between top">
                    <div>
                      <SlotsByDay booking={b} settings={s} />
                    </div>
                    <div class="right">
                      <a href={`/admin/bokningar/${b.id}`}>
                        <StatusBadge status={b.status} />
                      </a>
                      <div class="muted small">{kr(b.total)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p class="empty">Inga bokningar.</p>
            )}
          </div>

          <form method="post" action={`/admin/medlemmar/${user.id}/radera`} class="card danger-zone" data-confirm={`Radera ${user.email} helt? Det går inte att ångra.`}>
            <h2 class="h3">Radera person</h2>
            <p class="muted small">Tar bort personen, medlemskap och inloggningar (GDPR). Bokningshistorik och betalningar behålls anonymt för bokföringen.</p>
            <button class="btn btn-small btn-danger" type="submit">
              Radera
            </button>
          </form>
        </div>
      </div>
    </AdminShell>,
  );
});

app.post('/medlemmar/:id', async (c) => {
  const id = c.req.param('id');
  const form = await readForm(c);
  const email = normalizeEmail(form.get('email', 254));
  if (!isValidEmail(email)) {
    setFlash(c, 'error', 'Ogiltig e-postadress.');
    return c.redirect(`/admin/medlemmar/${id}`, 303);
  }
  const taken = await c.env.DB.prepare('SELECT id FROM users WHERE email = ? AND id != ?').bind(email, id).first();
  if (taken) {
    setFlash(c, 'error', 'E-postadressen används redan av en annan person.');
    return c.redirect(`/admin/medlemmar/${id}`, 303);
  }
  const birth = form.get('birth_year', 4);
  await c.env.DB.prepare('UPDATE users SET name = ?, email = ?, phone = ?, birth_year = ?, notes = ?, updated_at = ? WHERE id = ?')
    .bind(
      form.get('name', 120) || null,
      email,
      form.get('phone', 40) || null,
      /^(19|20)\d{2}$/.test(birth) ? Number(birth) : null,
      form.get('notes', 500) || null,
      Date.now(),
      id,
    )
    .run();
  await audit(c.env.DB, c.get('user')!.email, 'member.updated', { id, email });
  setFlash(c, 'ok', 'Sparat.');
  return c.redirect(`/admin/medlemmar/${id}`, 303);
});

app.post('/medlemmar/:id/medlemskap', async (c) => {
  const s = c.get('settings');
  const id = c.req.param('id');
  const form = await readForm(c);
  const year = clampInt(form.get('year'), 2000, 2100, membershipYear(localNow(), s.seasonEnd));
  const freeHours = clampInt(form.get('free_hours'), 0, 1000, s.freeHours);
  if (form.get('mode') === 'hours') {
    await c.env.DB.prepare('UPDATE memberships SET free_hours = ?, updated_at = ? WHERE user_id = ? AND year = ?').bind(freeHours, Date.now(), id, year).run();
    await audit(c.env.DB, c.get('user')!.email, 'membership.updated', { id, year, freeHours });
    setFlash(c, 'ok', `Fria timmar för ${year} är nu ${freeHours}.`);
  } else {
    const existing = await c.env.DB.prepare('SELECT status FROM memberships WHERE user_id = ? AND year = ?').bind(id, year).first<{ status: string }>();
    if (existing?.status === 'active') {
      setFlash(c, 'info', `Personen är redan medlem ${year}.`);
      return c.redirect(`/admin/medlemmar/${id}`, 303);
    }
    if (existing) {
      // Återaktivera ett borttaget medlemskap med nya värden.
      await c.env.DB.prepare("UPDATE memberships SET status = 'active', free_hours = ?, amount = ?, source = 'manual', updated_at = ? WHERE user_id = ? AND year = ?")
        .bind(freeHours, clampInt(form.get('amount'), 0, 1_000_000, 0) * 100, Date.now(), id, year)
        .run();
    } else {
      await activateMembership(c.env.DB, { userId: id, year, freeHours, amount: clampInt(form.get('amount'), 0, 1_000_000, 0) * 100, source: 'manual' });
    }
    await audit(c.env.DB, c.get('user')!.email, 'membership.added', { id, year });
    setFlash(c, 'ok', `Medlemskap ${year} registrerat.`);
  }
  return c.redirect(`/admin/medlemmar/${id}`, 303);
});

app.post('/medlemmar/:id/medlemskap/:year/ta-bort', async (c) => {
  const id = c.req.param('id');
  const year = clampInt(c.req.param('year'), 2000, 2100, 0);
  await c.env.DB.prepare("UPDATE memberships SET status = 'cancelled', updated_at = ? WHERE user_id = ? AND year = ?").bind(Date.now(), id, year).run();
  await audit(c.env.DB, c.get('user')!.email, 'membership.removed', { id, year });
  setFlash(c, 'ok', `Medlemskapet ${year} är borttaget. Betalningar återbetalas inte automatiskt.`);
  return c.redirect(`/admin/medlemmar/${id}`, 303);
});

app.post('/medlemmar/:id/radera', async (c) => {
  const id = c.req.param('id');
  const user = await c.env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(id).first<{ email: string }>();
  if (!user) return c.redirect('/admin/medlemmar', 303);
  if (user.email === c.get('user')!.email) {
    setFlash(c, 'error', 'Du kan inte radera dig själv.');
    return c.redirect(`/admin/medlemmar/${id}`, 303);
  }
  await c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id).run();
  await audit(c.env.DB, c.get('user')!.email, 'member.deleted', { id });
  setFlash(c, 'ok', 'Personen är raderad.');
  return c.redirect('/admin/medlemmar', 303);
});

// ---- Import -------------------------------------------------------------------------

const MAX_IMPORT_BYTES = 1_000_000;

function ImportStart({ year, freeHours }: { year: number; freeHours: number }) {
  return (
    <div class="admin-grid two">
      <form method="post" action="/admin/import" enctype="multipart/form-data" class="card stack">
        <h2 class="h3">1. Hämta medlemmarna</h2>
        <label class="field">
          <span>Klistra in rader direkt från Excel</span>
          <textarea name="text" rows={8} placeholder={'Förnamn\tEfternamn\tE-post\tTelefon\nAnna\tAndersson\tanna@exempel.se\t070-123 45 67'}></textarea>
        </label>
        <label class="field">
          <span>… eller välj en CSV-fil</span>
          <input type="file" name="file" accept=".csv,.txt,text/csv,text/plain" />
        </label>
        <fieldset class="subtle">
          <legend>Medlemskap</legend>
          <label class="check">
            <input type="checkbox" name="membership" checked />
            <span>Registrera alla som medlemmar för året nedan</span>
          </label>
          <div class="form-grid">
            <label class="field">
              <span>År</span>
              <select name="year">
                {yearOptions(year).map((y) => (
                  <option value={String(y)} selected={y === year}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
            <label class="field">
              <span>Fria timmar</span>
              <input type="number" name="free_hours" value={String(freeHours)} min={0} max={1000} />
            </label>
          </div>
        </fieldset>
        <button class="btn btn-green" type="submit">
          Förhandsgranska <Icon name="arrow" size={15} />
        </button>
      </form>
      <div class="card prose small-prose">
        <h2 class="h3">Så flyttar du över från CogWork</h2>
        <ol>
          <li>
            Logga in i CogWork (idrott.se) som administratör och öppna <strong>Medlemmar</strong>.
          </li>
          <li>Exportera listan till Excel/CSV, eller markera raderna i Excel och kopiera.</li>
          <li>Klistra in här eller välj filen. Kolumnerna känns igen automatiskt (namn, e-post, telefon, födelsedatum) och du kan justera dem innan något sparas.</li>
          <li>Personer som redan finns (samma e-post) uppdateras – inget dubbleras. Du kan importera samma lista flera gånger.</li>
        </ol>
        <p>
          När medlemmen loggar in första gången med samma e-post – via Google eller inloggningslänk – kopplas kontot automatiskt och medlemskapet
          syns direkt.
        </p>
        <p class="muted small">Personnummer sparas aldrig, bara födelseåret.</p>
      </div>
    </div>
  );
}

app.get('/import', (c) => {
  const s = c.get('settings');
  return render(
    c,
    { title: 'Importera medlemmar', active: 'admin', wide: true },
    <AdminShell tab="import" title="Importera medlemmar">
      <ImportStart year={membershipYear(localNow(), s.seasonEnd)} freeHours={s.freeHours} />
    </AdminShell>,
  );
});

interface ImportPlan {
  text: string;
  rows: string[][];
  mapping: FieldKey[];
  hasHeader: boolean;
  mapped: ImportRow[];
  existing: Set<string>;
}

async function planImport(db: D1Database, text: string, form: { get(k: string): string; has(k: string): boolean }): Promise<ImportPlan> {
  const rows = parseCsv(text);
  const guessed = guessMapping(rows);
  const width = Math.max(0, ...rows.slice(0, 50).map((r) => r.length));
  const mapping: FieldKey[] = form.has('map_0')
    ? Array.from({ length: width }, (_, i) => {
        const v = form.get(`map_${i}`) as FieldKey;
        return v in FIELD_LABELS ? v : 'ignore';
      })
    : guessed.mapping;
  const hasHeader = form.has('map_0') ? form.has('has_header') : guessed.hasHeader;
  const mapped = mapRows(rows, mapping, hasHeader);
  const { results } = await db.prepare('SELECT email FROM users').all<{ email: string }>();
  return { text, rows, mapping, hasHeader, mapped, existing: new Set(results.map((r) => r.email)) };
}

app.post('/import', async (c) => {
  const s = c.get('settings');
  const form = await readForm(c);
  let text = form.raw.get('text');
  const file = form.raw.get('file');
  if (file && typeof file !== 'string' && file.size > 0) {
    if (file.size > MAX_IMPORT_BYTES) {
      setFlash(c, 'error', 'Filen är för stor (max 1 MB).');
      return c.redirect('/admin/import', 303);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Excel sparar ibland CSV som Windows-1252 i stället för UTF-8.
    const utf8 = new TextDecoder('utf-8').decode(bytes);
    text = utf8.includes('�') ? new TextDecoder('windows-1252').decode(bytes) : utf8;
  }
  if (typeof text !== 'string' || !text.trim()) {
    setFlash(c, 'error', 'Klistra in rader eller välj en fil.');
    return c.redirect('/admin/import', 303);
  }
  text = text.slice(0, MAX_IMPORT_BYTES);
  const plan = await planImport(c.env.DB, text, form);
  const valid = plan.mapped.filter((r) => !r.problem);
  const updates = valid.filter((r) => plan.existing.has(r.email!)).length;
  const year = clampInt(form.get('year'), 2000, 2100, membershipYear(localNow(), s.seasonEnd));
  const freeHours = clampInt(form.get('free_hours'), 0, 1000, s.freeHours);
  const membership = form.has('membership');
  const width = plan.mapping.length;
  const header = plan.hasHeader ? plan.rows[0] : [];

  return render(
    c,
    { title: 'Förhandsgranska import', active: 'admin', wide: true },
    <AdminShell tab="import" title="Förhandsgranska import">
      <form method="post" action="/admin/import" class="stack-lg">
        <textarea name="text" hidden>
          {plan.text}
        </textarea>
        {membership && <input type="hidden" name="membership" value="on" />}
        <input type="hidden" name="year" value={String(year)} />
        <input type="hidden" name="free_hours" value={String(freeHours)} />

        <div class="card stack">
          <h2 class="h3">2. Kontrollera kolumnerna</h2>
          <div class="mapping">
            {Array.from({ length: width }, (_, i) => (
              <label class="field">
                <span>{header[i] || `Kolumn ${i + 1}`}</span>
                <select name={`map_${i}`}>
                  {(Object.keys(FIELD_LABELS) as FieldKey[]).map((k) => (
                    <option value={k} selected={plan.mapping[i] === k}>
                      {FIELD_LABELS[k]}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <label class="check">
            <input type="checkbox" name="has_header" checked={plan.hasHeader} />
            <span>Första raden är rubriker</span>
          </label>
          <div>
            <button class="btn btn-small btn-outline" type="submit">
              Uppdatera förhandsvisningen
            </button>
          </div>
        </div>

        <div class="card">
          <div class="row-between">
            <h2 class="h3">3. Granska</h2>
            <p class="muted small">
              {valid.length - updates} nya · {updates} uppdateras · {plan.mapped.length - valid.length} hoppas över
              {membership ? ` · alla blir medlemmar ${year} med ${freeHours} fria timmar` : ''}
            </p>
          </div>
          <div class="table-wrap">
            <table class="table compact">
              <thead>
                <tr>
                  <th>Rad</th>
                  <th>Namn</th>
                  <th>E-post</th>
                  <th>Telefon</th>
                  <th>Född</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {plan.mapped.slice(0, 300).map((r) => (
                  <tr class={r.problem ? 'row-muted' : ''}>
                    <td class="muted small">{r.line}</td>
                    <td>{r.name ?? ''}</td>
                    <td class="small">{r.email ?? ''}</td>
                    <td class="small nowrap">{r.phone ?? ''}</td>
                    <td class="small">{r.birthYear ?? ''}</td>
                    <td>
                      {r.problem ? (
                        <span class="badge badge-bad">{r.problem}</span>
                      ) : plan.existing.has(r.email!) ? (
                        <span class="badge badge-info">Finns – uppdateras</span>
                      ) : (
                        <span class="badge badge-ok">Ny</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {plan.mapped.length > 300 && <p class="muted small">Visar de första 300 av {plan.mapped.length} raderna.</p>}
        </div>

        <div class="form-actions">
          <button class="btn btn-green btn-lg" type="submit" formaction="/admin/import/spara" disabled={valid.length === 0}>
            <Icon name="check" /> Importera {valid.length} personer
          </button>
          <a class="btn btn-ghost" href="/admin/import">
            Börja om
          </a>
        </div>
      </form>
    </AdminShell>,
  );
});

app.post('/import/spara', async (c) => {
  const s = c.get('settings');
  const admin = c.get('user')!;
  const db = c.env.DB;
  const form = await readForm(c);
  const text = form.raw.get('text');
  if (typeof text !== 'string' || !text.trim()) return c.redirect('/admin/import', 303);
  const plan = await planImport(db, text.slice(0, MAX_IMPORT_BYTES), form);
  const valid = plan.mapped.filter((r) => !r.problem);
  const membership = form.has('membership');
  const year = clampInt(form.get('year'), 2000, 2100, membershipYear(localNow(), s.seasonEnd));
  const freeHours = clampInt(form.get('free_hours'), 0, 1000, s.freeHours);
  const now = Date.now();

  const statements: D1PreparedStatement[] = [];
  for (const r of valid) {
    const id = newId();
    // Ny person skapas; finns e-posten redan fylls bara tomma fält i.
    statements.push(
      db
        .prepare(
          `INSERT INTO users (id, email, name, phone, birth_year, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'import', ?, ?)
           ON CONFLICT(email) DO UPDATE SET
             name = COALESCE(NULLIF(users.name, ''), excluded.name),
             phone = COALESCE(NULLIF(users.phone, ''), excluded.phone),
             birth_year = COALESCE(users.birth_year, excluded.birth_year),
             updated_at = excluded.updated_at`,
        )
        .bind(id, r.email, r.name, r.phone, r.birthYear, now, now),
    );
    if (membership) {
      statements.push(
        db
          .prepare(
            `INSERT INTO memberships (id, user_id, year, status, free_hours, amount, source, created_at, updated_at)
             SELECT ?, id, ?, 'active', ?, 0, 'import', ?, ? FROM users WHERE email = ?
             ON CONFLICT(user_id, year) DO UPDATE SET status = 'active', updated_at = excluded.updated_at`,
          )
          .bind(newId(), year, freeHours, now, now, r.email),
      );
    }
  }
  for (let i = 0; i < statements.length; i += 100) await db.batch(statements.slice(i, i + 100));

  const created = valid.filter((r) => !plan.existing.has(r.email!)).length;
  await audit(db, admin.email, 'members.imported', { created, updated: valid.length - created, membership: membership ? year : null });
  setFlash(
    c,
    'ok',
    `Import klar: ${created} nya och ${valid.length - created} uppdaterade${membership ? `, alla medlemmar ${year}` : ''}.`,
  );
  return c.redirect(`/admin/medlemmar?year=${year}`, 303);
});

export default app;
