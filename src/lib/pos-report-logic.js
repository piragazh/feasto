/**
 * Hourly sales - the report a manager uses to set staffing and prep.
 *
 * Hours are the RESTAURANT's clock (its own time zone), not the device's, so a
 * report opened on a laptop elsewhere still shows the shop's lunch rush at
 * 12:00. Each order counts in the hour it was placed. Over a multi-day range the
 * hours are summed across the days, with a per-day average alongside.
 */

/** Hour (0-23) of an ISO timestamp on the given IANA clock. */
export function hourIn(iso, timeZone) {
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return null;
    try {
        const h = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone }).format(d);
        const n = parseInt(h, 10);
        return Number.isFinite(n) ? n % 24 : null;
    } catch {
        return d.getHours();
    }
}

/** Calendar day (YYYY-MM-DD) of a timestamp on the given clock. */
export function dayIn(iso, timeZone) {
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return null;
    try {
        return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(d);
    } catch {
        return d.toISOString().slice(0, 10);
    }
}

export const hourLabel = (h) => `${String(h).padStart(2, '0')}:00`;
export const hourRangeLabel = (h) => `${hourLabel(h)}–${hourLabel((h + 1) % 24)}`;

/**
 * @param {Array} orders  revenue orders already filtered to the period
 * @param {string} timeZone  restaurant time zone
 * @param {Function} [timeOf]  when a sale was made (saleTime in salesHistory.js: offline sales sync later)
 * @returns {{ rows: Array<{hour,label,range,orders,revenue,avgOrder,share,perDay}>, days: number, total: number, peak: object|null }}
 *   rows run from the first to the last trading hour, quiet hours in between
 *   included as zero so gaps are visible.
 */
export function hourlySales(orders, timeZone, timeOf = (o) => o.created_date) {
    const buckets = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, revenue: 0 }));
    const days = new Set();
    for (const o of orders || []) {
        const h = hourIn(timeOf(o), timeZone);
        if (h == null) continue;
        buckets[h].orders += 1;
        buckets[h].revenue += Number(o.total) || 0;
        const d = dayIn(timeOf(o), timeZone);
        if (d) days.add(d);
    }
    const total = buckets.reduce((s, b) => s + b.revenue, 0);
    const used = buckets.filter(b => b.orders > 0);
    if (used.length === 0) return { rows: [], days: 0, total: 0, peak: null };
    const first = used[0].hour;
    const last = used[used.length - 1].hour;
    const nDays = Math.max(1, days.size);
    const rows = buckets.slice(first, last + 1).map(b => {
        const revenue = Math.round(b.revenue * 100) / 100;
        return {
            hour: b.hour,
            label: hourLabel(b.hour),
            range: hourRangeLabel(b.hour),
            orders: b.orders,
            revenue,
            avgOrder: b.orders ? Math.round((b.revenue / b.orders) * 100) / 100 : 0,
            share: total > 0 ? Math.round((b.revenue / total) * 1000) / 10 : 0,
            perDay: Math.round((b.revenue / nDays) * 100) / 100,
        };
    });
    const peak = rows.reduce((m, r) => (r.revenue > (m?.revenue ?? -1) ? r : m), null);
    return { rows, days: nDays, total: Math.round(total * 100) / 100, peak };
}
