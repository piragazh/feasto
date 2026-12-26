/**
 * posValidateCoupon — Server-side POS coupon validation
 *
 * Validates a coupon code for a POS order and returns the approved discount amount.
 * Does NOT increment usage_count here — that happens atomically in posCreateOrder
 * when the order is persisted.
 *
 * Policy:
 *   - Must be active (is_active)
 *   - Date range enforced (valid_from, valid_until, expires_at)
 *   - Restaurant scope enforced (restaurant_id or platform-wide)
 *   - Minimum spend enforced (minimum_order)
 *   - Global usage_limit enforced
 *   - Per-customer limit enforced when customer_phone is provided (walk-in POS)
 *   - Validates a SINGLE coupon code; caller (posCreateOrder) enforces max-3 and stacking rules
 *   - Mutually exclusive with manual discount — if has_manual_discount=true, returns valid=false
 *   - Caller must be authenticated staff for this restaurant
 *
 * Customer identity note:
 *   POS walk-in orders often have no customer identity. If customer_phone is provided
 *   (e.g. phone orders taken at the counter), per-customer limits are enforced against
 *   the phone number. If absent, only global limits apply — this is a documented
 *   limitation of walk-in POS and is noted in SECURITY_AND_ABUSE_CONTROLS.md.
 */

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

// Coupon date rules: MIRROR of src/lib/order-logic.js - a typed date means a
// whole day on the restaurant's clock. Must match the checkout,
// verifyAndCreateOrder and posCreateOrder exactly.
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

function zoneOffsetMinutes(t, timeZone) {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone, hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(t));
    const g = (k) => Number(parts.find(p => p.type === k).value);
    return (Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - t) / 60000;
}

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

// At most half the bill, as posCreateOrder and the online checkout apply it.
const MAX_COUPON_DISCOUNT_RATIO = 0.50;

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

