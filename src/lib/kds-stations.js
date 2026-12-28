/**
 * src/lib/kds-stations.js
 * Kitchen stations - one kitchen display per prep area (Kitchen, Parcel
 * counter, Cocktail bar ...), the Toast "prep station" model.
 *
 * Set up once per restaurant (Restaurant.kds_stations); each screen picks the
 * station it is (stored on the device). Every line of an order is routed to
 * one or more stations by its MENU CATEGORY and, optionally, the ORDER TYPE
 * (a parcel counter that only packs takeaway and delivery). A line that no
 * station claims goes to the default station, so nothing is ever left off
 * every screen.
 *
 * Each station starts, readies and bumps ITS OWN part of a ticket, recorded in
 * order.kitchen_stations[stationId]. The order itself moves on only when every
 * station that has lines on it has done so:
 *   - first station to start  -> the order is "preparing"
 *   - last station to be ready -> the order is ready (expo / the till see it)
 *   - last station to bump     -> the ticket is finished, exactly as a bump on
 *                                 the single-screen board.
 * The "All stations" view (expo) is the original board, unchanged, plus a
 * per-station progress strip on each ticket.
 */
import { kitchenAction, kitchenStage, kitchenCycle, isOnKitchenBoard, isHeldItem, isServedLine, finishedCycle } from './kds-board.js';

export const MAX_STATIONS = 12;
const ORDER_TYPES = ['dine_in', 'takeaway', 'collection', 'delivery'];

