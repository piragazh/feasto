/**
 * Table service rules - ONE place for what "an open table order" is, whether a
 * table may be cleared, and which free table fits a party.
 *
 * Why this exists (Dec 2026, Tilbury trial): the Tables screen only looked for
 * orders at pending / confirmed / preparing. As soon as the kitchen bumped a
 * table's order to READY, the order vanished from its table - the tile showed
 * the table as empty, "Clean & reset" freed it, and the order was left at
 * ready_for_collection + pending_payment with no screen able to take payment
 * (the Orders board correctly refuses to complete an unpaid table order).
 *
 * Rules:
 *  - A dine-in order belongs on its table until it is SETTLED (paid) and
 *    finished, whatever stage the kitchen is at.
 *  - A table holding an unpaid order can never be cleared, reset or marked
 *    available - take payment or void first.
 */

/** Kitchen stages an order can be at while the guests are still at the table. */
export const OPEN_TABLE_STATUSES = ['pending', 'confirmed', 'preparing', 'ready_for_collection'];

/** Statuses that end an order. */
export const CLOSED_STATUSES = ['collected', 'delivered', 'cancelled', 'refunded', 'refund_requested'];

export const isUnpaid = (order) =>
    !order?.payment_status || order.payment_status === 'pending_payment' || order.payment_status === 'failed_payment';

/**
 * Taken, but the money has not come in yet - so it is not takings, and not cash
 * in the drawer. Its payment_method reads 'cash' only because it WILL be paid so.
 *  - a table's bill, until it is paid on the Tables screen;
 *  - an online, kiosk or QR order to be paid in cash, until it is handed over
 *    (the server then marks it paid). End of Day counted these as cash collected;
 *  - a phone order to be paid when it is handed over (pay_on), until it is paid.
 * A counter sale is paid as it is rung up; old ones never had a payment status.
 */
const HANDED_OVER = ['collected', 'delivered'];
export function notPaidYet(order) {
    if (!order || !isUnpaid(order) || ['cancelled', 'refunded', 'refund_requested'].includes(order.status)) return false;
    if (order.order_type === 'dine_in' || order.pay_on) return true;
    return !!order.order_source && order.order_source !== 'pos' && !HANDED_OVER.includes(order.status);
}

/** A phone order whose customer pays when it is handed over, and has not yet. */
export const paysLater = (order) => !!order?.pay_on && notPaidYet(order);

/** Tables in the order staff count them: 1, 2, 10, then the named ones. */
export const inTableOrder = (tables) => [...(tables || [])].sort((a, b) =>
    String(a?.table_number ?? '').localeCompare(String(b?.table_number ?? ''), 'en', { numeric: true, sensitivity: 'base' }));

/**
 * What a table is called on screen. Tables are saved as "2", "T2", "Table 2" or by
 * name ("Terrace 1"), and putting "Table" in front of them all read "Table Table 2".
 */
export function tableLabel(number, short = false) {
    const name = String(number ?? '').trim();
    const digits = name.replace(/^t(able)?\s*(?=\d)/i, '');
    return /^\d/.test(digits) ? `${short ? 'T' : 'Table '}${digits}` : name;
}

/**
 * Does this order still sit on its table?
 * Open kitchen stage, OR an unpaid dine-in order that is not cancelled - so a
 * bill can never fall off the floor plan before it has been paid.
 */
export function isOpenTableOrder(order) {
    if (!order || order.order_type !== 'dine_in' || !order.table_id) return false;
    if (['cancelled', 'refunded', 'refund_requested'].includes(order.status)) return false;
    if (OPEN_TABLE_STATUSES.includes(order.status)) return true;
    return isUnpaid(order) && !CLOSED_STATUSES.includes(order.status);
}

/** An order taken with no connection, as the tables and the payment screen read an order. */
export function keptTableOrder(record) {
    const total = Math.round((record.items || []).reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.quantity) || 1), 0) * 100) / 100;
    return { order_source: 'pos', ...record, id: record.offline_id, kept_on_till: true, payment_status: 'pending_payment', subtotal: total, total, created_date: record.created_at };
}

/**
 * Everything on the tables: the orders the server knows, plus those kept on
 * this till until they sync, less any bill already paid here. An order has two
 * names while it syncs - its id and the offline_id it was taken under.
 */
export function tableBills(openOrders, keptRecords, paidIds) {
    if (!keptRecords.length && !paidIds.size) return openOrders;
    const known = new Set(openOrders.map(o => o.offline_id).filter(Boolean));
    return [...openOrders, ...keptRecords.filter(r => !r.void && !known.has(r.offline_id)).map(keptTableOrder)]
        .filter(o => !paidIds.has(o.id) && !paidIds.has(o.offline_id));
}

/**
 * The tables one party has: this one first, then every table joined to it,
 * directly or through another. Joining only drew a line between tables before;
 * each kept its own bill, and nothing separated them once the party had paid.
 */
export function joinedTables(tables, table) {
    const all = (tables || []).filter(t => t && t.is_active !== false);
    const group = [table];
    const linked = (a, b) => (a.merged_with || []).includes(b.id) || (b.merged_with || []).includes(a.id);
    for (let i = 0; i < group.length; i++) {
        for (const t of all) if (linked(group[i], t) && !group.some(g => g.id === t.id)) group.push(t);
    }
    return group;
}

