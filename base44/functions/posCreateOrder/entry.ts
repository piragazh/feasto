/**
 * posCreateOrder — POS order creation with server-side price and coupon verification
 *
 * COUPON STACKING POLICY (POS):
 *   - Up to 3 stackable coupon codes accepted per order (via coupon_codes array or comma-string)
 *   - All coupons must have stackable=true when more than 1 is applied
 *   - Duplicate codes rejected
 *   - Each coupon independently re-validated server-side
 *   - Discount application order: percentage first, then fixed (sorted by code asc)
 *   - Total coupon discount capped at 50% of server-computed subtotal
 *   - Mutual exclusion: coupon stack OR manual discount — not both
 *   - usage_count incremented server-side per coupon after order creation
 *   - Stored in Order.coupon_codes (array) + Order.coupon_code (first code, legacy compat)
 *
 * POS identity limitation:
 *   Walk-in orders without phone/email: only global usage_limit applies per coupon.
 *   This is a documented limitation of walk-in POS (SECURITY_AND_ABUSE_CONTROLS.md).
 */

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

const MAX_COUPONS_PER_ORDER = 3;
const MAX_COUPON_DISCOUNT_RATIO = 0.50; // 50% of subtotal cap

function _normalizePhone(phone) {
    if (!phone || typeof phone !== 'string') return null;
    let digits = phone.replace(/\D/g, '');
    if (!digits) return null;
    if (digits.startsWith('07') && digits.length === 11) digits = '44' + digits.slice(1);
    return digits.length >= 10 ? digits : null;
}
// loyalty-phone:start
// SYNC RULE: server copy of the loyalty phone rule in src/lib/loyalty-identity.js.
// Every copy must be identical to scripts/loyalty-phone.snippet.js;
// scripts/check-loyalty-identity.mjs enforces it and compares every copy with
// the library across UK, Sri Lankan and foreign numbers.
//
// A phone number is the customer's identity, so every place must reduce it to
// the SAME key. `country` is the restaurant's country (Restaurant.country):
//   UK (the default) - unchanged: 07123456789, +44 7123..., 0044..., 7123...
//                      all become 07123456789
//   Sri Lanka        - 0771234567, 771234567, 94771234567, +94 77 123 4567
//                      all become +94771234567
//   Any number typed with + or 00 keeps its own country: +33612345678
// Returns '' for anything too short to be a phone number.
const LOYALTY_PHONE_COUNTRY_CODES = { GB: '44', LK: '94' };
function normalizeUkPhone(phone, country = 'GB') {
    const raw = String(phone ?? '').trim();
    let digits = raw.replace(/\D/g, '');
    if (!digits) return '';
    let international = raw.startsWith('+');
    if (digits.startsWith('00')) { digits = digits.slice(2); international = true; }
    const c = typeof country === 'string' && country.trim() ? country.trim().toUpperCase() : 'GB';

    // UK in any international form stays in the UK national form.
    if (digits.startsWith('44') && digits.length >= 11 && (international || c === 'GB')) {
        digits = '0' + digits.slice(2);
        return digits.length >= 9 ? digits : '';
    }
    // Any other number typed with its country code keeps it.
    if (international) return digits.length >= 8 ? `+${digits}` : '';

    if (c === 'GB') {
        // A UK national number without its leading 0, e.g. 7123456789
        if (digits.length === 10 && digits.startsWith('7')) digits = '0' + digits;
        return digits.length >= 9 ? digits : '';
    }
    const cc = LOYALTY_PHONE_COUNTRY_CODES[c];
    if (!cc) return digits.length >= 9 ? digits : '';   // unknown country: digits as typed
    if (digits.startsWith(cc) && digits.length >= cc.length + 8) return `+${digits}`;
    if (digits.startsWith('0')) digits = digits.slice(1);
    return digits.length >= 7 ? `+${cc}${digits}` : '';
}

function phoneLoyaltyKey(phone, country = 'GB') {
    const n = normalizeUkPhone(phone, country);
    return n ? `phone:${n}` : null;
}
// loyalty-phone:end

function _normalizeEmail(email) {
    if (!email || typeof email !== 'string') return null;
    return email.trim().toLowerCase() || null;
}

/**
 * Verify a staff session token issued by posVerifyStaffPin.
 *
 * The acting staff member is read from this token, NEVER from the request body.
 * A client-supplied staff_id can be forged, which would make performance
 * reporting and the audit trail worthless - anyone could attribute their sales,
 * voids or discounts to somebody else.
 *
 * Returns the session payload, or null if absent, malformed, tampered with,
 * expired, or for a different restaurant.
 */
async function verifyStaffSession(token, restaurantId, at = new Date()) {
    try {
        if (!token || typeof token !== 'string') return null;
        const secret = Deno.env.get('STAFF_SESSION_SECRET');
        if (!secret) return null;          // unsigned tokens are never trusted

        const [body, sig] = token.split('.');
        if (!body || !sig) return null;

        const key = await crypto.subtle.importKey(
            'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
        );
        const expected = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
        const expectedHex = Array.from(new Uint8Array(expected))
            .map(b => b.toString(16).padStart(2, '0')).join('');

        // Constant-time comparison
        if (expectedHex.length !== sig.length) return null;
        let diff = 0;
        for (let i = 0; i < expectedHex.length; i++) diff |= expectedHex.charCodeAt(i) ^ sig.charCodeAt(i);
        if (diff !== 0) return null;

        const payload = JSON.parse(atob(body));
        if (payload.exp && new Date(payload.exp) < at) return null;
        if (restaurantId && payload.restaurant_id !== restaurantId) return null;
        return payload;
    } catch {
        return null;
    }
}

// ── Menu schedule (MIRROR of src/lib/pos-schedule-logic.js) ────────────────
// Functions are self-contained on this platform, so this is duplicated. Keep
// it in step: the tests in pos-schedule.test.js cover the src/ copy, and
// scripts/check-mirrors.mjs guards that this copy still exists.
// Times are the restaurant's LOCAL time - this server runs in UTC, so a naive
// comparison would be an hour wrong for the whole of British Summer Time.
const SCHEDULE_TZ = 'Europe/London';

function localClock(date, timeZone = SCHEDULE_TZ) {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date);
    const get = (t) => parts.find(p => p.type === t)?.value;
    const DAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return { day: DAYS[get('weekday')], minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

function toMinutes(hhmm) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
    if (!m) return null;
    const h = Number(m[1]), min = Number(m[2]);
    if (h > 23 || min > 59) return null;
    return h * 60 + min;
}

