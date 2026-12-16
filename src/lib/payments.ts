import Stripe from 'stripe';
import type { Env } from '../env';
import { getBooking } from './bookings';
import { bookingConfirmationEmail, membershipEmail, slotTakenRefundEmail } from './messages';
import { activateMembership, audit } from './members';
import type { Settings } from './settings';
import { sendEmail } from './email';
import { newId } from './util';

export type PaymentsMode = 'stripe' | 'mock' | 'none';

export interface Payment {
  id: string;
  user_id: string | null;
  kind: 'booking' | 'membership';
  ref_id: string | null;
  amount: number;
  provider: 'stripe' | 'mock';
  provider_ref: string | null;
  provider_payment: string | null;
  method: string | null;
  status: 'pending' | 'paid' | 'failed' | 'expired' | 'cancelled' | 'refunded';
  refunded_amount: number;
  created_at: number;
  paid_at: number | null;
}

export class PaymentsUnavailableError extends Error {}

export function siteUrl(env: Env): string {
  return (env.SITE_URL || 'https://sgtk.se').replace(/\/$/, '');
}

export function paymentsMode(env: Env, devMode: boolean): PaymentsMode {
  if (env.STRIPE_SECRET_KEY) return 'stripe';
  return devMode ? 'mock' : 'none';
}

function stripeClient(env: Env): Stripe {
  return new Stripe(env.STRIPE_SECRET_KEY!, { httpClient: Stripe.createFetchHttpClient(), maxNetworkRetries: 2 });
}

export async function getPayment(db: D1Database, id: string): Promise<Payment | null> {
  return db.prepare('SELECT * FROM payments WHERE id = ?').bind(id).first<Payment>();
}

export interface StartPaymentArgs {
  kind: 'booking' | 'membership';
  refId: string;
  userId: string;
  email: string;
  amount: number; // öre
  lineItems: { name: string; amount: number }[];
  description: string;
  expiresInMinutes: number;
}

/** Skapar en betalning och returnerar adressen till kassan (Stripe Checkout eller testkassan lokalt). */
export async function startPayment(env: Env, devMode: boolean, origin: string, args: StartPaymentArgs): Promise<{ id: string; url: string }> {
  const mode = paymentsMode(env, devMode);
  if (mode === 'none') throw new PaymentsUnavailableError('Betalning är inte konfigurerad.');
  const id = newId();
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO payments (id, user_id, kind, ref_id, amount, provider, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
  )
    .bind(id, args.userId, args.kind, args.refId, args.amount, mode, now, now)
    .run();

  if (mode === 'mock') return { id, url: `/dev/betalning/${id}` };

  const session = await stripeClient(env).checkout.sessions.create({
    mode: 'payment',
    locale: 'sv',
    submit_type: args.kind === 'booking' ? 'book' : 'pay',
    customer_email: args.email,
    client_reference_id: id,
    metadata: { payment_id: id, kind: args.kind },
    payment_intent_data: { metadata: { payment_id: id, kind: args.kind }, description: args.description },
    line_items: args.lineItems.map((li) => ({
      quantity: 1,
      price_data: { currency: 'sek', unit_amount: li.amount, product_data: { name: li.name } },
    })),
    expires_at: Math.floor(now / 1000) + args.expiresInMinutes * 60,
    success_url: `${origin}/betalning/klar?pid=${id}`,
    cancel_url: `${origin}/betalning/avbruten?pid=${id}`,
  });
  await env.DB.prepare('UPDATE payments SET provider_ref = ?, updated_at = ? WHERE id = ?').bind(session.id, Date.now(), id).run();
  if (!session.url) throw new Error('Stripe returnerade ingen kassa-URL');
  return { id, url: session.url };
}

/**
 * Markerar betalningen som betald och levererar: bekräftar bokningen eller aktiverar medlemskapet.
 * Idempotent – anropas både från webhook och från tack-sidan.
 */
