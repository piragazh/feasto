import { createClientFromRequest } from 'npm:@base44/sdk@0.8.21';

const MANAGER_MAX_PCT   = 20;   // %  — above this requires admin
const MANAGER_MAX_FIXED = 20;   // £  — above this requires admin

const VALID_DISCOUNT_REASON_CODES = [
    'customer_complaint',
    'staff_meal',
    'loyalty_gesture',
    'promotional_event',
    'pricing_error_correction',
    'manager_discretion',
    'other',
];

/**
 * Verify a staff session token from posVerifyStaffPin. Duplicated per function
 * because Base44 functions are self-contained - keep in step with posCreateOrder.
 * Used here only for ATTRIBUTION of edits in the audit log.
 */
async function verifyStaffSession(token, restaurantId) {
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
        if (payload.exp && new Date(payload.exp) < new Date()) return null;
        if (restaurantId && payload.restaurant_id !== restaurantId) return null;
        return payload;
    } catch {
        return null;
    }
}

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

/** An order line's identity: the item and what was chosen with it. */
function lineKey(item) {
    const chosen = Object.entries(item?.customizations || {}).sort(([a], [b]) => (a < b ? -1 : 1));
    return `${item?.menu_item_id || ''}|${JSON.stringify(chosen)}`;
}

const MAX_COUPONS_PER_ORDER = 3;
const MAX_COUPON_DISCOUNT_RATIO = 0.50;   // of the subtotal, as in posCreateOrder

