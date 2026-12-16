import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv, Env, User } from '../env';
import { newId, normalizeEmail, randomToken, sha256Hex } from './util';

const SESSION_COOKIE = 'sgtk_session';
const SESSION_DAYS = 30;
const DAY = 86_400_000;

function isHttps(c: Context<AppEnv>): boolean {
  return new URL(c.req.url).protocol === 'https:';
}

export function cookieOptions(c: Context<AppEnv>, maxAgeSeconds: number) {
  return { httpOnly: true, secure: isHttps(c), sameSite: 'Lax' as const, path: '/', maxAge: maxAgeSeconds };
}

export async function createSession(c: Context<AppEnv>, userId: string): Promise<void> {
  const token = randomToken(32);
  const id = await sha256Hex(token);
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').bind(id, userId, now + SESSION_DAYS * DAY, now),
    c.env.DB.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(now, userId),
  ]);
  setCookie(c, SESSION_COOKIE, token, cookieOptions(c, SESSION_DAYS * 86400));
}

export async function loadSessionUser(c: Context<AppEnv>): Promise<User | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token || token.length > 100) return null;
  const id = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.phone, u.birth_year, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ?`,
  )
    .bind(id)
    .first<User & { expires_at: number }>();
  const now = Date.now();
  if (!row || row.expires_at < now) {
    if (row) await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(id).run();
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return null;
  }
  // Förläng aktiva sessioner.
  if (row.expires_at - now < (SESSION_DAYS / 2) * DAY) {
    await c.env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').bind(now + SESSION_DAYS * DAY, id).run();
    setCookie(c, SESSION_COOKIE, token, cookieOptions(c, SESSION_DAYS * 86400));
  }
  const { expires_at: _ignored, ...user } = row;
  return user;
}

export async function destroySession(c: Context<AppEnv>): Promise<void> {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sha256Hex(token)).run();
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
}

export function superAdminEmails(env: Env): Set<string> {
  return new Set(
    (env.SUPERADMIN_EMAILS ?? '')
      .split(',')
      .map((e) => normalizeEmail(e))
      .filter(Boolean),
  );
}

export async function rolesFor(env: Env, email: string): Promise<{ isAdmin: boolean; isSuperAdmin: boolean }> {
  const normalized = normalizeEmail(email);
  if (superAdminEmails(env).has(normalized)) return { isAdmin: true, isSuperAdmin: true };
  const row = await env.DB.prepare('SELECT 1 AS ok FROM admins WHERE email = ?').bind(normalized).first();
  return { isAdmin: !!row, isSuperAdmin: false };
}

/** Hittar eller skapar användaren. Importerade medlemmar kopplas ihop via e-post vid första inloggningen. */
export async function findOrCreateUser(
  db: D1Database,
  emailInput: string,
  profile: { name?: string | null; googleSub?: string | null } = {},
): Promise<User> {
  const email = normalizeEmail(emailInput);
  const now = Date.now();
  if (profile.googleSub) {
    const bySub = await db.prepare('SELECT id, email, name, phone, birth_year FROM users WHERE google_sub = ?').bind(profile.googleSub).first<User>();
    if (bySub) {
      if (bySub.email !== email) {
        // Google-kontots adress har ändrats; byt bara om den nya adressen inte redan används.
        const taken = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
        if (!taken) {
          await db.prepare('UPDATE users SET email = ?, updated_at = ? WHERE id = ?').bind(email, now, bySub.id).run();
          bySub.email = email;
        }
      }
      return bySub;
    }
  }
  const existing = await db.prepare('SELECT id, email, name, phone, birth_year FROM users WHERE email = ?').bind(email).first<User>();
  if (existing) {
    await db
      .prepare('UPDATE users SET google_sub = COALESCE(google_sub, ?), name = COALESCE(NULLIF(name, \'\'), ?), updated_at = ? WHERE id = ?')
      .bind(profile.googleSub ?? null, profile.name ?? null, now, existing.id)
      .run();
    return { ...existing, name: existing.name || profile.name || null };
  }
  const user: User = { id: newId(), email, name: profile.name ?? null, phone: null, birth_year: null };
  await db
    .prepare('INSERT INTO users (id, email, name, google_sub, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(user.id, email, user.name, profile.googleSub ?? null, 'signup', now, now)
    .run();
  return user;
}

// ---- Inloggningslänk via e-post -------------------------------------------------

const LINK_MINUTES = 20;

export async function createLoginToken(db: D1Database, email: string, next: string): Promise<{ token: string } | { error: string }> {
  const now = Date.now();
  const recent = await db
    .prepare('SELECT COUNT(*) AS n FROM login_tokens WHERE email = ? AND created_at > ?')
    .bind(email, now - 15 * 60_000)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= 3) return { error: 'Vi har redan skickat flera länkar. Vänta en stund och försök igen.' };
  const token = randomToken(32);
  await db
    .prepare('INSERT INTO login_tokens (id, email, next, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256Hex(token), email, next, now + LINK_MINUTES * 60_000, now)
    .run();
  return { token };
}

export async function consumeLoginToken(db: D1Database, token: string): Promise<{ email: string; next: string | null } | null> {
  if (!token || token.length > 100) return null;
  const id = await sha256Hex(token);
  const now = Date.now();
  // Atomiskt: endast en förbrukning lyckas.
  const row = await db
    .prepare('UPDATE login_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ? RETURNING email, next')
    .bind(now, id, now)
    .first<{ email: string; next: string | null }>();
  return row ?? null;
}

export async function cleanupAuth(db: D1Database): Promise<void> {
  const now = Date.now();
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    db.prepare('DELETE FROM login_tokens WHERE expires_at < ?').bind(now - DAY),
  ]);
}