export async function fulfillPayment(
  env: Env,
  settings: Settings,
  paymentId: string,
  info: { providerPayment?: string | null; method?: string | null } = {},
): Promise<void> {
  const now = Date.now();
  const payment = await env.DB.prepare(
    `UPDATE payments SET status = 'paid', paid_at = ?, updated_at = ?,
            provider_payment = COALESCE(?, provider_payment), method = COALESCE(?, method)
      WHERE id = ? AND status IN ('pending', 'expired', 'cancelled', 'failed')
      RETURNING *`,
  )
    .bind(now, now, info.providerPayment ?? null, info.method ?? null, paymentId)
    .first<Payment>();
  if (!payment) return; // redan hanterad eller okänd

  const user = payment.user_id
    ? await env.DB.prepare('SELECT id, email, name FROM users WHERE id = ?').bind(payment.user_id).first<{ id: string; email: string; name: string | null }>()
    : null;

  if (payment.kind === 'membership') {
    const year = Number(payment.ref_id);
    if (!payment.user_id || !Number.isInteger(year)) return;
    await activateMembership(env.DB, {
      userId: payment.user_id,
      year,
      freeHours: settings.freeHours,
      amount: payment.amount,
      source: payment.provider,
      paymentId: payment.id,
    });
    await audit(env.DB, user?.email ?? null, 'membership.paid', { year, amount: payment.amount, method: payment.method });
    if (user) await sendEmail(env, { ...membershipEmail(settings, year, user.name, siteUrl(env)), to: user.email, idempotencyKey: `membership-${payment.id}` });
    return;
  }

  const bookingId = payment.ref_id!;
  const booking = await getBooking(env.DB, bookingId);
  if (!booking) return;
  if (booking.status === 'pending') {
    await env.DB.prepare("UPDATE bookings SET status = 'confirmed', payment_id = ?, hold_expires_at = NULL, updated_at = ? WHERE id = ? AND status = 'pending'")
      .bind(payment.id, now, bookingId)
      .run();
  } else if (booking.status === 'expired' || booking.status === 'cancelled') {
    // Betalningen kom efter att reservationen släppts: försök ta tillbaka tiderna.
    try {
      await env.DB.batch([
        env.DB.prepare('UPDATE booking_slots SET active = 1 WHERE booking_id = ?').bind(bookingId),
        env.DB.prepare("UPDATE bookings SET status = 'confirmed', payment_id = ?, hold_expires_at = NULL, cancelled_at = NULL, cancelled_by = NULL, updated_at = ? WHERE id = ?")
          .bind(payment.id, now, bookingId),
      ]);
    } catch (err) {
      if (!/UNIQUE/i.test(String(err))) throw err;
      const refunded = await refundPayment(env, payment);
      await env.DB.prepare("UPDATE bookings SET status = 'cancelled', note = ?, updated_at = ? WHERE id = ?")
        .bind('Tiden hann bokas av någon annan innan betalningen blev klar – återbetald.', now, bookingId)
        .run();
      await audit(env.DB, 'system', 'booking.late_payment_refunded', { bookingId, refunded });
      if (user) await sendEmail(env, { ...slotTakenRefundEmail(booking, siteUrl(env)), to: user.email, replyTo: settings.clubEmail });
      return;
    }
  }
  await audit(env.DB, user?.email ?? null, 'booking.paid', { bookingId, amount: payment.amount, method: payment.method });
  if (user) {
    const fresh = await getBooking(env.DB, bookingId);
    if (fresh) await sendEmail(env, { ...bookingConfirmationEmail(settings, fresh, siteUrl(env)), to: user.email, idempotencyKey: `booking-${bookingId}` });
  }
}

/** Betalningen blev aldrig av: släpp tiderna direkt så att andra kan boka. */
export async function abandonPayment(env: Env, paymentId: string, status: 'failed' | 'expired' | 'cancelled'): Promise<Payment | null> {
  const now = Date.now();
  const payment = await env.DB.prepare("UPDATE payments SET status = ?, updated_at = ? WHERE id = ? AND status = 'pending' RETURNING *")
    .bind(status, now, paymentId)
    .first<Payment>();
  if (payment?.kind === 'booking' && payment.ref_id) {
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE booking_slots SET active = 0 WHERE booking_id = ? AND EXISTS (SELECT 1 FROM bookings WHERE id = ? AND status = 'pending')",
      ).bind(payment.ref_id, payment.ref_id),
      env.DB.prepare("UPDATE bookings SET status = ?, hold_expires_at = NULL, updated_at = ? WHERE id = ? AND status = 'pending'")
        .bind(status === 'cancelled' ? 'cancelled' : 'expired', now, payment.ref_id),
    ]);
  }
  if (payment?.provider === 'stripe' && payment.provider_ref && env.STRIPE_SECRET_KEY && status === 'cancelled') {
    try {
      await stripeClient(env).checkout.sessions.expire(payment.provider_ref);
    } catch {
      // Sessionen kan redan vara avslutad.
    }
  }
  return payment;
}

