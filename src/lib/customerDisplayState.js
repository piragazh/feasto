/** How long "Thank you, your change is..." stays up for the customer. */
export const PAID_SCREEN_MS = 5000;

/**
 * May this state replace what is on the customer screen? Starting the next sale
 * clears the screen, and used to wipe the customer's change the moment the
 * cashier moved on. A new order still shows at once.
 */
export function shouldPublish(next, current, now = Date.now()) {
    if (next?.status !== 'idle' || current?.status !== 'paid') return true;
    return now - Number(current.ts || 0) >= PAID_SCREEN_MS;
}
