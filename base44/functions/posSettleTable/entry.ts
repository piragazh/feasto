/**
 * posSettleTable — record the payment of a table's bill, or of a phone order that
 * is paid for when it is handed over (Order.pay_on)
 *
 * WHY
 *   A table's orders exist before anyone pays. Taking payment used to mark them
 *   "delivered" and "paid" from the browser and nothing else, so the bill kept
 *   Order.payment_method's default of 'cash'. A bill paid by card went into the
 *   drawer's expected cash (the till looked short), and a discount, coupon or
 *   tip taken on the payment screen was never saved anywhere. (Found 26 Dec 2026.)
 *
 * WHAT IT DOES
 *   Checks the bill is still what the till charged for, re-checks the discount
 *   or coupon, then writes to each order on the bill its own share of the
 *   discount, tip, card and cash - in the same fields every other sale uses, so
 *   the cash drawer, Reports, End of Day and loyalty all read one truth.
 *   Shares are worked out in whole pence and always add up to the bill exactly.
 *
 * PAID ONCE
 *   Every payment carries a settlement_id, kept in payment_audit_trail. Sending
 *   it again (a lost reply) answers "already saved". If only some of a bill's
 *   orders were saved, sending it again saves the rest with what is left.
 *
 * QR AND ONLINE ORDERS ON A TABLE
 *   Their payment_method is NOT changed. Payouts and commission treat a 'card'
 *   order from those channels as money MealDrop took through Stripe, and this
 *   money was taken by the restaurant on its own till or card machine. The
 *   cash / card amounts are recorded, which is what the till reports read.
 *
 * PHONE ORDERS PAID LATER
 *   The same bill maths for one order with no table. Paying for one that is ready
 *   finishes it; paid while it is still being made, it stays in the kitchen.
 *
 * Called by the till's table payment screens and the Orders board (src/lib/settleTable.js).
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

const MAX_ORDERS = 50;
const MANAGER_MAX_PCT = 20;
// Orders rung on the restaurant's own till: how they were paid is the till's to say.
const TILL_SOURCES = ['pos', 'kiosk'];
// Mirrors SEATING / unpaid rules in src/lib/pos-table-logic.js (isUnpaid).
const isUnpaid = (o) => !o?.payment_status || o.payment_status === 'pending_payment' || o.payment_status === 'failed_payment';

// table-settlement:start
// Bill maths, in whole pence (or cents). Run by scripts/check-table-settlement.mjs.
const toPence = (v) => Math.round((Number(v) || 0) * 100);
const fromPence = (p) => Math.round(p) / 100;

/**
 * Share `amount` across `weights` in proportion, to the exact penny. While
 * amount <= the sum of the weights, no share is bigger than its own weight.
 */
function shareOut(amount, weights) {
    const sum = weights.reduce((s, w) => s + w, 0);
    if (!(amount > 0) || !(sum > 0)) return weights.map(() => 0);
    const out = weights.map((w) => Math.floor((amount * w) / sum));
    let left = amount - out.reduce((s, x) => s + x, 0);
    const next = weights.map((w, i) => ({ i, rest: (amount * w) % sum }))
        .filter((x) => x.rest > 0)
        .sort((a, b) => b.rest - a.rest || a.i - b.i);
    for (const { i } of next) {
        if (left <= 0) break;
        out[i] += 1;
        left -= 1;
    }
    return out;
}

/** What each order on the bill records. Everything in pence. */
function splitBill({ bills, discount = 0, tip = 0, card = 0 }) {
    const off = shareOut(discount, bills);
    const totals = bills.map((b, i) => b - off[i]);
    const tips = shareOut(tip, totals);
    const owed = totals.map((t, i) => t + tips[i]);
    const cards = shareOut(Math.min(card, owed.reduce((s, x) => s + x, 0)), owed);
    return bills.map((_, i) => ({ discount: off[i], total: totals[i], tip: tips[i], card: cards[i], cash: owed[i] - cards[i] }));
}

/** The mark a settlement leaves on each order, and how to read it back. */
const settlementNote = (id, wasPence, text) => `${text} [bill ${fromPence(wasPence).toFixed(2)}] [ref ${id}]`;
function settledEntry(order, id) {
    const hit = (order?.payment_audit_trail || []).find((e) => String(e?.note || '').endsWith(`[ref ${id}]`));
    if (!hit) return null;
    const m = /\[bill (\d+(?:\.\d+)?)\]/.exec(String(hit.note));
    return { was: m ? toPence(m[1]) : toPence(order.total) };
}
// table-settlement:end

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

/** Who is on the till: from the signed PIN session only, never the request body (see posCreateOrder). */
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

const refuse = (status, error, code) => Response.json({ error, ...(code ? { code } : {}) }, { status });

