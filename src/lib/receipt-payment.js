/**
 * src/lib/receipt-payment.js
 * ==========================
 * How an order was paid, in the words a receipt prints. A split payment used to
 * print "Payment: Cash" with no sign of the card part, and tips were on no
 * receipt at all. Used by every receipt builder: escpos.js, PrinterService
 * (Bluetooth) and, as an identical copy, the server's networkPrint
 * (scripts/check-printer-text.mjs compares them).
 */
import { notPaidYet } from './pos-table-logic.js';

// ── RECEIPT PAYMENT (shared - keep identical in every copy) ──────────────────
/** How it was paid, by the money taken: a guest's QR order still says "pay at counter" once it is paid. */
function paidWith(order) {
    const told = order.payment_method;
    if (told !== 'pay_at_counter') return told;
    return Number(order.card_amount) > 0 ? 'card' : Number(order.cash_amount) > 0 ? 'cash' : told;
}
/** A table's service charge goes above the total, and is in it: the big figure is what the guests pay. */
function receiptTotal(order) {
    const service = Math.round(Number(order.service_charge || 0) * 100) / 100, percent = Number(order.service_charge_percent || 0);
    return { service, label: `Service charge${percent ? ` ${percent}%` : ''}:`, total: Math.round((Number(order.total || 0) + service) * 100) / 100 };
}
/**
 * Lines for the bottom of a receipt: [label, amount, bold]. No amount = the
 * label is the whole line. From the till: cash_tendered / change_due. From a
 * saved order: cash_amount / card_amount, which include any tip or service charge.
 * A bill printed before it is paid carries to_pay (and paid_so_far) instead.
 */
function receiptPaymentLines(order, showCash = true) {
    const n = (v) => Math.round(Number(v || 0) * 100) / 100;
    const by = (method) => (method === 'cash' ? 'Paid in cash:' : 'Paid by card:');
    const lines = [];
    const tip = n(order.tip_amount), card = n(order.card_amount), cash = n(order.cash_amount);
    const tendered = showCash ? n(order.cash_tendered) : 0;
    if (tip > 0) lines.push(['Tip:', tip], ['Total with tip:', n(receiptTotal(order).total + tip), true]);
    // Not paid yet: a phone order to be paid for when it is handed over (pay_on).
    const later = order.pay_on && (!order.payment_status || order.payment_status === 'pending_payment');
    if (order.to_pay != null || later) {
        for (const p of order.paid_so_far || []) lines.push([by(p.method), n(p.amount)]);
        return [...lines, [later ? `TO PAY ON ${String(order.pay_on).toUpperCase()}:` : 'TO PAY:', n(order.to_pay ?? order.total), true]];
    }
    if (card > 0 && cash > 0) {
        lines.push([by('card'), card]);
        if (!(tendered > 0)) lines.push([by('cash'), cash]);
    } else {
        lines.push([`Payment: ${(paidWith(order) || 'N/A').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}`]);
    }
    // The change matters for cash trade: the customer can check it on the spot,
    // and the paper shows it when the till is counted.
    if (tendered > 0) lines.push(['---'], ['Cash Tendered:', tendered], ['Change Due:', n(order.change_due), true]);
    const back = (order.refunds || []).reduce((s, r) => s + Number(r?.amount || 0) + Number(r?.tip || 0) + Number(r?.service || 0), 0);
    if (back > 0) lines.push(['Refunded:', n(back)]);
    return lines;
}
// ── END RECEIPT PAYMENT ──────────────────────────────────────────────────────

export { receiptPaymentLines, receiptTotal };

/** The same, in one line, for a screen. */
export function paidByText(order, money) {
    if (notPaidYet(order)) return order.pay_on ? `To pay on ${order.pay_on}` : 'Not paid yet';
    const card = Number(order.card_amount || 0), cash = Number(order.cash_amount || 0), tip = Number(order.tip_amount || 0);
    if (Number(order.total) === 0 && Number(order.discount) > 0 && !card && !cash) return 'Nothing to pay';
    const how = card > 0 && cash > 0
        ? `Paid ${money(card)} card + ${money(cash)} cash`
        : `Paid by ${(paidWith(order) || 'cash').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}`;
    const service = Number(order.service_charge || 0);
    const extra = [service > 0 && `a ${money(service)} service charge`, tip > 0 && `a ${money(tip)} tip`].filter(Boolean).join(' and ');
    return extra ? `${how}, including ${extra}` : how;
}

/**
 * What to tell the cashier when a receipt did not print. On a computer, QZ
 * Tray needs the server to sign every job, so with no internet nothing prints
 * there; the Android app prints straight to the printer.
 */
export function receiptFailedText({ online, inApp, later = false }) {
    if (later && (online || inApp)) return 'The ticket did not print. Print it from the order, on the Orders screen, and tell the kitchen.';
    if (!online && !inApp) return "This computer can't print without the internet. Reprint the receipt once you're back online.";
    return 'Receipt did not print — use Reprint button to retry';
}
