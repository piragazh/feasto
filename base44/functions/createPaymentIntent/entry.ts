/**
 * CREATE PAYMENT INTENT — Hardened for production reliability
 *
 * Error contract (stable for Checkout.jsx):
 *   Success:  { clientSecret: string, paymentIntentId: string }
 *   Failure:  { error: string, code: string, status: number }
 *
 * Failure codes:
 *   INVALID_AMOUNT          — amount missing, non-numeric, ≤0, or >£50k
 *   INVALID_CURRENCY        — currency not in allowed list
 *   INVALID_IDEMPOTENCY_KEY — key missing or <8 chars
 *   INVALID_RESTAURANT      — restaurant_id missing
 *   INVALID_ITEMS           — items missing or not an array
 *   MATH_INTEGRITY_FAIL     — subtotal+delivery_fee-discount doesn't match amount (±£0.02)
 *   STRIPE_IDEMPOTENCY_CONFLICT — same key reused with different amount
 *   STRIPE_API_ERROR        — Stripe returned an unexpected API error
 *   STRIPE_NULL_SECRET      — PI created but client_secret was null (PI already confirmed)
 *   INTERNAL_ERROR          — unexpected server-side exception
 */

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';
import Stripe from 'npm:stripe';

// ── Constants ─────────────────────────────────────────────────────────────────
const ALLOWED_CURRENCIES = ['gbp'];
const MAX_AMOUNT_GBP = 50_000;
const MATH_TOLERANCE_GBP = 0.02; // floating-point rounding tolerance
const METADATA_VALUE_MAX = 490; // Stripe hard limit is 500 chars per value
const LOG_PREFIX = '[createPaymentIntent]';

// ── Stripe environment validation ─────────────────────────────────────────────
function getStripeMode(key = '') {
    if (key.startsWith('sk_live_') || key.startsWith('pk_live_')) return 'live';
    if (key.startsWith('sk_test_') || key.startsWith('pk_test_')) return 'test';
    return 'unknown';
}

function validateStripeKeys() {
    const sk = Deno.env.get('STRIPE_SECRET_KEY') || '';
    const pk = Deno.env.get('STRIPE_PUBLIC_KEY') || Deno.env.get('VITE_STRIPE_PUBLIC_KEY') || '';
    const skMode = getStripeMode(sk);
    const pkMode = pk ? getStripeMode(pk) : skMode;
    console.log(`${LOG_PREFIX} [ENV] secret=${skMode} | publishable=${pk ? pkMode : 'not_checked'}`);
    if (!sk) throw new Error('FATAL: STRIPE_SECRET_KEY is not set');
    if (skMode === 'unknown') throw new Error(`FATAL: STRIPE_SECRET_KEY unrecognised format`);
    if (pk && skMode !== pkMode) throw new Error(`FATAL: KEY MODE MISMATCH — secret=${skMode} publishable=${pkMode}`);
    return skMode;
}

const _stripeMode = validateStripeKeys();
const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY'));

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Structured error response — stable contract for Checkout.jsx */
function errorResponse(code, message, httpStatus = 400) {
    console.warn(`${LOG_PREFIX} [REJECTED] code=${code} message=${message}`);
    return Response.json({ error: message, code, status: httpStatus }, { status: httpStatus });
}

/**
 * Would the order be accepted? Asked BEFORE the card is charged, using the same
 * checks verifyAndCreateOrder runs afterwards (menu prices, coupons, offers).
 * Without this a wrong basket was charged first and refunded second.
 * Returns null when fine or when the check itself is unavailable - the same
 * checks still run after payment.
 */
