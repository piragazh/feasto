import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

/** Mirrors order-logic.js: normalizePhone */
function _normalizePhone(phone) {
    if (!phone || typeof phone !== 'string') return null;
    let digits = phone.replace(/\D/g, '');
    if (!digits) return null;
    if (digits.startsWith('07') && digits.length === 11) {
        digits = '44' + digits.slice(1);
    }
    return digits.length >= 10 ? digits : null;
}

/** Mirrors order-logic.js: normalizeEmail */
function _normalizeEmail(email) {
    if (!email || typeof email !== 'string') return null;
    return email.trim().toLowerCase() || null;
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

// At most half the bill, as posCreateOrder and posValidateCoupon apply it.
const MAX_COUPON_DISCOUNT_RATIO = 0.50;

/** Who is on the till: from the signed PIN session only (see posCreateOrder). */
async function verifyStaffSession(token, restaurantId, at = new Date()) {
    try {
        if (!token || typeof token !== 'string') return null;
        const secret = Deno.env.get('STAFF_SESSION_SECRET');
        if (!secret) return null;
        const [body, sig] = token.split('.');
        if (!body || !sig) return null;
        const key = await crypto.subtle.importKey(
            'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
        );
        const expected = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
        const hex = Array.from(new Uint8Array(expected)).map(b => b.toString(16).padStart(2, '0')).join('');
        if (hex.length !== sig.length) return null;
        let diff = 0;
        for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ sig.charCodeAt(i);
        if (diff !== 0) return null;
        const payload = JSON.parse(atob(body));
        if (payload.exp && new Date(payload.exp) < at) return null;
        if (restaurantId && payload.restaurant_id !== restaurantId) return null;
        return payload;
    } catch { return null; }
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
        const base44 = createClientFromRequest(req);
        const user = await base44.auth.me();

        if (!user) {
            return Response.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const offlineOrderData = await req.json();

        if (!offlineOrderData.restaurant_id || !offlineOrderData.items || typeof offlineOrderData.total !== 'number') {
            return Response.json({ error: 'Missing required fields' }, { status: 400 });
        }

        // TENANT CHECK
        if (user.role !== 'admin') {
            const managers = await base44.asServiceRole.entities.RestaurantManager.filter({
                user_email: user.email,
                is_active: true
            });
            const hasAccess = managers.some(m => m.restaurant_ids?.includes(offlineOrderData.restaurant_id));
            if (!hasAccess) {
                console.error(`[SECURITY] ${user.email} attempted to sync offline order for restaurant ${offlineOrderData.restaurant_id}`);
                return Response.json({ error: 'Access denied to this restaurant' }, { status: 403 });
            }
        }

        // Idempotency check — prevent duplicate sync on retry using the stable offline_id UUID
        const offlineId = offlineOrderData.offline_id;
        if (offlineId) {
            const existingWithOfflineId = await base44.asServiceRole.entities.Order.filter({
                offline_id: offlineId,
            });
            if (existingWithOfflineId?.length > 0) {
                const existing = existingWithOfflineId[0];
                console.log(`[OFFLINE-SYNC] Duplicate suppressed — offline_id=${offlineId} already synced as order=${existing.id}`);
                return Response.json({
                    order: existing,
                    isDuplicate: true,
                    needs_review: existing.needs_review || false,
                }, { status: 200 });
            }
        }

        // Verify restaurant exists
        let restaurants;
        try {
            restaurants = await base44.asServiceRole.entities.Restaurant.filter({ id: offlineOrderData.restaurant_id });
        } catch (_) {
            restaurants = [];
        }
        if (!restaurants || restaurants.length === 0) {
            return Response.json({ error: 'Restaurant not found' }, { status: 404 });
        }

        // SECURITY: Verify item prices against current menu
        const menuItems = await base44.asServiceRole.entities.MenuItem.filter({ restaurant_id: offlineOrderData.restaurant_id });
        const menuMap = new Map(menuItems.map(i => [i.id, i]));

        // ── Price check for an ALREADY-PAID order ──────────────────────────────
        //
        // This used to OVERWRITE each line with the base menu price:
        //     price: menuItem.pos_price ?? menuItem.price
        // which threw away every option surcharge. A 12" pizza with toppings was
        // recorded at its 7" base price. The customer had paid in full, so the
        // money was in the drawer while the order said otherwise - every
        // customised item sold during an outage was under-recorded, and the till
        // reconciled OVER with no explanation. The comment claimed it verified
        // prices; it replaced them.
        //
        // Now the same floor as posCreateOrder, with two deliberate differences:
        //
        //  1. Evaluated at the time the order was TAKEN, not when it syncs. A
        //     happy-hour sale at 18:30 synced at 20:00 must be judged against
        //     18:30, or a legitimate discounted sale looks like underpricing.
        //
        //  2. A line below the floor is FLAGGED, not rejected. The live path can
        //     refuse because no money has changed hands yet. Here it already has:
        //     refusing would lose a completed sale whose cash is in the drawer.
        //     The charged price is recorded as-is so records match the drawer,
        //     and the discrepancy goes to the audit log for review.
        //
        const pricedAt = takenOffline(offlineOrderData.created_at) || new Date();
        const shopTz = regionClockTz(restaurants[0]);
        const staff = await staffForSale(base44, offlineOrderData, offlineOrderData.restaurant_id, pricedAt);
        const priceFlags = [];

        const verifiedItems = offlineOrderData.items.map(cartItem => {
            const claimed = Number(cartItem.price);
            const safeClaimed = Number.isFinite(claimed) && claimed >= 0 ? claimed : 0;
            const id = String(cartItem.menu_item_id || '');

            if (id.startsWith('custom-')) {
                return { ...cartItem, price: safeClaimed, is_custom: true };
            }

            const menuItem = menuMap.get(cartItem.menu_item_id);
            if (!menuItem) {
                // Deleted since the sale. Keep what was charged; flag it.
                priceFlags.push(`${cartItem.name || 'Unknown item'}: no longer on the menu`);
                return { ...cartItem, price: safeClaimed };
            }

            const base = menuItem.pos_price != null ? menuItem.pos_price : menuItem.price;
            const floor = scheduledPrice(base, menuItem, pricedAt, regionClockTz(restaurants[0]));
            if (safeClaimed + 0.005 < floor) {
                priceFlags.push(`${menuItem.name}: charged ${regionLimits(restaurants[0]).prefix}${safeClaimed.toFixed(2)}, menu minimum ${regionLimits(restaurants[0]).prefix}${floor.toFixed(2)}`);
            }
            // Record what was ACTUALLY charged - options included - so the order
            // matches the cash in the drawer.
            return { ...cartItem, name: menuItem.name, price: safeClaimed };
        });

        const serverSubtotal = verifiedItems.reduce((sum, i) => sum + (i.price * (i.quantity || 1)), 0);

        // ── The discount, as it was given ──────────────────────────────────────
        // The customer has paid and gone. This used to cut a discount down to the limit,
        // or drop one with no reason, and the sale then said more than was in the drawer.
        // It is kept as it was given, and marked when nobody stood behind it.
        const clientDiscount = typeof offlineOrderData.discount === 'number' ? offlineOrderData.discount : 0;
        const discountReasonCode = offlineOrderData.discount_reason_code || null;
        const approvedDiscount = clientDiscount > 0 ? Math.min(clientDiscount, serverSubtotal) : 0;
        const standing = approvedDiscount > 0 ? await discountStanding(base44, {
            restaurant: restaurants[0], amount: approvedDiscount, subtotal: serverSubtotal, staff, approval: offlineOrderData.discount_approval,
        }) : null;

        // ── OFFLINE COUPON RE-VALIDATION ───────────────────────────────────────
        // Offline mode should block coupons entirely (new policy), but in case an offline
        // order somehow has a coupon code (e.g., legacy sync, or UI bypass), re-validate.
        let approvedCouponDiscount = 0;
        let approvedCouponCode = null;
        let approvedCouponId = null;
        let couponValidationNote = null;

        const rawCouponCode = typeof offlineOrderData.coupon_code === 'string' ? offlineOrderData.coupon_code.trim().toUpperCase() : null;

        if (rawCouponCode) {
            if (rawCouponCode.includes(',')) {
                console.warn(`[OFFLINE-SYNC] Multiple coupons rejected. restaurant=${offlineOrderData.restaurant_id} user=${user.email}`);
                couponValidationNote = 'Offline coupon validation: multiple codes not allowed';
                approvedCouponCode = null;
            } else {
                const coupons = await base44.asServiceRole.entities.Coupon.filter({ code: rawCouponCode });
                const coupon = coupons?.[0];

                if (!coupon || !coupon.is_active) {
                    couponValidationNote = `Coupon "${rawCouponCode}" is not active or does not exist`;
                    console.warn(`[OFFLINE-SYNC] ${couponValidationNote}. restaurant=${offlineOrderData.restaurant_id} user=${user.email}`);
                } else if (coupon.restaurant_id && coupon.restaurant_id !== offlineOrderData.restaurant_id) {
                    couponValidationNote = `Coupon "${rawCouponCode}" is not valid for this restaurant`;
                    console.warn(`[OFFLINE-SYNC] ${couponValidationNote}. restaurant=${offlineOrderData.restaurant_id} user=${user.email}`);
                } else {
                    // Date range checks, at the time of the sale: the customer has
                    // already paid, and a coupon that ran out before the connection
                    // came back was still good when it was used.
                    const now = pricedAt;
                    if (coupon.valid_from && couponValidFromInstant(coupon.valid_from, shopTz) > now) {
                        couponValidationNote = `Coupon "${rawCouponCode}" is not yet valid`;
                        console.warn(`[OFFLINE-SYNC] ${couponValidationNote}. restaurant=${offlineOrderData.restaurant_id} user=${user.email}`);
                    } else if (coupon.valid_until && couponValidUntilInstant(coupon.valid_until, shopTz) < now) {
                        couponValidationNote = `Coupon "${rawCouponCode}" has expired (valid_until)`;
                        console.warn(`[OFFLINE-SYNC] ${couponValidationNote}. restaurant=${offlineOrderData.restaurant_id} user=${user.email}`);
                    } else if (coupon.expires_at && new Date(coupon.expires_at) < now) {
                        couponValidationNote = `Coupon "${rawCouponCode}" has expired (expires_at)`;
                        console.warn(`[OFFLINE-SYNC] ${couponValidationNote}. restaurant=${offlineOrderData.restaurant_id} user=${user.email}`);
                    } else if (coupon.minimum_order && serverSubtotal < coupon.minimum_order) {
                        couponValidationNote = `Coupon "${rawCouponCode}" requires minimum order ${regionLimits(restaurants[0]).prefix}${coupon.minimum_order.toFixed(2)}`;
                        console.warn(`[OFFLINE-SYNC] ${couponValidationNote}. restaurant=${offlineOrderData.restaurant_id} user=${user.email}`);
                    } else if (coupon.usage_limit && (coupon.usage_count || 0) >= coupon.usage_limit) {
                        couponValidationNote = `Coupon "${rawCouponCode}" has reached its usage limit`;
                        console.warn(`[OFFLINE-SYNC] ${couponValidationNote}. restaurant=${offlineOrderData.restaurant_id} user=${user.email}`);
                    } else {
                        // Per-customer limit check
                        const perCustomerLimit = coupon.per_customer_limit ?? 1;
                        if (perCustomerLimit > 0) {
                            const normalizedPhone = _normalizePhone(offlineOrderData.phone || offlineOrderData.guest_phone);
                            const normalizedEmail = _normalizeEmail(offlineOrderData.guest_email);

                            let customerUsageCount = 0;
                            if (normalizedPhone) {
                                const phoneOrders = await base44.asServiceRole.entities.Order.filter({
                                    coupon_code: rawCouponCode,
                                    phone: normalizedPhone,
                                });
                                customerUsageCount = Math.max(customerUsageCount, phoneOrders?.length || 0);
                            }
                            if (normalizedEmail) {
                                const emailOrders = await base44.asServiceRole.entities.Order.filter({
                                    coupon_code: rawCouponCode,
                                    guest_email: normalizedEmail,
                                });
                                customerUsageCount = Math.max(customerUsageCount, emailOrders?.length || 0);
                            }
                            if (customerUsageCount >= perCustomerLimit) {
                                couponValidationNote = `Coupon "${rawCouponCode}" has reached per-customer limit`;
                                console.warn(`[OFFLINE-SYNC] ${couponValidationNote}. customer_count=${customerUsageCount} restaurant=${offlineOrderData.restaurant_id} user=${user.email}`);
                            } else {
                                // All checks passed — compute discount
                                if (coupon.discount_type === 'percentage') {
                                    const pct = Math.min(coupon.discount_value || 0, 100);
                                    approvedCouponDiscount = (serverSubtotal * pct) / 100;
                                    if (coupon.max_discount) approvedCouponDiscount = Math.min(approvedCouponDiscount, coupon.max_discount);
                                } else if (coupon.discount_type === 'fixed') {
                                    approvedCouponDiscount = coupon.discount_value || 0;
                                }
                                approvedCouponDiscount = roundDiscount(Math.min(approvedCouponDiscount, coupon.loyalty_owner ? serverSubtotal : serverSubtotal * MAX_COUPON_DISCOUNT_RATIO), restaurants[0]);
                                approvedCouponCode = rawCouponCode;
                                approvedCouponId = coupon.id;
                            }
                        } else {
                            // No per-customer limit
                            if (coupon.discount_type === 'percentage') {
                                const pct = Math.min(coupon.discount_value || 0, 100);
                                approvedCouponDiscount = (serverSubtotal * pct) / 100;
                                if (coupon.max_discount) approvedCouponDiscount = Math.min(approvedCouponDiscount, coupon.max_discount);
                            } else if (coupon.discount_type === 'fixed') {
                                approvedCouponDiscount = coupon.discount_value || 0;
                            }
                            approvedCouponDiscount = roundDiscount(Math.min(approvedCouponDiscount, coupon.loyalty_owner ? serverSubtotal : serverSubtotal * MAX_COUPON_DISCOUNT_RATIO), restaurants[0]);
                            approvedCouponCode = rawCouponCode;
                            approvedCouponId = coupon.id;
                        }
                    }
                }
            }
        }

        // Mutual exclusion: coupon vs manual discount
        if (approvedDiscount > 0 && approvedCouponCode) {
            console.warn(`[OFFLINE-SYNC] Mutual exclusion violated: manual_discount=${approvedDiscount} + coupon=${approvedCouponCode}. Removing coupon. restaurant=${offlineOrderData.restaurant_id} user=${user.email}`);
            approvedCouponDiscount = 0;
            approvedCouponCode = null;
            approvedCouponId = null;
            couponValidationNote = 'Manual discount already applied; coupon removed (mutual exclusion policy)';
        }

        // ── COLLECT VALIDATION ISSUES FOR AUDIT ────────────────────────────────
        const validationIssues = [];
        if (approvedDiscount > 0 && !discountReasonCode) validationIssues.push('Discount without a reason');
        if (standing?.note) validationIssues.push(standing.note);
        if (couponValidationNote) {
            validationIssues.push(couponValidationNote);
        }

        // Under-priced lines from the floor check above join the EXISTING review
        // queue rather than a parallel mechanism - one place for a manager to
        // look at everything odd about an offline order.
        for (const flag of priceFlags) validationIssues.push(`Price below menu: ${flag}`);

        const needsReview = validationIssues.length > 0;
        // Told, not flagged: the PIN was right, but no server saw it.
        const syncValidationNotes = [...validationIssues,
            ...(staff?.checked_on_till ? [`${staff.staff_name} signed in while the till was offline`] : [])].join('; ');

        // ── COMPUTE FINAL TOTAL ────────────────────────────────────────────────
        const totalDiscount = approvedDiscount + approvedCouponDiscount;
        const serverTotal = Math.max(0, serverSubtotal - totalDiscount);

        // ── Tip and how it was paid (mirrors posCreateOrder) ───────────────────
        // These used to be lost: an offline sale came back with no tip, and a
        // split payment counted as cash for the whole bill. Card is the exact
        // figure and cash the rest, so cash + card always equals total + tip.
        // Unlike a live sale nothing is refused - the money is already in the till.
        // To be paid when it is handed over (mirrors posCreateOrder): no money was taken.
        const payOn = offlineOrderData.pay_on === offlineOrderData.order_type && ['collection', 'delivery'].includes(offlineOrderData.pay_on) ? offlineOrderData.pay_on : undefined;
        const tipSent = payOn ? 0 : Number(offlineOrderData.tip_amount || 0);
        const tipAmount = Number.isFinite(tipSent) && tipSent > 0 ? Math.round(tipSent * 100) / 100 : 0;
        let cashAmount;
        let cardAmount;
        const cardSent = Number(offlineOrderData.card_amount);
        if (!payOn && offlineOrderData.payment_method && offlineOrderData.card_amount !== undefined && offlineOrderData.card_amount !== null
            && Number.isFinite(cardSent) && cardSent >= 0) {
            const owed = Math.round((serverTotal + tipAmount) * 100) / 100;
            cardAmount = Math.min(Math.round(cardSent * 100) / 100, owed);
            cashAmount = Math.round((owed - cardAmount) * 100) / 100;
        }
        const terminal = Number.isInteger(Number(offlineOrderData.terminal)) && Number(offlineOrderData.terminal) > 0
            ? Number(offlineOrderData.terminal) : undefined;

        // Strip client-supplied financial fields — we recompute them
        const {
            created_by: _cb,
            discount: _d,
            total: _t,
            subtotal: _s,
            platform_commission_amount: _pc,
            restaurant_earnings: _re,
            coupon_code: _cc,
            synced: _synced,
            created_at: _createdAt,
            staff_session: _staffSession,
            offline_staff_id: _offlineStaffId,
            staff_id: _staffId,
            staff_name: _staffName,
            staff_role: _staffRole,
            refunds: _rf,
            till_refunded: _tr,
            last_refund_at: _lr,
            refund_amount: _ra,
            pay_on: _po,
            discount_approval: _da,
            ...safeOrderData
        } = offlineOrderData;

        const order = await base44.asServiceRole.entities.Order.create({
            ...safeOrderData,
            // Stamp the channel server-side. The Order entity defaults
            // order_source to 'online', and neither the POS client nor this
            // function was setting it - so every till sale was recorded as an
            // online order. That corrupts channel reporting and would make the
            // POS raise a "new online order" alert for its own sales.
            order_source: 'pos',
            // Offline orders were paid at the till before being queued, so they
            // must not sync as unpaid - see the same reasoning in posCreateOrder.
            // Mirrors derivePaymentStatus in src/lib/pos-money-logic.js.
            //
            // The null branch is NOT optional: a cart sent to a table while
            // offline carries no payment_method, and without this check it
            // synced as 'payment_confirmed' - an unpaid table bill marked paid,
            // which then let the Queue and KDS close it with nobody having paid.
            ...(payOn ? { pay_on: payOn, payment_method: 'cash' } : {}),
            payment_status: payOn ? 'pending_payment' : offlineOrderData.payment_status
                || (offlineOrderData.payment_method
                    ? (offlineOrderData.payment_method === 'card' ? 'paid_card' : 'payment_confirmed')
                    : 'pending_payment'),
            items: verifiedItems,
            subtotal: serverSubtotal,
            discount: totalDiscount,
            discount_reason_code: approvedDiscount > 0 ? discountReasonCode || undefined : undefined,
            coupon_code: approvedCouponCode || undefined,
            total: serverTotal,
            offline_created: true,
            // When the sale was taken. Reports and the cash drawer go by this, not by
            // created_date, which is when it synced.
            offline_created_at: pricedAt.toISOString(),
            offline_created_by: staff?.staff_id || user.email,
            offline_created_by_name: staff?.staff_name || undefined,
            offline_created_by_role: staff?.role || undefined,
            staff_id: staff?.staff_id || undefined,
            staff_name: staff?.staff_name || undefined,
            staff_role: staff?.role || undefined,
            tip_amount: tipAmount,
            tip_method: tipAmount > 0 ? (offlineOrderData.tip_method === 'card' ? 'card' : 'cash') : undefined,
            cash_amount: cashAmount,
            card_amount: cardAmount,
            terminal,
            offline_synced_at: new Date().toISOString(),
            needs_review: needsReview,
            sync_validation_notes: syncValidationNotes || undefined,
            status: 'confirmed',
        });

        // Increment coupon usage_count server-side
        if (approvedCouponId) {
            try {
                const freshCoupons = await base44.asServiceRole.entities.Coupon.filter({ id: approvedCouponId });
                const freshCoupon = freshCoupons?.[0];
                if (freshCoupon) {
                    await base44.asServiceRole.entities.Coupon.update(approvedCouponId, {
                        usage_count: (freshCoupon.usage_count || 0) + 1,
                    });
                }
            } catch (couponErr) {
                console.error(`[OFFLINE-SYNC-COUPON] Failed to increment usage_count for coupon ${approvedCouponId} on order ${order.id}:`, couponErr.message);
            }
        }

        // In the Exceptions report like a discount given with a connection: it was missing there.
        if (approvedDiscount > 0) {
            const { prefix } = regionLimits(restaurants[0]);
            try {
                await base44.asServiceRole.entities.PosAuditLog.create({
                    restaurant_id: offlineOrderData.restaurant_id, action: 'discount.apply', outcome: standing.by ? 'overridden' : 'allowed',
                    ...(standing.by ? { authorised_by_staff_id: standing.by.id, authorised_by_name: standing.by.name } : {}),
                    staff_id: staff?.staff_id, staff_name: staff?.staff_name, staff_role: staff?.role,
                    order_id: order.id, amount: approvedDiscount, reason: discountReasonCode || undefined,
                    detail: [`Manual ${prefix}${approvedDiscount.toFixed(2)}`, `on subtotal ${prefix}${serverSubtotal.toFixed(2)}`,
                        standing.say,
                        !staff ? 'No staff session - unattributed' : null].filter(Boolean).join(' · '),
                });
            } catch (auditErr) {
                console.warn('[AUDIT] Could not persist discount entry:', auditErr?.message);
            }
        }

        // Audit log
        const discountSource = approvedCouponCode ? `coupon:${approvedCouponCode}` : (approvedDiscount > 0 ? `manual_discount:${discountReasonCode}` : 'none');
        console.log(`[OFFLINE-SYNC] Order synced: ${order.id} restaurant=${offlineOrderData.restaurant_id} total=£${serverTotal.toFixed(2)} discount_source=${discountSource} needs_review=${needsReview} by=${user.email}`);

        return Response.json({
            order,
            needs_review: needsReview,
            validation_notes: syncValidationNotes || undefined,
        });
    } catch (error) {
        console.error('[OFFLINE-SYNC] Error syncing offline order:', error);
        return Response.json({ error: 'Sync failed. Please try again.' }, { status: 500 });
    }
});