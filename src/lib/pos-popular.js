/**
 * The items the Quick Sale layout opens on: what the shop chose to have there,
 * then what sells most, then a few of every category until there are sales to go by.
 *
 * They always stand in menu order, and the sales are looked at once a week: a
 * cashier finds a tile by where it is, so it must not move from one day to the next.
 */
export const POPULAR_LIMIT = 30;
const DAY = 86400000;
const NOT_SOLD = new Set(['cancelled', 'refunded', 'rejected']);
const key = (restaurantId) => `mealdrop.pos.popular:${restaurantId}`;

/** Menu item ids, the most sold first. orders: [{ status, items: [{ menu_item_id, quantity }] }] */
export function rankBySales(orders) {
    const sold = new Map();
    for (const order of orders || []) {
        if (!order || NOT_SOLD.has(order.status)) continue;
        for (const { menu_item_id: id, quantity } of order.items || []) {
            if (id) sold.set(id, (sold.get(id) || 0) + (Number(quantity) || 1));
        }
    }
    return [...sold.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

/** groups: the items on sale now, one list per category, all in menu order. */
export function popularItems({ groups, picked = [], ranked = [], limit = POPULAR_LIMIT }) {
    const onSale = new Set(groups.flat().map(i => i.id));
    const longest = Math.max(0, ...groups.map(g => g.length));
    const someOfEach = Array.from({ length: longest }, (_, n) => groups.map(g => g[n]?.id)).flat();
    const chosen = new Set([...new Set([...picked, ...ranked, ...someOfEach])].filter(id => onSale.has(id)).slice(0, limit));
    return groups.flat().filter(i => chosen.has(i.id));
}

/** What sold most, as last worked out on this till. fresh: no need to look again yet. */
export function keptRank(restaurantId, now = Date.now(), storage = globalThis.localStorage) {
    try {
        const kept = JSON.parse(storage?.getItem(key(restaurantId)) || 'null');
        if (Array.isArray(kept?.ids)) return { ids: kept.ids, fresh: now < kept.until };
    } catch { /* blocked, or not ours */ }
    return { ids: [], fresh: false };
}

/** orders: how many the list was made from. With few, look again tomorrow. */
export function keepRank(restaurantId, ids, now = Date.now(), storage = globalThis.localStorage, orders = Infinity) {
    try { storage?.setItem(key(restaurantId), JSON.stringify({ ids: ids.slice(0, 100), until: now + (orders < 100 ? 1 : 7) * DAY })); } catch { /* full or blocked: worked out again next time */ }
}
