/**
 * Taking payment for a table's bill - the browser side of posSettleTable.
 *
 * Both table payment screens (Tables, and a table opened from Sales) used to
 * mark the orders paid themselves, with only "delivered" and "paid": how the
 * bill was paid, its discount, coupon and tip were never sent anywhere. Now the
 * payment screen hands the whole payment here once, and the server writes each
 * order's share.
 *
 * TILL FIRST (tillFirst.js): the payment is kept on this till before it is sent. The
 * answer is waited for a moment, because a table is shared and a waiter's phone may
 * have added to the bill; after that the cashier goes on and it is sent behind the
 * screen. On a slow connection this used to hold the till for up to 20 seconds.
 *
 * NO CONNECTION: it stays on this till and is sent when the connection returns
 * (POSOfflineSyncBanner). It carries the same settlement_id every time, so a
 * payment that did reach the server is recognised, never recorded twice.
 * Until it has synced, its orders are hidden from the till's tables (tillTables.js),
 * so nobody charges the guests a second time.
 */
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import { isNetworkError, isServerFault } from '@/lib/networkStatus';
import { SAVE_TIMEOUT_MS, isTimedOut, withTimeout } from '@/lib/tillOffline';
import { sendingUntil } from '@/lib/tillFirst';
import { staffErrorMessage } from '@/lib/function-errors';
import { getStaffSessionToken } from '@/lib/posStaffSession';
import { refreshTillTables, releasePaidTable } from '@/lib/tillTables';
import { askForServiceRate } from '@/lib/useFreshServiceRate';
import { joinedName, tableLabel } from '@/lib/pos-table-logic';
import {
    discardPendingSettlement, getAllPendingTableOrders, getPendingPhoneOrders, refusePendingSettlement, releasePendingSettlement, savePendingSettlement,
} from '@/components/pos/POSOfflineDB';

/** How long the cashier is held for the answer. Long enough for an ordinary one, refusals included. */
export const ANSWER_WAIT_MS = 3000;
const TRIES = 3;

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
            if (code === 'PART_SAVED' && attempt < TRIES - 1) continue;
            throw Object.assign(new Error(staffErrorMessage(e, 'The payment could not be saved')), { code, cause: e, fault: isServerFault(e) });
        }
    }
}

/**
 * Record the payment of a table's bill, or of a phone order paid for when it is
 * handed over (no table; `label` names it). Resolves { offline } like a counter
 * sale; throws when the server refuses it (the bill changed, already paid...).
 */
// tables: the tables joined together for this party (joinedTables), when there is more than one.
export async function settleTableBill({ restaurantId, table = null, label = null, tables = null, terminal, payment, staffId }) {
    const { total, ...money } = payment;
    const payload = {
        restaurant_id: restaurantId,
        ...(tables?.length > 1 ? { table_ids: tables.map(t => t.id) } : { table_id: table?.id }),
        terminal: terminal ?? undefined,
        staff_session: getStaffSessionToken(restaurantId),
        ...money,
    };
    const name = label || (tables?.length > 1 ? joinedName(tables) : table?.table_number);
    // When it was paid, and who by, are fixed now: it may sync tomorrow, after the
    // staff session has run out.
    const keep = (until) => savePendingSettlement({ ...payload, paid_at: new Date().toISOString(), offline_staff_id: staffId || undefined }, { total, tableNumber: name, sendingUntil: until });
    // Freed as it is paid. It waited for "New sale": a till restarted before that
    // left the table Occupied with nothing on it.
    const free = async () => {
        await Promise.all((tables?.length ? tables : [table]).filter((t) => t?.id).map((t) => releasePaidTable(restaurantId, t.id)
            .catch((e) => console.warn('[POS-TABLE] table not freed:', e?.message || e))));   // paid all the same: staff can reset it by hand
    };
    // An order on this bill that has not been sent yet has to get there first, even
    // if the internet is already back: the sync sends orders, then payments.
    const waiting = (await Promise.all([getAllPendingTableOrders(), getPendingPhoneOrders()]).then((all) => all.flat()).catch(() => [])).some((o) => payload.order_ids?.includes(o.offline_id));
    if (!navigator.onLine || waiting) {
        await keep(null);
        await refreshTillTables();
        await free();
        return { offline: true, waiting: navigator.onLine };
    }

    // A private window keeps nothing: then the answer is waited for, however long it takes.
    const kept = await keep(sendingUntil(TRIES)).then(() => true, () => false);
    const id = payload.settlement_id;
    const saved = async () => {
        if (kept) await discardPendingSettlement(id).catch(() => {});   // left there, the sync would find it paid already
        await refreshTillTables();
    };
    const unreachable = (e) => isNetworkError(e) || !!e.fault;
    // No answer in time: a few seconds more before the sync has it, for a server still writing it.
    const release = (e) => releasePendingSettlement(id, isTimedOut(e) ? Date.now() + 5000 : null);

    const sending = sendSettlement(payload);
    let timer;
    const late = kept && new Promise((resolve) => { timer = setTimeout(() => resolve('late'), ANSWER_WAIT_MS); });
    try {
        if (await Promise.race([sending, ...(late ? [late] : [])]) === 'late') {
            sending.then(saved, async (e) => {
                if (unreachable(e)) await release(e);
                else {
                    // The money is taken and the till has moved on, so this must not go by unseen.
                    await refusePendingSettlement(id, e.message);
                    toast.error(`${tableLabel(name)}: the payment was taken but not accepted. ${e.message} A manager can put it right: Sales, then Review.`, { duration: Infinity });
                }
                await refreshTillTables();
            }).catch((e) => console.warn('[POS-TABLE] payment sent behind the screen:', e?.message || e));
            await refreshTillTables();
            free();
            return { offline: false, late: true };
        }
    } catch (e) {
        if (e.code === 'BILL_CHANGED') askForServiceRate();   // the owner may have changed it
        if (!unreachable(e)) {
            if (kept) await discardPendingSettlement(id);
            await refreshTillTables();
            throw e;
        }
        console.warn('[POS-TABLE] Payment kept on this till:', e?.message || e);
        if (kept) await release(e); else await keep(null);
        await refreshTillTables();
        await free();
        return { offline: true, degraded: true, fault: !!e.fault };
    } finally {
        clearTimeout(timer);
    }
    await saved();
    free();   // not waited for: the till is ready for the next sale, and shows the table freed already
    return { offline: false };
}
