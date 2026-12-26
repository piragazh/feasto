/**
 * Orders nobody ever accepted.
 *
 * The till rings until every waiting order is accepted or rejected. One forgotten
 * order from last week therefore rang as a "New online order" every time a till
 * opened, which teaches staff to ignore the bell. Old ones are shown quietly.
 *
 * Old means BOTH an earlier day and more than six hours past its time. The day
 * alone is not enough: a shop open past midnight must still hear the order placed
 * at 23:50. A scheduled order is judged by when it is due. No date: it rings.
 */
import { asUtcTimestamp } from './platformTimestamps.js';

const GRACE_MS = 6 * 60 * 60 * 1000;

/** When an order was wanted, in ms: a scheduled order's due time, else when it was placed. NaN if unknown. */
export const orderTime = (order) => {
    if (order?.is_scheduled) {
        const due = Date.parse(order.scheduled_for);      // the shop's own clock, as the customer picked it
        if (Number.isFinite(due)) return due;
    }
    return Date.parse(asUtcTimestamp(order?.created_date));
};

export function isOldPendingOrder(order, now = new Date()) {
    const t = orderTime(order);
    if (!Number.isFinite(t)) return false;
    return now - t > GRACE_MS && new Date(t).toDateString() !== now.toDateString();
}

/** The waiting orders to ring for, and the old ones to show quietly. */
export function alertsFor(orders, now = new Date()) {
    const ringing = [], old = [];
    for (const o of orders || []) (isOldPendingOrder(o, now) ? old : ringing).push(o);
    return { ringing, old };
}
