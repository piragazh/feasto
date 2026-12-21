/**
 * kioskQrPayment — "Scan to Pay" at the kiosk.
 *
 * The kiosk shows a QR code. The customer scans it with their phone camera, a
 * Stripe Checkout page opens, and they pay with Apple Pay, Google Pay or a card.
 *
 *   start   { restaurantId, items, orderType, selectedTable }
 *           Prices the basket on the server (kioskCreateOrder, quoteOnly), saves
 *           it on a KioskQrPayment record and opens a Stripe Checkout session.
 *           Returns { ref, url, amount, qr_expires_at } - url goes in the QR.
 *   status  { restaurantId, ref }
 *           What the kiosk polls. 'paid' means Stripe has the money and the
 *           order is being made; 'order_created' comes with the order.
 *   cancel  { restaurantId, ref }
 *           Customer pressed back / chose the counter / the QR timed out. Expires
 *           the Stripe page so it can no longer be paid. If the customer paid in
 *           the last second, says so instead (status 'paid') - never both.
 *   settle  { paymentIntentId, internalKey }   (server only)
 *           Stripe says a Scan to Pay payment succeeded: record it, then make the
 *           order (kioskCreateOrder qrRef). If the order cannot be made, refund.
 *           Called by stripeWebhook, and by `status` as a backstop when the
 *           webhook is slow or missing - both are safe to run more than once.
 *
 * TRUST MODEL
 *   The kiosk is unauthenticated, like kioskCreateOrder. Nothing it sends can
 *   create an order or mark anything paid: only the Stripe webhook does that,
 *   after Stripe's signature check (stripeWebhook -> kioskCreateOrder qrRef).
 *   The ref is random (24 characters), so status/cancel cannot be guessed.
 *
 * TIMES
 *   The kiosk shows the QR for 5 minutes, then cancels. Stripe will not let a
 *   Checkout page expire sooner than 30 minutes, so cancel expires it by hand;
 *   if the kiosk loses power, the page still dies by itself after 30 minutes,
 *   and a payment made in that window still becomes an order (it is paid).
 */

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';
import Stripe from 'npm:stripe';

const QR_SHOW_MS = 5 * 60 * 1000;            // how long the kiosk shows the QR
const SESSION_LIFETIME_S = 30 * 60 + 60;     // Stripe's minimum is 30 minutes
const MIN_AMOUNT_GBP = 0.30;                 // Stripe's minimum charge in GBP
const APP_URL = (Deno.env.get('BASE44_APP_URL') || 'https://app.mealdrop.co.uk').replace(/\/$/, '');
const REF_RE = /^KQR-[A-Za-z0-9]{16,40}$/;

// region-card:start
// SYNC RULE: server copy of cardProvider in src/lib/region.js. Every copy must
// be identical to scripts/region-card.snippet.js; scripts/check-region.mjs
// enforces it. A country with null has no card provider yet (cash / pay at the
// shop only). No country, an unknown one or no restaurant = GB, as before.
const REGION_CARD = { GB: 'stripe', LK: null };
function regionCardProvider(restaurant) {
    const c = typeof restaurant?.country === 'string' ? restaurant.country.trim().toUpperCase() : '';
    return Object.prototype.hasOwnProperty.call(REGION_CARD, c) ? REGION_CARD[c] : REGION_CARD.GB;
}
// region-card:end

/** A random, unguessable reference: KQR- plus 24 letters and digits. */
function newRef() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    return 'KQR-' + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

/** What the kiosk is told. Only what it needs: never the basket or Stripe ids. */
function publicStatus(rec, order) {
    const out = { ref: rec.ref, status: rec.status, amount: rec.amount };
    if (rec.status === 'order_created' && order) out.order = order;
    if (rec.status === 'refunded' || rec.status === 'needs_review') {
        out.message = rec.status === 'refunded'
            ? 'Your payment was received but the order could not be placed, so it has been refunded. Please ask a member of staff.'
            : 'Your payment was received but the order could not be placed. Please ask a member of staff - do not pay again.';
    }
    return out;
}