function isWithinWindow(w, date, timeZone = SCHEDULE_TZ) {
    if (!w) return false;
    const start = toMinutes(w.start), end = toMinutes(w.end);
    if (start === null || end === null) return false;
    const { day, minutes } = localClock(date, timeZone);
    const days = Array.isArray(w.days) && w.days.length ? w.days : [0, 1, 2, 3, 4, 5, 6];
    if (start === end) return days.includes(day);
    if (start < end) return days.includes(day) && minutes >= start && minutes < end;
    if (minutes >= start) return days.includes(day);
    return minutes < end && days.includes((day + 6) % 7);
}

function isItemAvailableNow(item, date, timeZone = SCHEDULE_TZ) {
    const ws = item?.availability_windows;
    if (!Array.isArray(ws) || ws.length === 0) return true;
    return ws.some(w => isWithinWindow(w, date, timeZone));
}

function scheduledPrice(base, item, date, timeZone = SCHEDULE_TZ) {
    const ws = item?.price_windows;
    let best = Number(base);
    if (!Array.isArray(ws) || ws.length === 0) return best;
    for (const w of ws) {
        // Empty price must be ignored, not read as zero - Number('') is 0, which
        // made an unfinished happy-hour window give the item away free.
        const raw = w?.price;
        if (raw === '' || raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) continue;
        const p = Number(raw);
        if (!Number.isFinite(p) || p < 0) continue;
        if (isWithinWindow(w, date, timeZone) && p < best) best = p;
    }
    return best;
}

// region-clock:start
// SYNC RULE: server copy of getRestaurantTimeZone (src/lib/region.js).
// Every copy must be identical to scripts/region-clock.snippet.js;
// scripts/check-region.mjs enforces it and compares it with region.js.
const REGION_CLOCK = { GB: 'Europe/London', LK: 'Asia/Colombo' };
function regionClockTz(restaurant) {
    const tz = typeof restaurant?.timezone === 'string' ? restaurant.timezone.trim() : '';
    if (tz && tz.toUpperCase() !== 'UTC') {
        try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return tz; } catch (_) { /* fall through */ }
    }
    const c = typeof restaurant?.country === 'string' ? restaurant.country.trim().toUpperCase() : '';
    return REGION_CLOCK[c] || 'Europe/London';
}
// region-clock:end

// region-limits:start
// SYNC RULE: server copy of the money limits in src/lib/region.js
// (managerDiscountMax, largeRefundFlag, aiCashLimit, loyaltySpendPerPoint,
// cashSignOffTolerance, cashMaxFloat) and the money prefix ("£" / "Rs "). Every copy must be identical to
// scripts/region-limits.snippet.js; scripts/check-region.mjs enforces it.
// No country, an unknown one, no restaurant or a failed lookup = the UK limits.
const REGION_LIMITS = {
    GB: { managerDiscountMax: 20, largeRefundFlag: 30, prefix: '£', aiCashLimit: 50, loyaltySpendPerPoint: 1, cashSignOffTolerance: 5, cashMaxFloat: 5000 },
    LK: { managerDiscountMax: 5000, largeRefundFlag: 10000, prefix: 'Rs ', aiCashLimit: 10000, loyaltySpendPerPoint: 100, cashSignOffTolerance: 500, cashMaxFloat: 500000 },
};
function regionLimits(restaurant) {
    const c = typeof restaurant?.country === 'string' ? restaurant.country.trim().toUpperCase() : '';
    return REGION_LIMITS[c] || REGION_LIMITS.GB;
}
async function restaurantForRegion(base44, restaurantId) {
    try {
        if (!restaurantId) return null;
        return (await base44.asServiceRole.entities.Restaurant.filter({ id: restaurantId }))?.[0] || null;
    } catch (_) {
        return null;
    }
}
// region-limits:end

// region-whole:start
// SYNC RULE: server copy of wholeMoney and roundDiscount (src/lib/region.js).
// Every copy must be identical to scripts/region-whole.snippet.js;
// scripts/check-region.mjs enforces it and compares it with region.js.
// Where cash has no small coins (Sri Lanka) a discount worked out from a
// percentage is a whole amount; everywhere else it is to the penny, as before.
const REGION_WHOLE_MONEY = { GB: false, LK: true };
function wholeMoney(restaurant) {
    const c = typeof restaurant?.country === 'string' ? restaurant.country.trim().toUpperCase() : '';
    return REGION_WHOLE_MONEY[c] === true;
}
function roundDiscount(amount, restaurant) {
    const n = Number(amount) || 0;
    return wholeMoney(restaurant) ? Math.round(n) : parseFloat(n.toFixed(2));
}
/** Over the manager's percentage? Compared as the money the till works out: 20% of 12.99 is 2.60, which is allowed. */
function overManagerPct(discount, subtotal, maxPct, restaurant) {
    return subtotal > 0 && discount > roundDiscount((subtotal * maxPct) / 100, restaurant) + 0.001;
}
// region-whole:end

// till-discount:start
// SYNC RULE: server copy of the rule in src/lib/till-discount.js. Every copy must be identical
// to scripts/till-discount.snippet.js; scripts/check-till-discount.mjs enforces it and compares
// it with the till. Needs regionLimits and overManagerPct (region-limits, region-whole).
//
// The till decides a discount on the spot, with no internet needed: a cashier alone up to the
// shop's own limit, above it with a manager's PIN. Here it is recorded: who gave it, and who
// stood behind it. The money has been taken by then, so nothing is refused or cut down: a
// discount nobody stood behind is kept as given and marked for a manager.
const CASHIER_PERCENT = 10;
const DISCOUNT_ROLES = { cashier: ['discount.apply'], manager: ['discount.apply', 'discount.over_limit'] };
function mayDiscount(restaurant, role, permission) {
    const map = restaurant?.role_permissions;
    const granted = (map && Object.keys(map).length > 0 ? map : DISCOUNT_ROLES)[role];
    return Array.isArray(granted) && granted.includes(permission);
}
/** The most a cashier may take off alone, in percent of the bill. 0 = a manager is always asked. */
function cashierPercent(restaurant) {
    const set = restaurant?.cashier_discount_percent;
    if (set === null || set === undefined || set === '' || !Number.isFinite(Number(set))) return CASHIER_PERCENT;
    return Math.min(100, Math.max(0, Math.round(Number(set))));
}
function withinCashierLimit(amount, subtotal, restaurant) {
    const pct = cashierPercent(restaurant);
    return pct > 0 && amount <= regionLimits(restaurant).managerDiscountMax + 0.001 && !overManagerPct(amount, subtotal, pct, restaurant);
}
/** Who stands behind this discount: { ok, by: the manager who approved it, note: what to tell one if nobody did, say: for the log }. */
async function discountStanding(base44, { restaurant, amount, subtotal, staff, approval }) {
    if (staff && mayDiscount(restaurant, staff.role, 'discount.over_limit')) return { ok: true };
    if (withinCashierLimit(amount, subtotal, restaurant) && (!staff || mayDiscount(restaurant, staff.role, 'discount.apply'))) return { ok: true };
    const id = typeof approval?.staff_id === 'string' ? approval.staff_id : '';
    if (id) {
        try {
            const m = (await base44.asServiceRole.entities.StaffMember.filter({ id, restaurant_id: restaurant.id }))?.[0];
            if (m && m.is_active !== false && mayDiscount(restaurant, m.role, 'discount.over_limit')) return { ok: true, by: { id: m.id, name: m.full_name }, say: approval.offline === true ? 'PIN checked on the till, no internet' : null };
        } catch (_) { /* not found = nobody stood behind it */ }
    }
    const pct = subtotal > 0 ? Math.round((amount / subtotal) * 1000) / 10 : 0;
    return { ok: false, note: `Discount ${regionLimits(restaurant).prefix}${Number(amount).toFixed(2)} (${pct}% of the bill) without a manager's approval`, say: "Without a manager's approval" };
}
// till-discount:end

