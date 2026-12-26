/**
 * Orders for the till's reports.
 *
 * Reports read a fixed number of recent orders (500 or 1,000). A busy shop
 * passes that within the period it asked for, and the totals were then too low
 * with nothing to say so. These read page by page until they are past the start
 * of the period. The date is checked here, not in the query: the platform's
 * created_date range filters return nothing.
 */
import { base44 } from '@/api/base44Client';

const PAGE = 1000;
const MAX_PAGES = 60;

/**
 * When a sale was made. An order kept on a till with no connection is created
 * on the server when it syncs, which can be the next day.
 */
export const saleTime = (order) => (order?.offline_created && order.offline_created_at) || order?.created_date || null;

/**
 * Every order made since `since` (Date), newest first; since = null reads them all.
 * Throws if a page fails: a report must not show part of the sales as the total.
 */
export const ordersSince = (restaurantId, since) => recordsSince('Order', restaurantId, since);

/** The same for any record a report adds up (the till's audit log). */
export async function recordsSince(entity, restaurantId, since) {
    const seen = new Map();
    for (let page = 0; page < MAX_PAGES; page++) {
        const rows = await base44.entities[entity].filter({ restaurant_id: restaurantId }, '-created_date', PAGE, page * PAGE) || [];
        for (const o of rows) seen.set(o.id, o);
        // Judged by created_date: a sale is never created on the server before it was made.
        const oldest = rows[rows.length - 1]?.created_date;
        if (rows.length < PAGE || (since && oldest && new Date(oldest) < since)) return [...seen.values()];
    }
    throw new Error('Too many records to add up in one report. Choose a shorter period.');
}
