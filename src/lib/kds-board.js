/**
 * src/lib/kds-board.js
 * Which orders belong on the kitchen display.
 *
 * NOTE ON THE TWO STATUS FIELDS
 *   The kitchen display tracks kiosk orders by `order_status`, and every other
 *   order by `status`. The till, reports, stock and payments all use `status`.
 *   Server functions that change a kiosk order keep both in step; if they ever
 *   drift, the kitchen and the till disagree about what is ready to cook.
 */
import { isAwaitingKioskPayment } from './kiosk-payment.js';
import { paysLater } from './pos-table-logic.js';
import { itemsLeft } from './pos-refund-logic.js';
import { courseOf } from './pos-course-logic.js';
import { saleTime } from './saleTime.js';

export const ACTIVE_STATUSES = ['pending', 'confirmed', 'preparing', 'ready_for_collection', 'out_for_delivery', 'new'];
export const KIOSK_ACTIVE_STATUSES = ['new', 'confirmed', 'preparing', 'ready'];

/**
 * Should this order be on the kitchen board?
 *
 * An unpaid kiosk order is NOT kitchen work - it waits at the till and joins the
 * board once paid. It used to be shown red, marked URGENT, at the top, with a
 * disabled button: nothing the kitchen could act on, and red told them to act.
 */
export function isOnKitchenBoard(order) {
    if (!order || isAwaitingKioskPayment(order)) return false;
    // The kitchen has finished with it (for THIS course - a newly fired course
    // makes the old bump stale and brings the ticket back).
    if (kitchenStateOf(order)?.stage === 'bumped') return false;
    // A driver has taken it: the food has left the kitchen.
    if (order.status === 'out_for_delivery') return false;
    return order.order_source === 'kiosk'
        ? KIOSK_ACTIVE_STATUSES.includes(order.order_status)
        : ACTIVE_STATUSES.includes(order.status);
}

// ── Keeping the board in step with the server ──────────────────────────────
//
// The board is fed by a live connection, with a fetch every 30s (and straight
// after a reconnect or wake) as the safety net for anything it missed. The two
// can cross: a fetch that left BEFORE a live event can land AFTER it and put
// back the old state (an order the chef just started jumps back to New).

/** Oldest first: cook in the order it was placed. */
export const byPlacedTime = (a, b) => new Date(saleTime(a)) - new Date(saleTime(b));

/**
 * The board after a fetched snapshot, without undoing newer live events.
 *
 * @param {object[]} current   the board as it is now
 * @param {object[]} snapshot  what the server returned (any orders; filtered here)
 * @param {Set<string>} touched ids a live event changed while the fetch was out -
 *                              for those, the board already holds the newer truth
 * @returns {{ board: object[], arrived: object[] }} `arrived`: orders the fetch
 *          found that were not on the board - the ones the live feed missed
 */
export function mergeBoardSnapshot(current = [], snapshot = [], touched = new Set()) {
    const seen = new Set();
    const board = [];
    for (const o of snapshot) {
        if (!o?.id || seen.has(o.id) || touched.has(o.id)) continue;
        seen.add(o.id);
        if (isOnKitchenBoard(o)) board.push(o);
    }
    for (const o of current) if (touched.has(o.id)) board.push(o);
    board.sort(byPlacedTime);
    const before = new Set(current.map(o => o.id));
    const arrived = board.filter(o => !before.has(o.id));
    return { board, arrived };
}

// ── Keeping the two status fields in step ──────────────────────────────────
//
// The kitchen advanced kiosk orders by writing ONLY order_status; the till
// advanced them by writing ONLY status. Whichever screen finished an order, the
// other never let go of it - finished orders piled up in the till's Confirmed
// column or on the kitchen board. Every kiosk status change now writes both.

/** Kitchen's order_status -> the matching status the till, reports and stock use. */
export function statusFromKitchen(orderStatus, orderType) {
    const delivery = orderType === 'delivery';
    switch (orderStatus) {
        case 'new': return 'pending';
        case 'confirmed': return 'confirmed';
        case 'preparing': return 'preparing';
        case 'ready': return delivery ? 'out_for_delivery' : 'ready_for_collection';
        case 'completed': return delivery ? 'delivered' : 'collected';
        case 'cancelled': return 'cancelled';
        default: return undefined;
    }
}