async function basketProblem(sb, b, codesKnown) {
    const discount = codesKnown ? b.discount : 0;
    try {
        const res = await sb.functions.invoke('verifyAndCreateOrder', {
            check_only: true,
            internalKey: Deno.env.get('AI_CORE_API_KEY'),
            orderData: {
                restaurant_id: b.restaurant_id, items: b.items, subtotal: b.subtotal,
                delivery_fee: b.delivery_fee, small_order_surcharge: b.small_order_surcharge || 0,
                // An older page doesn't send its offer codes: check the prices now
                // and leave the discount to the check after payment, as before.
                discount, total: codesKnown ? b.amount : b.amount + b.discount,
                coupon_codes: b.coupon_codes || [], promotion_codes: b.promotion_codes || [],
                phone: b.phone, is_scheduled: b.is_scheduled, scheduled_for: b.scheduled_for,
                payment_method: 'card',
            },
        });
        const r = res?.data;
        return r && r.valid === false ? { code: r.code || 'ORDER_REFUSED', error: r.error || 'Please review your basket and try again.' } : null;
    } catch (e) {
        console.warn(`${LOG_PREFIX} [PRECHECK_UNAVAILABLE] ${e?.message}`);
        return null;
    }
}

// What the page may change on its saved basket after the payment was set up:
// contact and delivery details, never items or money.
const DRAFT_DETAILS = ['delivery_address', 'delivery_coordinates', 'phone', 'guest_name', 'guest_email', 'notes',
    'is_scheduled', 'scheduled_for', 'marketing_opt_in'];

/** Keep the saved basket's details current, so a recovered order goes to the right door. */
async function updateDraft(req, body) {
    const { payment_intent_id: pi, idempotency_key: key, details } = body;
    if (typeof pi !== 'string' || !pi.startsWith('pi_') || typeof key !== 'string' || key.length < 8 || !details || typeof details !== 'object') {
        return errorResponse('INVALID_BODY', 'Nothing to update');
    }
    const base44 = createClientFromRequest(req);
    const db = base44.asServiceRole.entities;
    const draft = ((await db.OrderDraft.filter({ payment_intent_id: pi })) || [])
        .find((d) => d.idempotency_key === key && d.status === 'pending');
    if (!draft) return Response.json({ updated: false });
    const patch = {};
    for (const f of DRAFT_DETAILS) {
        if (!(f in details)) continue;
        patch[f] = typeof details[f] === 'string' ? details[f].slice(0, 500) : details[f];
    }
    const me = req.headers.get('authorization') ? await base44.auth.me().catch(() => null) : null;
    if (me?.email) patch.account_email = me.email;
    await db.OrderDraft.update(draft.id, { order_data: { ...draft.order_data, ...patch } });
    return Response.json({ updated: true });
}

/** Safe truncation for Stripe metadata values (max 500 chars) */
function truncateMeta(value, maxLen = METADATA_VALUE_MAX) {
    const str = String(value ?? '');
    return str.length > maxLen ? str.slice(0, maxLen) + '…' : str;
}

/** Serialize items array for metadata — standardized schema for webhook recovery */
function serializeItemsMeta(items) {
    if (!Array.isArray(items)) return '';
    // Standardized schema: { menu_item_id, name, price, quantity }
    // This is the single source of truth for webhook recovery
    const slim = items.map(i => ({
        menu_item_id: i.menu_item_id || i.id,
        name: i.name,
        price: i.price,
        quantity: i.quantity || i.qty
    }));
    const json = JSON.stringify(slim);
    if (json.length <= METADATA_VALUE_MAX) return json;

    // CRITICAL: Truncated JSON is unparseable — log a warning so ops can detect this.
    // Webhook recovery depends on parsing this field; a broken payload means manual recovery.
    // Truncate at item boundary rather than mid-character to maximize parseability.
    const truncated = json.slice(0, METADATA_VALUE_MAX - 3) + '...'; // never ends with valid JSON bracket
    console.error(
        `${LOG_PREFIX} [METADATA_TRUNCATION_WARNING] items_json too large (${json.length} chars > ${METADATA_VALUE_MAX} limit). ` +
        `Truncated to ${truncated.length} chars. Webhook recovery for this PI may fail if order creation is interrupted. ` +
        `items_count=${items.length}`
    );
    return truncated;
}

