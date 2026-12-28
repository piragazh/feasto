/**
 * posRefund - give money back at the till, for one item or a whole order
 *
 * WHY
 *   Once a sale was finished nothing on the till could put it right: an item
 *   charged by mistake meant voiding the whole order and ringing it up again, or
 *   taking money out of the drawer with nothing to show for it.
 *
 * WHAT IT DOES
 *   Works out what may be given back (never more than is left, an item for what
 *   the customer really paid for it), records it on the order, and says how much
 *   goes back in cash and how much on the card machine. No money moves here: the
 *   drawer is opened and the card machine used by the person at the till. An order
 *   paid online is not refunded here: that money has to go back through Stripe
 *   (approveRefund, from the Restaurant Dashboard).
 *
 * WHO
 *   Someone whose role has payment.refund, or a manager's approval for this order
 *   (posAuthorizeAction). Unlike a void, a missing sign-in is refused where the
 *   shop has staff: money must not leave the drawer in nobody's name.
 *
 * ONCE
 *   Every refund carries an id. Sending it again (a lost reply) answers with the
 *   refund already given. Two tills at once: each checks its own was kept.
 *
 * Tests: scripts/check-till-refund.mjs. Reports and the drawer: src/lib/day-takings.js,
 * posCashSession.
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

// SYNC RULE: identical to src/lib/pos-refund-logic.js (scripts/check-till-refund.mjs).
// till-refund:start
const inPence = (v) => Math.round((Number(v) || 0) * 100);
const inPounds = (p) => Math.round(p) / 100;
const RUNG_AT_TILL = ['pos', 'kiosk', 'qr'];   // paid for at the till: guests who order by the table's QR code pay there too
const REFUND_REASONS = {
    charged_by_mistake: 'Charged by mistake',
    item_unavailable: 'Item not available',
    wrong_item: 'Wrong item given',
    problem_with_food: 'Problem with the food',
    customer_changed_mind: 'Customer changed mind',
    other: 'Other',
};
/** Never made or handed over, so it goes back into stock. */
const NEVER_LEFT = ['charged_by_mistake', 'item_unavailable'];

/** What has been given back at the till so far. */
function refundedSoFar(order) {
    const sum = (key) => inPounds((order?.refunds || []).reduce((s, r) => s + inPence(r?.[key]), 0));
    return { amount: sum('amount'), tip: sum('tip'), service: sum('service'), cash: sum('cash'), card: sum('card') };
}

/** Share `amount` across `weights` in whole units, adding up exactly. */
function shareExactly(amount, weights) {
    const sum = weights.reduce((s, w) => s + w, 0);
    if (!(amount > 0) || !(sum > 0)) return weights.map(() => 0);
    const out = weights.map((w) => Math.floor((amount * w) / sum));
    let left = amount - out.reduce((s, x) => s + x, 0);
    const next = weights.map((w, i) => ({ i, rest: (amount * w) % sum })).sort((a, b) => b.rest - a.rest || a.i - b.i);
    for (const { i } of next) {
        if (left <= 0) break;
        out[i] += 1;
        left -= 1;
    }
    return out;
}

/**
 * Each line of the order: how many are left to refund, and what they come to.
 * A discount or coupon is shared over the lines, so an item gives back what the
 * customer really paid for it. whole: whole rupees, where there are no small coins.
 */
function refundLines(order, whole = false) {
    const items = order?.items || [];
    const prices = items.map((i) => Math.max(0, inPence((Number(i?.price) || 0) * (Number(i?.quantity) || 0))));
    const goods = Math.min(prices.reduce((s, p) => s + p, 0), Math.max(0, inPence(order?.total) - inPence(order?.delivery_fee) - inPence(order?.small_order_surcharge)));
    const step = whole && goods % 100 === 0 ? 100 : 1;
    const shares = shareExactly(goods / step, prices).map((s) => s * step);
    return items.map((item, line) => {
        const quantity = Math.max(0, Math.floor(Number(item?.quantity) || 0));
        const done = (order?.refunds || []).flatMap((r) => r?.items || []).filter((x) => x?.line === line).reduce((s, x) => s + (Number(x.quantity) || 0), 0);
        const upTo = (n) => (n >= quantity ? shares[line] : Math.round((shares[line] * n) / quantity / step) * step);
        return { line, name: item?.name || 'Item', quantity, left: Math.max(0, quantity - done), amountFor: (n) => (n > 0 ? inPounds(upTo(done + n) - upTo(done)) : 0) };
    });
}

