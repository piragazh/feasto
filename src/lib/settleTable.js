/**
 * Taking payment for a table's bill - the browser side of posSettleTable.
 *
 * Both table payment screens (Tables, and a table opened from Sales) used to
 * mark the orders paid themselves, with only "delivered" and "paid": how the
 * bill was paid, its discount, coupon and tip were never sent anywhere. Now the
 * payment screen hands the whole payment here once, and the server writes each
 * order's share.
 *
 * NO CONNECTION: the payment is kept on this till and sent when the connection
 * returns (POSOfflineSyncBanner). It carries the same settlement_id every time,
 * so a payment that did reach the server is recognised, never recorded twice.
 * Until it has synced, its orders are hidden from the till's tables, so nobody
 * charges the guests a second time.
 */
import { useEffect, useMemo, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { isNetworkError } from '@/lib/networkStatus';
import { SAVE_TIMEOUT_MS, withTimeout } from '@/lib/tillOffline';
import { staffErrorMessage } from '@/lib/function-errors';
import { getStaffSessionToken } from '@/lib/posStaffSession';
import { savePendingSettlement, getPendingSettlements } from '@/components/pos/POSOfflineDB';

const codeOf = (e) => e?.data?.code || e?.originalError?.response?.data?.code || e?.response?.data?.code || null;

/** Send one settlement. Throws an Error with the server's words and its `code`. */
export async function sendSettlement(payload) {
    for (let attempt = 0; ; attempt++) {
        try {
            const res = await withTimeout(base44.functions.invoke('posSettleTable', payload), SAVE_TIMEOUT_MS);
            const data = res?.data ?? res;
            if (data?.error) throw Object.assign(new Error(data.error), { data });
            if (!data?.success) throw new Error('The payment was not saved. Please try again.');
            return data;
        } catch (e) {
            if (isNetworkError(e)) throw e;
            const code = codeOf(e);
            // Some of the bill's orders were saved: the same call finishes the rest.
            if (code === 'PART_SAVED' && attempt < 2) continue;
            throw Object.assign(new Error(staffErrorMessage(e, 'The payment could not be saved')), { code, cause: e });
        }
    }
}

/**
 * Record the payment of a table's bill. Resolves { offline } like a counter
 * sale; throws when the server refuses it (the bill changed, already paid...).
 */
export async function settleTableBill({ restaurantId, table, terminal, payment, staffId }) {
    const { total, ...money } = payment;
    const payload = {
        restaurant_id: restaurantId,
        table_id: table?.id,
        terminal: terminal ?? undefined,
        staff_session: getStaffSessionToken(restaurantId),
        ...money,
    };
    const keep = async () => {
        // When it was paid, and who by, are fixed now: it may sync tomorrow, after
        // the staff session has run out.
        await savePendingSettlement({ ...payload, paid_at: new Date().toISOString(), offline_staff_id: staffId || undefined }, { total, tableNumber: table?.table_number });
        await refreshQueuedTablePayments();
    };
    if (!navigator.onLine) {
        await keep();
        return { offline: true };
    }
    try {
        await sendSettlement(payload);
        return { offline: false };
    } catch (e) {
        if (!isNetworkError(e)) throw e;
        console.warn('[POS-TABLE] Payment kept on this till, no connection:', e?.message || e);
        await keep();
        return { offline: true, degraded: true };
    }
}

// ── Orders whose payment is waiting on this till ─────────────────────────────
let queuedIds = new Set();
const watchers = new Set();

export async function refreshQueuedTablePayments() {
    try {
        const rows = await getPendingSettlements();
        queuedIds = new Set(rows.flatMap((r) => r.settlement?.order_ids || []));
    } catch { /* no local storage on this device: nothing can be queued either */ }
    watchers.forEach((fn) => fn(queuedIds));
}

/** Table orders with any already paid on this till (waiting to sync) left out. */
export function useWithoutQueuedPayments(orders) {
    const [ids, setIds] = useState(queuedIds);
    useEffect(() => {
        watchers.add(setIds);
        refreshQueuedTablePayments();
        return () => { watchers.delete(setIds); };
    }, []);
    return useMemo(() => (ids.size ? orders.filter((o) => !ids.has(o.id)) : orders), [orders, ids]);
}