/** The till's status -> the matching order_status the kitchen display reads. */
export function kitchenFromStatus(status) {
    switch (status) {
        case 'pending': return 'new';
        case 'confirmed': return 'confirmed';
        case 'preparing': return 'preparing';
        case 'ready_for_collection':
        case 'out_for_delivery': return 'ready';
        case 'collected':
        case 'delivered': return 'completed';
        case 'cancelled':
        case 'refunded': return 'cancelled';
        default: return undefined;
    }
}

/**
 * The update to write when a kiosk order's status changes, from EITHER screen.
 * Non-kiosk orders only ever use `status`, so they get exactly what was asked.
 *
 * @param {object} order
 * @param {{ status?: string, order_status?: string }} change
 */
// ── Cash taken on completion ───────────────────────────────────────────────
//
// A cash order (online collection or cash on delivery) is paid when the food
// is handed over. Completing it used to leave payment_status at
// pending_payment for ever, so every finished cash order read as UNPAID to
// finance and reconciliation (114 at Tilbury by Dec 2026). Table orders are
// excluded: their bill is settled on the Tables screen, which records it.
// Server copies: updateOrderStatus, bulkUpdateOrderStatus, driverAction.
const COMPLETED_STATUSES = ['collected', 'delivered', 'completed'];
export function cashSettledOnCompletion(order, newStatus) {
    if (!COMPLETED_STATUSES.includes(newStatus)) return {};
    if (order?.payment_method !== 'cash' || order?.order_type === 'dine_in') return {};
    if (order.payment_status && order.payment_status !== 'pending_payment') return {};
    return { payment_status: 'payment_confirmed' };
}

export function statusUpdateFor(order, change = {}) {
    if (order?.order_source !== 'kiosk') {
        return change.status !== undefined
            ? { status: change.status, ...cashSettledOnCompletion(order, change.status) }
            : { ...change };
    }
    if (change.order_status !== undefined) {
        const status = statusFromKitchen(change.order_status, order.order_type);
        return status ? { order_status: change.order_status, status } : { order_status: change.order_status };
    }
    if (change.status !== undefined) {
        const orderStatus = kitchenFromStatus(change.status);
        return orderStatus ? { status: change.status, order_status: orderStatus } : { status: change.status };
    }
    return {};
}

// ── The kitchen's own progress ──────────────────────────────────────────────
//
// The kitchen display used to drive `status` all the way to the end, which is
// wrong for two kinds of order:
//   - DELIVERY: "Mark Ready" set out_for_delivery with no driver. A driver can
//     only accept an order that is 'preparing', so the order became impossible
//     to dispatch, and the customer was told it was on its way while it sat on
//     the pass. "Complete" then set 'delivered' while it was still in the shop.
//   - TABLE ORDERS: a table bill is settled at the end of the meal, so served
//     food could never leave the board, and a paid table was closed and freed
//     the moment its food went out - with the diners still eating.
// So the kitchen now records its own progress in `order.kitchen` and only moves
// `status` where the kitchen genuinely owns the step.

export const READY_STATUSES = ['ready_for_collection', 'out_for_delivery', 'ready'];
const TERMINAL_STATUSES = ['collected', 'delivered', 'completed', 'cancelled', 'refunded'];
const STAGE_RANK = { new: 0, preparing: 1, ready: 2 };

/** The status the kitchen reads: order_status for kiosk orders, status otherwise. */
export function displayStatus(order) {
    return order?.order_source === 'kiosk' ? (order.order_status || order.status) : order?.status;
}

/** Newest fired_at on the order - which course "round" the kitchen is on. '' when not coursed. */
export function kitchenCycle(order) {
    let newest = '';
    for (const it of order?.items || []) {
        if (it?.fired === true && it.fired_at && String(it.fired_at) > newest) newest = String(it.fired_at);
    }
    return newest;
}

