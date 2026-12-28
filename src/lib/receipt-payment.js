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
/**
 * Lines for the bottom of a receipt: [label, amount, bold]. No amount = the
 * label is the whole line. From the till: cash_tendered / change_due. From a
 * saved order: cash_amount / card_amount, which include any tip.
 * A bill printed before it is paid carries to_pay (and paid_so_far) instead.
 */
function receiptPaymentLines(order, showCash = true) {
    const n = (v) => Math.round(Number(v || 0) * 100) / 100;
    const by = (method) => (method === 'cash' ? 'Paid in cash:' : 'Paid by card:');
    const lines = [];
    const tip = n(order.tip_amount), card = n(order.card_amount), cash = n(order.cash_amount);
    const tendered = showCash ? n(order.cash_tendered) : 0;
    if (tip > 0) lines.push(['Tip:', tip], ['Total with tip:', n(n(order.total) + tip), true]);
    if (order.to_pay != null) {
        for (const p of order.paid_so_far || []) lines.push([by(p.method), n(p.amount)]);
        return [...lines, ['TO PAY:', n(order.to_pay), true]];
    }
    if (card > 0 && cash > 0) {
        lines.push([by('card'), card]);
        if (!(tendered > 0)) lines.push([by('cash'), cash]);
    } else {
        lines.push([`Payment: ${(order.payment_method || 'N/A').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}`]);
    }
    // The change matters for cash trade: the customer can check it on the spot,
    // and the paper shows it when the till is counted.
    if (tendered > 0) lines.push(['---'], ['Cash Tendered:', tendered], ['Change Due:', n(order.change_due), true]);
    return lines;
}
// ── END RECEIPT PAYMENT ──────────────────────────────────────────────────────

export { receiptPaymentLines };

/** The same, in one line, for a screen. */
export function paidByText(order, money) {
    if (notPaidYet(order)) return 'Not paid yet';
    const card = Number(order.card_amount || 0), cash = Number(order.cash_amount || 0), tip = Number(order.tip_amount || 0);
    const how = card > 0 && cash > 0
        ? `Paid ${money(card)} card + ${money(cash)} cash`
        : `Paid by ${(order.payment_method || 'cash').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}`;
    return tip > 0 ? `${how}, including a ${money(tip)} tip` : how;
}

/**
 * What to tell the cashier when a receipt did not print. On a computer, QZ
 * Tray needs the server to sign every job, so with no internet nothing prints
 * there; the Android app prints straight to the printer.
 */
export function receiptFailedText({ online, inApp }) {
    if (!online && !inApp) return "This computer can't print without the internet. Reprint the receipt once you're back online.";
    return 'Receipt did not print — use Reprint button to retry';
}
