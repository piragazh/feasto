/**
 * src/lib/pos-refund-logic.js
 * ===========================
 * Refunds given at the till: what can be given back, how much, and which way.
 *
 * A till order keeps a list of its refunds (Order.refunds), one entry each time:
 *   { id, at, amount, tip, service, cash, card, items: [{ line, name, quantity, amount }],
 *     reason, note, staff_id, staff_name, authorised_by, terminal, stock_returned }
 * amount is what comes off sales and tip what comes off the staff's tips; cash
 * and card are what the customer is handed (amount + tip + service, its share of a
 * table's service charge). An order refunded in
 * full becomes `refunded`; one refunded in part carries on as it was.
 *
 * A refund counts on the day, and in the drawer, it is GIVEN. The sale stays on
 * the day it was made, so a Z-report already printed never changes.
 *
 * SYNC RULE: everything between the markers is copied, letter for letter, into
 * functions/posRefund, where the decision is made (scripts/check-till-refund.mjs
 * compares them). Whole pence inside, so no refund is ever a penny out.
 */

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

export { REFUND_REASONS, NEVER_LEFT, refundedSoFar, refundLines, refundable, planRefund };

/** What is still to be made and handed over: the items, less any refunded at the till. */
export function itemsLeft(order) {
    if (!order?.refunds?.length) return order?.items || [];
    const lines = refundLines(order);
    return (order.items || []).map((item, i) => ({ ...item, quantity: lines[i].left })).filter((i) => i.quantity > 0);
}

/** Which way a refund went back: "£2.00 in cash and £5.00 on the card". */
export const refundHow = (r, money) => [r.cash > 0 && `${money(r.cash)} in cash`, r.card > 0 && `${money(r.card)} on the card`].filter(Boolean).join(' and ');

/** The items a refund was for: "1× Cola". '' for an amount, or all of the order in one go (it lists its own). */
export const refundOf = (r, order) => (order?.status === 'refunded' && order.refunds?.length === 1 ? '' : (r?.items || []).map((i) => `${i.quantity}× ${i.name}`).join(', '));

/** Why an order can't be refunded here, for the person at the till. money: the shop's money format. */
export function refundProblem(plan, money) {
    return {
        cancelled: 'This order was voided, so there is nothing to refund.',
        done: 'This order has already been refunded.',
        in_process: 'A refund for this order is already being dealt with in the Restaurant Dashboard.',
        online: 'This order was not paid at the till. Refund it in the Restaurant Dashboard, under Order History.',
        unpaid: "This order hasn't been paid, so there is nothing to give back. Void it instead.",
        items: 'Those items have already been refunded, or are not on this order.',
        nothing: 'Choose what to refund.',
        too_much: `Only ${money(plan?.left || 0)} is left to refund on this order.`,
    }[plan?.error || plan?.why] || 'This order can not be refunded.';
}