/** The kitchen's record for the CURRENT course round, or null if none / out of date. */
export function kitchenStateOf(order) {
    const k = order?.kitchen;
    if (!k || typeof k !== 'object' || !k.stage) return null;
    return (k.cycle || '') === kitchenCycle(order) ? k : null;
}

/**
 * The newest course round already sent out of the kitchen, '' if none. When the
 * next course is fired the ticket comes back as new; this is how it knows which
 * of its lines have gone. record: order.kitchen, or one station's own record.
 */
export function finishedCycle(record, cycle) {
    if (!record || typeof record !== 'object') return '';
    const earlier = (record.cycle || '') !== cycle && ['ready', 'bumped'].includes(record.stage);
    return (earlier && record.cycle) || record.done_cycle || '';
}

/**
 * Has this line already gone out, in an earlier course? Firing the mains listed
 * the starters again beside them with nothing to say they were served. Starters
 * still being cooked when the mains are fired are not out: they stay on the ticket.
 */
export function isServedLine(order, item, record = order?.kitchen) {
    if (item?.fired !== true || !item.fired_at) return false;
    const done = finishedCycle(record, kitchenCycle(order));
    return !!done && String(item.fired_at) <= done;
}

/** Made, and not yet taken to the table. The order's own status stays "ready" after that. */
export const waitingToBeServed = (order) => kitchenStage(order) === 'ready' && kitchenStateOf(order)?.stage !== 'bumped';

/** Which column the ticket belongs in: 'new' | 'preparing' | 'ready'. */
export function kitchenStage(order) {
    const k = kitchenStateOf(order);
    // The kitchen worked an earlier course; this one has just been fired.
    if (order?.kitchen?.stage && !k) return 'new';
    const s = displayStatus(order);
    const fromStatus = READY_STATUSES.includes(s) ? 'ready' : s === 'preparing' ? 'preparing' : 'new';
    const fromKitchen = !k ? 'new' : k.stage === 'started' ? 'preparing' : 'ready';
    // Another screen (the till, Live Orders) may be ahead of the kitchen: take
    // whichever is further on.
    return STAGE_RANK[fromKitchen] > STAGE_RANK[fromStatus] ? fromKitchen : fromStatus;
}

/**
 * A table bill is settled at the table, not on the kitchen display. Closing an
 * unpaid dine-in order here would free the table and leave the food paid for by
 * nobody - the same rule as POSOrderQueue's isUnpaidDineIn.
 */
export function unpaidDineIn(order) {
    return order?.order_type === 'dine_in'
        && (!order.payment_status || order.payment_status === 'pending_payment');
}

/** Does bumping this ticket finish the ORDER too, or only the kitchen's part? */
export function bumpClosesOrder(order) {
    if (order?.order_type === 'delivery') return false;        // the driver finishes it
    if (order?.order_type === 'dine_in' && (order.table_id || unpaidDineIn(order))) return false; // the bill does
    if (paysLater(order)) return false;                         // the till does, when the customer pays
    return true;
}

const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ''));

/**
 * The write for a kitchen action. Pure, so every rule is testable.
 *
 * @param {object} order
 * @param {'start'|'ready'|'bump'|'recall'} action
 * @returns {{ update?: object, error?: string }}
 */
