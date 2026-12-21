/**
 * src/lib/kiosk-scan-to-pay.js
 * Pure helpers for the kiosk "Scan to Pay" screen (KioskScanToPay.jsx) and the
 * phone page (pages/KioskPaid.jsx). No browser or database dependencies, so the
 * rules are tested on their own (__tests__/kiosk-scan-to-pay.test.js).
 */

/** The screen ticks once a second. */
export const POLL_EVERY_TICKS = 3;      // ask the server every 3 seconds
export const STRIPE_CHECK_EVERY = 4;    // every 4th ask (12 s) also checks Stripe directly

/**
 * What to do on screen tick number `tick` (0, 1, 2, ...).
 * Polling every 3 s keeps the wait short without hammering the server; the
 * Stripe check is the backstop for a slow or missing webhook, so it is rarer.
 */
export function scanToPayPollPlan(tick) {
    const t = Number.isInteger(tick) && tick >= 0 ? tick : 0;
    const poll = t % POLL_EVERY_TICKS === 0;
    const n = t / POLL_EVERY_TICKS;
    return { poll, checkStripe: poll && n > 0 && n % STRIPE_CHECK_EVERY === 0 };
}

/** Whole seconds until `isoTime` (never negative). null for a missing or bad time. */
export function secondsLeft(isoTime, now = Date.now()) {
    const t = Date.parse(isoTime || '');
    if (!Number.isFinite(t)) return null;
    return Math.max(0, Math.ceil((t - now) / 1000));
}

/** 4:05, 0:09 */
export function formatCountdown(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Which payment methods the kiosk shows, in order. Pay at the counter comes
 * first (the restaurant's choice, 21 Dec 2026); Scan to Pay is the alternative;
 * the card reader, when there is one, last.
 */
export function kioskMethodOrder({ showCounter, showQr, showCard }) {
    return [showCounter && 'cash', showQr && 'qr', showCard && 'card'].filter(Boolean);
}

/** The method selected when the payment screen opens: the first one shown. */
export function defaultKioskMethod(options) {
    return kioskMethodOrder(options)[0] || 'cash';
}

/** What the phone page tells the customer for a status answer. */
export function phoneMessage(status) {
    switch (status) {
        case 'order_created': return { tone: 'success', title: 'Thank you - your order is in', text: 'Collect it when your number is called.' };
        case 'paid':
        case 'creating_order': return { tone: 'success', title: 'Payment received', text: 'Your order is being placed. Your number will appear here and on the kiosk.' };
        case 'refunded': return { tone: 'warning', title: 'Your order could not be placed', text: 'Your payment has been refunded. Please ask a member of staff.' };
        case 'needs_review': return { tone: 'warning', title: 'Your order could not be placed', text: 'Please ask a member of staff. Do not pay again.' };
        case 'cancelled':
        case 'expired': return { tone: 'neutral', title: 'This payment was cancelled', text: 'No money has been taken. You can order again at the kiosk.' };
        default: return { tone: 'neutral', title: 'Checking your payment', text: 'One moment, please.' };
    }
}
