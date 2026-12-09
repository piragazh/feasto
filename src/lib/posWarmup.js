/**
 * Keep the till's order function warm.
 *
 * posCreateOrder goes to sleep when the till is quiet, and the first sale after
 * a quiet spell pays for the wake-up: at the Tilbury Chicken trial that was 2-4
 * seconds on every sale. The till calls this as soon as a sale starts (first
 * item into the cart, payment screen opening), so the function is awake by the
 * time the cashier takes the money.
 *
 * Throttled: at most one wake-up call every few minutes, and none while sales
 * are flowing (a real order call counts as a wake-up), so a busy till adds no
 * extra calls at all.
 */
import { base44 } from '@/api/base44Client';

const WARM_FOR_MS = 3 * 60 * 1000;
let lastCallAt = 0;

/** Record that posCreateOrder was just called, so no wake-up is sent for a while. */
export function notePosBackendUsed() {
    lastCallAt = Date.now();
}

/** Wake posCreateOrder if it has not been called recently. Never throws. */
export function warmPosBackend() {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (Date.now() - lastCallAt < WARM_FOR_MS) return;
    lastCallAt = Date.now();
    base44.functions.invoke('posCreateOrder', { warmup: true }).catch(() => {});
}