/** Can this order be refunded at the till? { ok, amount, tip, service, cash, card } still to give, or { ok: false, why }. */
function refundable(order) {
    const no = (why) => ({ ok: false, why });
    if (!order || order.status === 'cancelled') return no('cancelled');
    if (order.status === 'refunded') return no('done');
    if (['refund_requested', 'refund_under_platform_review', 'refund_rejected_by_restaurant'].includes(order.status)) return no('in_process');
    if (!RUNG_AT_TILL.includes(order.order_source) || String(order.payment_intent_id || '').startsWith('pi_')) return no('online');
    // Old till sales were left at the field's default, paid or not: only a table's bill, a kiosk
    // order or one to be paid when handed over can still be owed.
    const unpaid = !order.payment_status || ['pending_payment', 'failed_payment'].includes(order.payment_status);
    if (unpaid && (order.order_type === 'dine_in' || order.pay_on || order.order_source !== 'pos' || order.status === 'pending')) return no('unpaid');
    const tip = inPence(order.tip_amount);
    const service = inPence(order.service_charge);
    const all = inPence(order.total) + tip + service;
    const recorded = order.cash_amount !== undefined && order.cash_amount !== null && order.card_amount !== undefined && order.card_amount !== null;
    const byCard = ['card', 'apple_pay', 'google_pay'].includes(order.payment_method);
    const took = recorded ? { cash: inPence(order.cash_amount), card: inPence(order.card_amount) } : { cash: byCard ? 0 : all, card: byCard ? all : 0 };
    const given = refundedSoFar(order);
    const left = (had, back) => inPounds(Math.max(0, had - inPence(back)));
    const amount = left(inPence(order.total), given.amount);
    if (!(amount > 0)) return no('done');
    return { ok: true, amount, tip: left(tip, given.tip), service: left(service, given.service), cash: left(took.cash, given.cash), card: left(took.card, given.card) };
}

/**
 * Work a refund out. ask: { full: true } | { items: [{ line, quantity }] } | { amount },
 * and prefer: 'cash' | 'card' for an order paid both ways (the card first otherwise:
 * card money should go back to the card). { error } when it can't be done.
 */
function planRefund(order, ask, whole = false) {
    const have = refundable(order);
    if (!have.ok) return { error: have.why };
    const lines = refundLines(order, whole);
    let pence = 0;
    let items = [];
    if (ask?.full) {
        pence = inPence(have.amount);
        items = lines.filter((l) => l.left > 0).map((l) => ({ line: l.line, name: l.name, quantity: l.left, amount: l.amountFor(l.left) }));
    } else if (ask?.items?.length) {
        const wanted = new Map();
        for (const { line, quantity } of ask.items) wanted.set(line, (wanted.get(line) || 0) + Number(quantity));
        for (const [line, quantity] of wanted) {
            const l = lines[line];
            if (!l || !Number.isInteger(quantity) || quantity < 1 || quantity > l.left) return { error: 'items' };
            items.push({ line, name: l.name, quantity, amount: l.amountFor(quantity) });
        }
        pence = items.reduce((s, i) => s + inPence(i.amount), 0);
    } else {
        pence = Number.isFinite(Number(ask?.amount)) ? inPence(ask.amount) : 0;
    }
    if (!(pence > 0)) return { error: 'nothing' };
    if (pence > inPence(have.amount)) return { error: 'too_much', left: have.amount };
    // Everything that was left: the tip goes back too, as it does on a void.
    const full = pence === inPence(have.amount);
    const tip = full ? inPence(have.tip) : 0;
    // A service charge is a share of the food, so each part of the food gives its share back.
    const step = whole ? 100 : 1;
    const service = full ? inPence(have.service)
        : Math.min(inPence(have.service), Math.round((pence * inPence(order.service_charge)) / inPence(order.total) / step) * step);
    const give = pence + tip + service;
    const first = ['cash', 'card'].includes(ask?.prefer) ? ask.prefer : have.card > 0 ? 'card' : 'cash';
    const a = Math.min(give, inPence(have[first]));
    const back = first === 'cash' ? { cash: a, card: give - a } : { cash: give - a, card: a };
    if (back.cash > inPence(have.cash) || back.card > inPence(have.card)) return { error: 'too_much', left: inPounds(inPence(have.cash) + inPence(have.card)) };
    return { amount: inPounds(pence), tip: inPounds(tip), service: inPounds(service), cash: inPounds(back.cash), card: inPounds(back.card), full, items };
}
// till-refund:end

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