export function kitchenAction(order, action, { now = new Date(), by } = {}) {
    if (!order) return { error: 'Order not found' };
    if (['cancelled', 'refunded'].includes(order.status) || order.order_status === 'cancelled') {
        return { error: 'This order has been cancelled' };
    }
    const at = now.toISOString();
    const cycle = kitchenCycle(order);
    const k = kitchenStateOf(order) || {};
    const kiosk = order.order_source === 'kiosk';
    const s = displayStatus(order);
    const base = { cycle, started_at: k.started_at, ready_at: k.ready_at, done_cycle: finishedCycle(order.kitchen, cycle) };

    if (action === 'start') {
        const status = s === 'preparing' ? {}
            : kiosk ? statusUpdateFor(order, { order_status: 'preparing' }) : { status: 'preparing' };
        return { update: { ...status, kitchen: clean({ ...base, stage: 'started', started_at: at }) } };
    }

    if (action === 'ready') {
        let status;
        if (order.order_type === 'delivery') {
            // Stays 'preparing' so a driver can accept it; the driver's pickup
            // moves it to out_for_delivery and off this board.
            status = (kiosk || ['pending', 'confirmed'].includes(order.status)) && s !== 'preparing'
                ? (kiosk ? statusUpdateFor(order, { order_status: 'preparing' }) : { status: 'preparing' })
                : {};
        } else {
            status = kiosk ? statusUpdateFor(order, { order_status: 'ready' }) : { status: 'ready_for_collection' };
        }
        return { update: { ...status, kitchen: clean({ ...base, stage: 'ready', started_at: base.started_at || at, ready_at: at }) } };
    }

    if (action === 'bump') {
        const status = bumpClosesOrder(order) && !TERMINAL_STATUSES.includes(order.status)
            ? (kiosk ? statusUpdateFor(order, { order_status: 'completed' }) : { status: 'collected', ...cashSettledOnCompletion(order, 'collected') })
            // Made, and waiting at the counter for its customer: the till shows it as ready.
            : paysLater(order) && order.order_type !== 'delivery' && order.status !== 'ready_for_collection' ? { status: 'ready_for_collection' } : {};
        return { update: { ...status, kitchen: clean({ ...base, stage: 'bumped', ready_at: base.ready_at || at, bumped_at: at, bumped_by: by }) } };
    }

    if (action === 'recall') {
        if (order.status === 'delivered') return { error: 'This order has already been delivered' };
        let status = {};
        if (['collected', 'completed'].includes(order.status) || order.order_status === 'completed') {
            status = kiosk ? statusUpdateFor(order, { order_status: 'ready' }) : { status: 'ready_for_collection' };
        }
        return { update: { ...status, kitchen: clean({ ...base, stage: 'ready', ready_at: base.ready_at || at }) } };
    }

    return { error: `Unknown action ${action}` };
}

/** The fields an update will overwrite, as they are now - enough to undo it. */
export function undoFor(order, update) {
    const prev = {};
    // An empty object, not null, for "no kitchen record": the field is typed
    // as an object, and {} reads exactly like no record (no stage).
    for (const key of Object.keys(update || {})) prev[key] = order?.[key] ?? (key === 'kitchen' ? {} : null);
    return prev;
}

/** Wording on the ticket's button for its stage. */
export function actionLabel(order, stage) {
    if (stage === 'new') return 'Start';
    if (stage === 'preparing') return 'Ready';
    if (order?.order_type === 'delivery') return 'Sent out';
    if (order?.order_type === 'dine_in') return 'Served';
    if (order?.order_source === 'third_party') return 'Picked up';
    if (paysLater(order)) return 'Done';        // it is collected when it is paid for, at the till
    return 'Collected';
}

export const nextAction = (stage) => (stage === 'new' ? 'start' : stage === 'preparing' ? 'ready' : 'bump');

// ── Time on the ticket ──────────────────────────────────────────────────────

const ms = (v) => { const t = Date.parse(v); return Number.isFinite(t) ? t : 0; };

/** When a scheduled order should reach the kitchen (ms), or 0 if not scheduled. */
export function dueAt(order, leadMins = 20) {
    if (!order?.is_scheduled || !order.scheduled_for) return 0;
    const t = ms(order.scheduled_for);
    return t ? t - leadMins * 60000 : 0;
}

/** A pre-order that is not due in the kitchen yet - kept off the columns until it is. */
export function isScheduledLater(order, now = Date.now(), leadMins = 20) {
    const due = dueAt(order, leadMins);
    return !!due && due > now && kitchenStage(order) === 'new';
}

/**
 * When this ticket's clock started (ms): the later of when it was placed, when
 * it became due (pre-orders) and when its current course was fired. A pre-order
 * for 7pm placed at noon is not "7 hours late" at 7pm.
 */
export function ticketStart(order, leadMins = 20) {
    return Math.max(ms(saleTime(order)), dueAt(order, leadMins), ms(kitchenCycle(order)));
}

// ── What is on the ticket ───────────────────────────────────────────────────

