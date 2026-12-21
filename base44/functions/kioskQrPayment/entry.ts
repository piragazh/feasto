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
        const data = err?.response?.data || err?.data || {};
        return Response.json({ success: false, error: data.error || 'Your order could not be checked. Please try again.', code: data.code }, { status: err?.response?.status || 400 });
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

// ── status ───────────────────────────────────────────────────────────────────
async function status(base44, body) {
    const rec = await findRecord(base44, body.restaurantId, body.ref);
    if (!rec) return Response.json({ success: false, error: 'Payment not found' }, { status: 404 });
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