// Mirrors src/lib/posPermissions.js: only managers refund, until the owner says otherwise.
const DEFAULT_ROLE_PERMISSIONS = {
    waiter: ['order.create', 'table.move'],
    cashier: ['order.create', 'payment.take', 'order.edit', 'discount.apply', 'coupon.apply', 'drawer.no_sale', 'table.move'],
    kitchen_staff: [],
    manager: [
        'order.create', 'order.edit', 'order.void', 'payment.take', 'payment.refund',
        'discount.apply', 'discount.over_limit', 'coupon.apply', 'drawer.no_sale',
        'table.move', 'table.merge', 'reports.view', 'eod.run', 'staff.manage', 'settings.manage',
    ],
};
function mayRefund(rolePermissions, role) {
    const map = rolePermissions && Object.keys(rolePermissions).length ? rolePermissions : DEFAULT_ROLE_PERMISSIONS;
    return Array.isArray(map[role]) && map[role].includes('payment.refund');
}

/** A signed sign-in or manager approval, for this restaurant and still in date. */
async function signedToken(token, restaurantId) {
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
        const hex = Array.from(new Uint8Array(expected)).map((b) => b.toString(16).padStart(2, '0')).join('');
        if (hex.length !== sig.length) return null;
        let diff = 0;
        for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ sig.charCodeAt(i);
        if (diff !== 0) return null;
        const payload = JSON.parse(atob(body));
        if (payload.exp && new Date(payload.exp) < new Date()) return null;
        return payload.restaurant_id === restaurantId ? payload : null;
    } catch { return null; }
}

// Mirrors applyRestore in src/lib/pos-stock-logic.js.
function applyRestore(item, qty) {
    if (!item?.track_stock) return null;
    const current = Math.floor(Number(item.stock_quantity || 0));
    const back = Math.floor(Number(qty || 0));
    const next = current + Math.max(0, back);
    const revive = Boolean(item.auto_86ed) && next > 0;
    return {
        stock_quantity: next,
        is_available: revive ? true : item.is_available,
        auto_86ed: revive ? false : Boolean(item.auto_86ed),
    };
}

const refuse = (status, error, code, more = {}) => Response.json({ error, ...(code ? { code } : {}), ...more }, { status });

