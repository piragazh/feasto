/**
  * kioskCreateOrder — Hardened kiosk order creation
  *
  * SECURITY CONTRACT:
  *   The kiosk is a fixed device locked inside the restaurant, so customer tampering is
  *   not a concern. Client-supplied prices are trusted.
  *   Prices are recomputed from the live menu using pos_price if available, otherwise online price.
  *   The kiosk operates as an unauthenticated session; the restaurantId is the
  *   tenant anchor. No user auth is required or available on a public kiosk.
  *
  * CARD AUTHORIZATION TRUST MODEL:
  *   For card payments, kioskCreateOrder does NOT trust frontend-supplied authorization
  *   claims (paymentIntentId, terminalLabel, terminalProvider, etc.).
  *   Instead, it:
  *     1. Looks up the KioskTerminalTransaction record written by processCardTerminal.
  *     2. Verifies the record is in 'approved' status.
  *     3. Verifies the authorized amount matches the server-computed order total (±£0.01).
  *     4. Verifies the record has not expired (10-minute window).
  *     5. Verifies the record has not already been redeemed (prevents double-order).
  *     6. Marks the record as 'redeemed' before writing the order.
  *   If any check fails, the order is rejected — no silent downgrade.
  *
  * Validates:
  *   1. Restaurant exists and is open (is_open flag)
  *   2. pay_at_counter or card_payment is enabled in kiosk_config
  *   3. All cart items exist and are available in the live menu
  *   4. Items have valid availability_channel (not pos_only)
  *   5. Totals are recomputed from DB prices (pos_price preferred) — client prices used as-is
  *   6. Cart is non-empty
  *   7. Card path: KioskTerminalTransaction record must be approved, unexpired, unredeemed, amount-matching
  *
  * Writes:
  *   - order_source = 'kiosk'
  *   - payment_method = 'pay_at_counter' | 'card'
  *   - payment_status = 'pending_payment' | 'paid_card'
  *   - order_status = 'new'
  *   - All financial fields from server computation only
  *
  * Does NOT support coupons (kiosk has no coupon entry UI).
  * Does NOT support manual discounts (kiosk has no staff auth).
  */

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

// Maximum acceptable difference between terminal-authorized amount and server total (pence-level rounding)
const AMOUNT_TOLERANCE_GBP = 0.01;


/** Today's date in the UK, as YYYY-MM-DD. */
function ukDay(date) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** The number after the highest used today. Pure - tested on its own. */
function nextSequence(numbersToday) {
    let max = 0;
    for (const n of numbersToday) {
        const m = /^K-(\d{1,4})$/.exec(String(n || ''));
        // Only this scheme's numbers count. Old random K-4821 style numbers are
        // four digits from 1000 up and would jump the day's count to thousands.
        if (m && m[1].length <= 3) max = Math.max(max, Number(m[1]));
    }
    const next = max + 1;
    return `K-${String(next).padStart(3, '0')}`;
}

/**
 * The next free kiosk number for this restaurant today.
 *
 * There is no atomic counter on this platform, so two kiosks placing an order at
 * the same instant could compute the same number. The candidate is therefore
 * checked against today's numbers and bumped until it is free.
 */
async function nextKioskOrderNumber(base44, restaurantId) {
    const today = ukDay(new Date());
    const recent = await base44.asServiceRole.entities.Order.filter(
        { restaurant_id: restaurantId, order_source: 'kiosk' }, '-created_date', 500,
    );
    const todays = (recent || []).filter(o => {
        const raw = String(o.created_date || '');
        const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(raw) ? raw : raw + 'Z');
        return Number.isFinite(d.getTime()) && ukDay(d) === today;
    });
    const used = new Set(todays.map(o => o.order_number));
    let candidate = nextSequence(todays.map(o => o.order_number));
    for (let i = 0; i < 20 && used.has(candidate); i++) {
        candidate = `K-${String(Number(candidate.slice(2)) + 1).padStart(3, '0')}`;
    }
    return candidate;
}

/**
 * SYNC RULE: mirrors isAwaitingKioskPayment in src/lib/kiosk-payment.js
 * (functions cannot import from src/). check-kiosk-counter-cap.mjs compares them.
 */