/** "Table 1 + Table 2" */
export const joinedName = (group) => group.map(t => t.table_number).join(' + ');

/** Every order on the table and those joined to it: the party's one bill. */
export function joinedBill(tables, table, orders) {
    const ids = new Set(joinedTables(tables, table).map(t => t.id));
    return (orders || []).filter(o => ids.has(o.table_id));
}

/** Has this party asked for its bill (on the waiter's phone), with something still to pay? */
export const wantsBill = (tables, table, bill) =>
    (bill || []).some(isUnpaid) && joinedTables(tables, table).some(t => t.bill_requested_at);

/** The amount still owed on a table (paid orders on it are not charged again). */
export function tableAmountDue(orders) {
    const due = (orders || []).filter(isUnpaid).reduce((s, o) => s + (Number(o.total) || 0), 0);
    return Math.round(due * 100) / 100;
}

/**
 * May this table be cleared / reset / marked free?
 * @returns {{ allowed: boolean, unpaidCount?: number, amountDue?: number }}
 */
export function canClearTable(tableOrders) {
    const unpaid = (tableOrders || []).filter(o => isOpenTableOrder(o) && isUnpaid(o));
    if (unpaid.length === 0) return { allowed: true };
    return { allowed: false, unpaidCount: unpaid.length, amountDue: tableAmountDue(unpaid) };
}

/** Statuses that would release a table, which an unpaid bill must block. */
export const RELEASING_TABLE_STATUSES = ['available', 'needs_cleaning'];

/**
 * Free tables a party can be seated at, best fit first: the smallest table
 * that seats everyone, so a 2 doesn't take the 8-top. Tables too small are
 * left out unless `includeSmall` (staff may still push tables together).
 */
export function tablesForParty(tables, partySize, { includeSmall = false } = {}) {
    const size = Math.max(1, Number(partySize) || 1);
    return (tables || [])
        .filter(t => t && t.is_active !== false && t.status === 'available' && !t.current_order_id)
        .filter(t => includeSmall || (Number(t.capacity) || 0) >= size)
        .sort((a, b) => {
            const fa = (Number(a.capacity) || 0) >= size ? 0 : 1;
            const fb = (Number(b.capacity) || 0) >= size ? 0 : 1;
            if (fa !== fb) return fa - fb;
            const ca = Number(a.capacity) || 0, cb = Number(b.capacity) || 0;
            if (ca !== cb) return ca - cb;
            return String(a.table_number).localeCompare(String(b.table_number), undefined, { numeric: true });
        });
}

/** Keep a dragged table inside the floor area, snapped to the grid. */
export function clampTablePosition(x, y, { width, height, tileW = 90, tileH = 90, grid = 10 } = {}) {
    const snap = (v) => Math.round(v / grid) * grid;
    const maxX = Math.max(0, (Number(width) || 0) - tileW);
    const maxY = Math.max(0, (Number(height) || 0) - tileH);
    return {
        x: Math.min(maxX, Math.max(0, snap(Number(x) || 0))),
        y: Math.min(maxY, Math.max(0, snap(Number(y) || 0))),
    };
}

// ─── Seating ──────────────────────────────────────────────────────────────────

/** Fields that describe the party sat at a table now; cleared when it is reset. */
export const SEATING_RESET = { seated_at: null, party_size: null, guest_name: '', waitlist_entry_id: '', bill_requested_at: null };

/** Table patch for seating a party (walk-in or from the waitlist). */
export function seatPatch({ partySize, guestName = '', waitlistEntryId = '' } = {}, now = new Date()) {
    return {
        status: 'occupied',
        seated_at: now.toISOString(),
        party_size: Math.max(1, Math.round(Number(partySize) || 1)),
        guest_name: String(guestName || '').slice(0, 80),
        waitlist_entry_id: waitlistEntryId || '',
    };
}

/** Whole minutes since the party sat down, or null when no one is seated. */
export function minutesSeated(table, now = new Date()) {
    if (!table?.seated_at) return null;
    const t = new Date(table.seated_at).getTime();
    if (!Number.isFinite(t)) return null;
    return Math.max(0, Math.floor((now.getTime() - t) / 60000));
}

/** Table-timer tone: normal under an hour, warning to 90 minutes, then danger. */
export function seatedTone(mins) {
    if (mins == null) return 'neutral';
    if (mins >= 90) return 'danger';
    if (mins >= 60) return 'warning';
    return 'success';
}

/** "45m" / "1h 20m" */
export function formatSeated(mins) {
    if (mins == null) return '';
    if (mins < 60) return `${mins}m`;
    return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m`;
}

/** Floor summary for the Tables header. */
export function floorSummary(tables, openOrders) {
    const active = (tables || []).filter(t => t && t.is_active !== false);
    const eating = new Set((openOrders || []).map(o => o.table_id));
    // A table joined to one that is eating is in use too, with nothing of its own on it.
    const busy = new Set(active.filter(t => joinedTables(active, t).some(g => eating.has(g.id))).map(t => t.id));
    const occupied = active.filter(t => t.status === 'occupied' || busy.has(t.id));
    return {
        total: active.length,
        free: active.filter(t => t.status === 'available' && !busy.has(t.id)).length,
        occupied: occupied.length,
        covers: occupied.reduce((s, t) => s + (Number(t.party_size) || 0), 0),
        cleaning: active.filter(t => t.status === 'needs_cleaning' && !busy.has(t.id)).length,
    };
}
