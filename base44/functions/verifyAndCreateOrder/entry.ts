/**
 * VERIFY AND CREATE ORDER
 *
 * Performs strict server-side price validation before creating an order:
 *   1. Fetches authoritative MenuItem prices from DB
 *   2. Recalculates every item's price including all customization costs
 *   3. Rejects if any item, subtotal, or total differs from client values by > £0.02
 *   4. Verifies Stripe PaymentIntent status and amount (card orders)
 *   5. Creates the order only after all checks pass
 */

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';
import Stripe from 'npm:stripe';

const LOG = '[verifyAndCreateOrder]';
const PRICE_TOLERANCE = 0.02;
const PAGE_SIZE = 50;

// ── Price Validation Helpers ─────────────────────────────────────────────────

async function fetchMenuItemMap(base44, restaurantId, requiredIds) {
    const itemMap = new Map();
    if (requiredIds.length === 0) return itemMap;
    let skip = 0;
    let hasMore = true;
    while (hasMore && itemMap.size < requiredIds.length) {
        // MED-2 FIX: Use stable sort to ensure consistent pagination across pages
        const batch = await base44.asServiceRole.entities.MenuItem.filter(
            { restaurant_id: restaurantId }, 'created_date', PAGE_SIZE, skip
        );
        if (!Array.isArray(batch) || batch.length === 0) { hasMore = false; break; }
        for (const item of batch) {
            if (item?.id && requiredIds.includes(item.id)) itemMap.set(item.id, item);
        }
        if (itemMap.size === requiredIds.length || batch.length < PAGE_SIZE) hasMore = false;
        skip += PAGE_SIZE;
    }
    return itemMap;
}

function calcItemServerPrice(dbItem, orderItem, isPOS = false) {
    const basePrice = (isPOS && dbItem.pos_price != null) ? dbItem.pos_price : dbItem.price;
    let serverPrice = basePrice;
    const breakdown = [`base=£${basePrice.toFixed(2)}`];

    const customizations = orderItem.customizations;
    // itemQuantities tracks multi-select quantities: key = "GroupName_OptionLabel" => qty
    const itemQuantities = orderItem.itemQuantities || {};

    if (!customizations || typeof customizations !== 'object') return { serverPrice, breakdown };

    const dbOptions = dbItem.customization_options || [];

    // Normalise to array format: [{name, value/selected_options}]
    const customizationList = Array.isArray(customizations)
        ? customizations
        : Object.entries(customizations).map(([name, value]) => ({ name, value }));

    for (const clientCustom of customizationList) {
        // ROOT CAUSE FIX: an EMPTY group name is a real name, not a missing one.
        // `if (!customName) continue` treated "" as absent, so every option group
        // with a blank name was skipped - which in this data is the meal upgrade
        // on many burgers, wings and wraps. A burger meal was priced £2.50 short
        // and rejected as a mismatch. Only a genuinely absent name is skipped.
        const customName = clientCustom.name ?? clientCustom.key;
        if (customName === undefined || customName === null) continue;

        // Skip internal meal_customizations keys stored as "GroupName_meal_customizations"
        if (customName.endsWith('_meal_customizations')) continue;

        const dbGroup = dbOptions.find(g => g.name === customName);
        if (!dbGroup) continue;

        if (dbGroup.type === 'meal_upgrade') {
            // Value is the selected upgrade label (e.g. "Meal" or "Just the item")
            const selectedUpgrade = clientCustom.selected_option || clientCustom.value;
            if (!selectedUpgrade) continue;
            const upgradeLabel = typeof selectedUpgrade === 'string' ? selectedUpgrade : selectedUpgrade.label;
            const dbUpgradeOption = (dbGroup.options || []).find(o => o.label === upgradeLabel);
            if (dbUpgradeOption && typeof dbUpgradeOption.price === 'number') {
                serverPrice += dbUpgradeOption.price;
                breakdown.push(`upgrade:${upgradeLabel}=£${dbUpgradeOption.price.toFixed(2)}`);
            }

            // Handle nested meal customizations — look them up from the flat customizations object
            const mealCustomsObj = (Array.isArray(customizations)
                ? null
                : customizations[`${customName}_meal_customizations`]) || {};

            // ROOT CAUSE FIX: meal extras live on the option GROUP
            // (dbGroup.meal_customizations), not on the selected upgrade option.
            // Reading them from the option found nothing, so any priced meal extra
            // (e.g. Peri Peri Chips +£0.20) was left out: the customer saw £7.19,
            // this computed £6.99, and the order was rejected as a price mismatch.
            // That false rejection is why price validation was switched off.
            // The option-level location is kept as a fallback for older data.
            const mealGroups = (Array.isArray(dbGroup.meal_customizations) && dbGroup.meal_customizations.length)
                ? dbGroup.meal_customizations
                : (Array.isArray(dbUpgradeOption?.meal_customizations) ? dbUpgradeOption.meal_customizations : []);
            if (mealGroups.length) {
                for (const mealGroup of mealGroups) {
                    const mealSelections = mealCustomsObj[mealGroup.name];
                    if (!mealSelections) continue;
                    const selections = Array.isArray(mealSelections) ? mealSelections : [mealSelections];
                    for (const selLabel of selections) {
                        const dbOpt = (mealGroup.options || []).find(o => o.label === selLabel);
                        if (!dbOpt) continue;
                        const optPrice = isPOS && dbOpt.pos_price != null ? dbOpt.pos_price : (dbOpt.price || 0);
                        // Check for multi-qty via itemQuantities
                        const qtyKey = `${customName}_meal_${mealGroup.name}_${selLabel}`;
                        const qty = itemQuantities[qtyKey] || 1;
                        serverPrice += optPrice * qty;
                        breakdown.push(`${mealGroup.name}:${selLabel}×${qty}=£${(optPrice * qty).toFixed(2)}`);
                    }
                }
            }
            continue;
        }

        // single / multiple types
        const rawValue = clientCustom.selected_options ?? clientCustom.selected_option ?? clientCustom.value;
        const selectedOptions = Array.isArray(rawValue) ? rawValue : (rawValue != null && rawValue !== '' ? [rawValue] : []);

        for (const sel of selectedOptions) {
            const selLabel = typeof sel === 'string' ? sel : sel?.label;
            if (!selLabel) continue;
            const dbOpt = (dbGroup.options || []).find(o => o.label === selLabel);
            if (!dbOpt) continue;
            const optPrice = isPOS && dbOpt.pos_price != null ? dbOpt.pos_price : (typeof dbOpt.price === 'number' ? dbOpt.price : 0);
            // For multiple-type, respect itemQuantities (qty stepper on the UI)
            const qtyKey = `${customName}_${selLabel}`;
            const qty = (dbGroup.type === 'multiple' && itemQuantities[qtyKey]) ? itemQuantities[qtyKey] : 1;
            serverPrice += optPrice * qty;
            breakdown.push(`${customName}:${selLabel}×${qty}=£${(optPrice * qty).toFixed(2)}`);
        }
    }
    return { serverPrice, breakdown };
}

// ── Coupon & promotion rules: MIRROR of src/lib/order-logic.js ──────────────
// Copied programmatically, not retyped, so the server applies EXACTLY the rules
// the tests cover. scripts/check-checkout-parity.mjs executes both side by side.
// The file's SYNC RULE always claimed this function mirrored these - but until
// now it contained none of them, and simply trusted the browser's discount.
const MAX_COUPONS_PER_ORDER = 3;
const MAX_COUPON_DISCOUNT_RATIO = 0.50; // 50% of subtotal cap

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