/** A money field from the till: absent = 0, anything that isn't a sensible amount = null. */
function amountIn(v) {
    if (v === undefined || v === null || v === '') return 0;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? toPence(n) : null;
}

Deno.serve(async (req) => {
    if (req.method !== 'POST') return refuse(405, 'POST only');
    try {
        const base44 = createClientFromRequest(req);
        const user = await base44.auth.me().catch(() => null);
        if (!user) return refuse(401, 'Unauthorized');

        const body = await req.json().catch(() => ({}));
        const { restaurant_id, table_id, settlement_id } = body;
        // One table's bill, or one bill for tables joined together.
        const tableIds = Array.isArray(body.table_ids) && body.table_ids.length
            ? body.table_ids.filter((x) => typeof x === 'string') : (table_id ? [table_id] : []);
        const orderIds = Array.isArray(body.order_ids)
            ? [...new Set(body.order_ids.filter((x) => typeof x === 'string' && x))] : [];
        if (typeof restaurant_id !== 'string' || !restaurant_id) return refuse(400, 'restaurant_id is required');
        if (!orderIds.length || orderIds.length > MAX_ORDERS) return refuse(400, 'The orders on the bill are required');
        if (typeof settlement_id !== 'string' || !/^[\w-]{8,80}$/.test(settlement_id)) return refuse(400, 'settlement_id is required');

        const billSent = amountIn(body.bill_total);
        const discount = amountIn(body.discount);
        const tip = amountIn(body.tip_amount);
        const card = amountIn(body.card_amount);
        if (body.bill_total === undefined || billSent === null) return refuse(400, 'bill_total is required');
        if (discount === null) return refuse(400, 'Invalid discount');
        if (tip === null) return refuse(400, 'Invalid tip amount');
        if (card === null) return refuse(400, 'Invalid card amount');

        const db = base44.asServiceRole.entities;
        const isAdmin = user.role === 'admin';
        // A bill paid with no connection names orders taken in the same outage by the
        // id the till gave them; they were sent just before this (src/lib/tillTables.js).
        const offlineIds = orderIds.filter((id) => id.startsWith('offline_'));
        const knownIds = orderIds.filter((id) => !id.startsWith('offline_'));
        const [managers, restaurant, found] = await Promise.all([
            isAdmin ? Promise.resolve([]) : db.RestaurantManager.filter({ user_email: user.email, is_active: true }),
            restaurantForRegion(base44, restaurant_id),
            Promise.all([
                knownIds.length ? db.Order.filter({ restaurant_id, id: { $in: knownIds } }) : [],
                offlineIds.length ? db.Order.filter({ restaurant_id, offline_id: { $in: offlineIds } }) : [],
            ]).then((rows) => rows.flat()),
        ]);

        // ── Tenant check ─────────────────────────────────────────────────────
        if (!isAdmin && !(managers || []).some((m) => m.restaurant_ids?.includes(restaurant_id))) {
            console.error(`[SECURITY] ${user.email} tried to settle a table for restaurant ${restaurant_id}`);
            return refuse(403, 'Access denied to this restaurant');
        }
        if (!restaurant) return refuse(404, 'Restaurant not found');
        const lim = regionLimits(restaurant);
        const text = (p) => `${lim.prefix}${fromPence(p).toFixed(2)}`;

        // ── The bill, in the order the till sent it ──────────────────────────
        const byId = new Map((found || []).flatMap((o) => [[o.id, o], ...(o.offline_id ? [[o.offline_id, o]] : [])]));
        const named = orderIds.map((id) => byId.get(id));
        // By id, not by object: an order named both ways is read twice.
        const orders = named.filter((o, i) => o && named.findIndex((x) => x?.id === o.id) === i);
        if (named.some((o) => !o)) {
            return refuse(409, "This table's bill has changed. Go back to the table and take payment again.", 'BILL_CHANGED');
        }
        const lines = orders.map((order) => ({ order, done: settledEntry(order, settlement_id) }));
        const todo = lines.filter((l) => !l.done);
        if (!todo.length) {
            return Response.json({ success: true, duplicate: true, order_ids: orderIds });
        }
        for (const { order } of todo) {
            const onTable = order.order_type === 'dine_in';
            if (onTable ? (tableIds.length && !tableIds.includes(order.table_id)) : (tableIds.length || !order.pay_on)) {
                return refuse(409, onTable || tableIds.length ? "This table's bill has changed. Go back to the table and take payment again." : 'This order can not be paid for here. Go back to the orders and check it.', 'BILL_CHANGED');
            }
            if (['cancelled', 'refunded', 'refund_requested'].includes(order.status)) {
                return refuse(409, 'An order on this bill has been cancelled. Go back to the table and take payment again.', 'BILL_CHANGED');
            }
            if (!isUnpaid(order)) return refuse(409, 'This bill has already been paid.', 'ALREADY_PAID');
        }

        const bill = lines.reduce((s, l) => s + (l.done ? l.done.was : toPence(l.order.total)), 0);
        // A penny per order of slack: each order's total is rounded on its own.
        if (Math.abs(bill - billSent) > lines.length) {
            return refuse(409, `This table's bill is now ${text(bill)}, not ${text(billSent)}. Go back to the table and take payment again.`, 'BILL_CHANGED');
        }

        // ── Discount or coupon: the same rules as a counter sale ─────────────
        const reason = typeof body.discount_reason_code === 'string' ? body.discount_reason_code.trim() : '';
        const couponCode = typeof body.coupon_code === 'string' ? body.coupon_code.trim().toUpperCase() : '';
        if (discount > 0 && couponCode) {
            return refuse(400, 'A coupon and a manual discount cannot be applied to the same bill. Remove one before proceeding.', 'MUTUAL_EXCLUSION');
        }
        if (discount > bill) return refuse(400, 'The discount is larger than the bill.');
        if (discount > 0) {
            if (!reason) return refuse(400, 'A reason must be selected for a discount. Please re-apply the discount with a reason.');
            // Compared as the money the till works out: 20% of 12.99 is 2.60, which is allowed.
            if (!isAdmin && (overManagerPct(fromPence(discount), fromPence(bill), MANAGER_MAX_PCT, restaurant) || discount > lim.managerDiscountMax * 100)) {
                return Response.json({
                    error: `This discount exceeds the manager limit (${MANAGER_MAX_PCT}% or ${lim.prefix}${lim.managerDiscountMax}) and needs admin approval. The payment has not been saved.`,
                    requires_admin: true,
                }, { status: 403 });
            }
        }
        let coupon = null;
        let couponOff = 0;
        if (couponCode) {
            coupon = (await db.Coupon.filter({ code: couponCode }))?.[0] || null;
            // A loyalty reward is locked to the customer who earned it, and a table bill has no customer.
            if (coupon?.loyalty_owner) {
                return refuse(400, `Coupon "${couponCode}" is a loyalty reward and can't be used on a table bill.`, 'REWARD_NOT_YOURS');
            }
            // One set of coupon rules: the check the payment screen already used.
            const res = await base44.functions.invoke('posValidateCoupon', {
                restaurant_id, coupon_code: couponCode, subtotal: fromPence(bill), has_manual_discount: false,
            });
            const check = res?.data ?? res;
            if (!coupon || !check?.valid) return refuse(400, check?.error || `Coupon "${couponCode}" is not valid`);
            couponOff = Math.min(toPence(check.discount_amount), bill);
        }
        const off = discount + couponOff;
        if (tip > bill - off) return refuse(400, 'The tip is larger than the bill. Please check the amount.');

        // ── Shares. Anything an earlier, half-saved attempt recorded is taken off first. ──
        const left = { discount: off, tip, card };
        for (const l of lines.filter((x) => x.done)) {
            left.discount -= l.done.was - toPence(l.order.total);
            left.tip -= toPence(l.order.tip_amount);
            left.card -= toPence(l.order.card_amount);
        }
        const shares = splitBill({
            bills: todo.map((l) => toPence(l.order.total)),
            discount: Math.max(0, left.discount), tip: Math.max(0, left.tip), card: Math.max(0, left.card),
        });

        // Set only for a payment kept on the till with no connection (settleTable.js).
        const takenAt = takenOffline(body.paid_at);
        const staff = await staffForSale(base44, body, restaurant_id, takenAt);
        const actor = staff?.staff_name || user.full_name || user.email;
        const now = (takenAt || new Date()).toISOString();
        const terminal = Number.isInteger(Number(body.terminal)) && Number(body.terminal) > 0 ? Number(body.terminal) : undefined;
        const owed = bill - off + tip;
        const cardTaken = Math.min(card, owed);
        // Like a counter sale: 'card' only when none of it was cash.
        const method = cardTaken > 0 && cardTaken >= owed ? 'card' : 'cash';
        const how = method === 'card' ? 'card' : cardTaken > 0 ? 'cash and card' : 'cash';

        const saved = [];
        for (let i = 0; i < todo.length; i++) {
            const { order } = todo[i];
            const s = shares[i];
            const till = TILL_SOURCES.includes(order.order_source);
            // A phone order is finished when it is paid for and ready to go. One a driver
            // has on their app is finished by them.
            const over = order.order_type === 'dine_in' ? 'delivered'
                : !order.driver_id && ['ready_for_collection', 'out_for_delivery'].includes(order.status) ? (order.order_type === 'delivery' ? 'delivered' : 'collected') : null;
            const patch = {
                ...(over ? { status: over } : {}),
                ...(over && order.pay_on ? { status_history: [...(order.status_history || []), { status: over, timestamp: now, note: 'Paid and handed over' }] } : {}),
                payment_status: till && method === 'card' ? 'paid_card' : 'payment_confirmed',
                ...(till ? { payment_method: method } : {}),
                cash_amount: fromPence(s.cash),
                card_amount: fromPence(s.card),
                tip_amount: fromPence(s.tip),
                ...(s.tip > 0 ? { tip_method: body.tip_method === 'card' ? 'card' : 'cash' } : {}),
                ...(s.discount > 0 ? {
                    total: fromPence(s.total),
                    discount: fromPence(toPence(order.discount) + s.discount),
                    ...(coupon ? { coupon_code: couponCode, coupon_codes: [couponCode] } : { discount_reason_code: reason }),
                } : {}),
                ...(terminal ? { terminal } : {}),
                payment_confirmed_at: now,
                payment_confirmed_by: actor,
                payment_audit_trail: [
                    ...(order.payment_audit_trail || []),
                    {
                        action: 'payment_confirmed_at_counter',
                        actor_email: user.email,
                        actor_name: actor,
                        ...(staff?.role ? { actor_role: staff.role } : {}),
                        timestamp: now,
                        note: settlementNote(settlement_id, toPence(order.total), order.pay_on ? `Paid by ${how} on ${order.pay_on}` : `Table bill paid by ${how}`),
                    },
                ],
            };
            try {
                await db.Order.update(order.id, patch);
            } catch (first) {
                // One retry: a blip here would leave the bill half paid.
                console.warn(`[TABLE] saving order ${order.id} failed, retrying:`, first?.message || first);
                await new Promise((r) => setTimeout(r, 400));
                try {
                    await db.Order.update(order.id, patch);
                } catch (second) {
                    console.error(`[TABLE] order ${order.id} not saved (${saved.length} of ${todo.length} were):`, second?.message || second);
                    return refuse(500, saved.length
                        ? 'Only part of this bill was saved. Take the same payment again to finish saving it - do not charge the customer again.'
                        : 'The payment could not be saved. Please try again.', saved.length ? 'PART_SAVED' : undefined);
                }
            }
            saved.push({ id: order.id, total: fromPence(s.total), cash_amount: fromPence(s.cash), card_amount: fromPence(s.card), tip_amount: fromPence(s.tip) });
        }

        if (coupon) {
            try {
                const fresh = (await db.Coupon.filter({ id: coupon.id }))?.[0];
                if (fresh) await db.Coupon.update(coupon.id, { usage_count: (fresh.usage_count || 0) + 1 });
            } catch (e) {
                console.error(`[TABLE] coupon ${couponCode} use not counted:`, e?.message || e);
            }
        }

        // ── Records for the owner. Never fail a saved payment over the log. ──
        const phoneOrder = orders[0].pay_on ? `Order ${orders[0].order_number || `#${String(orders[0].id).slice(-6)}`}` : '';
        const table = phoneOrder || [...new Set(orders.map((o) => o.table_number).filter(Boolean))].join(' + ');
        const who = {
            restaurant_id, outcome: 'allowed',
            staff_id: staff?.staff_id, staff_name: actor, staff_role: staff?.role,
            order_id: orders[0].id, ...(terminal ? { terminal: String(terminal) } : {}),
        };
        const logs = [{
            ...who, action: phoneOrder ? 'order.payment_taken' : 'table.payment_taken', amount: fromPence(owed),
            detail: [`${table || 'Table'} paid by ${how}: ${text(owed)}`,
                cardTaken > 0 && method !== 'card' ? `card ${text(cardTaken)}, cash ${text(owed - cardTaken)}` : null,
                tip > 0 ? `includes ${text(tip)} tip` : null,
                phoneOrder ? `on ${orders[0].pay_on}` : `${orders.length} order${orders.length === 1 ? '' : 's'}`].filter(Boolean).join(' · '),
        }];
        if (off > 0) {
            logs.push({
                ...who, action: coupon ? 'coupon.apply' : 'discount.apply', amount: fromPence(off),
                ...(reason ? { reason } : {}),
                detail: [`${coupon ? `Coupon ${couponCode}` : 'Manual'} ${text(off)}`, `on ${table || 'table'} bill ${text(bill)}`,
                    !staff ? 'No staff session - unattributed' : null].filter(Boolean).join(' · '),
            });
        }
        for (const entry of logs) {
            try { await db.PosAuditLog.create(entry); } catch (e) { console.warn('[AUDIT] table payment log not saved:', e?.message); }
        }

        return Response.json({ success: true, bill_total: fromPence(bill), discount: fromPence(off), paid: fromPence(owed), orders: saved });
    } catch (error) {
        console.error('[posSettleTable] error:', error?.message || error);
        return refuse(500, 'The payment could not be saved. Please try again.');
    }
});
