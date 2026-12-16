import type { BookingWithSlots } from './bookings';
import { emailHtml, escapeHtml as esc } from './email';
import type { PricedSlot } from './pricing';
import type { Settings } from './settings';
import { formatDate, hourLabel } from './time';
import { kr } from './util';

export function courtName(settings: Settings, court: number): string {
  return settings.courtNames[court - 1] ?? `Bana ${court}`;
}

export function slotText(settings: Settings, s: { court: number; date: string; hour: number }): string {
  return `${courtName(settings, s.court)} · ${formatDate(s.date, 'long')} · ${hourLabel(s.hour)}`;
}

function slotListHtml(settings: Settings, slots: PricedSlot[]): string {
  return `<ul style="padding-left:18px;margin:12px 0">${slots
    .map((s) => `<li>${esc(slotText(settings, s))}${s.free ? ' <em>(fri timme)</em>' : ''}</li>`)
    .join('')}</ul>`;
}

export function magicLinkEmail(url: string) {
  return {
    subject: 'Din inloggningslänk till SGTK',
    html: emailHtml(
      'Logga in på SGTK',
      '<p>Klicka på knappen för att logga in. Länken gäller i 20 minuter och kan bara användas en gång.</p><p style="font-size:13px;color:#6b7a63">Har du inte bett om att logga in kan du strunta i det här mejlet.</p>',
      { href: url, label: 'Logga in' },
    ),
    text: `Logga in på SGTK genom att öppna länken (gäller i 20 minuter):\n${url}\n\nHar du inte bett om att logga in kan du strunta i det här mejlet.`,
  };
}

export function bookingConfirmationEmail(settings: Settings, b: BookingWithSlots, site: string) {
  const lines = b.slots.map((s) => `• ${slotText(settings, s)}${s.free ? ' (fri timme)' : ''}`).join('\n');
  return {
    replyTo: settings.clubEmail,
    subject: `Bokningsbekräftelse – ${b.slots.length === 1 ? slotText(settings, b.slots[0]) : `${b.slots.length} timmar`}`,
    html: emailHtml(
      'Din bokning är klar',
      `<p>Välkommen till banorna! Här är din bokning:</p>${slotListHtml(settings, b.slots)}
       <p>Betalt: <strong>${kr(b.total)}</strong>${b.free_hours_used ? ` · Fria timmar: ${b.free_hours_used}` : ''}</p>
       <p style="font-size:13px;color:#6b7a63">Avbokning kan göras under Mina sidor senast ${settings.cancelHours} timmar före speltid.</p>`,
      { href: `${site}/konto`, label: 'Mina bokningar' },
    ),
    text: `Din bokning är klar:\n${lines}\n\nBetalt: ${kr(b.total)}\nAvbokning senast ${settings.cancelHours} timmar innan på ${site}/konto`,
  };
}

export function cancellationEmail(settings: Settings, b: BookingWithSlots, refunded: boolean) {
  const lines = b.slots.map((s) => `• ${slotText(settings, s)}`).join('\n');
  const refundText = b.total > 0 ? (refunded ? `${kr(b.total)} återbetalas till samma betalsätt.` : 'Kontakta klubben om återbetalning.') : '';
  return {
    replyTo: settings.clubEmail,
    subject: 'Din bokning är avbokad',
    html: emailHtml(
      'Bokningen är avbokad',
      `<p>Följande tider är avbokade:</p>${slotListHtml(settings, b.slots)}${b.free_hours_used ? `<p>${b.free_hours_used} fria timmar har lagts tillbaka.</p>` : ''}<p>${esc(refundText)}</p>`,
    ),
    text: `Följande tider är avbokade:\n${lines}\n${refundText}`,
  };
}

export function slotTakenRefundEmail(b: BookingWithSlots, site: string) {
  return {
    subject: 'Din betalning är återbetald',
    html: emailHtml(
      'Tiden hann tyvärr bokas',
      '<p>Din betalning blev klar först efter att reservationen hade gått ut, och tiden hann bokas av någon annan. Vi har återbetalat hela beloppet. Välj gärna en annan tid!</p>',
      { href: `${site}/boka`, label: 'Boka en ny tid' },
    ),
    text: `Din betalning (${kr(b.total)}) blev klar efter att reservationen gått ut och tiden hann bokas av någon annan. Hela beloppet återbetalas.`,
  };
}

export function membershipEmail(settings: Settings, year: number, name: string | null, site: string) {
  return {
    replyTo: settings.clubEmail,
    subject: `Välkommen som medlem ${year}!`,
    html: emailHtml(
      `Välkommen som medlem${name ? `, ${name.split(' ')[0]}` : ''}!`,
      `<p>Ditt medlemskap för <strong>${year}</strong> är registrerat. Du har <strong>${settings.freeHours} fria bantimmar</strong> att använda under säsongen – de dras automatiskt när du bokar.</p>`,
      { href: `${site}/boka`, label: 'Boka en tid' },
    ),
    text: `Ditt medlemskap för ${year} är registrerat. Du har ${settings.freeHours} fria bantimmar som dras automatiskt när du bokar på ${site}/boka`,
  };
}
