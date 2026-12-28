/**
 * The driver app's rules, with no screen in them, so each can be tested.
 *
 * A job is an order this driver has: 'preparing' while it is still at the shop,
 * 'out_for_delivery' once it is in the bag. There is no "current position in the run":
 * the old app kept a number, and it slipped as orders were finished, so after the
 * first of three drops it skipped the second and said everything was delivered.
 */
import { kitchenStage } from './kds-board.js';
import { KM_PER_MILE, distanceLabels, distanceUnit } from './distance.js';

export const PAID = ['payment_confirmed', 'paid_card'];
/** The number on the kitchen ticket and the bag. */
export const orderNumber = (order) => order?.order_number || `#${String(order?.id || '').slice(-6).toUpperCase()}`;
export const atShop = (order) => order?.status === 'preparing';
export const onRoad = (order) => order?.status === 'out_for_delivery';

/** What the driver must do about money: 'cash' (collect it), 'paid', or 'ask' the shop. */
export function toCollect(order) {
    if (PAID.includes(order?.payment_status)) return { kind: 'paid', amount: 0 };
    if (order?.payment_method === 'cash') return { kind: 'cash', amount: Number(order.total) || 0 };
    return { kind: 'ask', amount: Number(order?.total) || 0 };
}

/** 'ready' on the pass, or being made. A shop without a kitchen screen never records a
 *  stage, so "not started" can't be told from "nobody pressed anything": it said so for ever. */
export const foodState = (order) => (kitchenStage(order) === 'ready' ? 'ready' : 'cooking');

// ── Where ────────────────────────────────────────────────────────────────────
const valid = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng) && !(p.lat === 0 && p.lng === 0);
export function kmBetween(a, b) {
    if (!valid(a) || !valid(b)) return null;
    const rad = (d) => (d * Math.PI) / 180;
    const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
}
export const shopPoint = (shop) => ({ lat: Number(shop?.latitude ?? NaN), lng: Number(shop?.longitude ?? NaN) });

/** "1.2 miles", "300 yards" / "2.4 km", "300 m". Straight line, so "about". */
export function distanceText(km, country) {
    if (!Number.isFinite(km)) return '';
    if (distanceUnit(country) === 'km') return km < 0.95 ? `${Math.max(50, Math.round(km * 20) * 50)} m` : `${km.toFixed(1)} km`;
    const miles = km / KM_PER_MILE;
    return miles < 0.2 ? 'very close' : `${miles.toFixed(1)} ${miles.toFixed(1) === '1.0' ? 'mile' : distanceLabels(country).long}`;
}

/** Nearest first, from the shop, then on from each door. The same every time, wherever the
 *  phone says it is, so stops do not swap places while driving. No place known: last. */
export function stopOrder(orders, from) {
    const left = [...orders].sort((a, b) => String(a.driver_accepted_at || a.created_date).localeCompare(String(b.driver_accepted_at || b.created_date)));
    const out = [];
    let here = from;
    while (left.length) {
        let best = 0, bestKm = Infinity;
        left.forEach((o, i) => { const km = kmBetween(here, o.delivery_coordinates) ?? Infinity; if (km < bestKm) { best = i; bestKm = km; } });
        const [next] = left.splice(best, 1);
        out.push(next);
        if (valid(next.delivery_coordinates)) here = next.delivery_coordinates;
    }
    return out;
}

/** The address as written, because the saved point is the middle of the postcode, not the
 *  door. The point only when there is no address to go by. */
function place(order) {
    const address = String(order?.delivery_address || '').replace(/\s+/g, ' ').trim();
    if (address.length > 6) return address;
    return valid(order?.delivery_coordinates) ? `${order.delivery_coordinates.lat},${order.delivery_coordinates.lng}` : address;
}
export function directionsUrl(orders) {
    const stops = orders.map(place).filter(Boolean);
    if (!stops.length) return null;
    const q = new URLSearchParams({ api: '1', destination: stops[stops.length - 1], travelmode: 'driving' });
    if (stops.length > 1) q.set('waypoints', stops.slice(0, -1).join('|'));      // visited in this order, then the last
    return `https://www.google.com/maps/dir/?${q}`;
}
export const telUrl = (phone) => { const n = String(phone || '').replace(/[^\d+]/g, ''); return n.length >= 6 ? `tel:${n}` : null; };