function isAwaitingCounterPayment(o) {
    return o?.order_source === 'kiosk'
        && o?.payment_status === 'pending_payment'
        && !['cancelled', 'refunded'].includes(o?.status);
}

const DEFAULT_MAX_AWAITING_COUNTER = 25;

/** The cap for this restaurant: kiosk_config.max_awaiting_payment, else 25. */
function maxAwaitingCounter(kioskConfig) {
    const n = Number(kioskConfig?.max_awaiting_payment);
    return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX_AWAITING_COUNTER;
}

/**
 * Is the counter queue full? This endpoint is public with no rate limit, and
 * every pay-at-counter order sounds the till alert and sits in the lane - so
 * without a cap, a script (or a child on the kiosk) can bury the till in fake
 * orders. Real customers pay within minutes; unpaid ones expire after 15.
 */
function counterIsFull(orders, kioskConfig) {
    return (orders || []).filter(isAwaitingCounterPayment).length >= maxAwaitingCounter(kioskConfig);
}

// Copied verbatim from src/lib/item-pricing.js - check-item-pricing.mjs compares.
// ── ITEM PRICING (shared - keep identical in every copy) ─────────────────────
const OPTION_QTY_MAX = 99;

/**
 * Unit price for one item: base (POS price, else online price) plus options.
 * Walks the LIVE menu's option groups, never the client's keys, so a caller
 * cannot add groups or prices the menu does not have.
 * Returns { unit } in pounds rounded to the penny, or { error } to refuse.
 */
function priceSelection(menuItem, customizations, itemQuantities) {
    const rawBase = menuItem?.pos_price != null ? menuItem.pos_price : menuItem?.price;
    const base = rawBase == null || rawBase === '' ? NaN : Number(rawBase);
    if (!Number.isFinite(base) || base < 0) return { error: 'has no valid price' };
    const picks = customizations && typeof customizations === 'object' ? customizations : {};
    const qtys = itemQuantities && typeof itemQuantities === 'object' ? itemQuantities : {};
    const priceOf = optionPrice;
    const find = (group, label) => (group?.options || []).find(o => o.label === label);
    let total = base;

    for (const group of menuItem?.customization_options || []) {
        // An empty group has nothing to price - and it must not read another
        // group's choice: picks are keyed by NAME, so an empty unnamed group
        // read the unnamed extras group's list as its own single choice and
        // refused the whole order ("option ... is no longer available").
        if (!Array.isArray(group?.options) || group.options.length === 0) continue;
        const picked = picks[group.name];
        if (group.type === 'single' || group.type === 'meal_upgrade') {
            if (picked == null || picked === '') continue;
            const opt = find(group, picked);
            if (!opt) return { error: `option "${picked}" is no longer available` };
            total += priceOf(opt);
            if (group.type !== 'meal_upgrade') continue;
            const subs = group.meal_customizations || opt.meal_customizations || [];
            for (const sub of subs) {
                const subPicked = picks[`${group.name}_meal_${sub.name}`];
                const labels = sub.type === 'multiple' ? (Array.isArray(subPicked) ? subPicked : [])
                    : sub.type === 'single' ? (subPicked == null || subPicked === '' ? [] : [subPicked]) : [];
                for (const label of labels) {
                    const subOpt = find(sub, label);
                    if (!subOpt) return { error: `option "${label}" is no longer available` };
                    total += priceOf(subOpt);
                }
            }
        } else if (group.type === 'multiple') {
            if (!Array.isArray(picked)) continue;
            for (const label of picked) {
                const opt = find(group, label);
                if (!opt) return { error: `option "${label}" is no longer available` };
                // The kiosk's key. Missing or 0 means one - the kiosk's own rule.
                const raw = qtys[`${group.name}_${label}`];
                let qty = 1;
                if (raw != null && raw !== 0) {
                    qty = Number(raw);
                    if (!Number.isInteger(qty) || qty < 1 || qty > OPTION_QTY_MAX) {
                        return { error: `has an invalid quantity for "${label}"` };
                    }
                }
                total += priceOf(opt) * qty;
            }
        }
    }
    return { unit: Math.round(total * 100) / 100 };
}

/**
 * What one choice costs in the shop: its POS price when the menu sets one,
 * else its online price - the same rule the till uses (a 3-wing option at
 * POS £1.80 / online £2.25 is £1.80 at the till, the kiosk and the table QR).
 * A menu price may be negative on purpose ("no cheese -20p"); only non-numbers
 * count as 0.
 */