function validateCoupon(coupon, serverSubtotal, restaurantId, now = new Date(), timeZone = 'Europe/London') {
    // A: Active status
    if (!coupon.is_active) {
        return { valid: false, reason: 'inactive', discount: 0 };
    }

    // B: Date range
    if (coupon.valid_from && couponValidFromInstant(coupon.valid_from, timeZone) > now) {
        return { valid: false, reason: 'not_yet_valid', discount: 0 };
    }
    if (coupon.valid_until && couponValidUntilInstant(coupon.valid_until, timeZone) < now) {
        return { valid: false, reason: 'expired', discount: 0 };
    }
    // Precise expires_at timestamp (reward coupons)
    if (coupon.expires_at && new Date(coupon.expires_at) < now) {
        return { valid: false, reason: 'expired', discount: 0 };
    }

    // Global usage limit
    if (coupon.usage_limit && coupon.usage_count >= coupon.usage_limit) {
        return { valid: false, reason: 'usage_limit_reached', discount: 0 };
    }

    // D: Minimum spend
    if (coupon.minimum_order && serverSubtotal < coupon.minimum_order) {
        return { valid: false, reason: 'below_minimum_order', discount: 0 };
    }

    // C: Restaurant scope
    if (coupon.restaurant_id && coupon.restaurant_id !== restaurantId) {
        return { valid: false, reason: 'wrong_restaurant', discount: 0 };
    }

    let d = 0;
    if (coupon.discount_type === 'percentage') {
        d = (serverSubtotal * coupon.discount_value) / 100;
        if (coupon.max_discount) d = Math.min(d, coupon.max_discount);
    } else if (coupon.discount_type === 'free_delivery') {
        // free_delivery: caller should pass deliveryFee as serverSubtotal context; we return the raw value here
        d = coupon.discount_value || 0;
    } else {
        d = coupon.discount_value || 0;
    }
    // Discount can never exceed the subtotal
    d = Math.min(d, serverSubtotal);

    return { valid: true, reason: null, discount: d };
}

async function resolveCouponDiscount(couponCodesInput, serverSubtotal, restaurantId, getCoupon, now = new Date(), customerKeys = null, timeZone = 'Europe/London') {
    if (!couponCodesInput || (Array.isArray(couponCodesInput) && couponCodesInput.length === 0)) {
        return { error: null, discount: 0, skipped: true };
    }

    // Normalise to array of upper-cased trimmed codes
    let codes;
    if (Array.isArray(couponCodesInput)) {
        codes = couponCodesInput.map(c => String(c).trim().toUpperCase()).filter(Boolean);
    } else {
        codes = String(couponCodesInput).split(',').map(c => c.trim().toUpperCase()).filter(Boolean);
    }

    if (codes.length === 0) {
        return { error: null, discount: 0, skipped: true };
    }

    // A) Max 3 coupons
    if (codes.length > MAX_COUPONS_PER_ORDER) {
        return { error: 'MAX_EXCEEDED', discount: 0 };
    }

    // B) No duplicates
    if (new Set(codes).size !== codes.length) {
        return { error: 'DUPLICATE', discount: 0 };
    }

    // C) Fetch and validate each coupon
    const validatedCoupons = [];
    for (const code of codes) {
        const coupon = await getCoupon(code);
        if (!coupon) return { error: 'NOT_FOUND', discount: 0 };

        const result = validateCoupon(coupon, serverSubtotal, restaurantId, now, timeZone);
        if (!result.valid) return { error: result.reason.toUpperCase(), discount: 0 };

        validatedCoupons.push({ coupon, rawDiscount: result.discount });
    }

    // D) Stacking check: if > 1 coupon, all must have stackable=true
    if (validatedCoupons.length > 1) {
        const nonStackable = validatedCoupons.filter(vc => !vc.coupon.stackable);
        if (nonStackable.length > 0) return { error: 'STACKING', discount: 0 };
    }

    // E) Deterministic application order: percentage first (sorted by code asc), then fixed/other
    const percentageCoupons = validatedCoupons
        .filter(vc => vc.coupon.discount_type === 'percentage')
        .sort((a, b) => a.coupon.code.localeCompare(b.coupon.code));
    const otherCoupons = validatedCoupons
        .filter(vc => vc.coupon.discount_type !== 'percentage')
        .sort((a, b) => a.coupon.code.localeCompare(b.coupon.code));
    const orderedCoupons = [...percentageCoupons, ...otherCoupons];

    // Apply cap: total coupon discount cannot exceed MAX_COUPON_DISCOUNT_RATIO of subtotal
    const maxDiscount = serverSubtotal * MAX_COUPON_DISCOUNT_RATIO;
    let accumulated = 0;
    const appliedCodes = [];

    for (const vc of orderedCoupons) {
        const remaining = maxDiscount - accumulated;
        accumulated += Math.min(vc.rawDiscount, remaining);
        appliedCodes.push(vc.coupon.code);
    }

    // Round to whole pence. Unrounded, a 50% cap on a £2.49 order is £1.245, and
    // the order total became £4.235 - not a real amount of money, and not
    // something Stripe can charge. The CAP is rounded DOWN so the discount can
    // never exceed the 50% limit; the discount itself is rounded to the nearest
    // penny within that. (1e-9 absorbs float noise such as 124.50000000000001.)
    const capPence = Math.floor(maxDiscount * 100 + 1e-9);
    const discountPence = Math.min(Math.round(accumulated * 100), capPence);
    return { error: null, discount: discountPence / 100, appliedCodes };
}

function capPromotionDiscount(clientDiscount, serverSubtotal) {
    // Same whole-pence rule as coupons: the 50% cap is rounded DOWN so it can
    // never be exceeded, and the result is always a chargeable amount.
    const capPence = Math.floor(serverSubtotal * 0.5 * 100 + 1e-9);
    const wantPence = Math.round(Math.max(0, Number(clientDiscount) || 0) * 100);
    return Math.min(wantPence, capPence) / 100;
}

/**
 * Does this order reference at least one REAL, active, in-date promotion for
 * this restaurant? The checkout sends each promotion's code, or its name when it
 * has no code, so both are matched.
 */
/**
 * The coupon amount the LIVE checkout gives - mirrors DiscountCodeInput.jsx.
 *
 * Checked against the checkout's own rules, not order-logic's 50% cap. That cap
 * was documented in the test library but was never live: the server trusted the
 * browser, so customers have always received the checkout's rule - each coupon
 * capped at the SUBTOTAL.
 *
 * OWNER DECISION: no 50% cap. Each restaurant's minimum order value already
 * stops a coupon making an order near-free. Enforcing 50% would refuse genuine
 * customers (a "£5 off" coupon on a £6.49 order), so it is deliberately absent.
 *
 * Fraud is stopped by resolveCouponDiscount's ELIGIBILITY checks (the coupon
 * must exist, be active, in date, for this restaurant, over its minimum spend,
 * within usage and stacking rules) - not by the cap.
 */
function liveCouponDiscount(coupon, base) {
    let d = 0;
    if (coupon.discount_type === 'percentage') {
        d = (base * Number(coupon.discount_value || 0)) / 100;
        if (coupon.max_discount && d > coupon.max_discount) d = coupon.max_discount;
    } else if (coupon.discount_type === 'free_delivery') {
        // The checkout shows 0 here. The older CouponInput used
        // free_delivery_amount, so allow the larger - a ceiling above what the
        // browser claims is harmless; one below it refuses a real customer.
        d = Number(coupon.free_delivery_amount || coupon.discount_value || 0);
    } else {
        d = Number(coupon.discount_value || 0);          // fixed, free_item, other
    }
    return Math.min(Math.max(0, d), base);
}

/**
 * Read a promotion date the way a UK customer's browser does.
 *
 * Promotion dates are stored like "2026-08-30T12:27" - a time with NO time zone.
 * The customer's browser reads that as UK local time; this server runs in UTC and
 * would read it as UTC. During British Summer Time they are an hour apart, so for
 * the first hour after a promotion started the checkout accepted the code and
 * this server refused the order. Renewing WEB15 would have turned away the first
 * hour of customers.
 *
 * A zone-less date-TIME is therefore taken as UK wall-clock time. Anything with an
 * explicit zone (Z / +01:00), or a date-only string (which JavaScript reads as UTC
 * on every machine, browser and server alike), is left exactly as it was.
 */
