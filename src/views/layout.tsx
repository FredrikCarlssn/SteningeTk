import type { Context } from 'hono';
import { raw } from 'hono/html';
import type { Child } from 'hono/jsx';
import type { AppEnv, Flash } from '../env';
import { Icon } from './ui';

export interface PageOptions {
  title: string;
  active?: 'hem' | 'boka' | 'medlem' | 'konto' | 'admin' | 'logga-in';
  description?: string;
  scripts?: string[];
  wide?: boolean;
  status?: 200 | 400 | 403 | 404 | 409 | 500 | 503;
  bodyClass?: string;
}

export function render(c: Context<AppEnv>, opts: PageOptions, body: Child) {
  const user = c.get('user');
  const settings = c.get('settings');
  const flash = c.get('flash');
  const isAdmin = c.get('isAdmin');
  const devMode = c.get('devMode');
  const title = opts.title === 'Stensjö-Glassvik TK' ? opts.title : `${opts.title} – Stensjö-Glassvik TK`;
  const nav = (key: NonNullable<PageOptions['active']>, href: string, label: string) => (
    <a href={href} class={opts.active === key ? 'active' : undefined} aria-current={opts.active === key ? 'page' : undefined}>
      {label}
    </a>
  );
  return c.html(
    <>
      {raw('<!DOCTYPE html>')}
      <html lang="sv">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{title}</title>
          <meta
            name="description"
            content={opts.description ?? 'Boka tennisbana hos Stensjö-Glassvik Tennisklubb längs kustvägen mellan Steninge och Ugglarp. Betala med Swish eller kort.'}
          />
          <meta name="theme-color" content="#4c673f" />
          <meta property="og:title" content={title} />
          <meta property="og:image" content="/assets/hero.jpeg" />
          <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml" />
          <link rel="stylesheet" href="/assets/app.css?v=1" />
          {(opts.scripts ?? []).map((src) => (
            <script src={src} defer></script>
          ))}
        </head>
        <body class={opts.bodyClass}>
          <a class="skip" href="#main">Hoppa till innehållet</a>
          {devMode && <div class="devbar">Testläge · betalningar simuleras och mejl skrivs till terminalen</div>}
          {settings.notice && (
            <div class="notice">
              <div class="container">{settings.notice}</div>
            </div>
          )}
          <header class="site-header">
            <div class="container header-inner">
              <a href="/" class="brand" aria-label="Stensjö-Glassvik TK – startsida">
                <img src="/assets/logo.png" alt="SGTK" width="96" height="32" />
                <span class="brand-name">
                  Stensjö-Glassvik
                  <br />
                  Tennisklubb
                </span>
              </a>
              <nav class="main-nav" aria-label="Huvudmeny">
                {nav('boka', '/boka', 'Boka bana')}
                {nav('medlem', '/bli-medlem', 'Bli medlem')}
                {isAdmin && nav('admin', '/admin', 'Admin')}
                {user ? (
                  <a href="/konto" class={`nav-account ${opts.active === 'konto' ? 'active' : ''}`}>
                    <Icon name="user" /> Mina sidor
                  </a>
                ) : (
                  <a href="/logga-in" class={`nav-account ${opts.active === 'logga-in' ? 'active' : ''}`}>
                    <Icon name="user" /> Logga in
                  </a>
                )}
              </nav>
            </div>
          </header>
          <main id="main" class={opts.wide ? 'main wide' : 'main'}>
            {flash && <FlashMessage flash={flash} />}
            {body}
          </main>
          <footer class="site-footer">
            <div class="container footer-grid">
              <div>
                <img src="/assets/logo.png" alt="SGTK" width="84" height="28" class="footer-logo" />
                <p>
                  Stensjö-Glassvik Tennisklubb
                  <br />
                  Kustvägen, 311 69 Ugglarp
                </p>
              </div>
              <div>
                <h4>Kontakt</h4>
                <p>
                  <a href={`mailto:${settings.clubEmail}`}>{settings.clubEmail}</a>
                  <br />
                  Org.nr 802524-6987
                </p>
              </div>
              <div>
                <h4>Klubben</h4>
                <p>
                  <a href="/boka">Boka bana</a>
                  <br />
                  <a href="/bli-medlem">Bli medlem</a>
                  <br />
                  <a href="/villkor">Villkor &amp; integritet</a>
                </p>
              </div>
            </div>
          </footer>
        </body>
      </html>
    </>,
    opts.status ?? 200,
  );
}

function FlashMessage({ flash }: { flash: Flash }) {
  return (
    <div class="container">
      <div class={`alert alert-${flash.type}`} role={flash.type === 'error' ? 'alert' : 'status'}>
        <Icon name={flash.type === 'error' ? 'alert' : flash.type === 'info' ? 'info' : 'check'} />
        <span>{flash.text}</span>
      </div>
    </div>
  );
}