const slug = (s) => String(s || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const cat = (s) => String(s || '').trim().toLowerCase();

/** Clean, de-duplicated station list; at most one default (the first if none marked). */
export function normaliseStations(raw) {
    const out = [];
    const ids = new Set();
    for (const s of Array.isArray(raw) ? raw : []) {
        const name = String(s?.name || '').trim().slice(0, 40);
        if (!name) continue;
        let id = slug(s?.id) || slug(name) || `station-${out.length + 1}`;
        while (ids.has(id)) id = `${id}-2`;
        ids.add(id);
        out.push({
            id,
            name,
            categories: [...new Set((Array.isArray(s?.categories) ? s.categories : []).map(c => String(c).trim()).filter(Boolean))].slice(0, 100),
            order_types: [...new Set((Array.isArray(s?.order_types) ? s.order_types : []).filter(t => ORDER_TYPES.includes(t)))],
            is_default: s?.is_default === true,
        });
        if (out.length >= MAX_STATIONS) break;
    }
    if (out.length && !out.some(s => s.is_default)) out[0].is_default = true;
    let seen = false;
    for (const s of out) { if (s.is_default && seen) s.is_default = false; if (s.is_default) seen = true; }
    return out;
}

/** The menu category of a line (the line's own, else the live menu's). */
export function lineCategory(item, menuById) {
    return item?.category || menuById?.get?.(item?.menu_item_id)?.category || '';
}

function claims(station, category, orderType) {
    if (station.order_types.length && !station.order_types.includes(orderType)) return false;
    if (!station.categories.length) return true;
    return station.categories.some(c => cat(c) === cat(category));
}

/**
 * Station ids a line goes to:
 *  - stations whose CATEGORIES include the line's category (Bar: Cocktails);
 *  - plus stations that take every category of certain ORDER TYPES (a parcel
 *    counter that packs all takeaway / delivery) - they get the line as well;
 *  - if no category station claimed it, the plain catch-all (no categories,
 *    no order types - usually "Kitchen"), else the default station.
 * So a cocktail goes to the bar, not the bar AND the kitchen, while a parcel
 * order's food goes to the kitchen to cook and the parcel counter to pack.
 */
export function lineStations(item, order, stations, menuById) {
    const list = stations || [];
    if (!list.length) return [];
    const category = lineCategory(item, menuById);
    const type = order?.order_type;
    const byCategory = list.filter(s => s.categories.length && claims(s, category, type));
    const byType = list.filter(s => !s.categories.length && s.order_types.length && claims(s, category, type));
    let base = byCategory;
    if (!base.length) {
        const plain = list.filter(s => !s.categories.length && !s.order_types.length);
        base = plain.length ? plain : [list.find(s => s.is_default) || list[0]];
        // A default that is itself a typed station already in byType adds nothing.
    }
    const ids = [...new Set([...base, ...byType].map(s => s.id))];
    return ids;
}

/** Indexes of the order's lines that belong to this station. */
export function stationLineIndexes(order, stationId, stations, menuById) {
    const out = [];
    (order?.items || []).forEach((it, i) => {
        if (lineStations(it, order, stations, menuById).includes(stationId)) out.push(i);
    });
    return out;
}

/** Has this line gone out, from the whole kitchen or from this station? */
export const stationServed = (order, item, stationId) =>
    isServedLine(order, item) || isServedLine(order, item, order?.kitchen_stations?.[stationId]);

/** Stations with at least one live line on this order: not held, and not sent in an earlier course. */
export function involvedStations(order, stations, menuById) {
    const ids = new Set();
    for (const it of order?.items || []) {
        if (isHeldItem(order, it)) continue;
        for (const id of lineStations(it, order, stations, menuById)) if (!stationServed(order, it, id)) ids.add(id);
    }
    return (stations || []).filter(s => ids.has(s.id)).map(s => s.id);
}

/** This station's record for the current course round, or null. */
export function stationStateOf(order, stationId) {
    const r = order?.kitchen_stations?.[stationId];
    if (!r || typeof r !== 'object' || !r.stage) return null;
    return (r.cycle || '') === kitchenCycle(order) ? r : null;
}

const RANK = { new: 0, preparing: 1, ready: 2, bumped: 3 };
const fromRecord = (r) => (!r ? 'new' : r.stage === 'started' ? 'preparing' : r.stage === 'ready' ? 'ready' : 'bumped');

/**
 * This station's column for the order: 'new' | 'preparing' | 'ready' | 'bumped'.
 * If the whole order is further on (the till marked it ready, expo bumped it),
 * the station follows - it never shows food the pass has already sent.
 */
export function stationStage(order, stationId) {
    const own = fromRecord(stationStateOf(order, stationId));
    const whole = kitchenStage(order);
    return RANK[whole] > RANK[own] ? whole : own;
}

/** Should this ticket be on this station's screen? */
export function isOnStationBoard(order, stationId, stations, menuById) {
    if (!isOnKitchenBoard(order)) return false;
    if (!involvedStations(order, stations, menuById).includes(stationId)) return false;
    return stationStage(order, stationId) !== 'bumped';
}

/**
 * The write for a station tapping Start / Ready / Bump on its part of a ticket.
 * Pass the FRESHEST copy of the order (re-read it first): the record holds
 * every station's progress and another station may have just written.
 *
 * @returns {{ update?: object, error?: string, orderMoved?: 'start'|'ready'|'bump' }}
 */
export function stationAction(order, stationId, action, stations, menuById, { now = new Date(), by } = {}) {
    if (!order) return { error: 'Order not found' };
    if (['cancelled', 'refunded'].includes(order.status) || order.order_status === 'cancelled') {
        return { error: 'This order has been cancelled' };
    }
    const at = now.toISOString();
    const cycle = kitchenCycle(order);
    const prev = stationStateOf(order, stationId) || {};
    let rec;
    if (action === 'start') rec = { stage: 'started', cycle, started_at: at };
    else if (action === 'ready') rec = { stage: 'ready', cycle, started_at: prev.started_at || at, ready_at: at };
    else if (action === 'bump') rec = { stage: 'bumped', cycle, started_at: prev.started_at || at, ready_at: prev.ready_at || at, bumped_at: at, ...(by ? { bumped_by: by } : {}) };
    else return { error: `Unknown action ${action}` };

    const done = finishedCycle(order.kitchen_stations?.[stationId], cycle);
    if (done) rec.done_cycle = done;

    const all = { ...(order.kitchen_stations || {}), [stationId]: rec };
    const after = { ...order, kitchen_stations: all };
    const involved = involvedStations(order, stations, menuById);
    const others = involved.filter(id => id !== stationId);
    const stageOf = (id) => fromRecord(stationStateOf(after, id));
    const whole = kitchenStage(order);

    let orderMoved = null;
    if (action === 'start' && whole === 'new') orderMoved = 'start';
    if (action === 'ready' && others.every(id => RANK[stageOf(id)] >= RANK.ready) && RANK[whole] < RANK.ready) orderMoved = 'ready';
    if (action === 'bump' && others.every(id => stageOf(id) === 'bumped')) orderMoved = 'bump';
    // Bumping the last station when the order never reached "ready" (a station
    // that skipped Ready) still finishes the ticket properly.
    let update = { kitchen_stations: all };
    if (orderMoved) {
        const res = kitchenAction(order, orderMoved, { now, by });
        if (res.error) return { error: res.error };
        update = { ...res.update, kitchen_stations: all };
    }
    return { update, orderMoved };
}

/** Per-station progress for the expo strip: [{ id, name, stage }]. */
export function stationProgress(order, stations, menuById) {
    const involved = new Set(involvedStations(order, stations, menuById));
    return (stations || []).filter(s => involved.has(s.id)).map(s => ({ id: s.id, name: s.name, stage: stationStage(order, s.id) }));
}
