import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { AppEnv, Flash } from '../env';

const FLASH_COOKIE = 'sgtk_flash';

export function setFlash(c: Context<AppEnv>, type: Flash['type'], text: string): void {
  setCookie(c, FLASH_COOKIE, JSON.stringify({ type, text }), {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Lax',
    path: '/',
    maxAge: 60,
  });
}

export function takeFlash(c: Context<AppEnv>): Flash | null {
  const raw = getCookie(c, FLASH_COOKIE);
  if (!raw) return null;
  deleteCookie(c, FLASH_COOKIE, { path: '/' });
  try {
    const parsed = JSON.parse(raw) as Flash;
    if (['ok', 'error', 'info'].includes(parsed.type) && typeof parsed.text === 'string') return parsed;
  } catch {
    // ignorera trasig cookie
  }
  return null;
}

export interface Form {
  get(key: string, max?: number): string;
  all(key: string): string[];
  has(key: string): boolean;
  raw: FormData;
}

export async function readForm(c: Context<AppEnv>): Promise<Form> {
  let data: FormData;
  try {
    data = await c.req.formData();
  } catch {
    data = new FormData();
  }
  return {
    raw: data,
    get: (key, max = 500) => {
      const v = data.get(key);
      return typeof v === 'string' ? v.trim().slice(0, max) : '';
    },
    all: (key) => data.getAll(key).filter((v): v is string => typeof v === 'string'),
    has: (key) => data.has(key),
  };
}

export function origin(c: Context<AppEnv>): string {
  return new URL(c.req.url).origin;
}

export function isDevHost(url: string): boolean {
  const host = new URL(url).hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('user')) {
    const url = new URL(c.req.url);
    return c.redirect(`/logga-in?next=${encodeURIComponent(url.pathname + url.search)}`);
  }
  await next();
};
