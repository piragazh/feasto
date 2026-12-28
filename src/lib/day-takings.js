/**
 * src/lib/day-takings.js
 * ======================
 * What a day (or any set of orders) took, for End of Day, the Z-report and
 * Reports. One place, so they can never show different figures for the same day.
 *
 *  - Paid orders only. Table bills still open and online orders still to be paid
 *    in cash are listed as owed, not counted: they used to be "cash collected".
 *  - Split payments are part cash, part card (revenueByTender). They used to be
 *    all cash, because that is what payment_method says on a split.
 *  - Tips are not sales. They are money taken, so they have their own lines.
 *  - Refunds given at the till come off the day they are GIVEN, on the side they
 *    were given (cash or card). The sale stays on its own day.
 */
import { countsAsRevenue, revenueByTender } from './pos-money-logic.js';
import { notPaidYet } from './pos-table-logic.js';

const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const sumOf = (orders) => ({ count: orders.length, total: r2(orders.reduce((s, o) => s + Number(o.total || 0), 0)) });
const WALLETS = ['apple_pay', 'google_pay'];

/** Counts towards sales: a live order whose money has come in. */
export const isTakings = (order) => countsAsRevenue(order) && !notPaidYet(order);

/** The refunds given between two moments (Dates; none = all of them), each with its order. */
export function refundsGiven(orders = [], from = null, to = null) {
    return orders.filter(isTakings).flatMap((order) => (order.refunds || []).map((r) => ({ ...r, order }))).filter((r) => {
        const at = new Date(r.at);
        return (!from || at >= from) && (!to || at <= to);
    });
}

/**
 * orders: the sales of the period. refunds: those given in it, whichever day the
 * order was from (refundsGiven); left out, the ones on these orders.
 */
export function dayTakings(orders = [], refunds = refundsGiven(orders)) {
    const paid = orders.filter(isTakings);
    const owed = orders.filter(notPaidYet);
    const sales = r2(paid.reduce((s, o) => s + Number(o.total || 0), 0));

    const byMethod = {};
    const add = (method, amount, n = 1) => {
        const row = byMethod[method] || { count: 0, total: 0 };
        byMethod[method] = { count: row.count + n, total: r2(row.total + amount) };
    };
    const tips = { cash: 0, card: 0, total: 0 };
    const service = { cash: 0, card: 0, total: 0 };   // table service charges, beside sales like tips
    let splitCount = 0;
    for (const o of paid) {
        const { cash, card } = revenueByTender(o);
        if (cash > 0 && card > 0) splitCount += 1;
        if (cash > 0 || !(card > 0)) add(o.payment_method === 'card' && !(cash > 0) ? 'card' : 'cash', cash);
        if (card > 0) add(WALLETS.includes(o.payment_method) ? o.payment_method : 'card', card);
        const tip = Number(o.tip_amount || 0);
        if (tip > 0) { tips[o.tip_method === 'card' ? 'card' : 'cash'] += tip; tips.total += tip; }
        const charge = Number(o.service_charge || 0);
        if (charge > 0) { service[o.service_charge_method === 'card' ? 'card' : 'cash'] += charge; service.total += charge; }
    }
    const back = { count: refunds.length, total: 0, cash: 0, card: 0, list: refunds };
    for (const r of refunds) {
        const tip = Number(r.tip || 0);
        const onCard = r.order?.tip_method === 'card';
        const charge = Number(r.service || 0);
        const chargeOnCard = r.order?.service_charge_method === 'card';
        const cash = r2(Number(r.cash || 0) - (onCard ? 0 : tip) - (chargeOnCard ? 0 : charge));
        const card = r2(Number(r.card || 0) - (onCard ? tip : 0) - (chargeOnCard ? charge : 0));
        if (cash) add('cash', -cash, 0);
        if (card) add('card', -card, 0);
        if (tip > 0) { tips[onCard ? 'card' : 'cash'] -= tip; tips.total -= tip; }
        if (charge > 0) { service[chargeOnCard ? 'card' : 'cash'] -= charge; service.total -= charge; }
        back.total += Number(r.amount || 0); back.cash += cash; back.card += card;
    }
    for (const k of ['total', 'cash', 'card']) back[k] = r2(back[k]);
    for (const k of Object.keys(tips)) { tips[k] = r2(tips[k]); service[k] = r2(service[k]); }
    const cashTotal = byMethod.cash?.total || 0;

    return {
        paid,
        salesBeforeRefunds: sales,
        refunds: back,
        totalSales: r2(sales - back.total),
        totalDiscount: r2(paid.reduce((s, o) => s + Number(o.discount || 0), 0)),
        orderCount: paid.length,
        avgOrder: paid.length > 0 ? sales / paid.length : 0,
        byMethod,
        splitCount,
        tips,
        service,
        cashTotal,                             // cash SALES
        cardTotal: r2(Object.entries(byMethod).reduce((s, [m, row]) => (m === 'cash' ? s : s + row.total), 0)),
        cashTaken: r2(cashTotal + tips.cash + service.cash),  // cash handed over, tips and service charges included
        unpaid: { ...sumOf(owed), tables: sumOf(owed.filter(o => o.order_type === 'dine_in')), others: sumOf(owed.filter(o => o.order_type !== 'dine_in')) },
        cancelled: orders.filter(o => o.status === 'cancelled'),
        refunded: orders.filter(o => ['refunded', 'refund_requested'].includes(o.status)),
    };
}

/** "[VOID] operator_error: rang twice" as people say it: "Voided: operator error (rang twice)". */
export function voidReasonText(reason) {
    const m = /^\[VOID\]\s*([a-z_]+)(?::\s*(.*))?$/s.exec(String(reason || ''));
    return m ? `Voided: ${m[1].replace(/_/g, ' ')}${m[2] ? ` (${m[2]})` : ''}` : reason;
}