Deno.serve(async (req) => {
    if (req.method !== 'POST') return refuse(405, 'POST only');
    try {
        const base44 = createClientFromRequest(req);
        const user = await base44.auth.me().catch(() => null);
        if (!user) return refuse(401, 'Unauthorized');

        const body = await req.json().catch(() => ({}));
        const { order_id, refund_id } = body;
        if (typeof order_id !== 'string' || !order_id) return refuse(400, 'order_id is required');
        if (typeof refund_id !== 'string' || !/^[\w-]{8,80}$/.test(refund_id)) return refuse(400, 'refund_id is required');
        const reason = String(body.reason || '');
        const note = String(body.note || '').trim().slice(0, 300);
        if (!Object.hasOwn(REFUND_REASONS, reason)) return refuse(400, 'Choose a reason for the refund.');
        if (reason === 'other' && !note) return refuse(400, 'Add a note saying what the refund is for.');

        const db = base44.asServiceRole.entities;
        const read = async () => (await db.Order.filter({ id: order_id }).catch(() => []))?.[0];
        let order = await read();
        if (!order) return refuse(404, 'Order not found');

        // ── Tenant check ─────────────────────────────────────────────────────
        const rid = order.restaurant_id;
        if (user.role !== 'admin') {
            const managers = await db.RestaurantManager.filter({ user_email: user.email, is_active: true });
            if (!(managers || []).some((m) => m.restaurant_ids?.includes(rid))) {
                console.error(`[SECURITY] ${user.email} tried to refund order ${order_id} (restaurant ${rid})`);
                return refuse(403, 'Access denied to this order');
            }
        }
        const answer = (refund, more = {}) => Response.json({
            success: true, refund, ...more,
            order: { id: order.id, status: order.status, refunds: order.refunds, refund_amount: order.refund_amount, order_status: order.order_status },
        });
        const already = () => (order.refunds || []).find((r) => r?.id === refund_id);
        if (already()) return answer(already(), { duplicate: true });

        // ── Who is refunding, and may they ───────────────────────────────────
        const restaurant = await restaurantForRegion(base44, rid);
        const lim = regionLimits(restaurant);
        const money = (v) => `${lim.prefix}${Number(v || 0).toFixed(2)}`;
        const signedIn = await signedToken(body.staff_session, rid);
        const staff = signedIn && signedIn.kind !== 'override' ? signedIn : null;
        const given = await signedToken(body.override, rid);
        const approval = given?.kind === 'override' && given.permission === 'payment.refund' && (!given.order_id || given.order_id === order_id) ? given : null;
        const terminal = Number.isInteger(Number(body.terminal)) && Number(body.terminal) > 0 ? Number(body.terminal) : 1;
        const who = { staff_id: staff?.staff_id, staff_name: staff?.staff_name || user.full_name || user.email, staff_role: staff?.role };
        const log = async (entry) => {
            try { await db.PosAuditLog.create({ restaurant_id: rid, action: 'order.refund', order_id, terminal: String(terminal), ...who, ...entry }); }
            catch (e) { console.warn('[AUDIT] Could not save the refund record:', e?.message); }
        };
        if (!staff && !approval) {
            const people = await db.StaffMember.filter({ restaurant_id: rid, is_active: true }).catch(() => []);
            if (people?.length) return refuse(401, 'Sign in to the till again with your staff number, then give the refund.', 'SIGN_IN');
        }
        if (staff && !approval && !mayRefund(restaurant?.role_permissions, staff.role)) {
            await log({ outcome: 'denied', amount: Number(order.total || 0), detail: 'Tried to give a refund without permission or a manager\'s approval' });
            return refuse(403, 'You are not permitted to give refunds. Ask a manager to approve it.', undefined, { requires_override: true, permission: 'payment.refund' });
        }

        // ── Work it out and write it down ────────────────────────────────────
        const ask = { full: body.full === true, items: Array.isArray(body.items) ? body.items.slice(0, 100) : undefined, amount: body.amount, prefer: body.prefer };
        let refund = null;
        let before = null;
        for (let attempt = 0; attempt < 3; attempt++) {
            const plan = planRefund(order, ask, wholeMoney(restaurant));
            if (plan.error) {
                return refuse(409, {
                    cancelled: 'This order was voided, so there is nothing to refund.',
                    done: 'This order has already been refunded.',
                    in_process: 'A refund for this order is already being dealt with in the Restaurant Dashboard.',
                    online: 'This order was not paid at the till. Refund it in the Restaurant Dashboard, under Order History.',
                    unpaid: "This order hasn't been paid, so there is nothing to give back. Void it instead.",
                    items: 'Those items have already been refunded, or are not on this order.',
                    nothing: 'Choose what to refund.',
                    too_much: `Only ${money(plan.left)} is left to refund on this order.`,
                }[plan.error] || 'This order can not be refunded.', plan.error);
            }
            const total = inPounds(inPence(plan.amount) + inPence(plan.tip) + inPence(plan.service));
            if (body.expected !== undefined && inPence(body.expected) !== inPence(total)) {
                return refuse(409, `This order has changed: the refund is now ${money(total)}. Check it and try again.`, 'CHANGED');
            }
            const { full, ...sums } = plan;
            const now = new Date().toISOString();
            // Never made or handed over: back into stock, if it was ever taken out. A whole
            // order's stock goes back by itself when it is marked refunded (applyOrderStock).
            const restock = !full && NEVER_LEFT.includes(reason) && order.stock_applied === true && plan.items.length > 0;
            refund = {
                id: refund_id, at: now, ...sums, reason, ...(note ? { note } : {}),
                staff_id: who.staff_id, staff_name: who.staff_name, ...(approval ? { authorised_by: approval.approver_name } : {}),
                terminal, ...(restock ? { stock_returned: true } : {}),
            };
            before = order;
            const refunds = [...(order.refunds || []), refund];
            await db.Order.update(order_id, {
                refunds, till_refunded: true, last_refund_at: now,
                refund_amount: refundedSoFar({ refunds }).amount,
                ...(full ? {
                    status: 'refunded', refund_approved_date: now, refund_paid_by: 'restaurant',
                    ...(order.order_source === 'kiosk' ? { order_status: 'cancelled' } : {}),
                    status_history: [...(order.status_history || []), { status: 'refunded', timestamp: now, note: `Refunded at the till by ${who.staff_name}` }],
                } : {}),
            });
            // Another till may have written over it in the same moment: read it back.
            order = (await read()) || order;
            if (already()) break;
            refund = null;
        }
        if (!refund) return refuse(409, 'Another till is changing this order. Nothing has been refunded: try again.', 'BUSY');
        const written = inPence(order.refund_amount) === inPence(refundedSoFar(order).amount);
        if (!written) await db.Order.update(order_id, { refund_amount: refundedSoFar(order).amount }).catch(() => null);

        // ── Stock ────────────────────────────────────────────────────────────
        if (refund.stock_returned) {
            for (const x of refund.items) {
                const id = before.items?.[x.line]?.menu_item_id;
                if (!id || String(id).startsWith('custom-')) continue;
                try {
                    const back = applyRestore((await db.MenuItem.filter({ id, restaurant_id: rid }))?.[0], x.quantity);
                    if (back) await db.MenuItem.update(id, back);
                } catch (e) { console.warn('[STOCK] refund not put back:', e?.message); }
            }
        }

        await log({
            outcome: approval ? 'overridden' : 'allowed', amount: inPounds(inPence(refund.amount) + inPence(refund.tip) + inPence(refund.service)), reason,
            ...(approval ? { authorised_by_staff_id: approval.approver_id, authorised_by_name: approval.approver_name } : {}),
            detail: [
                `Order ${order.order_number || `#${String(order_id).slice(-6)}`}`,
                order.status === 'refunded' ? 'Refunded in full' : refund.items.length ? refund.items.map((i) => `${i.quantity}x ${i.name}`).join(', ') : `Part refund of ${money(order.total)}`,
                refund.cash > 0 ? `${money(refund.cash)} in cash` : null,
                refund.card > 0 ? `${money(refund.card)} on the card machine` : null,
                refund.tip > 0 ? `includes ${money(refund.tip)} tip` : null,
                refund.service > 0 ? `includes ${money(refund.service)} service charge` : null,
                note ? `Note: ${note}` : null,
            ].filter(Boolean).join(' · '),
        });
        console.log(`[REFUND] till order=${order_id} amount=${refund.amount} cash=${refund.cash} card=${refund.card} full=${order.status === 'refunded'}`);
        return answer(refund);
    } catch (error) {
        console.error('[posRefund] error:', error?.message || error);
        return refuse(500, 'The refund could not be saved. Nothing has been refunded: please try again.');
    }
});
