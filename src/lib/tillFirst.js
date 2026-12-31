/**
 * Till first: a sale is kept on this till the moment it is paid, the cashier goes
 * straight on to the next one, and it goes to the cloud behind the screen.
 *
 * It used to be the other way round. The till sent the sale, waited for the answer
 * and only kept a copy when none came: on a slow connection "New sale" was held for
 * as long as the internet took, up to 20 seconds, and a power cut in that time could
 * lose the sale altogether.
 *
 * Nothing is counted twice: every sale has its own id (offline_id), the server knows
 * one it already has, and while the screen that took it is sending it the sync
 * leaves it alone (sending_until, see isSending in POSOfflineDB).
 *
 * REFUSED: the money has been taken by then, so a price that changed or an item that
 * came off the menu is not a reason to lose the sale. It goes through the same door
 * as a sale taken with no internet: recorded as charged, and marked for a manager
 * (syncOfflineOrder, or posCreateOrder with offline_created_at for a table).
 * What really has a limit to check - a coupon, a loyalty reward - still
 * waits for the answer (POSPayment). A discount is decided on the till (till-discount.js).
 */
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import {
    markOrderSynced, markTableOrderSynced, keepTableChange, releasePendingOrder, releasePendingTableOrder, savePendingOrder, savePendingTableOrder,
} from '@/components/pos/POSOfflineDB';
import { staffErrorMessage } from '@/lib/function-errors';
import { isServerFault } from '@/lib/networkStatus';
import { tableLabel } from '@/lib/pos-table-logic';
import { notePosBackendUsed } from '@/lib/posWarmup';
import { SAVE_TIMEOUT_MS, isConnectionProblem, isTimedOut, withTimeout } from '@/lib/tillOffline';
import { orderHoldsTable, refreshTillTables, saveTable } from '@/lib/tillTables';

/** Writing to the device takes a few thousandths of a second. If it hangs, the till must not. */
const KEEP_TIMEOUT_MS = 3000;
/** Longer than this and the top bar says that something is still on its way. */
export const SLOW_AFTER_MS = 3000;
/** How long the screen that took it has it to itself. A little over its own time limit: the server may still be writing. */
export const sendingUntil = (tries = 1) => (navigator.onLine ? Date.now() + tries * SAVE_TIMEOUT_MS + 5000 : null);

const watchers = new Set();
/** Be told when an order has gone, or was refused: { order, saved?, menuChanged }. Returns how to stop. */
export function onTillSent(fn) {
    watchers.add(fn);
    return () => { watchers.delete(fn); };
}

/** Send one order and give back the server's copy. Throws its refusal, or that it can't be reached. */
export async function postOrder(order) {
    notePosBackendUsed();
    // invoke() THROWS on a 4xx (SDK 0.8 - see pos-network-errors.test.js). The check
    // stays for a 2xx that still carries an error, which must never pass for a sale.
    const res = await withTimeout(base44.functions.invoke('posCreateOrder', order), SAVE_TIMEOUT_MS);
    const data = res?.data ?? res;
    if (data?.error) throw new Error(data.error);
    const saved = data?.order || (data?.id ? data : null);
    if (!saved) throw new Error('The order was not created. Please try again.');
    return saved;
}

const refusalOf = (e) => e?.data || e?.originalError?.response?.data || e?.response?.data || {};

/** What the cashier is told. Never "try again": the sale is safe, and ringing it again would make two. */
function keptText(e, order) {
    const why = refusalOf(e);
    const reason = String(staffErrorMessage(e, 'the server did not accept it')).trim().replace(/([^.!?])$/, '$1.');
    const item = /"(.+?)"/.exec(reason)?.[1] || 'An item';
    const no = order.order_number ? ` ${order.order_number}` : '';
    if (order.table_id) {
        const where = `order${no} for ${tableLabel(order.table_number)}`;
        if (why.unavailable || why.stale_menu) return `${item} is not on sale now, but it is on ${where}. Ask the kitchen if they can make it.`;
        if (why.stale_price) return `${item} has a new price. The ${where} is kept at the old one, and marked for a manager to check.`;
        return `The ${where} has not been accepted yet: ${reason} It is safe on this till, which will send it again.`;
    }
    if (why.unavailable) return `Sale${no}: ${item} is not on sale now. The sale is saved as charged.`;
    if (why.stale_menu || why.stale_price) return `Sale${no}: ${item} ${why.stale_menu ? 'has been taken off the menu' : 'has a new price'}. The sale is saved as charged, and marked for a manager to check.`;
    return `Sale${no} has not been accepted yet: ${reason} It is safe on this till, which will send it again.`;
}

/** Send what is already kept here. Never throws, and touches no screen: the one that took it may be long gone. */
async function sendBehind(order, { gone, release }) {
    const slow = setTimeout(refreshTillTables, SLOW_AFTER_MS);
    let saved = null;
    let menuChanged = false;
    try {
        saved = await postOrder(order);
    } catch (e) {
        console.warn('[TILL-FIRST] not sent yet:', order.offline_id, e?.message || e);
        // No answer in time: left until its mark runs out, because the server may still be writing it.
        if (!isTimedOut(e)) await release().catch(() => {});
        if (!isConnectionProblem(e) && !isServerFault(e)) {
            const why = refusalOf(e);
            menuChanged = !!(why.stale_price || why.stale_menu || why.unavailable);
            toast.warning(keptText(e, order), { duration: 12000 });
        }
    }
    // Should this fail, the sync sends it again and the server says it has it.
    if (saved) await gone(saved).catch((e) => console.warn('[TILL-FIRST] sent, but not tidied away:', e?.message || e));
    clearTimeout(slow);
    await refreshTillTables();
    watchers.forEach((fn) => fn({ order, saved, menuChanged }));
}

// ── Counter sales ────────────────────────────────────────────────────────────

/** Keep a sale on this till. With a connection it is marked as being sent by this screen. Throws if the device keeps nothing. */
export async function keepSale(sale) {
    await withTimeout(savePendingOrder({ ...sale, sending_until: sendingUntil() }), KEEP_TIMEOUT_MS);
}

/** Send a kept sale while the cashier carries on. */
export const sendSaleBehind = (sale) => sendBehind(sale, {
    gone: () => markOrderSynced(sale.offline_id),
    release: () => releasePendingOrder(sale.offline_id),
});

// ── Orders for a table ───────────────────────────────────────────────────────

/** Keep an order on this till and put it on its table, where it can be seen and paid. Throws if the device keeps nothing. */
export async function keepTableOrder(order) {
    await withTimeout(savePendingTableOrder({ ...order, sending_until: sendingUntil() }, order.table_id, order.table_number), KEEP_TIMEOUT_MS);
    // The order is safe from here on: a table that does not change colour must not read as "not added".
    await keepTableChange(order.restaurant_id, order.table_id, { status: 'occupied', current_order_id: order.offline_id })
        .catch((e) => console.warn('[TILL-FIRST] table not marked:', e?.message || e));
    await refreshTillTables();
}

/** Send a kept table order while the cashier carries on. */
export const sendTableOrderBehind = (order) => sendBehind(order, {
    gone: async (saved) => {
        const holds = await orderHoldsTable(order);
        await markTableOrderSynced(order.offline_id);
        await refreshTillTables();
        if (holds) await saveTable(order.restaurant_id, order.table_id, { status: 'occupied', current_order_id: saved.id });
    },
    release: () => releasePendingTableOrder(order.offline_id),
});