// ── The day ──────────────────────────────────────────────────────────────────
/** A driver's day runs to 4 in the morning: a drop at 00:20 belongs to the evening before. */
export function dayStart(now = new Date()) {
    const d = new Date(now);
    if (d.getHours() < 4) d.setDate(d.getDate() - 1);
    d.setHours(4, 0, 0, 0);
    return d;
}
const deliveredAt = (o) => new Date(o.actual_delivery_time || 0).getTime();

/** What was delivered, the cash to hand in, and pay for deliveries where the shop pays by the delivery. */
export function daySummary(orders, driver, now = new Date()) {
    const from = dayStart(now).getTime();
    const mine = (orders || []).filter((o) => deliveredAt(o) >= from).sort((a, b) => deliveredAt(b) - deliveredAt(a));
    const cashOrders = mine.filter((o) => o.payment_method === 'cash');
    const fee = (o) => Number(driver?.payment_config?.[o.restaurant_id]?.per_delivery_fee) || 0;
    return {
        orders: mine, count: mine.length, cashCount: cashOrders.length,
        cash: cashOrders.reduce((s, o) => s + (Number(o.total) || 0), 0),
        pay: mine.reduce((s, o) => s + fee(o), 0),
    };
}

/** Deliveries on each of the last days before today: [{ day: Date, count }]. */
export function earlierDays(orders, now = new Date()) {
    const today = dayStart(now).getTime();
    const days = new Map();
    for (const o of orders || []) {
        const at = deliveredAt(o);
        if (!at || at >= today) continue;
        const day = dayStart(new Date(at)).getTime();
        days.set(day, (days.get(day) || 0) + 1);
    }
    return [...days].sort((a, b) => b[0] - a[0]).map(([day, count]) => ({ day: new Date(day), count }));
}

// ── What the phone has done but not sent yet ─────────────────────────────────
/** The jobs as the driver left them: what is waiting to be sent counts as done. */
export function withUnsent(jobs, unsent) {
    const out = [];
    for (const job of jobs || []) {
        const steps = (unsent || []).filter((u) => u.orderIds.includes(job.id));
        if (steps.some((u) => u.action === 'completeDelivery' || u.action === 'couldNotDeliver')) continue;
        out.push(steps.some((u) => u.action === 'pickUp') ? { ...job, status: 'out_for_delivery' } : job);
    }
    return out;
}

/** Why the driver can't finish yet, or ''. */
export function finishBlock({ how, photo, money, cashTaken }) {
    if (money.kind === 'cash' && how === 'left') return 'cash-needs-person';
    if (!how) return 'how';
    if (money.kind === 'cash' && !cashTaken) return 'cash';
    if (how === 'left' && !photo) return 'photo';
    return '';
}

export const PROBLEMS = ['Nobody answers', 'The address is wrong', 'The customer refused it', 'The customer can’t pay', 'The food is damaged', 'Something else'];
export const agoText = (at, now = Date.now()) => { const m = Math.max(0, Math.round((now - new Date(at).getTime()) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`; };

// ── On the way ───────────────────────────────────────────────────────────────
const SPEED_KMH = { bike: 15, scooter: 25, car: 25 };   // city averages, door to door
const ROAD = 1.3;                                       // roads are longer than a straight line

export function estimateArrival(from, to, vehicle) {
    const straight = kmBetween(from, to);
    if (straight === null) return { eta: null, distance: null };
    const km = straight * ROAD;
    return { eta: Math.max(1, Math.round((km / (SPEED_KMH[vehicle] || 20)) * 60)), distance: km };
}

/** How often the driver's phone sends its place: with food in the bag, and without. */
export const SEND = { road: { everyMs: 20000, km: 0.03, anywayMs: 120000 }, free: { everyMs: 5 * 60000, km: 0.2, anywayMs: Infinity } };

/** Is this place worth sending? last: { at, lat, lng } or null. */
export function worthSending(place, last, carrying, now = Date.now()) {
    if (!last) return true;
    const rule = carrying ? SEND.road : SEND.free;
    const waited = now - last.at;
    return waited >= rule.anywayMs || (waited >= rule.everyMs && kmBetween(place, last) >= rule.km);
}
