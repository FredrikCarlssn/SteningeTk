import { Google, OAuth2RequestError, decodeIdToken, generateCodeVerifier, generateState } from 'arctic';
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv } from '../env';
import { consumeLoginToken, cookieOptions, createLoginToken, createSession, destroySession, findOrCreateUser } from '../lib/auth';
import { sendEmail } from '../lib/email';
import { origin, readForm, setFlash } from '../lib/http';
import { magicLinkEmail } from '../lib/messages';
import { isValidEmail, normalizeEmail, safeNext } from '../lib/util';
import { render } from '../views/layout';
import { GoogleMark, Icon } from '../views/ui';

const app = new Hono<AppEnv>();

function google(c: { env: AppEnv['Bindings'] }, base: string): Google | null {
  if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) return null;
  return new Google(c.env.GOOGLE_CLIENT_ID, c.env.GOOGLE_CLIENT_SECRET, `${base}/auth/google/callback`);
}

app.get('/logga-in', (c) => {
  const next = safeNext(c.req.query('next'), '/konto');
  if (c.get('user')) return c.redirect(next);
  const googleEnabled = !!c.env.GOOGLE_CLIENT_ID && !!c.env.GOOGLE_CLIENT_SECRET;
  const reason = next.startsWith('/boka') ? 'för att boka' : next.startsWith('/bli-medlem') ? 'för att bli medlem' : null;
  return render(
    c,
    { title: 'Logga in', active: 'logga-in' },
    <section class="container auth-page">
      <div class="auth-card card">
        <div class="auth-ball" aria-hidden="true"></div>
        <h1>Logga in{reason ? ` ${reason}` : ''}</h1>
        <p class="muted">
          Första gången du loggar in skapas ditt konto automatiskt. Är du redan medlem använder du samma e-post som i medlemsregistret.
        </p>
        {googleEnabled ? (
          <a class="btn btn-google btn-block" href={`/auth/google?next=${encodeURIComponent(next)}`}>
            <GoogleMark /> Fortsätt med Google
          </a>
        ) : (
          <p class="hint">Google-inloggning aktiveras när GOOGLE_CLIENT_ID och GOOGLE_CLIENT_SECRET är inställda.</p>
        )}
        <div class="divider">
          <span>eller med e-post</span>
        </div>
        <form method="post" action="/auth/email" class="stack">
          <input type="hidden" name="next" value={next} />
          <label class="field">
            <span>E-postadress</span>
            <input type="email" name="email" required autocomplete="email" placeholder="namn@exempel.se" />
          </label>
          <button class="btn btn-green btn-block" type="submit">
            <Icon name="mail" /> Skicka inloggningslänk
          </button>
        </form>
        <p class="fineprint">
          Vi använder bara en nödvändig cookie för inloggningen. Läs mer under <a href="/villkor">villkor &amp; integritet</a>.
        </p>
      </div>
    </section>,
  );
});

app.post('/auth/email', async (c) => {
  const form = await readForm(c);
  const email = normalizeEmail(form.get('email', 254));
  const next = safeNext(form.get('next'), '/konto');
  if (!isValidEmail(email)) {
    setFlash(c, 'error', 'Ange en giltig e-postadress.');
    return c.redirect(`/logga-in?next=${encodeURIComponent(next)}`, 303);
  }
  const result = await createLoginToken(c.env.DB, email, next);
  if ('error' in result) {
    setFlash(c, 'error', result.error);
    return c.redirect(`/logga-in?next=${encodeURIComponent(next)}`, 303);
  }
  const link = `${origin(c)}/auth/email/verify?token=${result.token}`;
  const sent = await sendEmail(c.env, { ...magicLinkEmail(link), to: email });
  const showLink = c.get('devMode') && !sent;
  return render(
    c,
    { title: 'Kolla din e-post' },
    <section class="container auth-page">
      <div class="auth-card card center">
        <div class="big-icon">
          <Icon name="mail" size={34} />
        </div>
        <h1>Kolla din e-post</h1>
        <p class="muted">
          Vi har skickat en inloggningslänk till <strong>{email}</strong>. Länken gäller i 20 minuter. Hittar du inte mejlet? Titta i skräpposten.
        </p>
        {showLink && (
          <div class="alert alert-info">
            <span>
              Testläge: <a href={link}>öppna inloggningslänken</a>
            </span>
          </div>
        )}
        <p>
          <a href={`/logga-in?next=${encodeURIComponent(next)}`}>Använd en annan adress</a>
        </p>
      </div>
    </section>,
  );
});

