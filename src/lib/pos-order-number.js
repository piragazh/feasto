/**
 * Short order numbers for till sales - "P-023", or "P2-023" on till 2.
 *
 * Till orders had no number at all, so the receipt and the kitchen ticket
 * showed the last six characters of the database id ("#a8afc3") - nothing a
 * cashier can call out. Online collection orders are C-123456 and kiosk orders
 * K-001; till orders are now P-001 upwards, restarting each day on the
 * restaurant's own clock.
 *
 * The number is made ON THE TILL, not by the server: the receipt prints the
 * moment payment is taken, in parallel with the save, so a number the server
 * chose would arrive too late for the receipt. Each till counts its own
 * sequence (the till number is in the prefix), so two tills never clash. The
 * count is kept on the device and topped up from the day's saved orders when
 * the till starts, so a reload or a cleared browser does not restart at 001.
 * An order sent to a table takes its number here too (tillNumbers.js).
 * posCreateOrder keeps a valid number as sent; an order that arrives without one
 * (the waiter's phone, an older till) gets W-001 upwards, never one of a till's.
 */
import { dayIn } from './pos-report-logic.js';

export const TILL_NUMBER_RE = /^P(\d{0,2})-(\d{3,4})$/;

/** "P" for till 1 (or unknown), "P2" for till 2 ... */
export function tillPrefix(terminal) {
    const t = Number(terminal);
    return Number.isInteger(t) && t > 1 && t < 100 ? `P${t}` : 'P';
}

/** The sequence part of a number from this till, or 0. */
export function sequenceOf(orderNumber, prefix) {
    const m = TILL_NUMBER_RE.exec(String(orderNumber || ''));
    if (!m || `P${m[1]}` !== prefix) return 0;
    return Number(m[2]);
}

export const formatTillNumber = (prefix, n) => `${prefix}-${String(n).padStart(3, '0')}`;

/** The highest sequence used today by this till, from a list of orders. */
export function highestToday(orders, prefix, timeZone, now = new Date()) {
    const today = dayIn(now.toISOString(), timeZone);
    let max = 0;
    for (const o of orders || []) {
        const raw = String(o?.created_date || '');
        const iso = /Z|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw}Z`;
        if (dayIn(iso, timeZone) !== today) continue;
        max = Math.max(max, sequenceOf(o.order_number, prefix));
    }
    return max;
}

const KEY = (restaurantId, prefix, day) => `pos_order_seq:${restaurantId}:${prefix}:${day}`;
const read = (k) => { try { return Number(window.localStorage.getItem(k)) || 0; } catch { return 0; } };
const write = (k, v) => { try { window.localStorage.setItem(k, String(v)); } catch { /* storage blocked */ } };

/** Make sure the device count is at least what was saved today (call when the till opens). */
export function seedTillNumber({ restaurantId, terminal, timeZone, orders, now = new Date() }) {
    const prefix = tillPrefix(terminal);
    const k = KEY(restaurantId, prefix, dayIn(now.toISOString(), timeZone));
    const best = Math.max(read(k), highestToday(orders, prefix, timeZone, now));
    write(k, best);
    return best;
}

/** Take the next number for this till. Synchronous - safe to call as payment completes. */
export function nextTillNumber({ restaurantId, terminal, timeZone, now = new Date() }) {
    const prefix = tillPrefix(terminal);
    const k = KEY(restaurantId, prefix, dayIn(now.toISOString(), timeZone));
    const next = read(k) + 1;
    write(k, next);
    return formatTillNumber(prefix, next);
}
