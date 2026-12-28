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
import { SEATING_RESET, inTableOrder, tableBills } from '@/lib/pos-table-logic';
import {
    cacheTables, dropTableChange, getAllPendingTableOrders, getCachedTables, getPendingSettlements, getTableChanges, keepTableChange,
} from '@/components/pos/POSOfflineDB';

// ── Orders and paid bills waiting on this till ───────────────────────────────
let held = { orders: [], paid: new Set() };
const watchers = new Set();

/** Call after keeping, changing or sending a table order or payment. */
export async function refreshTillTables() {
    try {
        const [orders, payments] = await Promise.all([getAllPendingTableOrders(), getPendingSettlements()]);
        held = { orders, paid: new Set(payments.flatMap((r) => r.settlement?.order_ids || [])) };
    } catch { /* no local storage on this device: nothing can be waiting either */ }
    watchers.forEach((fn) => fn(held));
}

/** Be told when that changes. Returns how to stop. */
export function onTillTables(fn) {
    watchers.add(fn);
    return () => { watchers.delete(fn); };
}

/** The table orders to show: `openOrders` from the server with this till's own work over them. */
export function useTableBills(restaurantId, openOrders, refetch) {
    const [shown, setShown] = useState(held);
    const refetchRef = useRef(refetch);
    refetchRef.current = refetch;
    useEffect(() => {
        let last = held;
        const watch = async (next) => {
            const sent = last.orders.filter((o) => !next.orders.some((x) => x.offline_id === o.offline_id));
            const settled = [...last.paid].some((id) => !next.paid.has(id));
            const before = last;
            last = next;
            if (sent.length || settled) {
                // Just sent: ours stays up until the server's copy is here, or the
                // bill would blink off the table - or a paid one back on to it.
                setShown({ orders: [...next.orders, ...sent], paid: new Set([...before.paid, ...next.paid]) });
                try { await refetchRef.current?.(); } catch { /* the next poll brings it */ }
            }
            if (last === next) setShown(next);
        };
        const stop = onTillTables(watch);
        refreshTillTables();
        return stop;
    }, []);
    return useMemo(
        () => tableBills(openOrders, shown.orders.filter((o) => o.restaurant_id === restaurantId), shown.paid),
        [openOrders, shown, restaurantId],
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

// Being freed right now: shown as freed at once, while the save (1 to 2 seconds) goes on.
const freeing = new Map();

/** Save a table (seated, to clean, free). With no connection it is kept here and sent later. */
export async function saveTable(restaurantId, tableId, patch) {
    const { at: _at, ...waiting } = (await getTableChanges(restaurantId).catch(() => ({})))[tableId] || {};
    if (navigator.onLine) {
        try {
            await withTimeout(updateRecord('RestaurantTable', tableId, { ...waiting, ...patch }), SAVE_TIMEOUT_MS);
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
