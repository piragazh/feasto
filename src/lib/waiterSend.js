/**
 * Sending an order from the waiter's phone: once, whatever the connection does.
 *
 * The order is written to the phone BEFORE it is sent. If the page is closed, the
 * reply is lost or the Wi-Fi drops halfway, the same order (same offline_id) goes
 * again by itself and the server recognises it. The old waiter app sent first:
 * after a lost reply it said "could not send", and sending again made the food twice.
 */
import { base44 } from '@/api/base44Client';
import {
    discardPendingTableOrder, keepTableChange, markTableOrderSynced, newOfflineId, releasePendingTableOrder, savePendingTableOrder,
} from '@/components/pos/POSOfflineDB';
import { getStaffSessionToken } from '@/lib/posStaffSession';
import { isServerFault } from '@/lib/networkStatus';
import { SAVE_TIMEOUT_MS, isConnectionProblem, withTimeout } from '@/lib/tillOffline';
import { refreshTillTables, saveTable } from '@/lib/tillTables';
import { notePosBackendUsed } from '@/lib/posWarmup';
import { printKitchenTicket } from '@/lib/printUtils';
import { staffErrorMessage } from '@/lib/function-errors';

/** What the order says about its table once it is on it. */
const onTable = (table, staff, orderId) => ({
    status: 'occupied', current_order_id: orderId, bill_requested_at: null,
    ...(table.seated_at ? {} : { seated_at: new Date().toISOString() }),
    ...(table.assigned_server || !staff?.full_name ? {} : { assigned_server: staff.full_name }),
});

/** The kitchen printer's copy: what waits says so, because paper has no "held" column. */
export function ticketFor(order, menuById, { starting = false } = {}) {
    const say = (item) => (starting ? 'START NOW' : item.fired === false ? 'LATER: wait until told to start' : '');
    return {
        ...order,
        // Another ticket for the same order: the print queue takes one with the same id for a copy.
        ...(starting ? { id: `${order.id}:start:${order.items?.[0]?.course || ''}` } : {}),
        items: (order.items || []).map((item) => ({
            ...item, category: menuById?.get(item.menu_item_id)?.category,
            ...(say(item) ? { specialInstructions: [say(item), item.specialInstructions].filter(Boolean).join('. ') } : {}),
        })),
    };
}

/** Print it, where a kitchen printer is set up. Resolves to what went wrong, or ''. */
export async function printForKitchen(order, restaurant, menuById, options) {
    const { failed } = await printKitchenTicket(ticketFor(order, menuById, options), restaurant);
    return failed.length ? failed[0].error || 'printer not reached' : '';
}

/**
 * @returns {{ result: 'sent'|'saved'|'refused', order?, message? }}
 *   sent: the kitchen has it. saved: it is on this phone and goes by itself.
 *   refused: the server said no (sold out, price changed) and nothing was kept.
 */
export async function sendWaiterOrder({ restaurantId, restaurant, table, items, notes, staff }) {
    const order = {
        offline_id: newOfflineId(), restaurant_id: restaurantId, restaurant_name: restaurant?.name || 'POS Order',
        items, delivery_fee: 0, discount: 0, order_type: 'dine_in', payment_method: null,
        // All of it for later: nothing to cook yet, so the kitchen gets it as held, not as started.
        status: items.every((i) => i.fired === false) ? 'confirmed' : 'preparing',
        table_id: table.id, table_number: table.table_number, ...(notes ? { notes } : {}),
    };
    const staff_session = getStaffSessionToken(restaurantId);
    const online = navigator.onLine;
    let kept = true;
    try {
        await savePendingTableOrder({
            ...order, staff_session, offline_staff_id: staff?.id, sending_until: online ? Date.now() + SAVE_TIMEOUT_MS + 5000 : null,
        }, table.id, table.table_number);
    } catch { kept = false; }       // a private window keeps nothing: it can still be sent

    const keep = async () => {
        if (!kept) return { result: 'refused', message: 'There is no internet, and this browser window can\u2019t keep orders. Tell the kitchen yourself, and open the app in an ordinary window.' };
        await releasePendingTableOrder(order.offline_id);
        await keepTableChange(restaurantId, table.id, onTable(table, staff, order.offline_id));
        await refreshTillTables();
        return { result: 'saved', order };
    };
    if (!online) return keep();
    try {
        notePosBackendUsed();
        const res = await withTimeout(base44.functions.invoke('posCreateOrder', { ...order, staff_session }), SAVE_TIMEOUT_MS);
        if (res?.data?.error) throw new Error(res.data.error);
        const saved = res?.data?.order;
        if (!saved) throw new Error('The order was not saved. Try again.');
        if (kept) await markTableOrderSynced(order.offline_id);
        await refreshTillTables();
        // The food is ordered by now: a table that does not change colour must not read as "not sent".
        const marked = saveTable(restaurantId, table.id, onTable(table, staff, saved.id)).catch((e) => console.warn('[WAITER] table not marked:', e?.message || e));
        return { result: 'sent', order: { ...order, ...saved }, marked };
    } catch (e) {
        if (isConnectionProblem(e) || isServerFault(e)) return keep();
        if (kept) await discardPendingTableOrder(order.offline_id);
        await refreshTillTables();
        return { result: 'refused', message: staffErrorMessage(e, 'The order was not accepted. Try again, or tell the till.') };
    }
}
