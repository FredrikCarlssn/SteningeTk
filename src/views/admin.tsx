import type { Child } from 'hono/jsx';
import { Icon } from './ui';

export type AdminTab = 'oversikt' | 'bokningar' | 'medlemmar' | 'import' | 'installningar' | 'admins' | 'logg';

const TABS: { key: AdminTab; href: string; label: string; icon: string }[] = [
  { key: 'oversikt', href: '/admin', label: 'Översikt', icon: 'home' },
  { key: 'bokningar', href: '/admin/bokningar', label: 'Bokningar', icon: 'calendar' },
  { key: 'medlemmar', href: '/admin/medlemmar', label: 'Medlemmar', icon: 'users' },
  { key: 'import', href: '/admin/import', label: 'Import', icon: 'upload' },
  { key: 'installningar', href: '/admin/installningar', label: 'Inställningar', icon: 'sliders' },
  { key: 'admins', href: '/admin/admins', label: 'Admins', icon: 'shield' },
  { key: 'logg', href: '/admin/logg', label: 'Logg', icon: 'list' },
];

export function AdminShell({ tab, title, actions, children }: { tab: AdminTab; title: string; actions?: Child; children?: Child }) {
  return (
    <section class="admin">
      <div class="container">
        <nav class="admin-tabs" aria-label="Admin">
          {TABS.map((t) => (
            <a href={t.href} class={t.key === tab ? 'active' : undefined} aria-current={t.key === tab ? 'page' : undefined}>
              <Icon name={t.icon} size={16} /> {t.label}
            </a>
          ))}
        </nav>
        <div class="admin-head">
          <h1>{title}</h1>
          {actions && <div class="admin-actions">{actions}</div>}
        </div>
        {children}
      </div>
    </section>
  );
}

export function Stat({ label, value, sub }: { label: string; value: Child; sub?: Child }) {
  return (
    <div class="stat card">
      <span class="stat-label">{label}</span>
      <strong class="stat-value">{value}</strong>
      {sub && <span class="stat-sub">{sub}</span>}
    </div>
  );
}

export function sourceLabel(source: string | null | undefined, method?: string | null): string {
  if (method === 'swish') return 'Swish';
  if (method === 'card') return 'Kort';
  switch (source) {
    case 'stripe':
      return 'Stripe';
    case 'mock':
      return 'Test';
    case 'import':
      return 'Importerad';
    case 'manual':
      return 'Manuell';
    default:
      return source ?? '–';
  }
}

export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, [string, string]> = {
    confirmed: ['Bekräftad', 'badge-ok'],
    pending: ['Väntar på betalning', 'badge-warn'],
    cancelled: ['Avbokad', ''],
    expired: ['Ej betald', ''],
    paid: ['Betald', 'badge-ok'],
    refunded: ['Återbetald', 'badge-info'],
    failed: ['Misslyckad', 'badge-bad'],
  };
  const [label, cls] = map[status] ?? [status, ''];
  return <span class={`badge ${cls}`}>{label}</span>;
}