Deno.serve(async (req) => {
    try {
        const base44 = createClientFromRequest(req);
        const user = await base44.auth.me();

        if (!user) {
            return Response.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { order_id, updates, staff_session, discount_approval } = await req.json();

        if (!order_id || !updates) {
            return Response.json({ error: 'order_id and updates required' }, { status: 400 });
        }

        // CRITICAL TENANT CHECK: fetch the order first and verify ownership
        const orders = await base44.asServiceRole.entities.Order.filter({ id: order_id });
        if (!orders || orders.length === 0) {
            return Response.json({ error: 'Order not found' }, { status: 404 });
        }
        const existingOrder = orders[0];
        // Discount cap and money text in the restaurant's own currency (region-limits below).
        const limitsRestaurant = await restaurantForRegion(base44, existingOrder.restaurant_id);
        const lim = regionLimits(limitsRestaurant);

        if (user.role !== 'admin') {
            const managers = await base44.asServiceRole.entities.RestaurantManager.filter({
                user_email: user.email,
                is_active: true
            });
            const hasAccess = managers.some(m => m.restaurant_ids?.includes(existingOrder.restaurant_id));
            if (!hasAccess) {
                console.error(`[SECURITY] ${user.email} attempted to update order ${order_id} belonging to restaurant ${existingOrder.restaurant_id}`);
                return Response.json({ error: 'Access denied to this order' }, { status: 403 });
            }
        }

        // Strip immutable fields — never allow spoofing of owner or restaurant
        const {
            restaurant_id: _rid,
            created_by: _cb,
            payment_intent_id: _pi,
            idempotency_key: _ik,
            // Financial fields must not be modified directly via posUpdateOrder
            total: _total,
            subtotal: _subtotal,
            platform_commission_amount: _comm,
            restaurant_earnings: _earn,
            // How an order was paid and refunded is decided at checkout and by the
            // refund functions, never by an edit.
            payment_method: _pm,
            order_source: _os,
            refund_amount: _ra,
            refunds: _rfs,
            till_refunded: _tr,
            last_refund_at: _lr,
            pay_on: _po,
            refund_paid_by: _rp,
            stripe_fee: _sf,
            kiosk_scan_to_pay: _ksp,
            payment_status: _ps,
            cash_amount: _ca,
            card_amount: _cda,
            tip_amount: _ta,
            tip_method: _tm,
            service_charge: _sc,
            service_charge_percent: _scp,
            service_charge_method: _scm,
            // A coupon is checked and worked out below, never written as sent.
            coupon_code: sentCoupon,
            coupon_codes: sentCoupons,
            ...safeUpdates
        } = updates;
        const paidByStripe = ['card', 'apple_pay', 'google_pay'].includes(existingOrder.payment_method)
            && String(existingOrder.payment_intent_id || '').startsWith('pi_');
        // The money has been taken, at the till or online. Its total stays what was
        // paid: a cashier could edit a paid £50.99 order down to £4.00, and the
        // £46.99 was then in the drawer with nothing to show for it.
        const alreadyPaid = paidByStripe || ['payment_confirmed', 'paid_card'].includes(existingOrder.payment_status);
        const paidAlready = () => {
            const was = `${lim.prefix}${Number(existingOrder.total || 0).toFixed(2)}`;
            return Response.json({
                error: paidByStripe
                    ? `This order is already paid by card (${was}), so its total can't change. Refund an item after it's delivered, or cancel it and ask the customer to re-order.`
                    : `This order is already paid (${was}), so its total can't change. Ring up anything extra as a new sale. To take something off, use Refund.`,
                code: 'PAID_TOTAL_FIXED',
            }, { status: 409 });
        };
        // A refund names the items it was for, by their place on the order.
        if (existingOrder.refunds?.length && (Array.isArray(safeUpdates.items) || safeUpdates.discount !== undefined || sentCoupon || sentCoupons?.length)) {
            return Response.json({
                error: 'Part of this order has been refunded, so its items can\'t be changed. Use Refund to take anything else off.',
                code: 'PART_REFUNDED',
            }, { status: 409 });
        }
        if (alreadyPaid) {
            delete safeUpdates.delivery_fee;
            delete safeUpdates.small_order_surcharge;
        }
        if (safeUpdates.status === 'refunded') {
            return Response.json({ error: 'Use Issue Refund in Order History to refund an order.' }, { status: 400 });
        }

        // Cancellation must go through posVoidOrder (has audit + reason requirement)
        if (safeUpdates.status === 'cancelled') {
            return Response.json({
                error: 'Use posVoidOrder to cancel orders. A reason code is required.',
            }, { status: 400 });
        }

        // ── Discount handling with reason code + threshold + audit ───────────────
        // When items or discount change, we recompute subtotal and total server-side.
        // ── Re-price items from the live menu before recomputing ─────────────
        //
        // `total` and `subtotal` are stripped above, but the recompute below used
        // the CLIENT's item.price values - so an edited order could be repriced to
        // anything by sending items with altered prices. posCreateOrder and
        // kioskCreateOrder both verify against the live menu; this path did not.
        //
        // A line already on the order keeps the price it was ordered at: something
        // ordered in a happy hour went back to full price the moment anything else
        // on the order was changed. A line that is new is priced as a sale is now,
        // timed prices included (posCreateOrder). Option surcharges are preserved by
        // keeping any amount the client claims ABOVE that price, only when the item
        // carries customizations - otherwise the menu price is used outright.
        // NOTE: does not use hasItemsUpdate - that const is declared below this
        // block, and referencing it here would throw a TDZ ReferenceError.
        if (Array.isArray(safeUpdates.items)) {
            const menuItems = await base44.asServiceRole.entities.MenuItem.filter({
                restaurant_id: existingOrder.restaurant_id,
            });
            const menuMap = new Map(menuItems.map(m => [m.id, m]));
            const timeZone = regionClockTz(limitsRestaurant);
            const orderedAt = new Map();
            for (const line of existingOrder.items || []) {
                const key = lineKey(line);
                orderedAt.set(key, [...(orderedAt.get(key) || []), Number(line.price) || 0]);
            }

            for (const item of safeUpdates.items) {
                const menuItem = item.menu_item_id ? menuMap.get(item.menu_item_id) : null;
                const claimed = Number(item.price);
                const ordered = orderedAt.get(lineKey(item)) || [];
                const asOrdered = ordered.find(p => Math.abs(p - claimed) < 0.005);
                if (!menuItem) {
                    // Custom / manually-priced line: keep as-is but bound it so a
                    // negative or absurd value cannot pass through.
                    item.price = Number.isFinite(claimed) && claimed >= 0 ? claimed : 0;
                    continue;
                }
                const qty = Number(item.quantity);
                item.quantity = Number.isInteger(qty) && qty > 0 && qty <= 99 ? qty : 1;
                const priceNow = scheduledPrice(menuItem.pos_price != null ? menuItem.pos_price : menuItem.price, menuItem, new Date(), timeZone);
                const hasCustomisations = item.customizations && Object.keys(item.customizations).length > 0;
                if (asOrdered !== undefined) item.price = asOrdered;
                else if (hasCustomisations && Number.isFinite(claimed) && claimed >= priceNow) item.price = claimed;
                else item.price = hasCustomisations && ordered.length ? ordered[0] : priceNow;
            }
        }

        const hasItemsUpdate = Array.isArray(safeUpdates.items);
        // The Edit window sent the discount with every change, 0 included, and any
        // discount needs a reason: adding an item was refused with a 400. One that
        // has not changed is not an update.
        const sameDiscount = 'discount' in safeUpdates && safeUpdates.discount_reason_code !== 'coupon'
            && Math.abs((Number(safeUpdates.discount) || 0) - (Number(existingOrder.discount) || 0)) < 0.005;
        if (sameDiscount) { delete safeUpdates.discount; delete safeUpdates.discount_reason_code; }

        // ── A coupon added to an order already placed ────────────────────────
        // The till asks for it with the reason 'coupon'. Checked by the same rules
        // as the payment screen (posValidateCoupon) and the amount worked out here.
        let coupon = null;
        if (safeUpdates.discount_reason_code === 'coupon') {
            const refuse = (error, status = 400) => Response.json({ error }, { status });
            const has = Array.isArray(existingOrder.coupon_codes) && existingOrder.coupon_codes.length
                ? existingOrder.coupon_codes : (existingOrder.coupon_code ? [existingOrder.coupon_code] : []);
            const sent = (Array.isArray(sentCoupons) ? sentCoupons : [sentCoupon]).map(c => String(c || '').trim().toUpperCase()).filter(Boolean);
            const code = sent.find(c => !has.includes(c));
            if (alreadyPaid) return refuse('This order is already paid, so a coupon can no longer be used on it.', 409);
            if (!code) return refuse(sent.length ? `Coupon "${sent[0]}" is already on this order.` : 'Enter a coupon code.');
            if (!has.length && Number(existingOrder.discount) > 0) return refuse('This order already has a discount. A coupon and a manual discount cannot be combined.');
            if (has.length >= MAX_COUPONS_PER_ORDER) return refuse(`A maximum of ${MAX_COUPONS_PER_ORDER} coupon codes can be applied per order`);

            const record = (await base44.asServiceRole.entities.Coupon.filter({ code }))?.[0] || null;
            // Its points are held for one customer until they pay: posLoyalty and the payment screen see to that.
            if (record?.loyalty_owner) return refuse(`Coupon "${code}" is a loyalty reward. Use it on the payment screen, with the customer chosen.`);
            const baseSubtotal = Array.isArray(safeUpdates.items)
                ? safeUpdates.items.reduce((sum, item) => sum + (item.price * item.quantity), 0) : Number(existingOrder.subtotal || 0);
            let check;
            try {
                const res = await base44.functions.invoke('posValidateCoupon', {
                    restaurant_id: existingOrder.restaurant_id, coupon_code: code, subtotal: baseSubtotal,
                    customer_phone: existingOrder.phone || undefined, customer_email: existingOrder.guest_email || undefined, has_manual_discount: false,
                });
                check = res?.data ?? res;
            } catch (e) {
                check = e?.data || e?.response?.data || null;
            }
            if (!record || !check?.valid) return refuse(check?.error || `Coupon "${code}" is not valid`);
            if (has.length) {
                const others = await Promise.all(has.map(c => base44.asServiceRole.entities.Coupon.filter({ code: c })));
                const single = [record, ...others.map(r => r?.[0])].filter(c => c && !c.stackable).map(c => c.code);
                if (single.length) return refuse(`The following coupon(s) cannot be combined: ${single.join(', ')}. Only stackable coupons may be used together.`);
            }
            const before = has.length ? Number(existingOrder.discount || 0) : 0;
            const after = Math.min(before + Number(check.discount_amount || 0), Math.max(before, baseSubtotal * MAX_COUPON_DISCOUNT_RATIO));
            const off = Math.round((after - before) * 100) / 100;
            if (!(off > 0)) return refuse(`Coupon "${code}" takes no money off this order at the till.`);
            coupon = { id: record.id, code, off };
            safeUpdates.discount = Math.round(after * 100) / 100;
            safeUpdates.coupon_codes = [...has, code];
            safeUpdates.coupon_code = safeUpdates.coupon_codes[0];
            delete safeUpdates.discount_reason_code;
        }
        const hasDiscountUpdate = 'discount' in safeUpdates;
        const staffSession = await verifyStaffSession(staff_session, existingOrder.restaurant_id);
        let standing = null;

        if (hasDiscountUpdate && alreadyPaid) return paidAlready();
        if (hasDiscountUpdate && !coupon) {
            const reasonCode = safeUpdates.discount_reason_code;
            if (!reasonCode || !VALID_DISCOUNT_REASON_CODES.includes(reasonCode)) {
                return Response.json({
                    error: 'A valid discount_reason_code is required when applying a discount',
                    valid_codes: VALID_DISCOUNT_REASON_CODES,
                }, { status: 400 });
            }

            const newDiscount = parseFloat(safeUpdates.discount) || 0;
            if (newDiscount < 0) {
                return Response.json({ error: 'Discount cannot be negative' }, { status: 400 });
            }

            // Compute the discount as a percentage of subtotal for threshold check
            const baseSubtotal = hasItemsUpdate
                ? safeUpdates.items.reduce((sum, item) => sum + (item.price * item.quantity), 0)
                : (existingOrder.subtotal || 0);
            const discountPct = baseSubtotal > 0 ? (newDiscount / baseSubtotal) * 100 : 0;

            // The till asks a manager above the shop's limit and says who approved it. Nothing
            // has been paid yet, so one nobody stood behind is refused. Taking less off than
            // before needs nobody. A till not refreshed yet keeps the rule under this.
            if (discount_approval && typeof discount_approval === 'object') {
                if (newDiscount > (Number(existingOrder.discount) || 0)) {
                    standing = await discountStanding(base44, { restaurant: limitsRestaurant, amount: newDiscount, subtotal: baseSubtotal, staff: staffSession, approval: discount_approval });
                }
                if (standing && !standing.ok) {
                    return Response.json({ error: 'A manager has to approve this discount. The order has not been changed.', requires_override: true }, { status: 403 });
                }
            }
            const byTill = !!discount_approval && typeof discount_approval === 'object';
            const exceedsThreshold = newDiscount > lim.managerDiscountMax || overManagerPct(newDiscount, baseSubtotal, MANAGER_MAX_PCT, limitsRestaurant);
            if (exceedsThreshold && !byTill && user.role !== 'admin') {
                console.warn(`[POS-ORDER-EDIT] Discount threshold exceeded by ${user.email}: £${newDiscount} (${discountPct.toFixed(1)}%) — requires admin`);
                return Response.json({
                    error: `Discounts above ${lim.prefix}${lim.managerDiscountMax} or ${MANAGER_MAX_PCT}% require admin approval`,
                    requires_admin: true,
                }, { status: 403 });
            }

            // Audit log the discount
            try {
                await base44.asServiceRole.entities.DashboardActivity.create({
                    user_email: user.email,
                    action: 'POS_ORDER_DISCOUNT_EDITED',
                    resource_type: 'Order',
                    resource_id: order_id,
                    details: JSON.stringify({
                        restaurant_id: existingOrder.restaurant_id,
                        order_id,
                        old_discount: existingOrder.discount || 0,
                        new_discount: newDiscount,
                        subtotal: baseSubtotal,
                        reason_code: reasonCode,
                        actor_role: user.role === 'admin' ? 'admin' : 'manager',
                        exceeded_threshold: exceedsThreshold,
                    }),
                    severity: exceedsThreshold ? 'high' : 'info',
                });
            } catch (dbErr) {
                console.warn('[AUDIT] Could not persist POS order edit discount audit log:', dbErr.message);
            }
        }

        // ── Server-side total recompute when items or discount change ─────────────
        if (hasItemsUpdate || hasDiscountUpdate) {
            const finalItems = hasItemsUpdate ? safeUpdates.items : (existingOrder.items || []);
            const recomputedSubtotal = finalItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
            const finalDiscount = hasDiscountUpdate ? (parseFloat(safeUpdates.discount) || 0) : (existingOrder.discount || 0);
            const deliveryFee = existingOrder.delivery_fee || 0;
            const smallOrderSurcharge = existingOrder.small_order_surcharge || 0;
            const recomputedTotal = Math.max(0, recomputedSubtotal + deliveryFee + smallOrderSurcharge - finalDiscount);

            safeUpdates.subtotal = parseFloat(recomputedSubtotal.toFixed(2));
            safeUpdates.total = parseFloat(recomputedTotal.toFixed(2));

            // The customer has already paid this exact amount. Changing the total would
            // pay the restaurant for money never taken, or keep money the customer is
            // owed. Swaps at the same price are fine.
            if (alreadyPaid && Math.abs(safeUpdates.total - Number(existingOrder.total || 0)) > 0.005) return paidAlready();
        }

        const order = await base44.asServiceRole.entities.Order.update(order_id, safeUpdates);

        if (coupon) {
            try {
                const fresh = (await base44.asServiceRole.entities.Coupon.filter({ id: coupon.id }))?.[0];
                if (fresh) await base44.asServiceRole.entities.Coupon.update(coupon.id, { usage_count: (fresh.usage_count || 0) + 1 });
            } catch (e) {
                console.error(`[POS-ORDER-EDIT] coupon ${coupon.code} use not counted:`, e?.message || e);
            }
        }

        // Lightweight audit for status transitions
        if (safeUpdates.status && safeUpdates.status !== existingOrder.status) {
            console.log(`[AUDIT] ORDER_STATUS_CHANGED: actor=${user.email} order=${order_id} from=${existingOrder.status} to=${safeUpdates.status}`);
        }

        // ── Audit the edit ──────────────────────────────────────────────────────
        //
        // Edits were logged only to the console. Changing items on an order after
        // it is placed is a classic way to under-ring a sale (take the money for
        // three items, then edit the order down to two), so it belongs in the
        // exceptions report with who did it and what changed.
        try {
            const changed = Object.keys(safeUpdates).filter(k => k !== 'updated_date');
            const prevTotal = Number(existingOrder.total || 0);
            const newTotal = Number(order?.total ?? prevTotal);
            await base44.asServiceRole.entities.PosAuditLog.create({
                restaurant_id: existingOrder.restaurant_id,
                action: coupon ? 'coupon.apply' : 'order.edit',
                outcome: standing?.by ? 'overridden' : 'allowed',
                ...(standing?.by ? { authorised_by_staff_id: standing.by.id, authorised_by_name: standing.by.name, reason: safeUpdates.discount_reason_code } : {}),
                staff_id: staffSession?.staff_id,
                staff_name: staffSession?.staff_name,
                staff_role: staffSession?.role,
                order_id,
                // The CHANGE in value is what matters for review, not the new total.
                amount: coupon ? coupon.off : Math.round((newTotal - prevTotal) * 100) / 100,
                detail: [
                    coupon ? `Coupon ${coupon.code}, ${lim.prefix}${coupon.off.toFixed(2)} off` : `Changed: ${changed.join(', ') || 'nothing'}`,
                    `Total ${lim.prefix}${prevTotal.toFixed(2)} → ${lim.prefix}${newTotal.toFixed(2)}`,
                    standing?.say,
                    !staffSession ? 'No staff session - unattributed' : null,
                ].filter(Boolean).join(' · '),
            });
        } catch (auditErr) {
            console.warn('[AUDIT] Could not persist edit entry:', auditErr?.message);
        }

        return Response.json({ order });
    } catch (error) {
        console.error('[posUpdateOrder] error:', error.message);
        return Response.json({ error: 'Order update failed. Please try again.' }, { status: 500 });
    }
});