// ── Main handler ──────────────────────────────────────────────────────────────
// Copied verbatim from src/lib/item-availability.js - check-item-availability.mjs compares.
// ── ITEM AVAILABILITY (shared - keep identical in every copy) ────────────────
const AVAILABILITY_TZ = 'Europe/London';
// A restaurant's clock. Same rule as getRestaurantTimeZone in src/lib/region.js
// (check-region.mjs compares them): a real zone on the record wins; blank or
// the schema default "UTC" means "not set", so the country's zone is used; no
// restaurant, no country or a zone the runtime can't read means the UK clock.
// Every time rule below takes this zone and defaults to the UK clock, so a
// caller that passes no zone behaves exactly as before region support.
const COUNTRY_TZ = { GB: 'Europe/London', LK: 'Asia/Colombo' };
function isValidTz(tz) {
    try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return true; } catch (_) { return false; }
}
function restaurantTz(restaurant) {
    const tz = typeof restaurant?.timezone === 'string' ? restaurant.timezone.trim() : '';
    if (tz && tz.toUpperCase() !== 'UTC' && isValidTz(tz)) return tz;
    const c = typeof restaurant?.country === 'string' ? restaurant.country.trim().toUpperCase() : '';
    return COUNTRY_TZ[c] || AVAILABILITY_TZ;
}
const SELLS_AT = {
    till: ['both', 'pos_only'],
    online: ['both', 'online_only'],
    kiosk: ['both'],
    qr: ['both'],
};
const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** An unknown or missing setting means "both" - never hide a menu by accident. */
function channelOf(item) {
    const c = item?.availability_channel;
    return c === 'online_only' || c === 'pos_only' ? c : 'both';
}

function sellsAt(item, where) {
    return (SELLS_AT[where] || []).includes(channelOf(item));
}

/** Weekday and minute-of-day on the restaurant's clock (UK by default), whatever the device's own zone. */
function ukClock(date, tz = AVAILABILITY_TZ) {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date);
    const get = (t) => parts.find(p => p.type === t)?.value;
    return { day: WEEKDAYS[get('weekday')], minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

function hhmmToMinutes(hhmm) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
    if (!m) return null;
    const h = Number(m[1]), min = Number(m[2]);
    return h > 23 || min > 59 ? null : h * 60 + min;
}

/** Same rule as the till: days, late menus past midnight, start === end is all day. */
function inWindow(w, date, tz = AVAILABILITY_TZ) {
    if (!w) return false;
    const start = hhmmToMinutes(w.start), end = hhmmToMinutes(w.end);
    if (start === null || end === null) return false;
    const { day, minutes } = ukClock(date, tz);
    const days = Array.isArray(w.days) && w.days.length ? w.days : [0, 1, 2, 3, 4, 5, 6];
    if (start === end) return days.includes(day);
    if (start < end) return days.includes(day) && minutes >= start && minutes < end;
    if (minutes >= start) return days.includes(day);           // evening part of a late menu
    return minutes < end && days.includes((day + 6) % 7);       // after midnight: yesterday's window
}

/** No windows (or an empty list) means always - scheduling is opt-in. */
function inHours(item, date, tz = AVAILABILITY_TZ) {
    const ws = item?.availability_windows;
    if (!Array.isArray(ws) || ws.length === 0) return true;
    return ws.some(w => inWindow(w, date, tz));
}

/**
 * Why this item cannot be sold here at `date`, or null if it can.
 * 'unavailable' - switched off; 'channel' - not sold here; 'hours' - outside its times.
 */
function whyNotSellable(item, where, date, tz = AVAILABILITY_TZ) {
    if (!item || item.is_available === false) return 'unavailable';
    if (!sellsAt(item, where)) return 'channel';
    if (!inHours(item, date, tz)) return 'hours';
    return null;
}
/**
 * When an order is FOR: a future scheduled slot, else now. A scheduled order is
 * checked against the time it will be made, not the time it was placed.
 */
