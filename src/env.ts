import type { Settings } from './lib/settings';

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  EMAIL_FROM?: string;
  SITE_URL?: string;
  SUPERADMIN_EMAILS?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  RESEND_API_KEY?: string;
  DEV_MODE?: string;
}

export interface User {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  birth_year: number | null;
}

export interface Flash {
  type: 'ok' | 'error' | 'info';
  text: string;
}

export type AppEnv = {
  Bindings: Env;
  Variables: {
    user: User | null;
    isAdmin: boolean;
    isSuperAdmin: boolean;
    settings: Settings;
    devMode: boolean;
    flash: Flash | null;
  };
};
