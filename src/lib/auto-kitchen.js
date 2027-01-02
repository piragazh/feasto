/**
 * src/lib/auto-kitchen.js
 * A kitchen with no screen: orders finish by themselves.
 *
 * With a kitchen screen the cook taps Start, Ready, Sent. Without one nobody
 * does, and every counter sale stayed on the Orders board until the cashier had
 * tapped it three times. Where the shop switches this on (Restaurant.
 * kitchen_auto_minutes), an order counts as cooking from the moment it is rung
 * up, and is finished when its time is over.
 *
 * "Finished" is the same write as the last tap on a kitchen screen
 * (kitchenAction in kds-board.js), so stock, loyalty and the tables see no
 * difference:
 *   counter sale, paid          completed
 *   table                       served; the bill stays open until it is paid
 *   phone order, pays later     ready, until the customer has paid
 *   delivery                    food ready; a driver or the shop sends it out
 *
 * Left alone: orders from the website, WhatsApp, Uber Eats and the like. Their
 * customers are TOLD "your food is ready", and a clock can't know that.
 *
 * It runs on the till (useAutoKitchen.js), which costs nothing. A till that was
 * off catches up when it opens.
 */
import { displayStatus, isHeldItem, isOnKitchenBoard, isServedLine, kitchenAction, kitchenStateOf, ticketStart } from './kds-board.js';

export const AUTO_MINUTES = [10, 15, 20, 30, 45, 60];
export const MAX_AUTO_MINUTES = 180;
/** Minutes until an order is finished by itself. 0 = switched off. */
export function autoMinutes(restaurant) {
    const n = Math.round(Number(restaurant?.kitchen_auto_minutes));
    return n > 0 ? Math.min(n, MAX_AUTO_MINUTES) : 0;
}

const TAKEN_IN_THE_SHOP = ['pos', 'qr', 'kiosk'];
/** Accepted, and not finished. A table's QR order that nobody has accepted is not being cooked. */
const COOKING = ['confirmed', 'preparing', 'ready_for_collection', 'ready'];

/** Does the clock look after this order, and is there something on it to cook now? */
export function onTheClock(order) {
    if (!TAKEN_IN_THE_SHOP.includes(order?.order_source) || !COOKING.includes(displayStatus(order)) || !isOnKitchenBoard(order)) return false;
    if (order.order_type === 'delivery' && kitchenStateOf(order)?.stage === 'ready') return false;   // done here; the driver is next
    // Food kept for later ("cook later, when I say") has not been started.
    return (order.items || []).some((i) => !isHeldItem(order, i) && !isServedLine(order, i));
}

/** When it is finished (ms). A course sent later, or an order for later, starts its own clock. */
export const finishedAt = (order, minutes) => ticketStart(order) + minutes * 60000;

/** Whole minutes left, never less than 0. */
export const minutesLeft = (order, minutes, now = Date.now()) => Math.max(0, Math.ceil((finishedAt(order, minutes) - now) / 60000));

/** What to write to finish it, as of `at`. Null when there is nothing to do. */
export function finishNow(order, at = new Date()) {
    if (!onTheClock(order)) return null;
    const ready = kitchenAction(order, 'ready', { now: at });
    if (ready.error) return null;
    if (order.order_type === 'delivery') return ready.update;
    const sent = kitchenAction({ ...order, ...ready.update }, 'bump', { now: at, by: 'timer' });
    return sent.error ? null : { ...ready.update, ...sent.update };
}

/** The same once its time is over, timed for when that was and not for when a till noticed. */
export function finishIfDue(order, minutes, now = Date.now()) {
    if (!(minutes > 0) || !onTheClock(order)) return null;
    const at = finishedAt(order, minutes);
    return at <= now ? finishNow(order, new Date(at)) : null;
}
