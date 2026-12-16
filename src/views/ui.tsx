import { raw } from 'hono/html';
import type { Child } from 'hono/jsx';

const ICONS: Record<string, string> = {
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6.5 8-6.5s8 2.5 8 6.5"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 3-5.8 6.5-5.8s6.5 2.2 6.5 5.8"/><path d="M15.5 4.6a3.5 3.5 0 0 1 0 6.8M18 14.6c2 .8 3.5 2.6 3.5 5.4"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.01"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
  card: '<rect x="2.5" y="5.5" width="19" height="13" rx="2.5"/><path d="M2.5 10h19M6 15h4"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18h2"/>',
  pin: '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  bike: '<circle cx="5.5" cy="16.5" r="3.5"/><circle cx="18.5" cy="16.5" r="3.5"/><path d="M5.5 16.5L9 9h6l3.5 7.5M9 9l3.5 7.5h-7M13 5.5h3l-1 3.5"/>',
  parking: '<rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="M10 16.5v-9h3a2.6 2.6 0 0 1 0 5.2h-3"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3.8 6.8l8.2 6.4 8.2-6.4"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  ball: '<circle cx="12" cy="12" r="9"/><path d="M5.7 5.6c3.6 3.6 3.6 9.2 0 12.8M18.3 5.6c-3.6 3.6-3.6 9.2 0 12.8"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  download: '<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 20V9M7 13.5l5-5 5 5M5 4h14"/>',
  sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  shield: '<path d="M12 3l7.5 3v5.6c0 4.7-3.2 8-7.5 9.4-4.3-1.4-7.5-4.7-7.5-9.4V6z"/><path d="M9 12l2.2 2.2L15.5 10"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  block: '<circle cx="12" cy="12" r="9"/><path d="M5.7 5.7l12.6 12.6"/>',
  home: '<path d="M4 10.5L12 4l8 6.5V20h-5.5v-6h-5v6H4z"/>',
};

export function Icon({ name, size = 18, class: cls }: { name: string; size?: number; class?: string }) {
  return (
    <svg
      class={`icon ${cls ?? ''}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {raw(ICONS[name] ?? ICONS.ball)}
    </svg>
  );
}

export function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

/** Två tennisbanor ovanifrån, i klubbens färger. */
export function CourtArt({ class: cls }: { class?: string }) {
  const court = (x: number, label: string) => (
    <g>
      <rect x={x} y="20" width="110" height="238" fill="#628553" />
      <g stroke="#fff" stroke-width="1.6" fill="none" opacity="0.95">
        <rect x={x} y="20" width="110" height="238" />
        <path d={`M${x + 13.7} 20V258M${x + 96.3} 20V258M${x + 13.7} 75H${x + 96.3}M${x + 13.7} 203H${x + 96.3}M${x + 55} 75V203M${x + 55} 20v5M${x + 55} 258v-5`} />
      </g>
      <path d={`M${x - 6} 139H${x + 116}`} stroke="#1b2416" stroke-width="2.4" />
      <circle cx={x - 6} cy="139" r="2.6" fill="#1b2416" />
      <circle cx={x + 116} cy="139" r="2.6" fill="#1b2416" />
      <text x={x + 55} y="244" text-anchor="middle" fill="#fff" opacity="0.55" font-size="13" font-weight="800" font-style="italic" font-family="system-ui, sans-serif">
        {label}
      </text>
    </g>
  );
  return (
    <svg class={cls} viewBox="0 0 290 278" role="img" aria-label="Klubbens två tennisbanor sedda ovanifrån">
      <rect width="290" height="278" rx="18" fill="#4c673f" />
      {court(20, 'BANA 1')}
      {court(160, 'BANA 2')}
      <path d="M58 210 C 90 120, 150 90, 212 64" stroke="#f2d300" stroke-width="1.6" stroke-dasharray="3 5" fill="none" opacity="0.9" />
      <circle cx="214" cy="63" r="5.5" fill="#f2d300" stroke="#c9ae00" stroke-width="1" />
    </svg>
  );
}

export function PageHead({ title, lead, eyebrow, children }: { title: string; lead?: Child; eyebrow?: string; children?: Child }) {
  return (
    <section class="page-head">
      <div class="container">
        {eyebrow && <p class="eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        {lead && <p class="lead">{lead}</p>}
        {children}
      </div>
    </section>
  );
}

export function PayMethods({ swish }: { swish: boolean }) {
  return (
    <span class="paymethods">
      {swish && (
        <span class="chip">
          <Icon name="phone" size={15} /> Swish
        </span>
      )}
      <span class="chip">
        <Icon name="card" size={15} /> Kort
      </span>
    </span>
  );
}
