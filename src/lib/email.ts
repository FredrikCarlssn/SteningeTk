import type { Env } from '../env';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  idempotencyKey?: string;
}

/** Skickar via Resend. Utan API-nyckel loggas mejlet bara (lokal utveckling). */
export async function sendEmail(env: Env, msg: EmailMessage): Promise<boolean> {
  if (!env.RESEND_API_KEY) {
    console.log(`[mejl, ej skickat] till=${msg.to} ämne="${msg.subject}"\n${msg.text}`);
    return false;
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'User-Agent': 'sgtk-booking/1.0',
        ...(msg.idempotencyKey ? { 'Idempotency-Key': msg.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM || 'Stensjö-Glassvik TK <bokning@sgtk.se>',
        to: [msg.to],
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        ...(msg.replyTo ? { reply_to: msg.replyTo } : {}),
      }),
    });
    if (!res.ok) console.error('Resend svarade', res.status, await res.text());
    return res.ok;
  } catch (err) {
    console.error('Kunde inte skicka mejl', err);
    return false;
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/** Enkel, mejlklientsäker layout i klubbens färger. `body` ska vara färdig HTML. */
export function emailHtml(title: string, body: string, button?: { href: string; label: string }): string {
  return `<!doctype html><html lang="sv"><body style="margin:0;background:#f4f1e8;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1b2416">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden">
<tr><td style="background:#4c673f;padding:20px 28px;color:#ffffff;font-weight:800;font-style:italic;font-size:20px;letter-spacing:-0.5px">SGTK <span style="color:#f2d300">●</span> <span style="font-weight:600;font-style:normal;font-size:14px;opacity:.85">Stensjö-Glassvik Tennisklubb</span></td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.25">${esc(title)}</h1>
<div style="font-size:15px;line-height:1.6;color:#3c4a35">${body}</div>
${button ? `<p style="margin:28px 0 8px"><a href="${esc(button.href)}" style="display:inline-block;background:#f2d300;color:#1b2416;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:999px">${esc(button.label)}</a></p>` : ''}
</td></tr>
<tr><td style="padding:16px 28px 24px;font-size:12px;color:#6b7a63;border-top:1px solid #e2e6dc">Stensjö-Glassvik Tennisklubb · Kustvägen, 311 69 Ugglarp · sgtk.se</td></tr>
</table></td></tr></table></body></html>`;
}

export { esc as escapeHtml };