function forTime(isScheduled, scheduledFor, now = new Date()) {
    const t = isScheduled !== false && scheduledFor ? new Date(scheduledFor) : null;
    return t && Number.isFinite(t.getTime()) && t.getTime() > now.getTime() ? t : now;
}

/** Customer-facing wording for a refusal (servers use the same words). */
function notSellableMessage(name, why) {
    const n = `"${name || 'An item'}"`;
    if (why === 'channel') return `${n} isn't sold here. Please remove it.`;
    if (why === 'hours') return `${n} isn't available at this time. Please remove it.`;
    return `${n} is currently unavailable. Please remove it.`;
}
// ── END ITEM AVAILABILITY ────────────────────────────────────────────────────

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

Deno.serve(async (req) => {
    const requestId = `pi_req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    try {
        // ── Auth (guests allowed) — no auth.me() call needed ──────────────────
        // Just check if Authorization header exists; user email comes from request body
        const authHeader = req.headers.get('authorization');
        const isGuest = !authHeader;

        // ── Parse body ────────────────────────────────────────────────────────
        let body;
        try {
            body = await req.json();
        } catch (_) {
            return errorResponse('INVALID_BODY', 'Request body must be valid JSON', 400);
        }

        if (body?.action === 'update_draft') return await updateDraft(req, body);

        const {
            amount,
            currency = 'gbp',
            idempotency_key,
            restaurant_id,
            items,
            subtotal,
            delivery_fee,
            discount,
            small_order_surcharge,
            order_type,
            delivery_address,
            delivery_coordinates,
            phone,
            guest_name,
            guest_email,
            notes,
            is_scheduled,
            scheduled_for
        } = body;

        const userLabel = isGuest ? `guest:${guest_email || 'unknown'}` : `user:authenticated`;
        console.log(`${LOG_PREFIX} [START] request_id=${requestId} user=${userLabel} idempotency_key=${idempotency_key}`);

        // ── 1. Validate amount ────────────────────────────────────────────────
        if (amount === undefined || amount === null || typeof amount !== 'number' || isNaN(amount) || amount <= 0) {
            return errorResponse('INVALID_AMOUNT', `amount must be a positive number, got: ${JSON.stringify(amount)}`);
        }
        if (amount > MAX_AMOUNT_GBP) {
            return errorResponse('INVALID_AMOUNT', `amount £${amount} exceeds maximum £${MAX_AMOUNT_GBP}`);
        }

        // ── 2. Validate currency ──────────────────────────────────────────────
        const currencyLower = String(currency).toLowerCase();
        if (!ALLOWED_CURRENCIES.includes(currencyLower)) {
            return errorResponse('INVALID_CURRENCY', `currency '${currency}' not supported. Allowed: ${ALLOWED_CURRENCIES.join(', ')}`);
        }

        // ── 3. Validate idempotency key ───────────────────────────────────────
        const idempotencyKeyStr = String(idempotency_key || '').trim();
        if (!idempotencyKeyStr || idempotencyKeyStr.length < 8) {
            return errorResponse('INVALID_IDEMPOTENCY_KEY', 'idempotency_key must be at least 8 characters');
        }
        console.log(`${LOG_PREFIX} [IDEMPOTENCY_KEY] request_id=${requestId} key=${idempotencyKeyStr} amount=£${amount}`);

        // ── 4. Validate required order fields ─────────────────────────────────
        if (!restaurant_id || typeof restaurant_id !== 'string' || !restaurant_id.trim()) {
            return errorResponse('INVALID_RESTAURANT', 'restaurant_id is required');
        }
        if (!Array.isArray(items) || items.length === 0) {
            return errorResponse('INVALID_ITEMS', 'items must be a non-empty array');
        }

        // ── 4a. Money a customer can't choose (21 Dec 2026 audit) ──────────────
        // Refused BEFORE the card is charged (verifyAndCreateOrder repeats it).
        // A negative delivery fee turned a GBP 25 order into GBP 5, and 0.2 of an
        // item was accepted.
        for (const it of items) {
            const q = Number(it?.quantity ?? it?.qty ?? 1);
            if (!Number.isInteger(q) || q < 1 || q > 99) {
                return errorResponse('INVALID_QUANTITY', `Invalid quantity for "${it?.name || 'an item'}". Please refresh and try again.`);
            }
        }
        for (const [v, label] of [[delivery_fee, 'delivery fee'], [small_order_surcharge, 'small order charge'], [discount, 'discount']]) {
            if (v === undefined || v === null) continue;
            if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
                return errorResponse('INVALID_AMOUNT', `Invalid ${label}. Please refresh and try again.`);
            }
        }

        // ── 4b. Every item can be sold ONLINE at the time the order is for ───
        // Payment is taken BEFORE verifyAndCreateOrder checks the basket, so an
        // item that is POS-only, switched off, or outside its hours must be
        // refused HERE - otherwise the card is charged and the order refunded.
        // Same rule the online menu hides by (item-availability.js).
        {
            const sb = createClientFromRequest(req).asServiceRole;
            const menu = await sb.entities.MenuItem.filter({ restaurant_id });
            const byId = new Map((menu || []).map(m => [m.id, m]));
            const at = forTime(is_scheduled, scheduled_for);
            // Item time windows run on the restaurant's own clock. If the
            // restaurant can't be read, the UK clock is used, as before.
            const tzRow = (await sb.entities.Restaurant.filter({ id: restaurant_id }).catch(() => []))?.[0];
            const atTz = restaurantTz(tzRow);
            // No card provider in the restaurant's country (region-card below):
            // refuse before any card intent is made. UK restaurants are unaffected.
            if (tzRow && !regionCardProvider(tzRow)) {
                return errorResponse('CARD_NOT_AVAILABLE', 'Card payments are not available for this restaurant. Please choose cash.');
            }
            for (const it of items) {
                const id = String(it?.menu_item_id || it?.id || '');
                if (!id || id.startsWith('deal_')) continue;       // meal deals are validated by verifyAndCreateOrder
                const dbItem = byId.get(id);
                const why = dbItem ? whyNotSellable(dbItem, 'online', at, atTz) : 'unavailable';
                if (why) return errorResponse(`ITEM_${why.toUpperCase()}`, notSellableMessage(dbItem?.name || it?.name, why));
            }
        }

        // ── 5. Math integrity check — ENFORCED (not optional) ────────────────
        // All three components are required; missing/non-numeric values are rejected.
        if (
            typeof subtotal !== 'number' || isNaN(subtotal) ||
            typeof delivery_fee !== 'number' || isNaN(delivery_fee) ||
            typeof discount !== 'number' || isNaN(discount)
        ) {
            return errorResponse(
                'MATH_INTEGRITY_FAIL',
                'Order components (subtotal, delivery_fee, discount) are required and must be numbers.'
            );
        }
        const surcharge = typeof small_order_surcharge === 'number' && !isNaN(small_order_surcharge) ? small_order_surcharge : 0;
        const expectedTotal = subtotal + delivery_fee + surcharge - discount;
        const delta = Math.abs(expectedTotal - amount);
        if (delta > MATH_TOLERANCE_GBP) {
            console.error(
                `${LOG_PREFIX} [MATH_INTEGRITY_FAIL] request_id=${requestId}` +
                ` subtotal=${subtotal} delivery_fee=${delivery_fee} surcharge=${surcharge} discount=${discount}` +
                ` expected=${expectedTotal.toFixed(2)} received=${amount.toFixed(2)} delta=${delta.toFixed(4)}`
            );
            return errorResponse(
                'MATH_INTEGRITY_FAIL',
                `Order total £${amount.toFixed(2)} does not match components (expected £${expectedTotal.toFixed(2)}). Please refresh and try again.`
            );
        }

        // ── 5b. The same price and offer checks as after payment ─────────────
        const codesKnown = Array.isArray(body.promotion_codes) || Array.isArray(body.coupon_codes);
        const problem = await basketProblem(createClientFromRequest(req).asServiceRole, body, codesKnown);
        if (problem) return errorResponse(problem.code, problem.error, 409);

        // ── 6. Convert to pence ───────────────────────────────────────────────
        const amountInPence = Math.round(amount * 100);
        console.log(`${LOG_PREFIX} [INIT] request_id=${requestId} amount=£${amount} (${amountInPence}p) restaurant=${restaurant_id} items=${items.length}`);

        // ── 7. Build metadata (safely truncated) ──────────────────────────────
        const enrichedMetadata = {
            user_email: truncateMeta(guest_email || 'guest'),
            user_id: truncateMeta(isGuest ? 'guest' : 'authenticated'),
            idempotency_key: truncateMeta(idempotency_key),
            restaurant_id: truncateMeta(restaurant_id),
            items_json: serializeItemsMeta(items),
            subtotal: String(subtotal ?? ''),
            delivery_fee: String(delivery_fee ?? ''),
            discount: String(discount ?? ''),
            total: String(amount),
            order_type: truncateMeta(order_type || 'delivery'),
            delivery_address: truncateMeta(delivery_address || ''),
            delivery_coordinates: truncateMeta(delivery_coordinates ? JSON.stringify(delivery_coordinates) : ''),
            phone: truncateMeta(phone || ''),
            guest_name: truncateMeta(guest_name || ''),
            guest_email: truncateMeta(guest_email || ''),
            notes: truncateMeta(notes || ''),
            is_scheduled: String(is_scheduled || false),
            scheduled_for: truncateMeta(scheduled_for || ''),
            request_id: requestId
        };

        // ── 8. Create PaymentIntent (with idempotency) ────────────────────────
        let paymentIntent;
        try {
            paymentIntent = await stripe.paymentIntents.create(
                {
                    amount: amountInPence,
                    currency: currencyLower,
                    automatic_payment_methods: {
                        enabled: true,
                        allow_redirects: 'never'
                    },
                    metadata: enrichedMetadata
                },
                { idempotencyKey: idempotencyKeyStr }
            );
        } catch (stripeError) {
            // ── Idempotency key conflict (same key, different amount) ──────────
            // BUG FIX: Only classify as idempotency conflict for the SPECIFIC error code.
            // Previously `statusCode === 400` was too broad and misclassified all Stripe
            // validation errors (bad currency, invalid params, etc.) as idempotency conflicts.
            if (
                stripeError?.code === 'idempotency_key_in_use' ||
                stripeError?.type === 'StripeIdempotencyError' ||
                String(stripeError?.message || '').includes('Keys for idempotent requests can only be used with the same parameters')
            ) {
                console.error(
                    `${LOG_PREFIX} [STRIPE_IDEMPOTENCY_CONFLICT] request_id=${requestId}` +
                    ` key=${idempotencyKeyStr} amount=${amountInPence}p error=${stripeError.message}`
                );
                return errorResponse(
                    'STRIPE_IDEMPOTENCY_CONFLICT',
                    'This payment session is out of date. Please try again and a fresh payment session will be created.',
                    409
                );
            }

            // ── Stripe rate limit ─────────────────────────────────────────────
            if (stripeError?.statusCode === 429) {
                console.error(`${LOG_PREFIX} [STRIPE_RATE_LIMIT] request_id=${requestId}`);
                return errorResponse('STRIPE_API_ERROR', 'Payment system temporarily unavailable. Please try again in a moment.', 503);
            }

            // ── All other Stripe API errors ───────────────────────────────────
            const stripeMsg = stripeError?.raw?.message || stripeError?.message || 'Unknown Stripe error';
            console.error(`${LOG_PREFIX} [STRIPE_API_ERROR] request_id=${requestId} type=${stripeError?.type} code=${stripeError?.code} message=${stripeMsg}`);
            return errorResponse('STRIPE_API_ERROR', `Payment initialisation failed: ${stripeMsg}`, 502);
        }

        // ── 9. Guard: client_secret must be present ───────────────────────────
        if (!paymentIntent.client_secret) {
            console.error(
                `${LOG_PREFIX} [STRIPE_NULL_SECRET] request_id=${requestId}` +
                ` pi=${paymentIntent.id} status=${paymentIntent.status}` +
                ` — PI may already be confirmed`
            );
            return errorResponse(
                'STRIPE_NULL_SECRET',
                'Payment session is no longer valid (already confirmed). Please refresh and place your order again.',
                409
            );
        }

        // ── 10. Write OrderDraft — authoritative payload for webhook/recovery ─────
        // Written BEFORE returning the clientSecret so recovery always has full data.
        // Non-blocking: failure is logged but never blocks the checkout flow.
        try {
            const base44 = createClientFromRequest(req);
            const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
            await base44.asServiceRole.entities.OrderDraft.create({
                payment_intent_id: paymentIntent.id,
                idempotency_key: idempotency_key || null,
                restaurant_id,
                amount,
                status: 'pending',
                expires_at: expiresAt,
                order_data: {
                    restaurant_id,
                    items,
                    subtotal,
                    delivery_fee,
                    discount,
                    small_order_surcharge: small_order_surcharge || 0,
                    order_type: order_type || 'delivery',
                    delivery_address: delivery_address || '',
                    delivery_coordinates: delivery_coordinates || null,
                    phone: phone || '',
                    guest_name: guest_name || '',
                    guest_email: guest_email || '',
                    notes: notes || '',
                    is_scheduled: is_scheduled || false,
                    scheduled_for: scheduled_for || null,
                    total: amount,
                    idempotency_key: idempotency_key || null,
                    // Everything a recovered order needs to match a normal one
                    ...(codesKnown ? { coupon_codes: body.coupon_codes || [], promotion_codes: body.promotion_codes || [] } : {}),
                    ...(typeof body.restaurant_name === 'string' ? { restaurant_name: body.restaurant_name.slice(0, 200) } : {}),
                    ...(body.is_group_order === true ? { is_group_order: true, group_order_id: body.group_order_id || null } : {}),
                    ...(typeof body.ai_checkout_token === 'string' ? { ai_checkout_token: body.ai_checkout_token } : {}),
                }
            });
            console.log(`${LOG_PREFIX} [ORDER_DRAFT] Written for pi=${paymentIntent.id}`);
        } catch (draftErr) {
            // Non-fatal: webhook recovery will fall back to Stripe metadata
            console.warn(`${LOG_PREFIX} [ORDER_DRAFT_WARN] Failed to write draft for pi=${paymentIntent.id}: ${draftErr.message}`);
        }

        // ── 11. Success ───────────────────────────────────────────────────────
        console.log(
            `${LOG_PREFIX} [SUCCESS] request_id=${requestId}` +
            ` pi=${paymentIntent.id} amount=${amountInPence}p status=${paymentIntent.status}`
        );

        return Response.json({
            clientSecret: paymentIntent.client_secret,
            paymentIntentId: paymentIntent.id
        });

    } catch (error) {
        // ── Catch-all: unexpected server error ────────────────────────────────
        console.error(`${LOG_PREFIX} [INTERNAL_ERROR] request_id=${requestId} message=${error.message}`, error.stack);
        return Response.json(
            { error: 'An unexpected error occurred. Please try again.', code: 'INTERNAL_ERROR', status: 500 },
            { status: 500 }
        );
    }
});