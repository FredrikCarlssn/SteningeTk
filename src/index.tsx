import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import type { AppEnv, Env } from './env';
import { cleanupAuth, loadSessionUser, rolesFor } from './lib/auth';
import { releaseExpiredHolds } from './lib/bookings';
import { isDevHost, takeFlash } from './lib/http';
import { loadSettings } from './lib/settings';
import accountRoutes from './routes/account';
import adminRoutes from './routes/admin';
import apiRoutes from './routes/api';
import authRoutes from './routes/auth';
import paymentRoutes from './routes/payments';
import publicRoutes from './routes/public';
import { render } from './views/layout';

const app = new Hono<AppEnv>();

// Statiska filer serveras normalt av Cloudflare innan Workern körs. Anrop som kommer via
// Pages-porten (service binding, new.sgtk.se) kan hamna här, så hämta dem från assets-bindningen.
app.get('/assets/*', (c) => c.env.ASSETS.fetch(c.req.raw));

// Säkerhetshuvuden på alla svar.
app.use('*', async (c, next) => {
  await next();
  const h = c.res.headers;
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  h.set('X-Frame-Options', 'DENY');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if ((h.get('Content-Type') ?? '').includes('text/html')) {
    h.set(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "img-src 'self' data:",
        "style-src 'self' 'unsafe-inline'",
        "script-src 'self'",
        "connect-src 'self'",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        // Formulär som omdirigerar till Stripe Checkout eller Google måste tillåtas här.
        "form-action 'self' https://checkout.stripe.com https://accounts.google.com",
      ].join('; '),
    );
  }
});

// CSRF-skydd för formulär (Stripe-webhooken undantas, den verifieras med signatur).
const csrfProtection = csrf();
app.use('*', (c, next) => (c.req.path === '/stripe/webhook' ? next() : csrfProtection(c, next)));

// Inställningar, inloggad användare och roller finns på varje request.
app.use('*', async (c, next) => {
  c.set('devMode', c.env.DEV_MODE === 'true' && isDevHost(c.req.url));
  c.set('settings', await loadSettings(c.env.DB));
  const user = await loadSessionUser(c);
  c.set('user', user);
  const roles = user ? await rolesFor(c.env, user.email) : { isAdmin: false, isSuperAdmin: false };
  c.set('isAdmin', roles.isAdmin);
  c.set('isSuperAdmin', roles.isSuperAdmin);
  c.set('flash', c.req.method === 'GET' && !c.req.path.startsWith('/api/') ? takeFlash(c) : null);
  await next();
});

app.route('/', publicRoutes);
app.route('/', authRoutes);
app.route('/', accountRoutes);
app.route('/', paymentRoutes);
app.route('/api', apiRoutes);
app.route('/admin', adminRoutes);

app.notFound((c) =>
  render(
    c,
    { title: 'Sidan finns inte', status: 404 },
    <section class="container narrow center-page">
      <p class="eyebrow">404</p>
      <h1>Bollen hamnade utanför</h1>
      <p class="lead">Sidan du letar efter finns inte.</p>
      <p>
        <a class="btn btn-green" href="/">
          Till startsidan
        </a>
      </p>
    </section>,
  ),
);

app.onError((err, c) => {
  console.error('Oväntat fel', err);
  if (c.req.path.startsWith('/api/')) return c.json({ error: 'Något gick fel. Försök igen.' }, 500);
  return c.html(
    '<!doctype html><html lang="sv"><meta charset="utf-8"><title>Något gick fel</title><link rel="stylesheet" href="/assets/app.css"><body><main class="container narrow center-page"><h1>Något gick fel</h1><p>Försök igen om en stund. Hör av dig till sgtennisklubb@gmail.com om felet består.</p><p><a class="btn btn-green" href="/">Till startsidan</a></p></main></body></html>',
    500,
  );
});

export default {
  fetch: app.fetch,
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(Promise.all([releaseExpiredHolds(env.DB), cleanupAuth(env.DB)]));
  },
} satisfies ExportedHandler<Env>;
