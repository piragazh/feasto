/**
 * Is this shop taking orders right now, and if not, when does it next open today?
 * For the cards on the home page. Read on the shop's own clock.
 *
 * Same reading of the hours as the menu and checkout pages: delivery and collection
 * hours when set, otherwise the general opening hours. A shop with no hours saved
 * follows its on/off switch (is_open).
 */
import { restaurantTz } from './item-availability.js';

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function clock(date, tz) {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz, weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date);
    const get = (t) => parts.find((p) => p.type === t)?.value;
    return { day: DAYS.indexOf(get('weekday').toLowerCase()), minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

function windowOf(schedule, day) {
    const h = schedule?.[DAYS[day]];
    if (!h || h.closed) return null;
    const read = (v) => {
        const m = /^(\d{1,2}):(\d{2})/.exec(String(v || ''));
        return m ? Number(m[1]) * 60 + Number(m[2]) : null;
    };
    const open = read(h.open), close = read(h.close);
    return open === null || close === null ? null : { open, close, from: h.open };
}

const hasHours = (s) => !!s && typeof s === 'object' && DAYS.some((d) => s[d]);

/** @returns {{ open: boolean, opensAt: string|null }} */
export function restaurantOpenNow(restaurant, now = new Date()) {
    if (!restaurant?.is_open || restaurant.temporary_closure?.enabled) return { open: false, opensAt: null };

    const general = restaurant.opening_hours;
    const schedules = [restaurant.delivery_hours || general];
    if (restaurant.collection_enabled !== false) schedules.push(restaurant.collection_hours || general);
    const set = schedules.filter(hasHours);
    if (!set.length) return { open: true, opensAt: null };

    const { day, minutes } = clock(now, restaurantTz(restaurant));
    let next = null;
    for (const s of set) {
        const today = windowOf(s, day);
        const last = windowOf(s, (day + 6) % 7);
        // Yesterday's late window running past midnight (e.g. 18:00-02:00)
        if (last && last.close <= last.open && minutes < last.close) return { open: true, opensAt: null };
        if (!today) continue;
        const overnight = today.close <= today.open;
        if (minutes >= today.open && (overnight || minutes < today.close)) return { open: true, opensAt: null };
        if (minutes < today.open && (!next || today.open < next.open)) next = today;
    }
    return { open: false, opensAt: next?.from || null };
}