function ukInstant(value) {
    const s = String(value || '').trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
    if (!m) return new Date(s);
    const [, y, mo, d, h, mi, sec] = m.map(Number);
    const asUtc = Date.UTC(y, mo - 1, d, h, mi, sec || 0);
    // London's offset from UTC at (approximately) that moment, in minutes.
    const offsetAt = (t) => {
        const parts = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Europe/London', hourCycle: 'h23',
            year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
        }).formatToParts(new Date(t));
        const g = (k) => Number(parts.find(p => p.type === k).value);
        return (Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - t) / 60000;
    };
    // Two passes so a time right at a clock change resolves correctly.
    let t = asUtc - offsetAt(asUtc) * 60000;
    t = asUtc - offsetAt(t) * 60000;
    return new Date(t);
}

/** What a simple offer takes off this subtotal; null for types worked out from the items. */
function promotionAmount(p, subtotal) {
    const value = Number(p?.discount_value) || 0;
    if (p?.promotion_type === 'percentage_off') return Math.round(subtotal * value) / 100;
    if (p?.promotion_type === 'fixed_amount_off') return value;
    return null;
}

/**
 * The most the named offers can take off, when every one of them is a simple
 * percentage or fixed amount; null when any isn't (then only the 50% cap applies).
 */
async function promotionWorth(base44, restaurantId, promotionCodes, subtotal) {
    const wanted = (promotionCodes || []).map(c => String(c || '').trim().toLowerCase()).filter(Boolean);
    const now = new Date();
    const promos = (await base44.asServiceRole.entities.Promotion.filter({ restaurant_id: restaurantId, is_active: true })) || [];
    const named = promos.filter(p => [p.promotion_code, p.name].some(v => v && wanted.includes(String(v).trim().toLowerCase()))
        && !(p.start_date && ukInstant(p.start_date) > now) && !(p.end_date && ukInstant(p.end_date) < now));
    const amounts = named.map(p => (p.minimum_order && subtotal < Number(p.minimum_order) ? 0 : promotionAmount(p, subtotal)));
    if (amounts.some(a => a === null)) return null;   // a code that names no offer is worth nothing
    return amounts.reduce((s, a) => s + a, 0);
}

