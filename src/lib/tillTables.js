/**
 * Tables on a till with no connection.
 *
 * Orders added to a table in an outage were safe on the till, but the tables
 * only listed orders the server knew about: the table said "Occupied" with
 * nothing on it, so its bill could not be opened or paid until the internet
 * came back (Krishna Bhavan, 27 Dec 2026).
 *
 * What this till holds - orders not sent yet, bills paid here, tables seated or
 * freed - is now read over the server's list everywhere tables are shown.
 * POSOfflineSyncBanner sends it: orders, then payments, then the tables.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { updateRecord } from '@/lib/restaurantData';
import { SAVE_TIMEOUT_MS, isConnectionProblem, withTimeout } from '@/lib/tillOffline';
import { OPEN_TABLE_STATUSES, SEATING_RESET, inTableOrder, isOpenTableOrder, tableBills } from '@/lib/pos-table-logic';
import {
    cacheOpenTableOrders, cacheTables, dropTableChange, getCachedOpenTableOrders, getAllPendingTableOrders, getPendingPhoneOrders, getCachedTables, getPendingSettlements, getTableChanges, keepTableChange,
} from '@/components/pos/POSOfflineDB';

// ── Orders and paid bills waiting on this till ───────────────────────────────
// orders: for tables. phone: to be paid for when handed over. paid: ids of either, paid here.
let held = { orders: [], phone: [], paid: new Set() };
const watchers = new Set();

/** Call after keeping, changing or sending a table order or payment. */
export async function refreshTillTables() {
    try {
        const [orders, phone, payments] = await Promise.all([getAllPendingTableOrders(), getPendingPhoneOrders(), getPendingSettlements()]);
        held = { orders, phone, paid: new Set(payments.flatMap((r) => r.settlement?.order_ids || [])) };
    } catch { /* no local storage on this device: nothing can be waiting either */ }
    watchers.forEach((fn) => fn(held));
}

/** Be told when that changes. Returns how to stop. */
export function onTillTables(fn) {
    watchers.add(fn);
    return () => { watchers.delete(fn); };
}

/** What this till holds, kept up until the server's copy of it is on the screen. */
function useHeld(refetch) {
    const [shown, setShown] = useState(held);
    const refetchRef = useRef(refetch);
    refetchRef.current = refetch;
    useEffect(() => {
        let last = held;
        const watch = async (next) => {
            const gone = (key) => last[key].filter((o) => !next[key].some((x) => x.offline_id === o.offline_id));
            const sent = gone('orders'), sentPhone = gone('phone');
            const settled = [...last.paid].some((id) => !next.paid.has(id));
            const before = last;
            last = next;
            if (sent.length || sentPhone.length || settled) {
                // Just sent: ours stays up until the server's copy is here, or the
                // bill would blink off the table - or a paid one back on to it.
                setShown({ orders: [...next.orders, ...sent], phone: [...next.phone, ...sentPhone], paid: new Set([...before.paid, ...next.paid]) });
                try { await refetchRef.current?.(); } catch { /* the next poll brings it */ }
            }
            if (last === next) setShown(next);
        };
        const stop = onTillTables(watch);
        refreshTillTables();
        return stop;
    }, []);
    return shown;
}

/** The table orders to show: `openOrders` from the server with this till's own work over them. */
export function useTableBills(restaurantId, openOrders, refetch) {
    const shown = useHeld(refetch);
    return useMemo(
        () => tableBills(openOrders, shown.orders.filter((o) => o.restaurant_id === restaurantId), shown.paid),
        [openOrders, shown, restaurantId],
    );
}

/** The same for the Orders board: phone orders to be paid later that are not sent yet, less those paid here. */
export function usePhoneBills(restaurantId, orders, refetch) {
    const shown = useHeld(refetch);
    return useMemo(
        () => tableBills(orders, shown.phone.filter((o) => o.restaurant_id === restaurantId), shown.paid),
        [orders, shown, restaurantId],
    );
}

// ── The tables themselves ────────────────────────────────────────────────────

/** The restaurant's tables, or this till's copy with no connection, with what was changed here. */
export async function loadTables(restaurantId) {
    let rows;
    try {
        rows = await base44.entities.RestaurantTable.filter({ restaurant_id: restaurantId, is_active: true });
        if (rows?.length) cacheTables(restaurantId, rows).catch(() => {});
    } catch (e) {
        rows = await getCachedTables(restaurantId).catch(() => []);
        if (!rows.length && !isConnectionProblem(e)) throw e;
    }
    const changes = await getTableChanges(restaurantId).catch(() => ({}));
    return inTableOrder(rows).map((t) => {
        const { at: _at, ...change } = changes[t.id] || {};
        return { ...t, ...change, ...freeing.get(t.id) };
    });
}

/** Every order still on a table, or this device's copy with no connection. */
export async function loadOpenTableOrders(restaurantId) {
    try {
        const rows = (await base44.entities.Order.filter({ restaurant_id: restaurantId, order_type: 'dine_in', status: { $in: OPEN_TABLE_STATUSES } }) || []).filter(isOpenTableOrder);
        cacheOpenTableOrders(restaurantId, rows).catch(() => {});
        return rows;
    } catch (e) {
        if (!isConnectionProblem(e)) throw e;
        return getCachedOpenTableOrders(restaurantId);
    }
}

// Being freed right now: shown as freed at once, while the save (1 to 2 seconds) goes on.
const freeing = new Map();

/**
 * An order kept here has now been sent: does it still hold its table? Not when its bill
 * was paid here while it was on its way, or something newer was put on the table:
 * marking it occupied again left a table taken with nothing on it.
 */
export async function orderHoldsTable({ restaurant_id, table_id, offline_id }) {
    const [changes, payments] = await Promise.all([getTableChanges(restaurant_id), getPendingSettlements(restaurant_id)]);
    if (payments.some((p) => p.settlement?.order_ids?.includes(offline_id))) return false;
    return !changes[table_id] || changes[table_id].current_order_id === offline_id;
}

/** Save a table (seated, to clean, free). With no connection it is kept here and sent later. */
export async function saveTable(restaurantId, tableId, patch) {
    const { at: _at, ...waiting } = (await getTableChanges(restaurantId).catch(() => ({})))[tableId] || {};
    if (navigator.onLine) {
        const next = { ...waiting, ...patch };
        // An order still on its way has only this till's own id. The cloud gets the real one once it is there.
        if (String(next.current_order_id || '').startsWith('offline_')) delete next.current_order_id;
        try {
            await withTimeout(updateRecord('RestaurantTable', tableId, next), SAVE_TIMEOUT_MS);
            if (_at) await dropTableChange(restaurantId, tableId);
            return;
        } catch (e) {
            if (!isConnectionProblem(e)) throw e;
        }
    }
    await keepTableChange(restaurantId, tableId, patch);
}

/** The bill is paid: the table is free once it has been cleaned, and no longer joined to another. */
export function releasePaidTable(restaurantId, tableId) {
    const patch = { status: 'needs_cleaning', current_order_id: null, merged_with: [], ...SEATING_RESET };
    freeing.set(tableId, patch);
    return saveTable(restaurantId, tableId, patch).finally(() => { if (freeing.get(tableId) === patch) freeing.delete(tableId); });
}
