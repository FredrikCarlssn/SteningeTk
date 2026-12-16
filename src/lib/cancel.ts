import type { Env } from '../env';
import { getBooking } from './bookings';
import { sendEmail } from './email';
import { audit } from './members';
import { cancellationEmail } from './messages';
import { abandonPayment, getPayment, refundPayment } from './payments';
import type { Settings } from './settings';

export interface CancelResult {
  ok: boolean;
  refunded: boolean;
  refundFailed?: boolean;
  error?: string;
}

/** Avbokar en bokning (eller blockering): släpper tiderna, återbetalar vid behov och mejlar. */
export async function cancelBooking(
  env: Env,
  settings: Settings,
  bookingId: string,
  opts: { actor: string; refund: boolean; notify: boolean },
): Promise<CancelResult> {
  const b = await getBooking(env.DB, bookingId);
  if (!b) return { ok: false, refunded: false, error: 'Bokningen finns inte.' };
  if (b.status !== 'pending' && b.status !== 'confirmed') return { ok: false, refunded: false, error: 'Bokningen är redan avbokad.' };

  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('UPDATE booking_slots SET active = 0 WHERE booking_id = ?').bind(bookingId),
    env.DB.prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = ?, cancelled_by = ?, hold_expires_at = NULL, updated_at = ? WHERE id = ?")
      .bind(now, opts.actor, now, bookingId),
  ]);

  let refunded = false;
  let refundFailed = false;
  const payment = b.payment_id ? await getPayment(env.DB, b.payment_id) : null;
  if (payment?.status === 'pending') {
    await abandonPayment(env, payment.id, 'cancelled');
  } else if (payment?.status === 'paid' && opts.refund) {
    refunded = await refundPayment(env, payment);
    refundFailed = !refunded;
  }

  await audit(env.DB, opts.actor, b.kind === 'block' ? 'block.removed' : 'booking.cancelled', {
    bookingId,
    slots: b.slots.length,
    refunded,
    refundFailed,
  });
  if (opts.notify && b.kind === 'booking' && b.status === 'confirmed' && b.user_email) {
    await sendEmail(env, { ...cancellationEmail(settings, b, refunded), to: b.user_email });
  }
  return { ok: true, refunded, refundFailed };
}