// Till order numbers - server side of src/lib/pos-order-number.js. The till
// makes the number (P-023, P2-023 on till 2) so it is on the receipt that
// prints before this save finishes; a valid one is kept as sent. An order with
// no number (the waiter's phone, an older till) is numbered here, W-001 upwards:
// numbered as P- it took one the till was about to give to its next sale.
const TILL_NUMBER_RE = /^P(\d{0,2})-(\d{3,4})$/;
function dayOn(iso, timeZone) {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)); }
    catch (_) { return new Date(iso).toISOString().slice(0, 10); }
}
async function serverNumber(base44, restaurantId, timeZone) {
    const today = dayOn(new Date().toISOString(), timeZone);
    let max = 0;
    try {
        const rows = await base44.asServiceRole.entities.Order.filter({ restaurant_id: restaurantId, order_source: 'pos' }, '-created_date', 300);
        for (const o of rows || []) {
            const raw = String(o.created_date || '');
            if (dayOn(/Z|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw}Z`, timeZone) !== today) continue;
            const m = /^W-(\d{3,4})$/.exec(String(o.order_number || ''));
            if (m) max = Math.max(max, Number(m[1]));
        }
    } catch (_) { /* numbering must never stop a sale */ }
    return `W-${String(max + 1).padStart(3, '0')}`;
}

/**
 * Two phones sending in the same second both read W-007 as the last and both took
 * W-008. The one saved second moves on to the next. It must never stop an order.
 */
async function ownNumber(base44, order, timeZone) {
    let mine = order;
    try {
        for (let tries = 0; tries < 3; tries++) {
            const today = dayOn(new Date().toISOString(), timeZone);
            const same = await base44.asServiceRole.entities.Order.filter({ restaurant_id: mine.restaurant_id, order_number: mine.order_number }, '-created_date', 20);
            const before = (o) => String(o.created_date) < String(mine.created_date) || (o.created_date === mine.created_date && String(o.id) < String(mine.id));
            const day = (o) => dayOn(/Z|[+-]\d\d:?\d\d$/.test(String(o.created_date)) ? o.created_date : `${o.created_date}Z`, timeZone);
            if (!(same || []).some((o) => o.id !== mine.id && day(o) === today && before(o))) return mine;
            const order_number = await serverNumber(base44, mine.restaurant_id, timeZone);
            await base44.asServiceRole.entities.Order.update(mine.id, { order_number });
            mine = { ...mine, order_number };
        }
    } catch (_) { /* two orders with one number is better than no order */ }
    return mine;
}

/**
 * When a sale kept on a till with no connection was really taken, or null for
 * an ordinary one. Never in the future, and never older than 31 days: a tablet
 * with a wrong clock must not put today's sale in another month.
 */
function takenOffline(value) {
    if (!value) return null;
    const t = new Date(value).getTime();
    if (!Number.isFinite(t)) return null;
    const now = Date.now();
    return new Date(t > now || t < now - 31 * 24 * 60 * 60 * 1000 ? now : t);
}

/**
 * Who took it: the signed PIN session, judged at the time of the sale (it has
 * often run out by the time the connection returns). A PIN checked on the till
 * while offline has no signed session, so that staff member is looked up by id
 * instead - at this restaurant only - and marked as checked on the till.
 */
async function staffForSale(base44, body, restaurantId, takenAt) {
    const signed = await verifyStaffSession(body.staff_session, restaurantId, takenAt || new Date());
    if (signed) return signed;
    const id = takenAt && typeof body.offline_staff_id === 'string' ? body.offline_staff_id : '';
    if (!id) return null;
    try {
        const m = (await base44.asServiceRole.entities.StaffMember.filter({ id, restaurant_id: restaurantId }))?.[0];
        return m ? { staff_id: m.id, staff_name: m.full_name, role: m.role, checked_on_till: true } : null;
    } catch { return null; }
}

// Coupon date rules: MIRROR of src/lib/order-logic.js - a typed date means a
// whole day on the restaurant's clock (scripts/check-coupon-dates.mjs).
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

function zoneOffsetMinutes(t, timeZone) {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone, hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(t));
    const g = (k) => Number(parts.find(p => p.type === k).value);
    return (Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - t) / 60000;
}

/** Midnight on this clock at the start of a date-only value. */
function startOfDayIn(y, m, d, timeZone) {
    const guess = Date.UTC(y, m - 1, d, 0, 0, 0);
    let t = guess - zoneOffsetMinutes(guess, timeZone) * 60000;
    t = guess - zoneOffsetMinutes(t, timeZone) * 60000;      // second pass for clock-change days
    return t;
}

function couponValidFromInstant(value, timeZone = 'Europe/London') {
    const m = DATE_ONLY.exec(String(value || '').trim());
    if (!m) return new Date(value);
    return new Date(startOfDayIn(+m[1], +m[2], +m[3], timeZone));
}

function couponValidUntilInstant(value, timeZone = 'Europe/London') {
    const m = DATE_ONLY.exec(String(value || '').trim());
    if (!m) return new Date(value);
    // The last instant of that day: the next day's start, minus 1ms.
    const nextDay = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + 1));
    return new Date(startOfDayIn(nextDay.getUTCFullYear(), nextDay.getUTCMonth() + 1, nextDay.getUTCDate(), timeZone) - 1);
}

Deno.serve(async (req) => {
    try {
        const orderData = await req.json().catch(() => ({}));

        // Wake-up call from the till (src/lib/posWarmup.js), sent when a sale
        // starts so the first real save after a quiet spell isn't slowed by a
        // cold start. Answers before any auth or data access and returns nothing.
        if (orderData?.warmup === true) {
            return Response.json({ ok: true });
        }

        const base44 = createClientFromRequest(req);
        const user = await base44.auth.me();

        if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

        // Who is actually operating the till. Verified from the signed session
        // token; the request body's own staff fields are ignored entirely.
        // takenAt is set only for a table order kept on a till with no connection.
        const takenAt = orderData.offline_id ? takenOffline(orderData.offline_created_at) : null;
        const staffSession = await staffForSale(base44, orderData, orderData.restaurant_id, takenAt);

        // NOTE: `total` is deliberately NOT required.
        //
        // Two bugs lived in the old check `!orderData.total`:
        //  1. Sending a cart to a table (POSOrderEntry) submits no total at all -
        //     the bill is settled later - so every dine-in send failed with a
        //     400 "Missing required fields".
        //  2. `!total` is truthiness, so a legitimate £0.00 order (fully
        //     discounted, comp, staff meal) was rejected too.
        //
        // The client total is untrusted anyway: serverSubtotal/serverTotal are
        // recomputed from the live menu further down, so requiring it added no
        // safety - it only rejected valid orders.
        if (!orderData.restaurant_id || !Array.isArray(orderData.items) || orderData.items.length === 0) {
            return Response.json({ error: 'Missing required fields: restaurant and at least one item' }, { status: 400 });
        }

        // ── IDEMPOTENCY ───────────────────────────────────────────────────────
        // Offline table orders are queued locally and retried on reconnect. If a
        // previous attempt created the order but the response never reached the
        // client (network dropped mid-flight, tab closed, agent restarted), the
        // client will retry with the SAME offline_id. Without this check that
        // retry would create a duplicate order and the restaurant would make the
        // food twice. Return the already-created order instead.
        if (orderData.offline_id) {
            const existing = await base44.asServiceRole.entities.Order.filter({
                offline_id: orderData.offline_id,
            });
            if (existing?.length > 0) {
                console.log(`[POS-CREATE-ORDER] Duplicate suppressed — offline_id=${orderData.offline_id} already exists as order=${existing[0].id}`);
                return Response.json({ order: existing[0], isDuplicate: true });
            }
        }

        // The three reads this sale needs are independent, so they run together
        // rather than one after another (they were ~a second of the till's wait).
        // Nothing is written or returned until the tenant check below passes.
        //
        // Only the menu items actually in the cart are read, not the whole menu:
        // faster, and a large menu can no longer push a cart item past the
        // page limit and get a valid sale refused as "no longer on the menu".
        const cartMenuIds = [...new Set(orderData.items
            .map(i => String(i?.menu_item_id || ''))
            .filter(id => id && !id.startsWith('custom-')))];
        const [managers, restaurants, menuItems] = await Promise.all([
            user.role !== 'admin'
                ? base44.asServiceRole.entities.RestaurantManager.filter({ user_email: user.email, is_active: true })
                : Promise.resolve(null),
            base44.asServiceRole.entities.Restaurant.filter({ id: orderData.restaurant_id }),
            cartMenuIds.length > 0
                ? base44.asServiceRole.entities.MenuItem.filter({ restaurant_id: orderData.restaurant_id, id: { $in: cartMenuIds } })
                : Promise.resolve([]),
        ]);

        // TENANT CHECK
        if (user.role !== 'admin') {
            const hasAccess = (managers || []).some(m => m.restaurant_ids?.includes(orderData.restaurant_id));
            if (!hasAccess) {
                console.error(`[SECURITY] ${user.email} attempted to create order for restaurant ${orderData.restaurant_id}`);
                return Response.json({ error: 'Access denied to this restaurant' }, { status: 403 });
            }
        }

        // Verify restaurant
        if (!restaurants || restaurants.length === 0) {
            return Response.json({ error: 'Restaurant not found' }, { status: 404 });
        }
        // Item times and timed prices run on the restaurant's own clock
        // (UK unless its country says otherwise).
        const posTz = regionClockTz(restaurants[0]);

        // SKIP ITEM PRICE VALIDATION
        // POS is staff-operated terminal with local controls and audit trail.
        // Staff is responsible for menu maintenance and accurate pricing.
        // Trust staff-entered prices directly.
        console.log(`[POS] Using staff-entered prices (POS terminal security)`);

        // ── Price floor ────────────────────────────────────────────────────────
        //
        // This used to read "Use client-supplied items as-is": the main till
        // accepted whatever price the request carried, and never read the menu.
        // Kiosk and table ordering both reprice server-side; the POS did not.
        // Any modified request could ring any item at any price.
        //
        // FLOOR, NOT FULL RECOMPUTATION - deliberately, for now. Each item's
        // minimum legitimate price is computed from the live menu (with any
        // active timed price applied), and anything below it is refused. Options
        // and meal upgrades only ever ADD cost, so a genuine order is always at
        // or above the floor and cannot be broken by this. It blocks the real
        // loss vector - underpricing - and enforces the end of a happy hour even
        // if a till's screen is stale.
        //
        // What it does NOT do: verify that option surcharges are correct. That
        // needs the POS customization and meal-upgrade pricing mirrored here,
        // and getting that wrong would reprice legitimate orders - so it is a
        // separate, deliberate step rather than something rushed in here.
        // An order taken while offline is judged by the menu at the time it was taken:
        // breakfast ordered at 11:20 must not be refused because it synced at 11:40.
        const now = takenAt || new Date();
        const menuById = new Map((menuItems || []).map(m => [m.id, m]));

        // An offline table order has been served, and often paid for, by the time it
        // gets here: refusing it would strand the bill. It is kept as charged and
        // flagged for a manager, as syncOfflineOrder does for counter sales.
        const offlineFlags = [];
        const verifiedItems = [];
        for (const item of orderData.items) {
            const qty = Number(item.quantity || 1);
            if (!Number.isFinite(qty) || qty <= 0 || qty > 999) {
                return Response.json({ error: `Invalid quantity for ${item.name || 'an item'}` }, { status: 400 });
            }
            const claimed = Number(item.price);
            if (!Number.isFinite(claimed) || claimed < 0) {
                return Response.json({ error: `Invalid price for ${item.name || 'an item'}` }, { status: 400 });
            }

            const id = String(item.menu_item_id || '');

            // Custom items are a hand-keyed price by design, so there is no menu
            // price to check against. Bounded, and flagged for the audit trail.
            if (id.startsWith('custom-')) {
                verifiedItems.push({ ...item, price: claimed, quantity: qty, is_custom: true });
                continue;
            }

            const menuItem = menuById.get(id);
            if (!menuItem && takenAt) {
                offlineFlags.push(`${item.name || 'Unknown item'}: no longer on the menu`);
                verifiedItems.push({ ...item, price: claimed, quantity: qty });
                continue;
            }
            if (!menuItem) {
                // Deleted since the till loaded, or a forged id. Either way we
                // cannot price it, so refuse rather than guess.
                return Response.json({
                    error: `"${item.name || 'An item'}" is no longer on the menu. Refresh the till and try again.`,
                    stale_menu: true,
                }, { status: 409 });
            }
            if (!takenAt && (menuItem.is_available === false || !isItemAvailableNow(menuItem, now, posTz))) {
                return Response.json({
                    error: `"${menuItem.name}" isn't available at this time.`,
                    unavailable: true,
                }, { status: 409 });
            }

            const base = menuItem.pos_price != null ? menuItem.pos_price : menuItem.price;
            const floor = scheduledPrice(base, menuItem, now, posTz);

            // Penny tolerance for floating-point noise, never more.
            if (claimed + 0.005 < floor && takenAt) {
                const p = regionLimits(restaurants[0]).prefix;
                offlineFlags.push(`Price below menu: ${menuItem.name}: charged ${p}${claimed.toFixed(2)}, menu minimum ${p}${floor.toFixed(2)}`);
            } else if (claimed + 0.005 < floor) {
                console.warn(`[POS-PRICE] rejected underpriced line: ${menuItem.name} claimed=${claimed} floor=${floor} restaurant=${orderData.restaurant_id} user=${user.email}`);
                return Response.json({
                    error: `The price for "${menuItem.name}" has changed. Refresh the till and try again.`,
                    stale_price: true,
                }, { status: 409 });
            }

            // Name from the menu, not the request - receipts and kitchen tickets
            // should show what was actually sold.
            verifiedItems.push({ ...item, name: menuItem.name, price: claimed, quantity: qty });
        }

        // Food to be cooked now, on an order that also holds some for later (the waiter's
        // phone). Stamped here, not with the phone's clock: the kitchen screen takes a
        // LATER stamp as the next course being started, so a phone running fast would
        // have hidden the mains from the kitchen when they were started.
        for (const item of verifiedItems) {
            if (item.fired === true) item.fired_at = now.toISOString();
            else delete item.fired_at;
        }

        const serverSubtotal = verifiedItems.reduce((sum, i) => sum + (i.price * i.quantity), 0);

        // ── Manual discount ──────────────────────────────────────────────────────
        // Decided on the till, which says who approved it (till-discount above): the sale
        // is paid, so it is kept as it is and marked when nobody stood behind it. A till
        // not refreshed yet says nothing about it, and keeps the rules below.
        const MANAGER_MAX_PCT = 20;
        // Fixed cap in the restaurant's own currency (region-limits below); UK £20 as before.
        const MANAGER_MAX_FIXED = regionLimits(restaurants[0]).managerDiscountMax;
        const MONEY_PREFIX = regionLimits(restaurants[0]).prefix;
        let approvedDiscount = 0;
        const clientDiscount = typeof orderData.discount === 'number' ? orderData.discount : 0;
        const discountReasonCode = orderData.discount_reason_code || null;
        const tillDiscount = clientDiscount > 0 && orderData.discount_approval && typeof orderData.discount_approval === 'object';
        let standing = null;
        if (tillDiscount) {
            approvedDiscount = Math.min(clientDiscount, serverSubtotal);
            standing = await discountStanding(base44, {
                restaurant: restaurants[0], amount: approvedDiscount, subtotal: serverSubtotal,
                staff: staffSession, approval: orderData.discount_approval,
            });
        }
        const saleFlags = [...offlineFlags, ...(standing?.note ? [standing.note] : [])];

        // An invalid discount REJECTS the order rather than being silently zeroed.
        //
        // Zeroing looks safe for the business but is worse in practice: the
        // cashier has already quoted the discounted price to the customer, and
        // the order would be created - and the card charged - at full price with
        // nothing shown on screen. The customer is overcharged relative to what
        // they were told, and staff only find out if someone checks the receipt.
        //
        // Failing loudly lets staff get manager approval and retry, which is the
        // outcome everyone actually wants.
        if (clientDiscount > 0 && !tillDiscount) {
            if (!discountReasonCode) {
                console.warn(`[POS] discount ${clientDiscount} rejected — no reason_code. restaurant=${orderData.restaurant_id} user=${user.email}`);
                return Response.json({
                    error: 'A reason must be selected for a discount. Please re-apply the discount with a reason.',
                }, { status: 400 });
            }
            if (user.role === 'admin') {
                approvedDiscount = clientDiscount;
            } else {
                const pct = serverSubtotal > 0 ? (clientDiscount / serverSubtotal) * 100 : 0;
                if (overManagerPct(clientDiscount, serverSubtotal, MANAGER_MAX_PCT, restaurants[0]) || clientDiscount > MANAGER_MAX_FIXED) {
                    console.warn(`[POS] discount ${clientDiscount} exceeds manager threshold (${pct.toFixed(1)}%). Rejected. restaurant=${orderData.restaurant_id} user=${user.email}`);
                    return Response.json({
                        error: `This discount exceeds the manager limit (${MANAGER_MAX_PCT}% or ${MONEY_PREFIX}${MANAGER_MAX_FIXED}) and needs admin approval. The order has not been placed.`,
                        requires_admin: true,
                    }, { status: 403 });
                }
                approvedDiscount = clientDiscount;
            }
        }

        // ── Parse coupon input ───────────────────────────────────────────────────
        // Accept coupon_codes (array or comma-string) or legacy coupon_code (single)
        let inputCodes = [];
        if (Array.isArray(orderData.coupon_codes)) {
            inputCodes = orderData.coupon_codes.map(c => String(c).trim().toUpperCase()).filter(Boolean);
        } else if (orderData.coupon_codes) {
            inputCodes = String(orderData.coupon_codes).split(',').map(c => c.trim().toUpperCase()).filter(Boolean);
        } else if (orderData.coupon_code) {
            const single = String(orderData.coupon_code).trim().toUpperCase();
            if (single) inputCodes = [single];
        }

        // ── Mutual exclusion: coupon stack vs manual discount ────────────────────
        if (approvedDiscount > 0 && inputCodes.length > 0) {
            console.warn(`[POS-POLICY] Combination rejected: manual_discount=${approvedDiscount} + coupons=[${inputCodes.join(',')}]. restaurant=${orderData.restaurant_id} user=${user.email}`);
            return Response.json({
                error: 'A coupon and a manual discount cannot be applied to the same order. Remove one before proceeding.',
                policy: 'mutual_exclusion',
            }, { status: 400 });
        }

        // ── Coupon stack validation ──────────────────────────────────────────────
        let approvedCouponDiscount = 0;
        const approvedCouponCodes = [];
        const approvedCouponIds = [];
        const couponUsageCounts = [];

        if (inputCodes.length > 0) {
            // Max 3
            if (inputCodes.length > MAX_COUPONS_PER_ORDER) {
                return Response.json({ error: `A maximum of ${MAX_COUPONS_PER_ORDER} coupon codes can be applied per order` }, { status: 400 });
            }

            // No duplicates
            if (new Set(inputCodes).size !== inputCodes.length) {
                return Response.json({ error: 'Duplicate coupon codes are not allowed' }, { status: 400 });
            }

            const now = new Date();
            const normalizedPhone = _normalizePhone(orderData.phone || orderData.guest_phone);
            const normalizedEmail = _normalizeEmail(orderData.guest_email);

            const validatedCoupons = [];

            for (const code of inputCodes) {
                const coupons = await base44.asServiceRole.entities.Coupon.filter({ code });
                const coupon = coupons?.[0];

                if (!coupon || !coupon.is_active) {
                    return Response.json({ error: `Coupon "${code}" is not valid` }, { status: 400 });
                }

                // Restaurant scope
                if (coupon.restaurant_id && coupon.restaurant_id !== orderData.restaurant_id) {
                    return Response.json({ error: `Coupon "${code}" is not valid for this restaurant` }, { status: 400 });
                }

                // A loyalty reward belongs to the customer who earned it. Online
                // checkout checked this; the till did not, so anyone holding a
                // reward code could spend it here. The customer is matched by the
                // shared loyalty phone rule (loyalty-phone markers), read the way
                // this restaurant's country writes numbers.
                const rewardOwner = String(coupon.loyalty_owner || '').trim().toLowerCase();
                if (rewardOwner) {
                    const posCountry = restaurants[0]?.country || 'GB';
                    const customerKeys = [
                        phoneLoyaltyKey(orderData.phone || orderData.guest_phone || orderData.customer_phone, posCountry),
                        orderData.guest_email ? `email:${String(orderData.guest_email).trim().toLowerCase()}` : null,
                        orderData.customer_email ? `email:${String(orderData.customer_email).trim().toLowerCase()}` : null,
                    ].filter(Boolean).map(k => k.toLowerCase());
                    if (!customerKeys.includes(rewardOwner)) {
                        return Response.json({
                            error: customerKeys.length
                                ? `Coupon "${code}" is a loyalty reward for a different customer`
                                : `Coupon "${code}" is a loyalty reward - add the customer's phone number to use it`,
                            code: 'REWARD_NOT_YOURS',
                        }, { status: 400 });
                    }
                }

                // Date range
                if (coupon.valid_from && couponValidFromInstant(coupon.valid_from, posTz) > now) {
                    return Response.json({ error: `Coupon "${code}" is not yet valid` }, { status: 400 });
                }
                if (coupon.valid_until && couponValidUntilInstant(coupon.valid_until, posTz) < now) {
                    return Response.json({ error: `Coupon "${code}" has expired` }, { status: 400 });
                }
                if (coupon.expires_at && new Date(coupon.expires_at) < now) {
                    return Response.json({ error: `Coupon "${code}" has expired` }, { status: 400 });
                }

                // Minimum spend
                if (coupon.minimum_order && serverSubtotal < coupon.minimum_order) {
                    return Response.json({ error: `Minimum order of ${MONEY_PREFIX}${coupon.minimum_order.toFixed(2)} required for coupon "${code}"` }, { status: 400 });
                }

                // Global usage_limit
                if (coupon.usage_limit && (coupon.usage_count || 0) >= coupon.usage_limit) {
                    return Response.json({ error: `Coupon "${code}" has reached its usage limit` }, { status: 400 });
                }

                // Per-customer limit (when identity available)
                // COMPATIBILITY: query both legacy coupon_code field and new coupon_codes array,
                // deduplicate by order ID to avoid double-counting orders that have both fields set.
                const perCustomerLimit = coupon.per_customer_limit ?? 1;
                if (perCustomerLimit > 0 && (normalizedPhone || normalizedEmail)) {
                    async function posCountUniqueBothFields(identityFilter) {
                        // $all with a single-element array is the correct Base44 operator for
                        // "array field contains this value". $contains is NOT supported.
                        const [legacyOrders, arrayOrders] = await Promise.all([
                            base44.asServiceRole.entities.Order.filter({ ...identityFilter, coupon_code: code }),
                            base44.asServiceRole.entities.Order.filter({ ...identityFilter, coupon_codes: { $all: [code] } }),
                        ]);
                        const ids = new Set();
                        for (const o of (legacyOrders || [])) ids.add(o.id);
                        for (const o of (arrayOrders || [])) ids.add(o.id);
                        return ids.size;
                    }

                    let customerUsageCount = 0;
                    if (normalizedPhone) {
                        const c = await posCountUniqueBothFields({ phone: normalizedPhone });
                        customerUsageCount = Math.max(customerUsageCount, c);
                    }
                    if (normalizedEmail) {
                        const c = await posCountUniqueBothFields({ guest_email: normalizedEmail });
                        customerUsageCount = Math.max(customerUsageCount, c);
                    }
                    if (customerUsageCount >= perCustomerLimit) {
                        return Response.json({ error: `Coupon "${code}" has already been used the maximum number of times for this customer` }, { status: 400 });
                    }
                }
                // No identity → global limit only (walk-in limitation — documented)

                // Compute raw discount
                let rawDiscount = 0;
                if (coupon.discount_type === 'percentage') {
                    const pct = Math.min(coupon.discount_value || 0, 100);
                    rawDiscount = (serverSubtotal * pct) / 100;
                    if (coupon.max_discount) rawDiscount = Math.min(rawDiscount, coupon.max_discount);
                } else if (coupon.discount_type === 'fixed') {
                    rawDiscount = coupon.discount_value || 0;
                }
                // free_delivery / free_item / bogo: 0 monetary discount; caller handles non-monetary

                validatedCoupons.push({ coupon, rawDiscount });
            }

            // Stacking check: if >1 coupon, all must be stackable=true
            if (validatedCoupons.length > 1) {
                const nonStackable = validatedCoupons.filter(vc => !vc.coupon.stackable);
                if (nonStackable.length > 0) {
                    const codes = nonStackable.map(vc => vc.coupon.code).join(', ');
                    return Response.json({
                        error: `The following coupon(s) cannot be combined: ${codes}. Only stackable coupons may be used together.`,
                    }, { status: 400 });
                }
            }

            // Deterministic application order: percentage first, then fixed; sorted by code asc
            const percentageCoupons = validatedCoupons.filter(vc => vc.coupon.discount_type === 'percentage').sort((a, b) => a.coupon.code.localeCompare(b.coupon.code));
            const otherCoupons = validatedCoupons.filter(vc => vc.coupon.discount_type !== 'percentage').sort((a, b) => a.coupon.code.localeCompare(b.coupon.code));
            const orderedCoupons = [...percentageCoupons, ...otherCoupons];

            // A loyalty reward the customer paid for with points (owner-locked,
            // never stackable) is worth its full value up to the subtotal: a free
            // milkshake on a small order must not be cut to half price. Every
            // other coupon keeps the 50% cap.
            const soleLoyaltyReward = orderedCoupons.length === 1 && !!orderedCoupons[0].coupon.loyalty_owner;
            const maxCouponDiscount = soleLoyaltyReward ? serverSubtotal : serverSubtotal * MAX_COUPON_DISCOUNT_RATIO;
            let accumulated = 0;

            for (const vc of orderedCoupons) {
                const remaining = maxCouponDiscount - accumulated;
                const contribution = Math.min(vc.rawDiscount, remaining);
                accumulated += contribution;
                approvedCouponCodes.push(vc.coupon.code);
                approvedCouponIds.push(vc.coupon.id);
                couponUsageCounts.push(vc.coupon.usage_count || 0);
                console.log(`[POS-COUPON] Applied code="${vc.coupon.code}" type=${vc.coupon.discount_type} contribution=£${contribution.toFixed(2)}`);
            }
            approvedCouponDiscount = roundDiscount(accumulated, restaurants[0]);
        }

        // Total discount = manual XOR coupon (mutually exclusive, enforced above)
        const totalDiscount = approvedDiscount + approvedCouponDiscount;
        const deliveryFee = typeof orderData.delivery_fee === 'number' ? orderData.delivery_fee : 0;
        const serverTotal = Math.max(0, serverSubtotal + deliveryFee - totalDiscount);

        // ── Tip ──────────────────────────────────────────────────────────────
        // Mirrors validateTip in src/lib/pos-money-logic.js.
        // Validated HERE, not only in the UI - otherwise a crafted request could
        // record an arbitrary tip. Rejected rather than clamped: silently reducing
        // a tip would charge the customer an amount they never agreed to.
        // Stored beside total, never inside it - tips are not revenue.
        // A phone order the customer pays for when it is handed over: no money has been
        // taken, whatever else was sent. posSettleTable records it when it is. Kept as a
        // cash order, as online ones are, so a driver is told what to collect.
        const payOn = orderData.pay_on === orderData.order_type && ['collection', 'delivery'].includes(orderData.pay_on) ? orderData.pay_on : undefined;
        let tipAmount = 0;
        if (!payOn && orderData.tip_amount !== undefined && orderData.tip_amount !== null && orderData.tip_amount !== '') {
            const t = Number(orderData.tip_amount);
            if (!Number.isFinite(t) || t < 0) {
                return Response.json({ error: 'Invalid tip amount' }, { status: 400 });
            }
            tipAmount = Math.round(t * 100) / 100;
            if (tipAmount > serverTotal && tipAmount > 0) {
                return Response.json({
                    error: 'The tip is larger than the bill. Please check the amount.',
                }, { status: 400 });
            }
        }

        // ── Tender breakdown ────────────────────────────────────────────────────
        //
        // Split payments used to be stored as payment_method 'cash' for the WHOLE
        // bill, the real breakdown living only in free-text notes. A £10 cash +
        // £20 card bill therefore counted as £30 of cash: the drawer looked £20
        // short, the staff member was blamed for money that went on a card, and
        // the Reports cash/card split was wrong for every split payment.
        //
        // Card is taken as the exact figure - card terminals never give change -
        // and cash is DERIVED as the remainder. That guarantees
        // cash_amount + card_amount === total + tip, so the drawer and the bill
        // can never disagree, whatever rounding the client did.
        //
        // Left unset for an unpaid table send (no tender yet) and for old clients
        // that do not send card_amount, which the cash logic then treats as
        // legacy rather than guessing.
        let cashAmount;
        let cardAmount;
        if (!payOn && orderData.payment_method && orderData.card_amount !== undefined && orderData.card_amount !== null) {
            const owed = Math.round((serverTotal + tipAmount) * 100) / 100;
            const card = Number(orderData.card_amount);
            if (!Number.isFinite(card) || card < 0) {
                return Response.json({ error: 'Invalid card amount' }, { status: 400 });
            }
            cardAmount = Math.min(Math.round(card * 100) / 100, owed);
            cashAmount = Math.round((owed - cardAmount) * 100) / 100;
        }

        // Strip spoofable / computed fields
        const {
            created_by: _cb,
            discount: _d,
            total: _t,
            subtotal: _s,
            platform_commission_amount: _pc,
            restaurant_earnings: _re,
            coupon_code: _cc,
            coupon_codes: _ccs,
            staff_session: _ss,
            offline_staff_id: _osi,
            offline_created_at: _oca,
            refunds: _rf,
            till_refunded: _tr,
            last_refund_at: _lr,
            refund_amount: _ra,
            pay_on: _po,
            discount_approval: _da,
            ...safeOrderData
        } = orderData;

        // Whitelist of valid initial POS statuses — prevents clients from
        // jumping the order lifecycle (e.g. directly to 'delivered'/'cancelled')
        const ALLOWED_POS_STATUSES = ['confirmed', 'preparing'];
        const orderStatus = ALLOWED_POS_STATUSES.includes(orderData.status)
            ? orderData.status
            : 'confirmed';

        // Marketing consent asked verbally by the cashier. Only explicit true counts; who captured
        // it comes from the verified staff session, never the client.
        const mo = orderData.marketing_opt_in && typeof orderData.marketing_opt_in === 'object' ? orderData.marketing_opt_in : null;
        const marketingOptIn = mo && (mo.sms === true || mo.whatsapp === true)
            ? {
                sms: mo.sms === true,
                whatsapp: mo.whatsapp === true,
                email: false,
                method: 'pos_verbal',
                wording_version: 'pos_v1',
                captured_by: staffSession?.staff_name || user?.email || null,
            }
            : undefined;

        const numberedByTill = TILL_NUMBER_RE.test(String(orderData.order_number || ''));
        const orderNumber = numberedByTill
            ? String(orderData.order_number)
            : await serverNumber(base44, orderData.restaurant_id, posTz);

        const created = await base44.asServiceRole.entities.Order.create({
            ...safeOrderData,
            order_number: orderNumber,
            ...(takenAt ? {
                offline_created: true,
                offline_created_at: takenAt.toISOString(),
                offline_synced_at: new Date().toISOString(),
                offline_created_by: staffSession?.staff_id || user.email,
                offline_created_by_name: staffSession?.staff_name || undefined,
                offline_created_by_role: staffSession?.role || undefined,
            } : {}),
            ...(saleFlags.length ? { needs_review: true, sync_validation_notes: saleFlags.join('; ') } : {}),
            marketing_opt_in: marketingOptIn,
            // Stamp the channel server-side. The Order entity defaults
            // order_source to 'online', and neither the POS client nor this
            // function was setting it - so every till sale was recorded as an
            // online order. That corrupts channel reporting and would make the
            // POS raise a "new online order" alert for its own sales.
            order_source: 'pos',
            // Staff attribution, taken from the VERIFIED session only. If the
            // session is missing or invalid the order still completes - refusing
            // a sale because a token expired would stop the restaurant trading -
            // but it is recorded as unattributed rather than trusting the client.
            tip_amount: tipAmount,
            cash_amount: cashAmount,
            card_amount: cardAmount,
            terminal: Number.isInteger(Number(orderData.terminal)) ? Number(orderData.terminal) : undefined,
            tip_method: tipAmount > 0 ? (orderData.tip_method === 'card' ? 'card' : 'cash') : undefined,
            staff_id: staffSession?.staff_id || undefined,
            staff_name: staffSession?.staff_name || undefined,
            staff_role: staffSession?.role || undefined,
            // Record whether money has actually been taken.
            //
            // payment_status defaults to 'pending_payment' and nothing was ever
            // setting it, so EVERY POS order - including completed cash sales -
            // sat as unpaid forever. That made it impossible to tell a paid
            // takeaway from an open table tab, and meant a dine-in order could be
            // marked collected with no payment and nothing to flag it.
            //
            // A cart sent to a table is genuinely unpaid (the bill is settled
            // later), so it stays pending. Anything created with a payment method
            // has been paid at the counter.
            ...(payOn ? { pay_on: payOn } : {}),
            payment_status: payOn ? 'pending_payment' : orderData.payment_status
                || (orderData.payment_method ? (orderData.payment_method === 'card' ? 'paid_card' : 'payment_confirmed') : 'pending_payment'),
            items: verifiedItems,
            subtotal: serverSubtotal,
            discount: totalDiscount,
            discount_reason_code: approvedDiscount > 0 ? discountReasonCode : undefined,
            // Array (new) + first code in legacy singular field
            coupon_codes: approvedCouponCodes.length > 0 ? approvedCouponCodes : undefined,
            coupon_code: approvedCouponCodes.length > 0 ? approvedCouponCodes[0] : undefined,
            total: serverTotal,
            status: orderStatus,
            // `|| 'cash'` would turn an explicit null into a cash sale. A cart
            // sent to a table (from the POS or the waiter app) has NO tender yet -
            // the bill is settled later - and recording it as cash makes an unpaid
            // table order look like money already taken.
            payment_method: payOn ? 'cash' : orderData.payment_method ?? undefined,
            order_type: orderData.order_type || 'collection'
        });
        const order = numberedByTill ? created : await ownNumber(base44, created, posTz);

        // Increment usage_count per coupon server-side
        for (let i = 0; i < approvedCouponIds.length; i++) {
            const couponId = approvedCouponIds[i];
            const snapshotCount = couponUsageCounts[i];
            try {
                const freshCoupons = await base44.asServiceRole.entities.Coupon.filter({ id: couponId });
                const freshCoupon = freshCoupons?.[0];
                if (freshCoupon) {
                    await base44.asServiceRole.entities.Coupon.update(couponId, {
                        usage_count: (freshCoupon.usage_count || 0) + 1,
                    });
                }
            } catch (couponErr) {
                console.error(`[POS-COUPON] Failed to increment usage_count for coupon ${couponId} on order ${order.id}:`, couponErr.message);
            }
        }

        const discountSource = approvedCouponCodes.length > 0
            ? `coupons:[${approvedCouponCodes.join(',')}]`
            : approvedDiscount > 0 ? `manual_discount:${discountReasonCode}` : 'none';
        console.log(`[POS] Order created: ${order.id} restaurant=${orderData.restaurant_id} total=£${serverTotal.toFixed(2)} discount_source=${discountSource} by=${user.email}`);

        // ── Audit money given away ──────────────────────────────────────────────
        //
        // Discounts were applied here and logged nowhere persistent - only to the
        // console, which is gone by the next deploy. A manual discount is exactly
        // what an exceptions report exists to show: who gave money off, how much,
        // on which order, and why.
        //
        // Coupons are logged too but distinguished: a customer redeeming a
        // published code is routine, a staff member keying a manual discount is
        // the thing an owner reviews.
        if (approvedDiscount > 0 || approvedCouponDiscount > 0) {
            try {
                const parts = [];
                if (approvedDiscount > 0) parts.push(`Manual ${MONEY_PREFIX}${approvedDiscount.toFixed(2)}`);
                if (approvedCouponDiscount > 0) parts.push(`Coupon ${MONEY_PREFIX}${approvedCouponDiscount.toFixed(2)}`);
                await base44.asServiceRole.entities.PosAuditLog.create({
                    restaurant_id: orderData.restaurant_id,
                    action: approvedDiscount > 0 ? 'discount.apply' : 'coupon.apply',
                    outcome: standing?.by ? 'overridden' : 'allowed',
                    ...(standing?.by ? { authorised_by_staff_id: standing.by.id, authorised_by_name: standing.by.name } : {}),
                    staff_id: staffSession?.staff_id,
                    staff_name: staffSession?.staff_name,
                    staff_role: staffSession?.role,
                    order_id: order.id,
                    amount: approvedDiscount + approvedCouponDiscount,
                    reason: discountReasonCode || undefined,
                    detail: [
                        parts.join(' + '),
                        `on subtotal ${MONEY_PREFIX}${serverSubtotal.toFixed(2)}`,
                        standing?.say,
                        !staffSession ? 'No staff session - unattributed' : null,
                    ].filter(Boolean).join(' · '),
                });
            } catch (auditErr) {
                // Never fail a completed sale because the audit write failed.
                console.warn('[AUDIT] Could not persist discount entry:', auditErr?.message);
            }
        }

        return Response.json({ order });
    } catch (error) {
        console.error('[POS] posCreateOrder error:', error);
        return Response.json({ error: 'Order creation failed. Please try again.' }, { status: 500 });
    }
});