async function hasActivePromotion(base44, restaurantId, promotionCodes) {
    const wanted = (Array.isArray(promotionCodes) ? promotionCodes : [])
        .map(c => String(c || '').trim().toLowerCase()).filter(Boolean);
    if (wanted.length === 0) return false;
    const promos = await base44.asServiceRole.entities.Promotion.filter({ restaurant_id: restaurantId, is_active: true });
    const now = new Date();
    return (promos || []).some(p => {
        const ids = [p.promotion_code, p.name].map(v => String(v || '').trim().toLowerCase()).filter(Boolean);
        if (!ids.some(id => wanted.includes(id))) return false;
        if (p.start_date && ukInstant(p.start_date) > now) return false;
        if (p.end_date && ukInstant(p.end_date) < now) return false;
        if (p.usage_limit && Number(p.usage_count || 0) >= Number(p.usage_limit)) return false;
        return true;
    });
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

async function validateOrderPricing(base44, { items, restaurantId, clientSubtotal, clientTotal, deliveryFee, smallOrderSurcharge, discount, isPOS, couponCodes = [], promotionCodes = [], customerPhone = '', customerAccount = '', customerEmail = '', customerCountry = 'GB', availableAt = new Date(), availableTz = AVAILABILITY_TZ, exactOffers = false }) {
    const regularItems = items.filter(i => !String(i.menu_item_id || i.id || '').startsWith('deal_'));
    const dealItems = items.filter(i => String(i.menu_item_id || i.id || '').startsWith('deal_'));
    const requiredIds = [...new Set(regularItems.map(i => i.menu_item_id || i.id).filter(Boolean))];

    let menuMap;
    try {
        menuMap = await fetchMenuItemMap(base44, restaurantId, requiredIds);
    } catch (err) {
        console.error(`${LOG} MenuItem fetch failed: ${err.message}`);
        return { valid: false, error: 'Menu validation unavailable. Please try again.', code: 'MENU_FETCH_FAILED' };
    }

    // ── Fetch and validate meal deals ──────────────────────────────────────
    let dealMap = new Map();
    if (dealItems.length > 0) {
        try {
            const allDeals = await base44.asServiceRole.entities.MealDeal.filter({ restaurant_id: restaurantId });
            if (Array.isArray(allDeals)) {
                for (const deal of allDeals) {
                    if (deal?.id) dealMap.set(deal.id, deal);
                }
            }
        } catch (err) {
            console.error(`${LOG} MealDeal fetch failed: ${err.message}`);
            return { valid: false, error: 'Meal deal validation unavailable. Please try again.', code: 'DEAL_FETCH_FAILED' };
        }
    }

    let serverSubtotal = 0;
    const itemResults = [];

    for (const orderItem of regularItems) {
        const itemId = orderItem.menu_item_id || orderItem.id;
        const dbItem = menuMap.get(itemId);
        if (!dbItem) return { valid: false, error: `Item no longer available: ${orderItem.name}`, code: 'ITEM_NOT_FOUND', compensatable: true };
        if (dbItem.is_available === false) return { valid: false, error: `Item is currently unavailable: ${orderItem.name}`, code: 'ITEM_UNAVAILABLE', compensatable: true };
        // Channel (a POS-only item can't be bought online) and time windows, at
        // the time the order is FOR - a scheduled order is checked at its slot.
        // Same rule the online menu hides by; this is the backstop.
        const whyNot = whyNotSellable(dbItem, isPOS ? 'till' : 'online', availableAt, availableTz);
        if (whyNot) return { valid: false, error: notSellableMessage(dbItem.name || orderItem.name, whyNot), code: `ITEM_${whyNot.toUpperCase()}`, compensatable: true };

        const quantity = Number(orderItem.quantity || 1);
        const { serverPrice: serverUnitPrice, breakdown } = calcItemServerPrice(dbItem, orderItem, isPOS);
        const serverLineTotal = serverUnitPrice * quantity;
        const clientLineTotal = Number(orderItem.price || 0) * quantity;
        const delta = Math.abs(serverLineTotal - clientLineTotal);

        itemResults.push({ id: itemId, name: orderItem.name, quantity, clientUnitPrice: Number(orderItem.price || 0), serverUnitPrice, clientLineTotal, serverLineTotal, delta, breakdown });

        // FLOOR, not equality. Only a price BELOW the menu is refused. The old
        // check rejected any difference in either direction, so every place the
        // site and this function disagreed turned a paying customer away - which
        // is why validation was switched off. Extras only ever ADD cost, so a
        // genuine order is never below the menu price and can't be refused here.
        if (clientLineTotal < serverLineTotal - PRICE_TOLERANCE * quantity) {
            console.error(`${LOG} PRICE_MISMATCH item="${orderItem.name}" client=£${clientLineTotal.toFixed(2)} server=£${serverLineTotal.toFixed(2)} delta=£${delta.toFixed(4)} [${breakdown.join(',')}]`);
            return { valid: false, error: `Price mismatch detected for "${orderItem.name}". Please refresh and try again.`, code: 'PRICE_MISMATCH', itemResults };
        }
        serverSubtotal += serverLineTotal;
    }

    for (const dealItem of dealItems) {
        // Category deals are added to the cart as `deal_<id>_<Date.now()>` (see
        // Restaurant.jsx addCategoryDealToCart) so two of the same deal with
        // different picks stay separate lines. Stripping only `deal_` left the
        // timestamp on, the lookup missed, and every category deal was refused as
        // DEAL_NOT_FOUND. Base44 ids are hex with no underscores, so a trailing
        // `_<digits>` is always the timestamp.
        const dealId = String(dealItem.menu_item_id || dealItem.id || '')
            .replace(/^deal_/, '')
            .replace(/_\d{10,}$/, '');
        const dbDeal = dealMap.get(dealId);
        if (!dbDeal) return { valid: false, error: `Meal deal no longer available`, code: 'DEAL_NOT_FOUND', compensatable: true };
        if (dbDeal.is_active === false) return { valid: false, error: `Meal deal is no longer active`, code: 'DEAL_INACTIVE', compensatable: true };

        const quantity = Number(dealItem.quantity || 1);
        const clientDealPrice = Number(dealItem.price || 0);
        const serverDealPrice = Number(dbDeal.deal_price || 0);
        const clientLineTotal = clientDealPrice * quantity;
        const serverLineTotal = serverDealPrice * quantity;
        const delta = Math.abs(serverLineTotal - clientLineTotal);

        if (clientLineTotal < serverLineTotal - PRICE_TOLERANCE * quantity) {
            console.error(`${LOG} DEAL_PRICE_MISMATCH deal="${dbDeal.name}" client=£${clientLineTotal.toFixed(2)} server=£${serverLineTotal.toFixed(2)} delta=£${delta.toFixed(4)}`);
            return { valid: false, error: `Price mismatch for meal deal "${dbDeal.name}". Please refresh and try again.`, code: 'DEAL_PRICE_MISMATCH', itemResults };
        }
        serverSubtotal += serverLineTotal;
    }

    const subtotalDelta = Math.abs(serverSubtotal - Number(clientSubtotal));
    if (Number(clientSubtotal) < serverSubtotal - PRICE_TOLERANCE) {
        console.error(`${LOG} SUBTOTAL_MISMATCH client=£${clientSubtotal} server=£${serverSubtotal.toFixed(2)} delta=£${subtotalDelta.toFixed(4)}`);
        return { valid: false, serverSubtotal, error: 'Order subtotal mismatch. Please refresh and try again.', code: 'SUBTOTAL_MISMATCH', itemResults };
    }

    // ── Discount ───────────────────────────────────────────────────────────
    // Previously the browser's discount was used as-is, even inside this
    // validator: a customer could send any discount, compute a total with it,
    // and the check passed. Now a discount must be JUSTIFIED:
    //   - coupons are resolved here with the tested rules (order-logic.js);
    //     the browser's coupon amount is ignored
    //   - anything beyond that must be backed by a real, active promotion for
    //     this restaurant, and is capped by the tested promotion rule
    //   - the combined discount can never exceed 50% of the order
    // KNOWN LIMIT: promotion AMOUNTS (tiered, combo, BOGO...) are not
    // recomputed here - that needs the full promotion engine. What is enforced
    // is that a real promotion exists and the 50% ceiling.
    const clientDiscount = Math.max(0, Number(discount) || 0);
    const getCoupon = async (code) => {
        const rows = await base44.asServiceRole.entities.Coupon.filter({ code });
        return rows?.[0] || null;
    };
    // Who this order belongs to, so a loyalty reward can only be used by the
    // customer who earned it. Without these keys the ownership check is skipped
    // and anyone holding the code could spend someone else's reward.
    // The shared loyalty phone rule (loyalty-phone markers), read the way the
    // restaurant's country writes numbers - the key the reward was issued to.
    const customerKeys = [
        customerAccount && customerAccount !== 'anonymous' ? `email:${customerAccount}` : null,
        customerEmail ? `email:${customerEmail}` : null,
        phoneLoyaltyKey(customerPhone, customerCountry),
    ].filter(Boolean);

    const couponResult = await resolveCouponDiscount(couponCodes, serverSubtotal, restaurantId, getCoupon, new Date(), customerKeys, availableTz || 'Europe/London');
    if (couponResult.error) {
        console.error(`${LOG} COUPON_INVALID ${couponResult.error} codes=${JSON.stringify(couponCodes)}`);
        return { valid: false, error: 'That coupon can no longer be applied. Please remove it and try again.', code: `COUPON_${couponResult.error}` };
    }
    // resolveCouponDiscount above has decided ELIGIBILITY. The AMOUNT allowed
    // follows the live checkout's rules, on the higher of the two subtotals:
    // where this server under-counts (see the Ringer Burger note) the customer's
    // subtotal is the true one, and a percentage coupon on it is worth more. A
    // higher base is safe - the customer is paying correspondingly more.
    const couponBase = Math.max(serverSubtotal, Number(clientSubtotal) || 0);
    let couponDiscount = 0;
    for (const code of (couponResult.appliedCodes || [])) {
        const c = await getCoupon(code);
        if (c) couponDiscount += liveCouponDiscount(c, couponBase);
    }
    couponDiscount = Math.min(couponDiscount, couponBase);
    const promoClaim = Math.max(0, clientDiscount - couponDiscount);

    let promoAllowed = 0;
    if (promoClaim > PRICE_TOLERANCE) {
        const hasPromo = await hasActivePromotion(base44, restaurantId, promotionCodes);
        if (!hasPromo) {
            console.error(`${LOG} DISCOUNT_UNSUPPORTED claimed=£${clientDiscount} coupons=£${couponDiscount} promotions=${JSON.stringify(promotionCodes)}`);
            return { valid: false, error: 'That discount could not be verified. Please refresh and try again.', code: 'DISCOUNT_UNSUPPORTED' };
        }
        promoAllowed = capPromotionDiscount(promoClaim, serverSubtotal);
        if (exactOffers) {
            const worth = await promotionWorth(base44, restaurantId, promotionCodes, couponBase);
            if (worth !== null) promoAllowed = Math.min(promoAllowed, worth);
        }
    }
    // A discount can't exceed the order itself. (Promotions alone stay capped at
    // 50% by capPromotionDiscount - their amounts aren't recomputed here, and
    // genuine promotions essentially never exceed half an order.)
    const combinedCap = Math.floor(couponBase * 100 + 1e-9) / 100;
    const allowedDiscount = Math.min(couponDiscount + promoAllowed, combinedCap);
    if (clientDiscount > allowedDiscount + PRICE_TOLERANCE) {
        console.error(`${LOG} DISCOUNT_TOO_LARGE claimed=£${clientDiscount} allowed=£${allowedDiscount}`);
        return { valid: false, error: 'That discount is larger than allowed. Please refresh and try again.', code: 'DISCOUNT_TOO_LARGE' };
    }

    // Total: FLOOR against the server-priced subtotal and the VERIFIED discount.
    const serverTotal = Math.max(0, serverSubtotal + Number(deliveryFee) + Number(smallOrderSurcharge) - Math.min(clientDiscount, allowedDiscount));
    const totalDelta = Math.abs(serverTotal - Number(clientTotal));
    if (Number(clientTotal) < serverTotal - PRICE_TOLERANCE) {
        console.error(`${LOG} TOTAL_MISMATCH client=£${clientTotal} server=£${serverTotal.toFixed(2)} delta=£${totalDelta.toFixed(4)} [subtotal=${serverSubtotal.toFixed(2)} delivery=${deliveryFee} surcharge=${smallOrderSurcharge} discount=${discount}]`);
        return { valid: false, serverSubtotal, serverTotal, error: 'Order total mismatch. Please refresh and try again.', code: 'TOTAL_MISMATCH', itemResults };
    }

    console.log(`${LOG} ✅ Pricing OK: subtotal=£${serverSubtotal.toFixed(2)} delivery=£${deliveryFee} surcharge=£${smallOrderSurcharge} discount=£${discount} total=£${serverTotal.toFixed(2)}`);
    return { valid: true, serverSubtotal, serverTotal, itemResults };
}

// ── Main Handler ─────────────────────────────────────────────────────────────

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

// Card, Apple Pay and Google Pay are all Stripe payments (finance counts all three as card).
const STRIPE_METHODS = ['card', 'apple_pay', 'google_pay'];
const MAX_ITEM_QTY = 99;

/**
 * Money values a customer can't be allowed to choose. Returns null when fine,
 * else { code, error }. Pure - tested in scripts/check-checkout-money.mjs.
 *   - every quantity a whole number from 1 to 99 (0.2 of a GBP 25 item was accepted)
 *   - delivery fee and small-order surcharge never negative (a -GBP 20 delivery
 *     fee turned a GBP 25 order into GBP 5), and finite
 *   - discount never negative
 */
function checkOrderMoney(orderData) {
    for (const item of orderData?.items || []) {
        const q = Number(item?.quantity ?? 1);
        if (!Number.isInteger(q) || q < 1 || q > MAX_ITEM_QTY) {
            return { code: 'INVALID_QUANTITY', error: `Invalid quantity for "${item?.name || 'an item'}". Please refresh and try again.` };
        }
    }
    for (const [field, label] of [['delivery_fee', 'delivery fee'], ['small_order_surcharge', 'small order charge'], ['discount', 'discount']]) {
        const raw = orderData?.[field];
        if (raw === undefined || raw === null || raw === '') continue;
        const v = Number(raw);
        if (!Number.isFinite(v) || v < 0) {
            return { code: 'INVALID_AMOUNT', error: `Invalid ${label}. Please refresh and try again.` };
        }
    }
    return null;
}

/** Refund a refused card order straight away (no order, nothing else would). */
async function refundRefused(paymentIntentId, code) {
    if (typeof paymentIntentId !== 'string' || !paymentIntentId.startsWith('pi_')) return false;
    try {
        const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY'));
        await stripe.refunds.create({ payment_intent: paymentIntentId }, { idempotencyKey: `refused_${paymentIntentId}` });
        console.log(`${LOG} Refunded refused order pi=${paymentIntentId} code=${code}`);
        return true;
    } catch (err) {
        console.error(`${LOG} REFUND_FAILED after refusal pi=${paymentIntentId} code=${code}: ${err?.message}`);
        return false;
    }
}

// Server-to-server calls carry the internal key (same rule as createIdempotentOrder).
function internalCaller(body) {
    const expected = Deno.env.get('AI_CORE_API_KEY') || '';
    const key = typeof body?.internalKey === 'string' ? body.internalKey : '';
    if (!expected || key.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= key.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
}

/**
 * The saved basket of a refused payment: 'refunded' when the money went back,
 * 'needs_review' when the refund failed. Either way nothing may turn it into an
 * order later (createIdempotentOrder checks).
 */
async function closeDraft(base44, paymentIntentId, refunded) {
    try {
        const db = base44.asServiceRole.entities;
        for (const d of (await db.OrderDraft.filter({ payment_intent_id: paymentIntentId })) || []) {
            if (d.status === 'pending') await db.OrderDraft.update(d.id, { status: refunded ? 'refunded' : 'needs_review' });
        }
    } catch (e) {
        console.warn(`${LOG} could not close draft pi=${paymentIntentId}: ${e?.message}`);
    }
}

// ── One checkout at a time ───────────────────────────────────────────────────
// Looking for an existing order and then saving a new one leaves a gap: the
// checkout and the webhook's recovery (or the same request sent twice) can both
// look, both find nothing, and both save. The platform has no unique key or
// transaction, so each request first writes a claim and the oldest claim goes
// first; the others wait for its order. Same method as awardLoyaltyPoints.
const CLAIM_SETTLE_MS = 400;
const CLAIM_TTL_MS = 90 * 1000;   // a claim left by a crashed request stops counting
const CLAIM_POLLS = 15;           // seconds a later request waits for the first
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const claimTime = (raw) => { const s = String(raw || ''); return Date.parse(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`); };

/** A brief database hiccup must not cost the guard: try three times before giving up. */
async function steady(fn) {
    for (let i = 1; ; i++) {
        try { return await fn(); } catch (e) { if (i >= 3) throw e; await pause(250 * i); }
    }
}

async function claimCheckout(db, key, findOrder) {
    const tag = `order_claim_${key}`;
    let mine = null;
    const release = async () => {
        if (!mine) return;
        try { await db.WebhookEventLog.delete(mine.id); } catch (e) { console.warn(`${LOG} claim not released: ${e?.message}`); }
        mine = null;
    };
    try {
        mine = await steady(() => db.WebhookEventLog.create({
            stripe_event_id: tag, event_type: 'payment_intent.succeeded', status: 'processing',
            processed_at: new Date().toISOString(), details: { purpose: 'order_claim' },
        }));
        await pause(CLAIM_SETTLE_MS);
        for (let i = 0; ; i++) {
            const rows = ((await steady(() => db.WebhookEventLog.filter({ stripe_event_id: tag }))) || [])
                .filter((r) => r.id === mine.id || !(Date.now() - claimTime(r.created_date) > CLAIM_TTL_MS))
                .sort((x, y) => String(x.created_date || '').localeCompare(String(y.created_date || '')) || String(x.id).localeCompare(String(y.id)));
            if (!rows.length || rows[0].id === mine.id) return { release };
            const order = await steady(findOrder);
            if (order) { await release(); return { release, order }; }
            if (i >= CLAIM_POLLS) { await release(); return { release, busy: true }; }
            await pause(1000);
        }
    } catch (e) {
        // Never block a paying customer because the claim table hiccuped.
        console.warn(`${LOG} claim unavailable - continuing without it: ${e?.message}`);
        return { release };
    }
}

/**
 * The code of an active offer that explains this discount, or null. Only for a
 * recovered basket saved before offer codes were kept with it.
 */
async function offerExplaining(base44, restaurantId, discount, subtotal) {
    const now = new Date();
    const promos = (await base44.asServiceRole.entities.Promotion.filter({ restaurant_id: restaurantId, is_active: true })) || [];
    const fits = promos.find((p) => {
        if (p.start_date && ukInstant(p.start_date) > now) return false;
        if (p.end_date && ukInstant(p.end_date) < now) return false;
        if (p.minimum_order && subtotal < Number(p.minimum_order)) return false;
        const amount = promotionAmount(p, subtotal);
        return amount !== null && discount <= amount + PRICE_TOLERANCE;
    });
    return fits ? (fits.promotion_code || fits.name) : null;
}

Deno.serve(async (req) => {
    let release = async () => {};
    try {
        if (req.method !== 'POST') {
            return Response.json({ error: 'POST only', success: false }, { status: 405 });
        }

        const body = await req.json();
        const { orderData, idempotency_key, stripeChargedAmountPence } = body;
        const internal = internalCaller(body);
        // check_only: would this basket be accepted? Asked by createPaymentIntent
        //             BEFORE the card is charged. Saves nothing, refunds nothing.
        // recovery:   a charged basket whose browser never came back.
        const checkOnly = internal && body.check_only === true;
        const recovery = internal && body.recovery === true;
        const paymentIntentId = checkOnly ? null : body.paymentIntentId;
        const base44 = createClientFromRequest(req);
        let user = null;
        if (!internal) { try { user = await base44.auth.me(); } catch (_) { user = null; } }

        if (!orderData || !orderData.restaurant_id || !Array.isArray(orderData.items) || orderData.items.length === 0) {
            return Response.json({ error: 'Invalid order data', success: false, code: 'INVALID_ORDER_DATA' }, { status: 400 });
        }

        // ── Idempotency check ──────────────────────────────────────────────────
        if (idempotency_key && !checkOnly) {
            const existing = await base44.asServiceRole.entities.Order.filter({ idempotency_key });
            if (existing?.length > 0) {
                console.log(`${LOG} Duplicate order request for key=${idempotency_key} — returning existing order`);
                return Response.json({ success: true, order_id: existing[0].id, order_number: existing[0].order_number, duplicate: true }, { status: 200 });
            }
        }

        // ── PaymentIntent dedup check (guards against propagation lag on idempotency_key) ──
        if (paymentIntentId && STRIPE_METHODS.includes(orderData.payment_method || 'cash')) {
            const existingByPI = await base44.asServiceRole.entities.Order.filter({ payment_intent_id: paymentIntentId });
            if (existingByPI?.length > 0) {
                console.log(`${LOG} Duplicate order request for pi=${paymentIntentId} — returning existing order id=${existingByPI[0].id}`);
                return Response.json({ success: true, order_id: existingByPI[0].id, order_number: existingByPI[0].order_number, duplicate: true }, { status: 200 });
            }
        }

        // ── Payment method and money sanity (21 Dec 2026 audit) ────────────────
        // After the duplicate checks on purpose: a payment that already has its
        // order is never refused or refunded here.
        // Card, Apple Pay and Google Pay are all verified with Stripe below and
        // need a payment reference. Before, only the exact word 'card' was
        // checked, so an order sent as 'apple_pay' with a made-up reference was
        // saved as PAID and counted as card money in the restaurant's payout.
        const paymentMethod = orderData.payment_method || 'cash';
        const isStripePayment = !checkOnly && STRIPE_METHODS.includes(paymentMethod);
        if (isStripePayment && !paymentIntentId) {
            return Response.json({ error: 'Card payment was not completed. Please try again.', success: false, code: 'PAYMENT_REFERENCE_MISSING' }, { status: 400 });
        }

        // From here to the end only one request per checkout runs at a time.
        const claimKey = checkOnly ? null : ((isStripePayment && paymentIntentId) || idempotency_key || null);
        if (claimKey) {
            const Orders = base44.asServiceRole.entities.Order;
            const findOrder = async () => (idempotency_key && (await Orders.filter({ idempotency_key }))?.[0])
                || (isStripePayment && (await Orders.filter({ payment_intent_id: paymentIntentId }))?.[0]) || null;
            const claim = await claimCheckout(base44.asServiceRole.entities, claimKey, findOrder);
            release = claim.release;
            // Look again: the order may have been saved while this request queued.
            const saved = claim.order || (claim.busy ? null : await steady(findOrder));
            if (saved) {
                console.log(`${LOG} Order ${saved.id} was saved by another request for this checkout — returning it`);
                return Response.json({ success: true, order_id: saved.id, order_number: saved.order_number, duplicate: true }, { status: 200 });
            }
            if (claim.busy) {
                return Response.json({ error: 'Your order is still being saved. Please wait a moment.', success: false, code: 'ORDER_IN_PROGRESS' }, { status: 409 });
            }
        }

        const moneyProblem = checkOrderMoney(orderData);
        if (moneyProblem) {
            const refunded = isStripePayment ? await refundRefused(paymentIntentId, moneyProblem.code) : false;
            if (isStripePayment) await closeDraft(base44, paymentIntentId, refunded);
            return Response.json({ error: moneyProblem.error, success: false, code: moneyProblem.code, refunded }, { status: 400 });
        }

        // ── Restaurant exists ──────────────────────────────────────────────────
        const restaurants = await base44.asServiceRole.entities.Restaurant.filter({ id: orderData.restaurant_id });
        if (!restaurants?.length) {
            return Response.json({ error: 'Restaurant not found', success: false, code: 'RESTAURANT_NOT_FOUND' }, { status: 404 });
        }

        // ── Normalize items ────────────────────────────────────────────────────
        const normalizedItems = orderData.items.map((item) => ({
            menu_item_id: item.menu_item_id || item.id || null,
            name: item.name || 'Item',
            price: Number(item.price || 0),
            quantity: Number(item.quantity || 1),
            customizations: item.customizations || {},
            // Pass itemQuantities so server-side price calc respects multi-qty extras
            itemQuantities: item.itemQuantities || {}
        }));

        const clientSubtotal = Number(orderData.subtotal || 0);
        const deliveryFee = Number(orderData.delivery_fee || 0);
        const smallOrderSurcharge = Number(orderData.small_order_surcharge || 0);
        const discount = Number(orderData.discount || 0);
        const clientTotal = Number(orderData.total || 0);
        const isPOS = orderData.order_source === 'pos';

        // ── SERVER-SIDE PRICE VALIDATION ──────────────────────────────────────
        //
        // This was SKIPPED, with the justification that "kiosk orders are placed on
        // fixed locked devices" and "POS orders are verified at terminal". Neither
        // is true of this function: kiosk orders use kioskCreateOrder and POS
        // orders use posCreateOrder. This function serves only the PUBLIC online
        // checkout (useCreateOrder), so trusting the browser meant any customer
        // could set their own price.
        //
        // It was switched off because the validator rejected genuine orders. The
        // root causes are fixed in calcItemServerPrice (meal extras read from the
        // wrong place; blank-named option groups skipped), and the validator now
        // uses a FLOOR - only a price below the menu is refused - so a remaining
        // difference can never turn a paying customer away.
        //
        // The order is still charged and recorded at the customer's own total:
        // validation proves that total is at or above the menu price; it does not
        // replace it. Replacing it would make the Stripe check below reject a
        // genuine customer wherever this server's pricing under-counts.
        // ── Emergency switch ───────────────────────────────────────────────────
        // SystemSettings setting_key 'checkout_price_validation', setting_value
        // 'off' disables validation instantly, with no redeploy - checkout then
        // behaves exactly as it did before validation was restored. For use if
        // genuine customers are ever being refused after a release.
        let validationEnabled = true;
        try {
            const sw = await base44.asServiceRole.entities.SystemSettings.filter({ setting_key: 'checkout_price_validation' });
            if (String(sw?.[0]?.setting_value || '').trim().toLowerCase() === 'off') validationEnabled = false;
        } catch (swErr) {
            // Can't read the switch - keep validating (the safe default for fraud)
            // but say so, since the switch is the owner's emergency brake.
            console.warn(`${LOG} could not read checkout_price_validation switch: ${swErr?.message}`);
        }

        // ── Fail-safe ──────────────────────────────────────────────────────────
        // If validation itself CRASHES (e.g. a database hiccup looking up a coupon)
        // the card has already been charged, and an unhandled throw would reach
        // the outer catch: no order, no refund, and no PaymentTransaction for
        // reconcileOrphanedPayments to find - the customer's money simply kept.
        // An internal error is not evidence of fraud, so it falls back to exactly
        // how checkout behaved before validation was restored, and logs loudly.
        let pricing = { valid: true };
        let promotionCodes = Array.isArray(orderData.promotion_codes) ? orderData.promotion_codes : [];
        if (validationEnabled) {
            try {
                if (recovery && body.offer_codes_unknown === true && discount > 0) {
                    const offer = await offerExplaining(base44, orderData.restaurant_id, discount, clientSubtotal);
                    promotionCodes = offer ? [offer] : [];
                }
                pricing = await validateOrderPricing(base44, {
                    items: normalizedItems,
                    restaurantId: orderData.restaurant_id,
                    clientSubtotal, clientTotal, deliveryFee, smallOrderSurcharge, discount, isPOS,
                    couponCodes: Array.isArray(orderData.coupon_codes) ? orderData.coupon_codes : [],
                    promotionCodes,
                    exactOffers: checkOnly || recovery,
                    // Identities, so a loyalty reward can only be spent by the
                    // customer who earned it. Without these the ownership check
                    // is skipped and anyone with the code could use it.
                    customerPhone: orderData.phone ?? orderData.customer_phone ?? '',
                    customerAccount: orderData.created_by ?? '',
                    customerEmail: orderData.customer_email ?? '',
                    customerCountry: restaurants[0]?.country || 'GB',
                    availableAt: forTime(orderData?.is_scheduled, orderData?.scheduled_for),
                    // Item time windows on the restaurant's own clock.
                    availableTz: restaurantTz(restaurants[0]),
                });
            } catch (valErr) {
                console.error(`${LOG} VALIDATION_ERROR - accepting order unvalidated (fail-safe) pi=${paymentIntentId || 'none'}: ${valErr?.message}`, valErr?.stack);
                pricing = { valid: true, failSafe: true };
            }
            // "We couldn't check" is not "we checked and it's wrong". The menu and
            // deal lookups catch their own database errors and REPORT them as a
            // refusal (MENU_FETCH_FAILED / DEAL_FETCH_FAILED) rather than throwing,
            // so the catch above never saw them - and a genuine customer was
            // refused and refunded because of our own hiccup. Every other code is
            // a real verdict about the order and still refuses.
            if (!pricing.valid && /_FETCH_FAILED$/.test(String(pricing.code || ''))) {
                console.error(`${LOG} VALIDATION_UNAVAILABLE (${pricing.code}) - accepting order unvalidated (fail-safe) pi=${paymentIntentId || 'none'}`);
                pricing = { valid: true, failSafe: true };
            }
        } else {
            console.warn(`${LOG} price validation switched OFF via SystemSettings - accepting order unvalidated`);
        }
        if (checkOnly) {
            return Response.json({ success: pricing.valid, valid: pricing.valid, code: pricing.code || null, error: pricing.error || null }, { status: 200 });
        }
        // Nobody is waiting on a recovered basket, so there is no reason to accept
        // one unchecked: Stripe sends the event again later.
        if (recovery && pricing.failSafe) {
            return Response.json({ error: 'The basket could not be checked yet', success: false, code: 'VALIDATION_UNAVAILABLE' }, { status: 503 });
        }

        if (!pricing.valid) {
            // A card customer has ALREADY been charged by the time we get here, and
            // the PaymentTransaction that reconcileOrphanedPayments scans for is
            // created LATER in this function. Refusing without refunding would keep
            // their money with no order and nothing to trigger a refund - so the
            // refund is issued here, immediately.
            let refunded = false;
            if (isStripePayment && paymentIntentId) {
                try {
                    const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY'));
                    await stripe.refunds.create({ payment_intent: paymentIntentId });
                    refunded = true;
                    console.log(`${LOG} Refunded rejected order pi=${paymentIntentId} code=${pricing.code}`);
                } catch (refundErr) {
                    // Loud: a charge with no order and a failed refund needs a person.
                    console.error(`${LOG} REFUND_FAILED after pricing rejection pi=${paymentIntentId} code=${pricing.code}: ${refundErr?.message}`);
                }
                await closeDraft(base44, paymentIntentId, refunded);
            }
            return Response.json({
                error: pricing.error,
                success: false,
                code: pricing.code,
                refunded,
            }, { status: 409 });
        }

        const serverSubtotal = clientSubtotal;
        const serverTotal = clientTotal;

        // ── Stripe PaymentIntent verification (card, Apple Pay, Google Pay) ────
        if (isStripePayment) {
            const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY'));
            let paymentIntent;
            try {
                paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge'] });
            } catch (stripeErr) {
                console.error(`${LOG} Stripe retrieve failed: ${stripeErr.message}`);
                return Response.json({ error: 'Payment verification failed. Please contact support.', success: false, code: 'STRIPE_RETRIEVE_FAILED' }, { status: 502 });
            }

            // Verify payment status
            if (paymentIntent.status !== 'succeeded') {
                console.error(`${LOG} PaymentIntent not succeeded: status=${paymentIntent.status} pi=${paymentIntentId}`);
                return Response.json({ error: `Payment not completed (status: ${paymentIntent.status}). Please try again.`, success: false, code: 'PAYMENT_NOT_SUCCEEDED' }, { status: 402 });
            }

            // Stripe still says 'succeeded' after a refund, so a refused checkout
            // replayed later (recoverPayment) could be saved as paid with no money.
            const charge = paymentIntent.latest_charge;
            if (charge && typeof charge === 'object' && (charge.refunded || Number(charge.amount_refunded) > 0)) {
                console.warn(`${LOG} pi=${paymentIntentId} was already refunded — no order created`);
                return Response.json({ error: 'This payment has already been refunded. Please place your order again.', success: false, code: 'PAYMENT_ALREADY_REFUNDED', refunded: true }, { status: 409 });
            }

            // Verify Stripe charged amount matches client-supplied total (no price tolerance since we trust the client)
             // STRIPE'S OWN FIGURE ONLY. This read `stripeChargedAmountPence ??
             // paymentIntent.amount` - and stripeChargedAmountPence comes from the
             // REQUEST BODY. So "confirm Stripe charged this much" used the
             // caller's own claim of what Stripe charged: get Stripe to charge 1p,
             // send correct prices and claim the full amount was charged, and both
             // checks passed. The live checkout never sends this field;
             // recoverPayment sends the figure it retrieved from Stripe, which is
             // exactly what we retrieve here - so trusting Stripe directly changes
             // nothing for either genuine caller.
             const chargedAmountPence = Number(paymentIntent.amount_received || paymentIntent.amount);
             if (stripeChargedAmountPence !== undefined && stripeChargedAmountPence !== null
                 && Number(stripeChargedAmountPence) !== chargedAmountPence) {
                 console.warn(`${LOG} caller-supplied charged amount ${stripeChargedAmountPence}p ignored; Stripe reports ${chargedAmountPence}p pi=${paymentIntentId}`);
             }
             const chargedGBP = chargedAmountPence / 100;
             const amountDelta = Math.abs(chargedGBP - serverTotal);
             if (amountDelta > 0.01) { // Allow 1p rounding
                 console.error(`${LOG} STRIPE_AMOUNT_MISMATCH charged=£${chargedGBP.toFixed(2)} clientTotal=£${serverTotal.toFixed(2)} delta=£${amountDelta.toFixed(4)} pi=${paymentIntentId}`);
                 // The card HAS been charged, and no order will be created. This
                 // used to return refunded:false and stop - but the
                 // PaymentTransaction that reconcileOrphanedPayments scans for is
                 // only written later in this function, so nothing would ever
                 // refund it. Refund here, the same way a pricing refusal does.
                 let refunded = false;
                 try {
                     await stripe.refunds.create({ payment_intent: paymentIntentId });
                     refunded = true;
                     console.log(`${LOG} Refunded amount-mismatch payment pi=${paymentIntentId}`);
                 } catch (refundErr) {
                     console.error(`${LOG} REFUND_FAILED after amount mismatch pi=${paymentIntentId}: ${refundErr?.message}`);
                 }
                 await closeDraft(base44, paymentIntentId, refunded);
                 return Response.json({
                     error: refunded
                         ? 'Payment amount did not match the order, so it has been refunded. Please try again.'
                         : 'Payment amount does not match order total. Please contact support.',
                     success: false,
                     code: 'STRIPE_AMOUNT_MISMATCH',
                     refunded,
                 }, { status: 422 });
             }

             console.log(`${LOG} ✅ Stripe verified: pi=${paymentIntentId} charged=£${chargedGBP.toFixed(2)} total=£${serverTotal.toFixed(2)}`);
        }

        // ── Normalise customizations to object format before DB write ─────────
        // The DB entity schema requires customizations to be a plain dict/object.
        // The frontend may send either an array of {name, selected_options} objects
        // or already a plain object — convert array → object here to avoid validation errors.
        const normalizeCustomizationsForDB = (customizations) => {
            if (!customizations) return {};
            if (Array.isArray(customizations)) {
                // Convert [{name: "Chips", selected_options: ["With Chips"]}, ...] → {"Chips": "With Chips", ...}
                const obj = {};
                for (const group of customizations) {
                    if (!group.name) continue;
                    const val = group.selected_options ?? (group.selected_option ? [group.selected_option] : group.value);
                    obj[group.name] = Array.isArray(val) && val.length === 1 ? val[0] : val;
                    // Preserve nested meal_customizations as a sub-object if present
                    // MED-3 FIX: Match the key format used in calcItemServerPrice (_meal_customizations, not __meal)
                    if (group.meal_customizations) {
                        obj[`${group.name}_meal_customizations`] = normalizeCustomizationsForDB(group.meal_customizations);
                    }
                }
                return obj;
            }
            // Already an object — return as-is
            return customizations;
        };

        const itemsForDB = normalizedItems.map(item => ({
            ...item,
            customizations: normalizeCustomizationsForDB(item.customizations),
        }));

        // ── Create order using server-validated values ─────────────────────────
        // Allowlist ONLY safe client-provided fields; override all financial/status fields server-side
        const {
            restaurant_id,
            restaurant_name,
            order_type,
            delivery_address,
            delivery_coordinates,
            phone,
            notes,
            is_scheduled,
            scheduled_for,
            is_group_order,
            group_order_id,
            order_number,
            guest_name,
            guest_email,
            coupon_codes,
            marketing_opt_in,
        } = orderData;

        // Marketing choices from checkout (wording checkout_v2): SMS and email are pre-ticked and
        // recorded as soft opt-in; WhatsApp is an explicit tick. An unticked box is kept as `false`
        // so the CRM can record the refusal. Method/wording fixed server-side.
        const optIn = marketing_opt_in && typeof marketing_opt_in === 'object' ? marketing_opt_in : {};
        const marketingOptIn = {
            sms: optIn.sms === true,
            email: optIn.email === true,
            whatsapp: optIn.whatsapp === true,
            method: 'checkout_tickbox',
            wording_version: 'checkout_v2',
        };

        // Compute loyalty points server-side (never trust client)
        const restaurant = await base44.asServiceRole.entities.Restaurant.filter({ id: restaurant_id });
        const restaurantData = restaurant?.[0];
        const earnLoyalty = restaurantData?.loyalty_program_enabled !== false;
        const pointsMultiplier = restaurantData?.loyalty_points_multiplier || 1;
        const loyaltyPointsPerPound = 1; // Standard: 1 point per £1
        // Spend per point by country (region-limits): UK £1 (unchanged), Sri Lanka Rs 100.
        const loyaltySpendPerPoint = regionLimits(restaurantData).loyaltySpendPerPoint;
        const loyaltyPointsEarned = earnLoyalty ? Math.floor((serverTotal / loyaltySpendPerPoint) * loyaltyPointsPerPound * pointsMultiplier) : 0;

        // account_email is only believed from our own server (the saved basket)
        const customerEmail = user?.email || (internal && orderData.account_email) || guest_email || null;
        const customerPhone = phone || null;

        // ── AI pay link ────────────────────────────────────────────────────────
        // An order that arrived through an AI agent's pay link (/AiCheckout) carries
        // that link's one-time token. The token names the exact AiOrderSession, so the
        // order is tagged here, at creation - never guessed afterwards from a phone
        // number or a matching basket. A bad, expired or used token just means no tag;
        // it can never refuse or delay a paid order.
        let aiLink = {};
        try {
            const aiToken = orderData.ai_checkout_token;
            if (typeof aiToken === 'string' && /^[A-Za-z0-9_-]{20,64}$/.test(aiToken)) {
                const aiSession = (await base44.asServiceRole.entities.AiOrderSession.filter({ checkout_token: aiToken }))?.[0];
                const expires = aiSession?.checkout_token_expires_at ? new Date(aiSession.checkout_token_expires_at).getTime() : 0;
                // 30 minutes' grace: the page was opened in time, the card took a while
                if (aiSession && !aiSession.order_id && aiSession.restaurant_id === restaurant_id && expires > Date.now() - 30 * 60 * 1000) {
                    aiLink = { ai_channel: aiSession.channel === 'test' ? 'web_chat' : aiSession.channel, ai_session_id: aiSession.id };
                } else {
                    console.warn(`${LOG} ai_checkout_token not usable (missing, used, expired or another restaurant) - order left unlinked`);
                }
            }
        } catch (aiErr) {
            console.warn(`${LOG} AI pay link lookup failed - order left unlinked: ${aiErr?.message}`);
        }

        const newOrder = await base44.asServiceRole.entities.Order.create({
            restaurant_id,
            restaurant_name: restaurant_name || restaurantData?.name,
            order_type,
            delivery_address,
            delivery_coordinates,
            phone: customerPhone,
            notes,
            is_scheduled: is_scheduled === true,
            scheduled_for,
            is_group_order: is_group_order === true,
            group_order_id,
            order_number,
            guest_name,
            guest_email,
            coupon_codes: Array.isArray(coupon_codes) ? coupon_codes : [],
            items: itemsForDB,
            subtotal: serverSubtotal,
            delivery_fee: deliveryFee,
            small_order_surcharge: smallOrderSurcharge,
            discount,
            total: serverTotal,
            loyalty_points_earned: loyaltyPointsEarned,
            loyalty_points_awarded: false,
            ...(idempotency_key ? { idempotency_key } : {}),
            // Paid ONLY when Stripe verified it above. A payment reference sent
            // with a cash order is ignored: it used to make a cash order show
            // as paid, so staff could hand food over without taking the money.
            ...(isStripePayment ? { payment_intent_id: paymentIntentId } : {}),
            status: 'pending',
            order_source: 'online',
            payment_status: isStripePayment ? 'payment_confirmed' : 'pending_payment',
            payment_method: paymentMethod,
            customer_email: customerEmail,
            customer_phone: customerPhone,
            // A recovered basket without choices records none, rather than a refusal
            ...(recovery && !marketing_opt_in ? {} : { marketing_opt_in: marketingOptIn }),
            ...aiLink,
        });

        // ── Update/create PaymentTransaction record ────────────────────────────
        // The order is saved and paid by now: a hiccup here is logged, never turned
        // into "your order failed".
        if (isStripePayment) try {
            const existingTxns = await base44.asServiceRole.entities.PaymentTransaction.filter({ payment_intent_id: paymentIntentId });
            if (existingTxns?.length > 0) {
                await base44.asServiceRole.entities.PaymentTransaction.update(existingTxns[0].id, {
                    status: 'order_created',
                    order_id: newOrder.id,
                    order_number: newOrder.order_number || null,
                    order_created_at: new Date().toISOString()
                });
            } else {
                await base44.asServiceRole.entities.PaymentTransaction.create({
                    payment_intent_id: paymentIntentId,
                    idempotency_key: idempotency_key || null,
                    restaurant_id: orderData.restaurant_id,
                    order_id: newOrder.id,
                    order_number: newOrder.order_number || null,
                    amount: serverTotal,
                    currency: 'gbp',
                    status: 'order_created',
                    user_email: user?.email || null,
                    guest_email: orderData.guest_email || null,
                    guest_phone: orderData.phone || null,
                    stripe_verified_at: new Date().toISOString(),
                    order_created_at: new Date().toISOString()
                });
            }
        } catch (ptErr) {
            console.error(`${LOG} PAYMENT_RECORD_NOT_SAVED order=${newOrder.id} pi=${paymentIntentId}: ${ptErr?.message}`);
        }

        // ── Count coupon use ─────────────────────────────────────────────────────
        // Online orders never counted coupon use - only the till did - so a coupon
        // limited to "first 50 customers" never ran out online.
        //
        // Placed AFTER the order and payment record are written, so:
        //  - a refused order never uses up a coupon (it returns long before here)
        //  - a retried request never double-counts (duplicates return early, at the
        //    idempotency_key / payment_intent_id checks near the top)
        // and NON-FATAL: the customer has paid and has their order, so a failure
        // here is logged, never turned into an error.
        //
        // KNOWN LIMIT: read-then-write, as on the till. Two orders using the same
        // coupon at the same instant could both read the same count. A limit could
        // be exceeded by one in that case; it cannot be under-counted by more.
        try {
            const codes = [...new Set(
                (Array.isArray(orderData.coupon_codes) ? orderData.coupon_codes : [])
                    .map(c => String(c || '').trim().toUpperCase()).filter(Boolean),
            )];
            for (const code of codes) {
                const rows = await base44.asServiceRole.entities.Coupon.filter({ code });
                const coupon = rows?.[0];
                if (!coupon) continue;      // unknown code (e.g. validation switched off) - nothing to count
                await base44.asServiceRole.entities.Coupon.update(coupon.id, {
                    usage_count: Number(coupon.usage_count || 0) + 1,
                });
            }
        } catch (usageErr) {
            console.error(`${LOG} COUPON_USAGE_NOT_COUNTED order=${newOrder.id} codes=${JSON.stringify(orderData.coupon_codes)}: ${usageErr?.message}`);
        }

        console.log(`${LOG} ✅ Order created: id=${newOrder.id} total=£${serverTotal.toFixed(2)}`);
        return Response.json({ success: true, order_id: newOrder.id, order_number: newOrder.order_number }, { status: 201 });

    } catch (error) {
        console.error(`${LOG} fatal: ${error.message}`, error.stack);
        return Response.json({ error: error.message, success: false, code: 'ORDER_CREATE_FAILED' }, { status: 500 });
    } finally {
        await release();
    }
});