/** Återbetalar det som ännu inte återbetalats. Returnerar false om det inte gick (gör det då i Stripe). */
export async function refundPayment(env: Env, payment: Payment): Promise<boolean> {
  const remaining = payment.amount - payment.refunded_amount;
  if (remaining <= 0) return true;
  if (payment.provider === 'stripe') {
    if (!env.STRIPE_SECRET_KEY) return false;
    try {
      const stripe = stripeClient(env);
      let intent = payment.provider_payment;
      if (!intent && payment.provider_ref) {
        const session = await stripe.checkout.sessions.retrieve(payment.provider_ref);
        intent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id ?? null;
      }
      if (!intent) return false;
      await stripe.refunds.create(
        { payment_intent: intent, amount: remaining, metadata: { payment_id: payment.id } },
        { idempotencyKey: `refund-${payment.id}-${payment.refunded_amount}` },
      );
    } catch (err) {
      console.error('Återbetalning misslyckades', err);
      return false;
    }
  }
  await env.DB.prepare("UPDATE payments SET refunded_amount = amount, status = 'refunded', updated_at = ? WHERE id = ?").bind(Date.now(), payment.id).run();
  return true;
}

/** Används av tack-sidan om webhooken inte hunnit fram (eller saknas lokalt). */
export async function syncStripePayment(env: Env, settings: Settings, payment: Payment): Promise<void> {
  if (payment.provider !== 'stripe' || payment.status !== 'pending' || !payment.provider_ref || !env.STRIPE_SECRET_KEY) return;
  const session = await stripeClient(env).checkout.sessions.retrieve(payment.provider_ref);
  if (session.payment_status === 'paid') {
    await fulfillPayment(env, settings, payment.id, {
      providerPayment: typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id,
      method: await paymentMethodOf(env, session),
    });
  }
}

async function paymentMethodOf(env: Env, session: Stripe.Checkout.Session): Promise<string | null> {
  const intentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
  if (!intentId) return null;
  try {
    const intent = await stripeClient(env).paymentIntents.retrieve(intentId, { expand: ['latest_charge'] });
    const charge = intent.latest_charge as Stripe.Charge | null;
    return charge?.payment_method_details?.type ?? intent.payment_method_types?.[0] ?? null;
  } catch {
    return null;
  }
}

export async function handleStripeWebhook(env: Env, settings: Settings, body: string, signature: string): Promise<{ status: number; message: string }> {
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET) return { status: 503, message: 'Stripe är inte konfigurerat' };
  const stripe = stripeClient(env);
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(body, signature, env.STRIPE_WEBHOOK_SECRET, undefined, Stripe.createSubtleCryptoProvider());
  } catch {
    return { status: 400, message: 'Ogiltig signatur' };
  }
  if (!event.type.startsWith('checkout.session.')) return { status: 200, message: 'ignorerad' };
  const session = event.data.object as Stripe.Checkout.Session;
  const paymentId = session.metadata?.payment_id ?? session.client_reference_id;
  if (!paymentId) return { status: 200, message: 'okänd betalning' };

  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded':
      if (session.payment_status === 'paid') {
        await fulfillPayment(env, settings, paymentId, {
          providerPayment: typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id,
          method: await paymentMethodOf(env, session),
        });
      }
      break;
    case 'checkout.session.async_payment_failed':
      await abandonPayment(env, paymentId, 'failed');
      break;
    case 'checkout.session.expired':
      await abandonPayment(env, paymentId, 'expired');
      break;
  }
  return { status: 200, message: 'ok' };
}