const REMOVE_RE = /\b(no|without|remove|removed|hold|minus|not)\b/i;
const ADD_RE = /\b(extras?|add|adds|added|plus|double|triple)\b/i;
const pretty = (s) => String(s || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * An item's options as the kitchen should read them, each with a tone so
 * removals ("No onions") stand out from additions ("Extra cheese").
 *
 * Handles every shape the ordering screens write: single picks (string), multi
 * picks (array, with per-option counts in itemQuantities), meal sub-choices
 * ("<group>_meal_<sub>") and the older nested meal_customizations object.
 *
 * @returns {Array<{ label: string, text: string, tone: 'remove'|'add'|'normal' }>}
 */
export function itemModifiers(item) {
    const out = [];
    const qtys = item?.itemQuantities && typeof item.itemQuantities === 'object' ? item.itemQuantities : {};
    const push = (label, text) => {
        text = pretty(text);
        if (!text || text === 'null' || text === 'undefined') return;
        const both = `${label} ${text}`;
        const tone = REMOVE_RE.test(both) ? 'remove' : ADD_RE.test(both) ? 'add' : 'normal';
        // Menu option names often end in a colon ("Options:"); the card adds its own.
        out.push({ label: pretty(label).replace(/\s*:+$/, ''), text, tone });
    };
    const walk = (key, val) => {
        if (val == null || val === '' || val === false) return;
        const meal = /^(.*)_meal_(.+)$/.exec(key);
        const label = meal ? meal[2] : key;
        if (Array.isArray(val)) {
            const parts = val.filter(v => v != null && v !== '').map(v => {
                const n = Number(qtys[`${key}_${v}`]);
                return Number.isInteger(n) && n > 1 ? `${n}× ${v}` : String(v);
            });
            if (parts.length) push(label, parts.join(', '));
        } else if (typeof val === 'object') {
            if (val.selection != null) push(label, val.selection);
            else for (const [k2, v2] of Object.entries(val)) walk(k2, v2);
        } else if (val === true) {
            push('', label);
        } else {
            push(label, val);
        }
    };
    if (item?.customizations && typeof item.customizations === 'object') {
        for (const [key, val] of Object.entries(item.customizations)) walk(key, val);
    }
    return out;
}

/** Free-text instructions on one line (the till writes specialInstructions). */
export function itemNote(item) {
    const n = item?.specialInstructions ?? item?.special_instructions ?? item?.notes;
    return typeof n === 'string' && n.trim() ? n.trim() : '';
}

/** Does this text mention an allergy? Those notes are shown as a warning, not a footnote. */
export function mentionsAllergy(text) {
    return /allerg|anaphyla|coeliac|celiac|intoleran|epi-?pen|(gluten|nut|dairy|lactose|egg|sesame)[- ]free|\bno nuts?\b/i.test(String(text || ''));
}

/**
 * Is this line waiting for its course to be fired? With one course there is
 * nothing to wait for, unless the waiter said so: fired is then false, not absent.
 */
export function isHeldItem(order, item) {
    const coursed = new Set((order?.items || []).map(courseOf)).size > 1;
    return item?.fired !== true && (coursed || item?.fired === false);
}

/**
 * "All day": how many of each item the kitchen still has to make, across the
 * tickets given (pass New + Preparing). Held lines are left out - they are not
 * cooking yet - and so are courses already sent. Items with different options are counted together by name, as
 * a cook reads it ("8 × Chicken Burger").
 */
export function allDaySummary(orders = []) {
    const totals = new Map();
    for (const o of orders) {
        for (const it of o?.items || []) {
            if (isHeldItem(o, it) || (it.__served ?? isServedLine(o, it))) continue;
            const name = String(it?.name || 'Item').trim();
            const qty = Number(it?.quantity) || 1;
            totals.set(name, (totals.get(name) || 0) + qty);
        }
    }
    return [...totals.entries()].map(([name, qty]) => ({ name, qty }))
        .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
}

/** A fingerprint of what is to be cooked, to spot an order edited while on the board. */
export function itemsSignature(order) {
    // Less anything refunded at the till, so the ticket says it has changed.
    return JSON.stringify(itemsLeft(order).map(i => [i?.name, i?.quantity, i?.customizations || null, itemNote(i), i?.fired === true]));
}