/** Was the Stripe page paid? Looks at Stripe itself, not our record. */
function sessionIsPaid(session) {
    return session?.status === 'complete' || session?.payment_status === 'paid';
}

function stripeClient() {
    const key = Deno.env.get('STRIPE_SECRET_KEY') || '';
    if (!/^sk_(live|test)_/.test(key)) throw new Error('STRIPE_SECRET_KEY is not configured');
    return new Stripe(key);
}

// Server-to-server key, compared in constant time (same rule as refundWithRetry).
function internalCaller(body) {
    const expected = Deno.env.get('AI_CORE_API_KEY') || '';
    const key = typeof body?.internalKey === 'string' ? body.internalKey : '';
    if (!expected || key.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= key.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
}

/** Stripe's fee in pounds, or a standard UK-card estimate if Stripe hasn't reported it yet. */
function feeOf(charge, amountPence) {
    const bt = charge?.balance_transaction;
    if (bt && typeof bt === 'object' && Number.isFinite(Number(bt.fee))) return { fee: Number(bt.fee) / 100, estimated: false };
    return { fee: Math.round(amountPence * 0.015 + 20) / 100, estimated: true };
}

function walletOf(charge) {
    const w = charge?.payment_method_details?.card?.wallet?.type;
    return w === 'apple_pay' || w === 'google_pay' ? w : 'card';
}

const ORDER_RETRY_AFTER_MS = 15 * 1000;   // status backstop: retry a stuck 'paid' after this

// functions.invoke THROWS on non-2xx. SDK 0.8.x puts the body on err.data and the
// HTTP status on err.status (see src/lib/function-errors.js); older shapes kept too.
const errStatus = (err) => Number(err?.status ?? err?.originalError?.response?.status ?? err?.response?.status ?? 0);
const errBody = (err) => err?.data ?? err?.originalError?.response?.data ?? err?.response?.data ?? {};

async function findRecord(base44, restaurantId, ref) {
    if (typeof ref !== 'string' || !REF_RE.test(ref)) return null;
    const rec = (await base44.asServiceRole.entities.KioskQrPayment.filter({ ref }))?.[0] || null;
    return rec && rec.restaurant_id === restaurantId ? rec : null;
}

// ── start ────────────────────────────────────────────────────────────────────
async function start(base44, body) {
    const { restaurantId, items, orderType, selectedTable } = body;
    const restaurant = (await base44.asServiceRole.entities.Restaurant.filter({ id: restaurantId }))?.[0];
    if (!restaurant) return Response.json({ success: false, error: 'Restaurant not found' }, { status: 404 });
    if (restaurant.kiosk_config?.payment_qr_enabled !== true) {
        return Response.json({ success: false, error: 'Scan to Pay is not available on this kiosk' }, { status: 400 });
    }
    if (!regionCardProvider(restaurant)) {
        return Response.json({ success: false, error: 'Card payments are not available for this restaurant' }, { status: 400 });
    }

    // The same validation and prices as every kiosk order (open, available,
    // sold at the kiosk, required choices, POS prices). Nothing is written.
    let quote;
    try {
        const res = await base44.asServiceRole.functions.invoke('kioskCreateOrder', {
            restaurantId, items, orderType, selectedTable, paymentMethod: 'qr', quoteOnly: true,
        });
        quote = (res?.data || res)?.quote;
    } catch (err) {
        const data = errBody(err);
        const code = errStatus(err);
        return Response.json({ success: false, error: data.error || 'Your order could not be checked. Please try again.', code: data.code }, { status: code >= 400 && code < 600 ? code : 400 });
    }
    if (!quote || !(quote.total > 0)) {
        return Response.json({ success: false, error: 'Your order could not be checked. Please try again.' }, { status: 400 });
    }
    if (quote.total < MIN_AMOUNT_GBP) {
        return Response.json({ success: false, error: 'This order is too small to pay by phone. Please pay at the counter.' }, { status: 400 });
    }

    const ref = newRef();
    const now = Date.now();
    const amountPence = Math.round(quote.total * 100);
    const sessionExpiresS = Math.floor(now / 1000) + SESSION_LIFETIME_S;
    const rec = await base44.asServiceRole.entities.KioskQrPayment.create({
        ref,
        restaurant_id: restaurantId,
        restaurant_name: restaurant.name,
        status: 'pending',
        amount: amountPence / 100,
        currency: 'gbp',
        cart: { items: quote.items, order_type: quote.order_type, selected_table: quote.selected_table },
        qr_expires_at: new Date(now + QR_SHOW_MS).toISOString(),
        session_expires_at: new Date(sessionExpiresS * 1000).toISOString(),
    });

    let session;
    try {
        const stripe = stripeClient();
        const metadata = { source: 'kiosk_qr', kiosk_qr_ref: ref, restaurant_id: restaurantId };
        const back = `${APP_URL}/KioskPaid?ref=${encodeURIComponent(ref)}&restaurant_id=${encodeURIComponent(restaurantId)}`;
        session = await stripe.checkout.sessions.create({
            mode: 'payment',
            line_items: [{
                quantity: 1,
                price_data: {
                    currency: 'gbp',
                    unit_amount: amountPence,
                    product_data: { name: `${restaurant.name} - kiosk order` },
                },
            }],
            // No payment_method_types: Stripe offers Apple Pay, Google Pay and
            // card as switched on in the Stripe dashboard.
            submit_type: 'pay',
            expires_at: sessionExpiresS,
            client_reference_id: ref,
            metadata,
            payment_intent_data: { metadata, description: `Kiosk Scan to Pay - ${restaurant.name}` },
            success_url: back,
            cancel_url: `${back}&cancelled=1`,
        }, { idempotencyKey: `kiosk-qr-session-${ref}` });
    } catch (err) {
        console.error(`[KIOSK-QR] Stripe session failed ref=${ref}:`, err?.message);
        await base44.asServiceRole.entities.KioskQrPayment.update(rec.id, { status: 'cancelled', error: `Stripe: ${err?.message || 'session failed'}` }).catch(() => {});
        return Response.json({ success: false, error: 'Scan to Pay is not available right now. Please pay at the counter.' }, { status: 502 });
    }

    await base44.asServiceRole.entities.KioskQrPayment.update(rec.id, { stripe_session_id: session.id });
    console.log(`[KIOSK-QR] Started ref=${ref} restaurant=${restaurantId} amount=£${(amountPence / 100).toFixed(2)} session=${session.id}`);
    return Response.json({
        success: true,
        ref,
        url: session.url,
        amount: amountPence / 100,
        qr_expires_at: new Date(now + QR_SHOW_MS).toISOString(),
    });
}

// ── settle ───────────────────────────────────────────────────────────────────
/**
 * Turn a succeeded Stripe payment into the kiosk order. Returns one of:
 *   { outcome: 'order_created', order_id }   done (also when it was already done)
 *   { outcome: 'refunded' | 'needs_review' } paid, but no order could be made
 *   { outcome: 'retry', error }              try again later (Stripe redelivers)
 *   { outcome: 'ignored', reason }           not a Scan to Pay payment we know
 */
async function settlePayment(base44, paymentIntentId) {
    const db = base44.asServiceRole.entities;
    const stripe = stripeClient();
    const pi = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge.balance_transaction'] });
    const ref = pi?.metadata?.kiosk_qr_ref;
    if (pi?.metadata?.source !== 'kiosk_qr' || !ref) return { outcome: 'ignored', reason: 'not a Scan to Pay payment' };
    if (pi.status !== 'succeeded') return { outcome: 'ignored', reason: `payment is ${pi.status}` };

    const rec = (await db.KioskQrPayment.filter({ ref }))?.[0];
    if (!rec) {
        // Our metadata, but no record: refund rather than keep money for nothing.
        return await refundUnmade(base44, null, pi, 'QR_RECORD_MISSING', 'No Scan to Pay record for this payment');
    }
    if (rec.status === 'order_created' && rec.order_id) return { outcome: 'order_created', order_id: rec.order_id };
    if (rec.status === 'refunded' || rec.status === 'needs_review') return { outcome: rec.status };

    const amountPence = Math.round(Number(rec.amount) * 100);
    if (pi.amount_received !== amountPence || String(pi.currency).toLowerCase() !== 'gbp') {
        return await refundUnmade(base44, rec, pi, 'QR_AMOUNT_MISMATCH', `Stripe received ${pi.amount_received} ${pi.currency}, expected ${amountPence} gbp`);
    }
    if (rec.status === 'cancelled' || rec.status === 'expired') {
        // cancel only marks a record cancelled once Stripe has confirmed the page
        // expired unpaid, so this should never happen. If it does, the customer was
        // already sent elsewhere (maybe to the counter): refund, never a second order.
        return await refundUnmade(base44, rec, pi, 'QR_PAID_AFTER_CANCEL', 'Paid after the kiosk had cancelled this payment');
    }

    // Safety net: an 'authorized' PaymentTransaction is refunded by the orphaned-
    // payment job if no order appears within 10 minutes. If that job (or anyone)
    // has already refunded it, never make the order now.
    let pt = (await db.PaymentTransaction.filter({ payment_intent_id: pi.id }))?.[0] || null;
    if (pt && !['authorized', 'order_created'].includes(pt.status)) {
        await db.KioskQrPayment.update(rec.id, { status: 'refunded', error: `Payment record is ${pt.status}` });
        return { outcome: 'refunded' };
    }

    if (rec.status === 'pending') {
        const charge = typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
        const { fee, estimated } = feeOf(charge, amountPence);
        Object.assign(rec, {
            status: 'paid', stripe_payment_intent_id: pi.id, paid_at: new Date().toISOString(),
            stripe_fee: fee, stripe_fee_estimated: estimated, wallet: walletOf(charge),
        });
        await db.KioskQrPayment.update(rec.id, {
            status: rec.status, stripe_payment_intent_id: rec.stripe_payment_intent_id, paid_at: rec.paid_at,
            stripe_fee: rec.stripe_fee, stripe_fee_estimated: rec.stripe_fee_estimated, wallet: rec.wallet,
        });
        console.log(`[KIOSK-QR] Paid ref=${ref} pi=${pi.id} £${rec.amount} fee=£${fee}${estimated ? ' (estimated)' : ''} wallet=${rec.wallet}`);
    }
    if (!pt) {
        pt = await db.PaymentTransaction.create({
            payment_intent_id: pi.id, idempotency_key: `kiosk-qr-${ref}`, restaurant_id: rec.restaurant_id,
            amount: rec.amount, currency: 'gbp', status: 'authorized', stripe_verified_at: new Date().toISOString(),
        }).catch((e) => { console.warn('[KIOSK-QR] PaymentTransaction create failed:', e?.message); return null; });
    }

    let res;
    try {
        res = await base44.asServiceRole.functions.invoke('kioskCreateOrder', {
            restaurantId: rec.restaurant_id, paymentMethod: 'qr', qrRef: ref,
        });
    } catch (err) {
        const code = errStatus(err);
        const data = errBody(err);
        if (code >= 400 && code < 500) {
            // Another delivery may have made the order in the meantime: never
            // refund a payment that has an order.
            const made = (await db.Order.filter({ payment_intent_id: pi.id }))?.[0];
            if (made) return { outcome: 'order_created', order_id: made.id };
            // The order was refused for good (item gone, price changed, ...).
            return await refundUnmade(base44, rec, pi, data.code || `HTTP_${code}`, data.error || 'Order refused');
        }
        return { outcome: 'retry', error: data.error || err?.message || 'kioskCreateOrder failed' };
    }
    const order = (res?.data || res)?.order;
    if (!order?.id) return { outcome: 'retry', error: 'kioskCreateOrder returned no order' };
    if (pt?.id) {
        await db.PaymentTransaction.update(pt.id, { status: 'order_created', order_id: order.id, order_created_at: new Date().toISOString() })
            .catch((e) => console.warn('[KIOSK-QR] PaymentTransaction update failed:', e?.message));
    }
    return { outcome: 'order_created', order_id: order.id };
}

/** Paid but no order: refund through refundWithRetry and log it for the admin. */
async function refundUnmade(base44, rec, pi, code, reason) {
    const db = base44.asServiceRole.entities;
    console.error(`[KIOSK-QR] Refunding pi=${pi.id} ref=${rec?.ref || '?'}: [${code}] ${reason}`);
    let refund = null;
    try {
        const r = await base44.asServiceRole.functions.invoke('refundWithRetry', {
            paymentIntentId: pi.id, reason: `kiosk_qr_${code}`, internalKey: Deno.env.get('AI_CORE_API_KEY'),
        });
        refund = r?.data || r;
    } catch (e) {
        refund = { success: false, error: e?.message };
    }
    const ok = refund?.success === true;
    if (rec) {
        await db.KioskQrPayment.update(rec.id, {
            status: ok ? 'refunded' : 'needs_review', error: `[${code}] ${reason}`, ...(refund?.refund_id ? { refund_id: refund.refund_id } : {}),
        }).catch(() => {});
    }
    await db.FailureLog.create({
        failure_type: ok ? 'payment_succeeded_order_failed_refund_issued' : 'payment_succeeded_order_failed_refund_failed',
        severity: ok ? 'high' : 'critical',
        failure_code: code,
        compensation_status: ok ? 'refund_issued' : 'manual_review_required',
        payment_intent_id: pi.id,
        refund_id: refund?.refund_id || null,
        restaurant_id: rec?.restaurant_id || pi?.metadata?.restaurant_id || null,
        error_message: `Kiosk Scan to Pay: [${code}] ${reason}`,
        context: { kiosk_qr_ref: rec?.ref || pi?.metadata?.kiosk_qr_ref || null, amount: rec?.amount ?? (pi.amount_received / 100), refund_error: refund?.error || null },
        logged_at: new Date().toISOString(),
        alert_triggered: true,
        alert_condition: 'payment_success_order_failed',
    }).catch((e) => console.error('[KIOSK-QR] FailureLog write failed:', e?.message));
    return { outcome: ok ? 'refunded' : 'needs_review' };
}

// ── status ───────────────────────────────────────────────────────────────────
async function status(base44, body) {
    let rec = await findRecord(base44, body.restaurantId, body.ref);
    if (!rec) return Response.json({ success: false, error: 'Payment not found' }, { status: 404 });

    // Backstop for a slow or missing webhook. The kiosk asks for this every few
    // polls (check: true), so Stripe is not called every two seconds.
    try {
        if (rec.status === 'pending' && body.check === true && rec.stripe_session_id) {
            const session = await stripeClient().checkout.sessions.retrieve(rec.stripe_session_id);
            if (sessionIsPaid(session) && session.payment_intent) {
                await settlePayment(base44, typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent.id);
                rec = await findRecord(base44, body.restaurantId, body.ref);
            }
        } else if (rec.status === 'paid' && rec.stripe_payment_intent_id && Date.now() - Date.parse(rec.paid_at || 0) > ORDER_RETRY_AFTER_MS) {
            await settlePayment(base44, rec.stripe_payment_intent_id);
            rec = await findRecord(base44, body.restaurantId, body.ref);
        }
    } catch (err) {
        console.warn(`[KIOSK-QR] Status backstop failed ref=${rec.ref}:`, err?.message);
    }

    let order = null;
    if (rec.status === 'order_created' && rec.order_id) {
        order = (await base44.asServiceRole.entities.Order.filter({ id: rec.order_id }))?.[0] || null;
    }
    return Response.json({ success: true, ...publicStatus(rec, order) });
}

// ── cancel ───────────────────────────────────────────────────────────────────
async function cancel(base44, body) {
    const rec = await findRecord(base44, body.restaurantId, body.ref);
    if (!rec) return Response.json({ success: false, error: 'Payment not found' }, { status: 404 });
    if (rec.status !== 'pending') {
        // Already paid, made, cancelled or refunded: nothing to stop.
        return status(base44, body);
    }
    if (rec.stripe_session_id) {
        const stripe = stripeClient();
        try {
            const session = await stripe.checkout.sessions.retrieve(rec.stripe_session_id);
            if (sessionIsPaid(session)) {
                // Paid a moment ago; the webhook will make the order. Tell the
                // kiosk to keep waiting rather than send the customer to the till.
                console.log(`[KIOSK-QR] Cancel found it already paid ref=${rec.ref}`);
                return Response.json({ success: true, ref: rec.ref, status: 'paid', amount: rec.amount });
            }
            if (session.status === 'open') await stripe.checkout.sessions.expire(rec.stripe_session_id);
        } catch (err) {
            // If expiring failed because it was paid in between, Stripe now says so.
            const again = await stripe.checkout.sessions.retrieve(rec.stripe_session_id).catch(() => null);
            if (sessionIsPaid(again)) {
                return Response.json({ success: true, ref: rec.ref, status: 'paid', amount: rec.amount });
            }
            if (again?.status !== 'expired') {
                // Could not be sure the page is dead. Leave the record pending, so a
                // late payment still becomes an order (webhook), and say "try again".
                console.error(`[KIOSK-QR] Could not expire session ref=${rec.ref}:`, err?.message);
                return Response.json({ success: false, error: 'Could not cancel the phone payment. Please try again.' }, { status: 502 });
            }
        }
    }
    await base44.asServiceRole.entities.KioskQrPayment.update(rec.id, {
        status: body.reason === 'timeout' ? 'expired' : 'cancelled',
    });
    console.log(`[KIOSK-QR] ${body.reason === 'timeout' ? 'Expired' : 'Cancelled'} ref=${rec.ref}`);
    return Response.json({ success: true, ref: rec.ref, status: body.reason === 'timeout' ? 'expired' : 'cancelled', amount: rec.amount });
}

Deno.serve(async (req) => {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 });
    try {
        const base44 = createClientFromRequest(req);
        const body = await req.json().catch(() => ({}));
        if (body?.action === 'settle') {
            if (!internalCaller(body)) return Response.json({ success: false, error: 'Not allowed' }, { status: 403 });
            if (typeof body.paymentIntentId !== 'string' || !body.paymentIntentId.startsWith('pi_')) {
                return Response.json({ success: false, error: 'paymentIntentId is required' }, { status: 400 });
            }
            const result = await settlePayment(base44, body.paymentIntentId);
            return Response.json({ success: result.outcome !== 'retry', ...result }, { status: result.outcome === 'retry' ? 503 : 200 });
        }
        if (!body?.restaurantId || typeof body.restaurantId !== 'string') {
            return Response.json({ success: false, error: 'restaurantId is required' }, { status: 400 });
        }
        if (body.action === 'start') return await start(base44, body);
        if (body.action === 'status') return await status(base44, body);
        if (body.action === 'cancel') return await cancel(base44, body);
        return Response.json({ success: false, error: 'action must be start, status or cancel' }, { status: 400 });
    } catch (err) {
        console.error('[KIOSK-QR] Unhandled error:', err);
        return Response.json({ success: false, error: 'Scan to Pay is not available right now. Please pay at the counter.' }, { status: 500 });
    }
});