Deno.serve(async (req) => {
    if (req.method !== 'POST') {
        return Response.json({ error: 'POST only' }, { status: 405 });
    }

    try {
        const base44 = createClientFromRequest(req);
        const user = await base44.auth.me();

        if (!user) {
            return Response.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const {
            restaurant_id,
            coupon_code,
            subtotal,
            customer_phone,      // optional — walk-in may not have this
            customer_email,      // optional
            has_manual_discount, // boolean — caller signals a manual discount is already applied
        } = await req.json();

        // ── Input validation ─────────────────────────────────────────────────
        if (!restaurant_id) {
            return Response.json({ error: 'restaurant_id required' }, { status: 400 });
        }
        if (!coupon_code || typeof coupon_code !== 'string') {
            return Response.json({ error: 'coupon_code required' }, { status: 400 });
        }
        const orderSubtotal = parseFloat(subtotal);
        if (!isFinite(orderSubtotal) || orderSubtotal <= 0) {
            return Response.json({ error: 'subtotal must be a positive number' }, { status: 400 });
        }

        // ── Tenant check ──────────────────────────────────────────────────────
        if (user.role !== 'admin') {
            const managers = await base44.asServiceRole.entities.RestaurantManager.filter({
                user_email: user.email,
                is_active: true,
            });
            const hasAccess = managers.some(m => m.restaurant_ids?.includes(restaurant_id));
            if (!hasAccess) {
                console.error(`[SECURITY] ${user.email} attempted POS coupon validation for restaurant ${restaurant_id}`);
                return Response.json({ error: 'Access denied to this restaurant' }, { status: 403 });
            }
        }

        // ── Mutual exclusion check ────────────────────────────────────────────
        // POLICY: coupon and manual discount cannot coexist on one POS order.
        if (has_manual_discount) {
            return Response.json({
                valid: false,
                error: 'A manual discount is already applied. Remove it before adding a coupon.',
                policy: 'mutual_exclusion',
            }, { status: 200 });
        }

        // ── Fetch coupon ──────────────────────────────────────────────────────
        const normalizedCode = coupon_code.trim().toUpperCase();
        const coupons = await base44.asServiceRole.entities.Coupon.filter({ code: normalizedCode });
        const coupon = coupons?.[0];

        if (!coupon) {
            return Response.json({ valid: false, error: 'Coupon code not found' }, { status: 200 });
        }

        // ── Active check ──────────────────────────────────────────────────────
        if (!coupon.is_active) {
            return Response.json({ valid: false, error: 'This coupon is no longer active' }, { status: 200 });
        }

        // ── Restaurant scope ──────────────────────────────────────────────────
        if (coupon.restaurant_id && coupon.restaurant_id !== restaurant_id) {
            return Response.json({ valid: false, error: 'This coupon is not valid for this restaurant' }, { status: 200 });
        }

        // Dates, money text and rounding follow the restaurant's country (UK unless set).
        const restaurant = await restaurantForRegion(base44, restaurant_id);
        const timeZone = regionClockTz(restaurant);

        // ── Date range ────────────────────────────────────────────────────────
        const now = new Date();
        if (coupon.valid_from && couponValidFromInstant(coupon.valid_from, timeZone) > now) {
            return Response.json({ valid: false, error: 'This coupon is not yet valid' }, { status: 200 });
        }
        if (coupon.valid_until && couponValidUntilInstant(coupon.valid_until, timeZone) < now) {
            return Response.json({ valid: false, error: 'This coupon has expired' }, { status: 200 });
        }
        if (coupon.expires_at && new Date(coupon.expires_at) < now) {
            return Response.json({ valid: false, error: 'This coupon has expired' }, { status: 200 });
        }

        // ── Minimum spend ─────────────────────────────────────────────────────
        if (coupon.minimum_order && orderSubtotal < coupon.minimum_order) {
            return Response.json({
                valid: false,
                error: `Minimum order of ${regionLimits(restaurant).prefix}${coupon.minimum_order.toFixed(2)} required for this coupon`,
            }, { status: 200 });
        }

        // ── Global usage_limit ────────────────────────────────────────────────
        if (coupon.usage_limit && (coupon.usage_count || 0) >= coupon.usage_limit) {
            return Response.json({ valid: false, error: 'This coupon has reached its usage limit' }, { status: 200 });
        }

        // ── Per-customer limit (when identity available) ───────────────────────
        const perCustomerLimit = coupon.per_customer_limit ?? 1;
        if (perCustomerLimit > 0) {
            const normalizedPhone = _normalizePhone(customer_phone);
            const normalizedEmail = _normalizeEmail(customer_email);

            if (normalizedPhone || normalizedEmail) {
                // COMPATIBILITY: query both legacy coupon_code field and new coupon_codes array,
                // then deduplicate by order ID to avoid double-counting orders that have both.
                async function valCountUniqueBothFields(identityFilter) {
                    // $all with a single-element array is the correct Base44 operator for
                    // "array field contains this value". $contains is NOT supported.
                    const [legacyOrders, arrayOrders] = await Promise.all([
                        base44.asServiceRole.entities.Order.filter({ ...identityFilter, coupon_code: normalizedCode }),
                        base44.asServiceRole.entities.Order.filter({ ...identityFilter, coupon_codes: { $all: [normalizedCode] } }),
                    ]);
                    const ids = new Set();
                    for (const o of (legacyOrders || [])) ids.add(o.id);
                    for (const o of (arrayOrders || [])) ids.add(o.id);
                    return ids.size;
                }

                let usageCount = 0;
                if (normalizedPhone) {
                    const c = await valCountUniqueBothFields({ phone: normalizedPhone });
                    usageCount = Math.max(usageCount, c);
                }
                if (normalizedEmail) {
                    const c = await valCountUniqueBothFields({ guest_email: normalizedEmail });
                    usageCount = Math.max(usageCount, c);
                }

                if (usageCount >= perCustomerLimit) {
                    return Response.json({
                        valid: false,
                        error: 'This coupon has already been used the maximum number of times for this customer',
                    }, { status: 200 });
                }
            }
            // If no customer identity at all — only global limit applies (walk-in limitation)
        }

        // ── Compute discount amount ───────────────────────────────────────────
        let discountAmount = 0;
        if (coupon.discount_type === 'percentage') {
            const pct = Math.min(coupon.discount_value || 0, 100);
            discountAmount = (orderSubtotal * pct) / 100;
            if (coupon.max_discount) {
                discountAmount = Math.min(discountAmount, coupon.max_discount);
            }
        } else if (coupon.discount_type === 'fixed') {
            discountAmount = coupon.discount_value || 0;
        } else if (coupon.discount_type === 'free_delivery') {
            discountAmount = 0; // POS has no delivery fee — no effect, but accept as valid
        } else if (coupon.discount_type === 'free_item') {
            discountAmount = 0; // Free item coupons: return 0 discount, caller handles item
        } else if (coupon.discount_type === 'buy_one_get_one') {
            discountAmount = 0; // BOGO: caller must handle — not computable here without item detail
        }

        // The same cap posCreateOrder applies when the sale is saved. Without it the
        // till showed (and took) less than the order was then recorded at. A loyalty
        // reward is worth its full value - see posCreateOrder.
        const cap = coupon.loyalty_owner ? orderSubtotal : orderSubtotal * MAX_COUPON_DISCOUNT_RATIO;
        discountAmount = roundDiscount(Math.min(discountAmount, cap), restaurant);

        console.log(`[POS-COUPON] Validated: code=${normalizedCode} restaurant=${restaurant_id} discount=£${discountAmount} by=${user.email}`);

        return Response.json({
            valid: true,
            coupon_id: coupon.id,
            coupon_code: normalizedCode,
            discount_type: coupon.discount_type,
            discount_value: coupon.discount_value,
            discount_amount: discountAmount,
            description: coupon.description || null,
        });

    } catch (error) {
        console.error('[POS-COUPON] posValidateCoupon error:', error);
        return Response.json({ error: 'Coupon validation failed. Please try again.' }, { status: 500 });
    }
});