// GET visar bara en knapp: mejlskannrar som "förhandsöppnar" länkar ska inte förbruka den.
app.get('/auth/email/verify', (c) => {
  const token = c.req.query('token') ?? '';
  return render(
    c,
    { title: 'Logga in' },
    <section class="container auth-page">
      <form class="auth-card card center" method="post" action="/auth/email/verify">
        <div class="auth-ball" aria-hidden="true"></div>
        <h1>Välkommen!</h1>
        <p class="muted">Klicka för att slutföra inloggningen.</p>
        <input type="hidden" name="token" value={token} />
        <button class="btn btn-ball btn-lg btn-block" type="submit">
          Logga in <Icon name="arrow" />
        </button>
      </form>
    </section>,
  );
});

app.post('/auth/email/verify', async (c) => {
  const form = await readForm(c);
  const row = await consumeLoginToken(c.env.DB, form.get('token', 200));
  if (!row) {
    setFlash(c, 'error', 'Länken är ogiltig eller har gått ut. Begär en ny.');
    return c.redirect('/logga-in', 303);
  }
  const user = await findOrCreateUser(c.env.DB, row.email);
  await createSession(c, user.id);
  return c.redirect(afterLogin(user, safeNext(row.next, '/konto')), 303);
});

/** Nya konton utan namn får fylla i det först. */
function afterLogin(user: { name: string | null }, next: string): string {
  return user.name ? next : `/konto/valkommen?next=${encodeURIComponent(next)}`;
}

app.get('/auth/google', (c) => {
  const client = google(c, origin(c));
  if (!client) return c.redirect('/logga-in');
  const state = generateState();
  const verifier = generateCodeVerifier();
  const url = client.createAuthorizationURL(state, verifier, ['openid', 'email', 'profile']);
  url.searchParams.set('prompt', 'select_account');
  const opts = cookieOptions(c, 600);
  setCookie(c, 'g_state', state, opts);
  setCookie(c, 'g_verifier', verifier, opts);
  setCookie(c, 'g_next', safeNext(c.req.query('next'), '/konto'), opts);
  return c.redirect(url.toString());
});

app.get('/auth/google/callback', async (c) => {
  const client = google(c, origin(c));
  const state = c.req.query('state');
  const code = c.req.query('code');
  const storedState = getCookie(c, 'g_state');
  const verifier = getCookie(c, 'g_verifier');
  const next = safeNext(getCookie(c, 'g_next'), '/konto');
  for (const name of ['g_state', 'g_verifier', 'g_next']) deleteCookie(c, name, { path: '/' });

  if (!client || !code || !state || !storedState || !verifier || state !== storedState) {
    setFlash(c, 'error', 'Inloggningen avbröts. Försök igen.');
    return c.redirect('/logga-in');
  }
  try {
    const tokens = await client.validateAuthorizationCode(code, verifier);
    const claims = decodeIdToken(tokens.idToken()) as { sub?: string; email?: string; email_verified?: boolean; name?: string };
    if (!claims.sub || !claims.email || claims.email_verified !== true) {
      setFlash(c, 'error', 'Google-kontot saknar en verifierad e-postadress.');
      return c.redirect('/logga-in');
    }
    const user = await findOrCreateUser(c.env.DB, claims.email, { name: claims.name ?? null, googleSub: claims.sub });
    await createSession(c, user.id);
    return c.redirect(afterLogin(user, next));
  } catch (err) {
    console.error('Google-inloggning misslyckades', err instanceof OAuth2RequestError ? err.code : err);
    setFlash(c, 'error', 'Det gick inte att logga in med Google. Försök igen.');
    return c.redirect('/logga-in');
  }
});

app.post('/logga-ut', async (c) => {
  await destroySession(c);
  setFlash(c, 'ok', 'Du är utloggad.');
  return c.redirect('/', 303);
});

export default app;