function optionPrice(o) {
    if (typeof o?.pos_price === 'number' && Number.isFinite(o.pos_price)) return o.pos_price;
    return typeof o?.price === 'number' && Number.isFinite(o.price) ? o.price : 0;
}

/** "On its own" in a meal-upgrade group: no meal choices are needed. */
function isOwnChoice(opt) {
    return /\b(own|alone|no meal|just the)\b/i.test(String(opt?.label || ''));
}

/**
 * Required choices the selection is missing, by group name ([] = complete).
 * Kept apart from priceSelection so a screen can still show a running price
 * while the customer is choosing; the order is refused until this is empty.
 * Meal choices (drink, side) are required only when a meal was picked.
 */
function missingRequired(menuItem, customizations) {
    const picks = customizations && typeof customizations === 'object' ? customizations : {};
    const empty = (v) => v == null || v === '' || (Array.isArray(v) && v.length === 0);
    const missing = [];
    for (const group of menuItem?.customization_options || []) {
        // A group with nothing in it can't be chosen from, so it is never
        // "missing" (the ordering screens don't show it - option-groups.js).
        if (!Array.isArray(group?.options) || group.options.length === 0) continue;
        const picked = picks[group.name];
        if (group.required && empty(picked)) { missing.push(String(group.name || '').replace(/\s*:+\s*$/, '') || 'an option'); continue; }
        if (group.type !== 'meal_upgrade' || empty(picked)) continue;
        const opt = (group.options || []).find(o => o.label === picked);
        if (!opt || isOwnChoice(opt)) continue;
        for (const sub of group.meal_customizations || opt.meal_customizations || []) {
            if (sub.required && empty(picks[`${group.name}_meal_${sub.name}`])) {
                missing.push(String(sub.name || '').replace(/\s*:+\s*$/, '') || 'a meal option');
            }
        }
    }
    return missing;
}
// ── END ITEM PRICING ─────────────────────────────────────────────────────────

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

Deno.serve(async (req) => {
    if (req.method !== 'POST') {
        return Response.json({ error: 'POST only' }, { status: 405 });
    }

    try {
        const base44 = createClientFromRequest(req);
        // Kiosk is unauthenticated — no base44.auth.me() required.
        // Restaurant existence is the tenant check.

        const body = await req.json();
        const {
            restaurantId,
            items,
            orderType,
            selectedTable,
            idempotency_key,
            // Card terminal fields — the transaction_ref is the ONLY field we trust.
            // All other auth fields (terminalLabel, terminalProvider, terminalAuthTimestamp)
            // are purely informational and are fetched from the trusted DB record instead.
            paymentMethod,
            paymentIntentId,   // used as transaction_ref lookup key — not trusted as proof
            terminalLabel,     // informational only — overwritten from DB record
            terminalProvider,  // informational only — overwritten from DB record
            terminalAuthTimestamp, // informational only — overwritten from DB record
        } = body;

        // Determine which payment path this is
        const isCardPayment = paymentMethod === 'card' && !!paymentIntentId;

        // ── Basic input validation ────────────────────────────────────────────
        if (!restaurantId || typeof restaurantId !== 'string') {
            return Response.json({ error: 'restaurantId is required', success: false }, { status: 400 });
        }

        if (!Array.isArray(items) || items.length === 0) {
            return Response.json({ error: 'Order must contain at least one item', success: false }, { status: 400 });
        }

        const allowedOrderTypes = ['takeaway', 'dine_in'];
        const resolvedOrderType = allowedOrderTypes.includes(orderType) ? orderType : 'takeaway';

        // ── Idempotency check ─────────────────────────────────────────────────
        if (idempotency_key) {
            const existing = await base44.asServiceRole.entities.Order.filter({ idempotency_key });
            if (existing?.length > 0) {
                console.log(`[KIOSK-ORDER] Duplicate idempotency_key=${idempotency_key} → existing order ${existing[0].id}`);
                return Response.json({
                    success: true,
                    order: existing[0],
                    duplicate: true,
                }, { status: 200 });
            }
        }

        // ── Fetch restaurant ──────────────────────────────────────────────────
        const restaurants = await base44.asServiceRole.entities.Restaurant.filter({ id: restaurantId });
        if (!restaurants?.length) {
            return Response.json({ error: 'Restaurant not found', success: false }, { status: 404 });
        }
        const restaurant = restaurants[0];

        // ── Restaurant open check ─────────────────────────────────────────────
        if (restaurant.is_open === false) {
            return Response.json({ error: 'Restaurant is currently closed', success: false }, { status: 400 });
        }

        // ── Kiosk payment method enabled check ───────────────────────────────
        const kioskConfig = restaurant.kiosk_config || {};
        if (isCardPayment) {
            const cardEnabled = kioskConfig.payment_card_enabled === true;
            if (!cardEnabled) {
                return Response.json({
                    error: 'Card payment is not available on this kiosk',
                    success: false,
                }, { status: 400 });
            }
        } else {
            const counterEnabled = kioskConfig.payment_counter_enabled !== false; // default true
            if (!counterEnabled) {
                return Response.json({
                    error: 'Pay at counter is not available on this kiosk',
                    success: false,
                }, { status: 400 });
            }

            // ── Counter queue cap ─────────────────────────────────────────────
            // After the idempotency check on purpose: a retry of an order that
            // was already accepted still gets it back, even when the queue is full.
            const waitingNow = await base44.asServiceRole.entities.Order.filter(
                { restaurant_id: restaurantId, order_source: 'kiosk', payment_status: 'pending_payment' },
                '-created_date', 200,
            );
            if (counterIsFull(waitingNow, kioskConfig)) {
                console.warn(`[KIOSK-ORDER] Counter queue full: ${maxAwaitingCounter(kioskConfig)} waiting, refused new pay-at-counter order. restaurant=${restaurantId}`);
                return Response.json({
                    error: kioskConfig.payment_card_enabled === true
                        ? 'The counter is very busy right now. Please pay by card, or order at the counter.'
                        : 'The counter is very busy right now. Please order at the counter.',
                    code: 'counter_queue_full',
                    success: false,
                }, { status: 429 });
            }
        }

        // ── Validate and reprice items from live menu ─────────────────────────
        const menuItems = await base44.asServiceRole.entities.MenuItem.filter({ restaurant_id: restaurantId });
        const menuMap = new Map(menuItems.map(m => [m.id, m]));

        const verifiedItems = [];
        for (const cartItem of items) {
            // Each item must have menu_item_id (kiosk doesn't support ad-hoc items)
            if (!cartItem.menu_item_id) {
                return Response.json({
                    error: `Cart item "${cartItem.name || 'unknown'}" is missing a menu reference`,
                    success: false,
                }, { status: 400 });
            }

            const menuItem = menuMap.get(cartItem.menu_item_id);
            if (!menuItem) {
                return Response.json({
                    error: `Item "${cartItem.name || cartItem.menu_item_id}" is no longer on the menu`,
                    success: false,
                }, { status: 400 });
            }

            // Switched off, not sold at the kiosk (POS-only or online-only), or
            // outside its time windows - the same rule the kiosk screen hides by.
            // On the restaurant's own clock (UK unless its country says otherwise).
            const whyNot = whyNotSellable(menuItem, 'kiosk', new Date(), restaurantTz(restaurant));
            if (whyNot) {
                return Response.json({ error: notSellableMessage(menuItem.name, whyNot), code: `ITEM_${whyNot.toUpperCase()}`, success: false }, { status: 400 });
            }

            // Quantity validation
            const quantity = Number(cartItem.quantity);
            if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
                return Response.json({
                    error: `Invalid quantity for "${menuItem.name}"`,
                    success: false,
                }, { status: 400 });
            }

            // Unit price from the LIVE menu - the same rule the kiosk screen shows.
            const priced = priceSelection(menuItem, cartItem.customizations, cartItem.itemQuantities);
            if (priced.error) {
                return Response.json({ error: `"${menuItem.name}" ${priced.error}. Please remove it and add it again.`, success: false }, { status: 400 });
            }
            // A required choice left out (how many wings, which drink) used to
            // go through at the base price - for option-priced items that was
            // £0 - and reached the kitchen with nothing to say what to make.
            const missing = missingRequired(menuItem, cartItem.customizations);
            if (missing.length) {
                return Response.json({ error: `Please choose ${missing.join(', ')} for "${menuItem.name}".`, code: 'MISSING_CHOICE', success: false }, { status: 400 });
            }
            const serverItemPrice = priced.unit;

            verifiedItems.push({
                menu_item_id: cartItem.menu_item_id,
                name: menuItem.name,
                price: serverItemPrice,          // server price — client value discarded
                quantity,
                customizations: cartItem.customizations || {},
                itemQuantities: cartItem.itemQuantities || {},
            });
        }

        // ── Compute totals server-side ────────────────────────────────────────
        const serverSubtotal = verifiedItems.reduce((sum, i) => sum + (i.price * i.quantity), 0);
        const serverTotal = serverSubtotal; // kiosk: no delivery fee, no discount

        // ── CARD AUTHORIZATION VERIFICATION ──────────────────────────────────
        // CRITICAL SECURITY: For card payments, we look up the trusted
        // KioskTerminalTransaction record written by processCardTerminal.
        // We do NOT trust paymentIntentId/terminalLabel/etc. from the request.
        let trustedTxRecord = null;
        if (isCardPayment) {
            const txRef = paymentIntentId; // treated as a lookup key only — not proof of payment

            if (!txRef || typeof txRef !== 'string') {
                console.error(`[KIOSK-CARD] Missing transaction reference for card order. restaurant=${restaurantId}`);
                return Response.json({
                    error: 'Card order rejected: missing transaction reference',
                    success: false,
                }, { status: 400 });
            }

            // Fetch the trusted server-side record
            const txRecords = await base44.asServiceRole.entities.KioskTerminalTransaction.filter({
                transaction_ref: txRef,
            });

            if (!txRecords?.length) {
                console.error(`[KIOSK-CARD] No terminal transaction record found for ref=${txRef} restaurant=${restaurantId}`);
                return Response.json({
                    error: 'Card order rejected: no terminal authorization record found. The terminal may not have completed authorization.',
                    success: false,
                }, { status: 400 });
            }

            trustedTxRecord = txRecords[0];

            // 1. Must be from same restaurant
            if (trustedTxRecord.restaurant_id !== restaurantId) {
                console.error(`[KIOSK-CARD] Restaurant mismatch: tx.restaurant=${trustedTxRecord.restaurant_id} order.restaurant=${restaurantId} ref=${txRef}`);
                return Response.json({
                    error: 'Card order rejected: authorization record does not match this restaurant',
                    success: false,
                }, { status: 400 });
            }

            // 2. Must be approved
            if (trustedTxRecord.status !== 'approved') {
                console.error(`[KIOSK-CARD] Non-approved transaction used: ref=${txRef} status=${trustedTxRecord.status}`);
                return Response.json({
                    error: `Card order rejected: transaction status is '${trustedTxRecord.status}', not 'approved'`,
                    success: false,
                }, { status: 400 });
            }

            // 3. Must not be redeemed (prevents double-order against same authorization)
            if (trustedTxRecord.status === 'redeemed') {
                console.error(`[KIOSK-CARD] Transaction already redeemed: ref=${txRef}`);
                return Response.json({
                    error: 'Card order rejected: this authorization has already been used to create an order',
                    success: false,
                }, { status: 409 });
            }

            // 4. Must not be expired
            if (trustedTxRecord.expires_at && new Date(trustedTxRecord.expires_at) < new Date()) {
                console.error(`[KIOSK-CARD] Expired transaction: ref=${txRef} expired_at=${trustedTxRecord.expires_at}`);
                return Response.json({
                    error: 'Card order rejected: terminal authorization has expired. Please start a new payment.',
                    success: false,
                }, { status: 400 });
            }

            // 5. Amount must match server-computed total (prevents partial-payment fraud)
            const amountDiff = Math.abs((trustedTxRecord.amount || 0) - serverTotal);
            if (amountDiff > AMOUNT_TOLERANCE_GBP) {
                console.error(`[KIOSK-CARD] Amount mismatch: authorized=£${trustedTxRecord.amount} server_total=£${serverTotal.toFixed(2)} diff=£${amountDiff.toFixed(4)} ref=${txRef}`);
                return Response.json({
                    error: `Card order rejected: authorized amount (£${trustedTxRecord.amount?.toFixed(2)}) does not match order total (£${serverTotal.toFixed(2)})`,
                    success: false,
                }, { status: 400 });
            }

            // 6. Mark as redeemed BEFORE creating the order (atomic guard against race conditions)
            await base44.asServiceRole.entities.KioskTerminalTransaction.update(trustedTxRecord.id, {
                status: 'redeemed',
                redeemed_at: new Date().toISOString(),
            });

            console.log(`[KIOSK-CARD] Authorization verified and redeemed: ref=${txRef} amount=£${trustedTxRecord.amount} restaurant=${restaurantId}`);
        }

        // ── Order number: sequential per restaurant per UK day ────────────────
        //
        // This was K- plus a random number from 9,000, with no uniqueness check.
        // At 200 kiosk orders a day there was roughly an 89% chance two customers
        // shared a number - and with no receipt printer, the number on screen is
        // the customer's ONLY record. Sequential numbers also read and shout more
        // easily at collection, which is why kiosks count up.
        const orderNum = await nextKioskOrderNumber(base44, restaurantId);

        // For card orders, use metadata from the trusted DB record (not request fields)
        const trustedTerminalLabel = trustedTxRecord?.terminal_label || terminalLabel || 'terminal';
        const trustedProvider = trustedTxRecord?.provider || terminalProvider || 'card_terminal';
        const trustedAuthTimestamp = trustedTxRecord?.authorized_at || terminalAuthTimestamp || new Date().toISOString();

        // ── Build safe order payload ──────────────────────────────────────────
        // Only fields we control — client cannot inject financial or status fields
        const orderPayload = {
            restaurant_id: restaurantId,
            restaurant_name: restaurant.name,
            order_number: orderNum,
            items: verifiedItems,
            subtotal: serverSubtotal,
            delivery_fee: 0,
            discount: 0,
            total: serverTotal,
            // Kiosk fixed fields — not client-supplied
            order_source: 'kiosk',
            payment_method: isCardPayment ? 'card' : 'pay_at_counter',
            payment_status: isCardPayment ? 'paid_card' : 'pending_payment',
            order_status: 'new',
            order_type: resolvedOrderType,
            notes: isCardPayment
                ? `Kiosk card order — terminal: ${trustedTerminalLabel} — provider: ${trustedProvider} — auth: ${trustedAuthTimestamp}`
                : 'Kiosk order — awaiting counter payment. Do not prepare until payment confirmed.',
            ...(isCardPayment && paymentIntentId ? { payment_intent_id: paymentIntentId } : {}),
            ...(idempotency_key ? { idempotency_key } : {}),
            ...(selectedTable?.id ? {
                table_id: selectedTable.id,
                table_number: selectedTable.table_number || `Table ${selectedTable.id}`,
            } : {}),
        };

        const order = await base44.asServiceRole.entities.Order.create(orderPayload);

        if (!order?.id) {
            // If card order: the tx record was already marked redeemed.
            // Log this carefully — staff may need to investigate.
            if (isCardPayment) {
                console.error(`[KIOSK-CARD] CRITICAL: Order entity creation failed AFTER redemption. ref=${paymentIntentId} restaurant=${restaurantId}`);
            } else {
                console.error('[KIOSK-ORDER] Entity create returned no ID for restaurant', restaurantId);
            }
            return Response.json({ error: 'Failed to create order', success: false }, { status: 500 });
        }

        // Update the terminal transaction record with the order ID (for reconciliation)
        if (isCardPayment && trustedTxRecord?.id) {
            base44.asServiceRole.entities.KioskTerminalTransaction.update(trustedTxRecord.id, {
                order_id: order.id,
            }).catch(e => console.warn('[KIOSK-CARD] Failed to back-link order to tx record:', e));
        }

        console.log(`[KIOSK-ORDER] Created: id=${order.id} num=${orderNum} restaurant=${restaurantId} total=£${serverTotal.toFixed(2)} items=${verifiedItems.length} type=${resolvedOrderType} payment=${isCardPayment ? 'card' : 'pay_at_counter'}`);

        return Response.json({ success: true, order }, { status: 201 });

    } catch (error) {
        console.error('[kioskCreateOrder] Unhandled error:', error);
        return Response.json({ error: 'Order creation failed. Please try again.', success: false }, { status: 500 });
    }
});