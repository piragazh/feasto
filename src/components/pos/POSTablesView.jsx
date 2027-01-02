import React, { useState, useRef } from 'react';
import useTableDrag from './useTableDrag';
import { base44 } from '@/api/base44Client';
import { useQuery } from '@tanstack/react-query';
import { Button } from "@/components/ui/button";
import { Users, Settings, Grid3x3, LayoutGrid, ArrowLeft, UtensilsCrossed, ArrowRightLeft, Ban, Edit2, CreditCard, Move, Check, Plus, Combine } from 'lucide-react';
import { optionsText } from '@/lib/item-options-text';
import { usePosV2 } from '@/lib/PosDesignContext';
import { tableTint } from '@/lib/posTileColors';
import { PosScreenHeader, PosSegmented, PosButton, PosBadge } from './POSUIKit';
import { toast } from 'sonner';
import TableActionsDialog from './TableActionsDialog';
import { getStaffSessionToken } from '@/lib/posStaffSession';
import { COURSES, COURSE_LABELS, courseOf, seatOf, groupByCourse, minutesSinceFired } from '@/lib/pos-course-logic';
import OrderEditDialog from './OrderEditDialog';
import VoidOrderDialog from './VoidOrderDialog';
import POSPayment from './POSPayment';
import { useMoney } from '@/lib/MoneyContext';
import { OPEN_TABLE_STATUSES, isOpenTableOrder, isUnpaid, tableAmountDue, joinedTables, joinedName, joinedBill, minutesSeated, seatedTone, formatSeated, floorSummary, wantsBill } from '@/lib/pos-table-logic';
import { isHeldItem, waitingToBeServed } from '@/lib/kds-board';
import WantsBill from './WantsBill';
import { billWithService, partyChargeRate, percentText, tableChargeRate } from '@/lib/service-charge';
import { getRegion } from '@/lib/region';
import { printForKitchen } from '@/lib/waiterSend';
import SeatTableDialog from './SeatTableDialog';
import { usePosStaff } from '@/lib/PosStaffContext';
import usePermissionGate from '@/lib/usePermissionGate';
import { PERMISSIONS } from '@/lib/posPermissions';
import { updateRecord } from '@/lib/restaurantData';
import { cacheOpenTableOrders, changePendingTableOrder, getCachedOpenTableOrders } from './POSOfflineDB';
import { useOfflineSyncState } from './POSOfflineSyncBanner';
import { isConnectionProblem } from '@/lib/tillOffline';
import { staffErrorMessage } from '@/lib/function-errors';
import { settleTableBill } from '@/lib/settleTable';
import { loadTables, refreshTillTables, saveTable, useTableBills } from '@/lib/tillTables';

const TABLE_W = 90;
const TABLE_H = 90;
const NO_ORDERS = [];

/** On a table's tile: which tables it is joined to. The bill shown is for all of them. */
function JoinedLine({ others, v2, short = false }) {
    const names = others.map(tb => tb.table_number).join(', ');
    return (
        <p className={`flex items-center justify-center gap-1 px-1 text-center leading-tight ${v2 ? 'pos-tile-ink text-xs font-bold' : 'text-accent-300 text-[11px] font-semibold'}`}>
            {!short && <Combine className="h-3 w-3 flex-shrink-0" aria-hidden="true" />}<span className="truncate">{short ? '+' : 'with'} {names}</span>
        </p>
    );
}

/** On a table's tile: a service charge is added here. */
const ServiceMark = ({ percent, v2 }) => <p className={`${v2 ? 'text-pos-muted' : 'text-accent-400'} text-[11px] font-bold leading-tight`}>+{percentText(percent)} service</p>;

export default function POSTablesView({ restaurantId, posTheme = 'dark', restaurant = null, onStartOrder = null }) {
    const { money, country } = useMoney();
    const { wholeMoney } = getRegion(country);
    // This view was hardcoded dark (text-white / bg-gray-800), so the whole
    // Tables tab stayed dark when the operator switched the POS to light mode.
    const isDark = posTheme === 'dark';
    // New POS design (per-till switch): same keys, POS tokens.
    const v2 = usePosV2();
    const tV2 = {
        text: 'text-pos-text', textSub: 'text-pos-muted', textMuted: 'text-pos-muted',
        panel: 'bg-pos-surface border-pos-line',
        toggle: 'bg-pos-ground text-pos-text hover:bg-pos-line',
        tableIdle: 'bg-pos-surface border-pos-line',
        iconBtn: 'text-pos-muted hover:text-pos-text',
        grid: 'rgb(var(--pos-line))',
        backBtn: 'bg-pos-surface text-pos-text border-pos-line hover:bg-pos-ground',
        tileAction: 'bg-pos-surface border border-pos-line text-pos-muted hover:text-pos-text shadow-md',
    };
    const tClassic = {
        text:     isDark ? 'text-white'        : 'text-gray-900',
        textSub:  isDark ? 'text-gray-400'     : 'text-gray-500',
        textMuted:isDark ? 'text-gray-500'     : 'text-gray-400',
        panel:    isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200',
        toggle:   isDark ? 'bg-gray-700 text-gray-300 hover:bg-gray-600' : 'bg-gray-100 text-gray-600 hover:bg-gray-200',
        tableIdle:isDark ? 'bg-gray-700 border-gray-600' : 'bg-gray-100 border-gray-300',
        iconBtn:  isDark ? 'text-gray-400 hover:text-white' : 'text-gray-400 hover:text-gray-900',
        grid:     isDark ? '#374151' : '#d1d5db',
        // Outline buttons are white by default, so white text needs its own background.
        backBtn:  isDark ? 'bg-gray-700 hover:bg-gray-600 text-white hover:text-white border-gray-600' : 'text-gray-700 border-gray-300',
        voidBtn:  isDark ? 'bg-transparent hover:bg-red-500/10 text-red-400 hover:text-red-300 border-red-500/40' : 'text-red-600 hover:text-red-700 border-red-500/40 hover:bg-red-500/10',
        tileAction: isDark
            ? 'bg-gray-900/90 border border-white/20 text-gray-300 hover:text-white hover:bg-gray-800 shadow-lg'
            : 'bg-white border border-gray-300 text-gray-500 hover:text-gray-900 shadow-lg',
    };
    const t = v2 ? tV2 : tClassic;

    const [showPayment, setShowPayment] = useState(false);
    const [viewingTable, setViewingTable] = useState(null);
    const [tableActionsOpen, setTableActionsOpen] = useState(false);
    const [selectedTableForActions, setSelectedTableForActions] = useState(null);
    const [viewMode, setViewMode] = useState('floorplan'); // 'floorplan' | 'grid'
    // Arrange the floor right here on the till: tap "Edit layout", drag the
    // tables, tap Done. Positions save as each table is dropped.
    const [editLayout, setEditLayout] = useState(false);
    const [seatingTable, setSeatingTable] = useState(null);
    // Table timers tick once a minute.
    const [now, setNow] = useState(() => new Date());
    React.useEffect(() => { const id = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(id); }, []);
    /** Tap a table: open its bill if it has one, otherwise seat / start an order. */
    const openTable = (table, hasOrders) => {
        if (hasOrders) { setViewingTable(table); setShowPayment(false); return; }
        setSeatingTable(table);
    };
    const floorRef = useRef(null);

    const { data: tables = [], refetch: refetchTables } = useQuery({
        queryKey: ['pos-tables', restaurantId],
        networkMode: 'always',   // offline: the copy on this till (see POSOrderEntry)
        queryFn: () => loadTables(restaurantId),
        enabled: !!restaurantId,
        refetchInterval: 10000,   // seated, cleaned and "wants the bill" from the waiters' phones (BillCalls brings most at once)
    });

    const { data: openOrders = NO_ORDERS, refetch: refetchTableOrders } = useQuery({
        queryKey: ['pos-table-orders', restaurantId],
        networkMode: 'always',
        // READY orders are included: the kitchen bumping a table's food to
        // ready used to drop it off the table, so the table looked empty, got
        // cleared, and the bill could never be paid. An order stays on its
        // table until it is paid (see pos-table-logic.js).
        queryFn: async () => {
            try {
                const rows = (await base44.entities.Order.filter({
                    restaurant_id: restaurantId,
                    order_type: 'dine_in',
                    status: { $in: OPEN_TABLE_STATUSES },
                }) || []).filter(isOpenTableOrder);
                cacheOpenTableOrders(restaurantId, rows).catch(() => {});
                return rows;
            } catch (e) {
                if (!isConnectionProblem(e)) throw e;
                return getCachedOpenTableOrders(restaurantId);
            }
        },
        enabled: !!restaurantId,
        refetchInterval: 3000,
        staleTime: 0,
    });
    // With what this till holds until it syncs: orders taken and bills paid offline.
    const refetchAll = () => Promise.all([refetchTableOrders(), refetchTables()]);
    const tableOrders = useTableBills(restaurantId, openOrders, refetchAll);
    const { isOnline } = useOfflineSyncState();
    /** An order the server already has can only be changed there. One still on this till can be changed here. */
    const ifReachable = (order, run) => {
        if (isOnline || order.kept_on_till) { run(); return; }
        toast.error('No internet. This order was already sent, so it can be changed when the connection is back. You can still add items and take payment.', { duration: 9000 });
    };

    const { bind: dragBind, positionOf, draggingId, dragStyle } = useTableDrag({
        containerRef: floorRef,
        enabled: editLayout,
        onDrop: async (id, position) => {
            try {
                await updateRecord('RestaurantTable', id, { position });
                await refetchTables();
            } catch (e) {
                toast.error('Could not save the table position: ' + staffErrorMessage(e, 'try again'));
            }
        },
    });

    const [movingOrder, setMovingOrder] = useState(null);   // order being moved to another table
    // Edit, move, void and take payment from a table check the signed-in
    // staff member's role (manager override when it lacks the permission) -
    // the same as the order queue. They were unguarded here, so a void from
    // the table screen by a role without order.void hit the server's refusal
    // with no way to ask a manager.
    const { activeStaffMember, restaurant: staffRestaurant, terminal } = usePosStaff();
    const { guard, overrideDialog } = usePermissionGate({ restaurant: restaurant || staffRestaurant, activeStaffMember });
    const [editingOrder, setEditingOrder] = useState(null);  // order being edited on the table
    const [voidingOrder, setVoidingOrder] = useState(null);  // order being voided from the table
    const [moving, setMoving] = useState(false);

    /**
     * Move an order to a different table.
     *
     * Sending a cart to the wrong table was previously unrecoverable from this
     * screen: tapping the table went straight to payment, so there was no way to
     * see what was on it, correct the table, or take anything off. Staff had to
     * either serve the wrong table or void and re-key the whole order.
     *
     * Frees the source table only if no other orders remain on it, and claims
     * the destination only if it is not already holding a different order.
     */
    const [firing, setFiring] = useState(null);

    /** Set a line's course or seat. Prices are untouchable on this path. */
    const assignLine = async (order, index, patch) => {
        try {
            const res = await base44.functions.invoke('posCourseUpdate', {
                action: 'assign', order_id: order.id, assignments: [{ index, ...patch }],
                staff_session: getStaffSessionToken(restaurantId),
            });
            const data = res?.data ?? res;
            if (data?.error) throw new Error(data.error);
            await refetchTableOrders();
        } catch (e) {
            toast.error(staffErrorMessage(e, 'Not changed: no connection. Try again when it is back.'));
        }
    };

    /** Send a course to the kitchen. */
    const fireCourseNow = async (order, course) => {
        setFiring(order.id + course);
        try {
            const res = await base44.functions.invoke('posCourseUpdate', {
                action: 'fire', order_id: order.id, course,
                staff_session: getStaffSessionToken(restaurantId),
            });
            const data = res?.data ?? res;
            if (data?.error) throw new Error(data.error);
            await refetchTableOrders();
            toast.success(`${COURSE_LABELS[course]} sent to the kitchen`);
            // A kitchen with a printer and no screen was never told.
            printForKitchen({ ...order, items: (order.items || []).filter(i => courseOf(i) === course && i.fired !== true) }, restaurant, null, { starting: true })
                .then((problem) => { if (problem) toast.error(`The kitchen ticket did not print: ${problem}. Tell the kitchen.`, { duration: 10000 }); });
        } catch (e) {
            // Deliberately explicit: a waiter must never be left assuming a
            // course went when it didn't.
            toast.error(`${COURSE_LABELS[course]} was NOT sent: ${staffErrorMessage(e, 'no connection. Tell the kitchen.')}`);
        } finally {
            setFiring(null);
        }
    };

    const moveOrderToTable = async (order, destTable) => {
        setMoving(true);
        try {
            const to = { table_id: destTable.id, table_number: destTable.table_number };
            if (order.kept_on_till) {
                await changePendingTableOrder(order.offline_id, to);
                await refreshTillTables();
            } else {
                await updateRecord('Order', order.id, to);
            }

            const remainingOnSource = getTableOrders(order.table_id).filter(o => o.id !== order.id);
            if (remainingOnSource.length === 0) {
                await saveTable(restaurantId, order.table_id, {
                    status: 'available',
                    current_order_id: null,
                });
            } else if (movingOrder?.table_id && order.table_id) {
                // Source still has orders - keep it occupied but drop a stale pointer.
                const src = tables.find(t => t.id === order.table_id);
                if (src?.current_order_id === order.id) {
                    await saveTable(restaurantId, order.table_id, {
                        current_order_id: remainingOnSource[0].id,
                    });
                }
            }

            const destPatch = { status: 'occupied' };
            if (!destTable.current_order_id) destPatch.current_order_id = order.id;
            await saveTable(restaurantId, destTable.id, destPatch);

            toast.success(`Moved to ${destTable.table_number}`);
            setMovingOrder(null);
            setViewingTable(null);
            await refetchTableOrders();
            await refetchTables();
        } catch (e) {
            toast.error('Could not move the order: ' + staffErrorMessage(e, 'no connection.'));
        } finally {
            setMoving(false);
        }
    };

    const getTableOrders = (tableId) => tableOrders.filter(o => o.table_id === tableId);
    // What a bill still OWES is tableAmountDue: an order already paid at the counter
    // stays on the table until served, but is never charged a second time.
    const hasReadyFood = (tableId) => getTableOrders(tableId).some(waitingToBeServed);
    const billAsked = (table) => wantsBill(tables, tables.find(tb => tb.id === table.id) || table, partyOrders(table));
    // Tables joined together are one party with one bill, whichever is tapped.
    const partyTables = (table) => joinedTables(tables, tables.find(tb => tb.id === table.id) || table);
    const partyOrders = (table) => joinedBill(tables, tables.find(tb => tb.id === table.id) || table, tableOrders);
    const joinedTo = (table) => partyTables(table).slice(1);
    // What the guests will pay: the food, and the table's service charge.
    const billOf = (table) => billWithService(tableAmountDue(partyOrders(table)), partyTables(table), restaurant, wholeMoney);

    // New design: a table takes its status colour the way a menu tile takes its
    // category's (pos-tint-*). Free green, in use orange, booked blue, to clean amber.
    const statusColor = (status) => v2 ? tableTint(status, status === 'occupied') : ({
        available: t.tableIdle,
        occupied: 'bg-accent-500/20 border-accent-500',
        reserved: 'bg-blue-500/20 border-blue-500',
        needs_cleaning: 'bg-yellow-500/20 border-yellow-500',
    }[status] || t.tableIdle);

    const statusBadgeColor = (status) => ({
        available: 'bg-green-500',
        occupied: 'bg-accent-500',
        reserved: 'bg-blue-500',
        needs_cleaning: 'bg-yellow-500',
    }[status] || 'bg-gray-500');

    const floorPlanStatusColor = (status, hasOrders) => {
        if (v2) return tableTint(status, hasOrders);
        if (hasOrders) return 'border-accent-500 bg-accent-500/25';
        return {
            available: 'border-green-500 bg-green-500/15',
            occupied: 'border-accent-500 bg-accent-500/25',
            reserved: 'border-blue-500 bg-blue-500/25',
            needs_cleaning: 'border-yellow-400 bg-yellow-400/20',
        }[status] || (isDark ? 'border-gray-500 bg-gray-700' : 'border-gray-400 bg-gray-100');
    };

    const shapeClass = (shape) => shape === 'round' ? 'rounded-full' : shape === 'rect' ? 'rounded-xl' : 'rounded-xl';

    // Saves the payment and frees the table and any joined to it (settleTableBill), as
    // it is paid - not on "New sale": the next guests may be sitting there by then.
    // Also finishes any order on the table that was paid at the counter earlier.
    const settleBill = async (payment, party) => {
        const paidEarlier = partyOrders(viewingTable).filter(o => !isUnpaid(o));
        const result = await settleTableBill({ restaurantId, table: viewingTable, tables: party, terminal, payment, staffId: activeStaffMember?.id });
        for (const order of paidEarlier) {
            try { await updateRecord('Order', order.id, { status: 'delivered' }); }
            catch (e) { console.warn('[POS-TABLE] could not finish paid order', order.id, e?.message || e); }
        }
        return result;
    };

    const handlePaymentComplete = async () => {
        toast.success('Payment completed!');
        setShowPayment(false);
        setViewingTable(null);
        refetchTableOrders();
        refetchTables();
    };

    // ── Payment View ─────────────────────────────────────────────────────────
    if (showPayment && viewingTable) {
        // Charge only what is unpaid on the table.
        const party = partyTables(viewingTable);
        const ordersForTable = partyOrders(viewingTable).filter(isUnpaid);
        const total = tableAmountDue(ordersForTable);
        const allItems = ordersForTable.flatMap(o => o.items || []);
        return (
            <div className="flex flex-col h-full min-h-0">
                {/* New design: the payment screen has its own title and Edit button. */}
                {!v2 && <div className="flex items-center justify-between mb-4">
                    <h2 className={`${t.text} font-bold text-2xl`}>{joinedName(party)} – Payment</h2>
                    <Button onClick={() => { setShowPayment(false); setViewingTable(null); }} variant="outline" className={t.backBtn}>Back</Button>
                </div>}
                {/* skipOrderCreation is ESSENTIAL here.
                    The orders already exist - they were created when the cart was
                    sent to the table. Without this flag POSPayment created a
                    SECOND order for the same items, while handlePaymentComplete
                    separately marked the originals delivered: every table payment
                    produced a duplicate and double-counted the revenue.
                    existingOrderIds lets the receipt and cash-drawer path
                    reference the real orders. */}
                <POSPayment
                    ticketTitle={joinedName(party)}
                    cart={allItems}
                    cartTotal={total}
                    serviceRate={partyChargeRate(party, restaurant)}
                    skipOrderCreation
                    existingOrderIds={ordersForTable.map(o => o.id)}
                    onSettleBill={(payment) => settleBill(payment, party)}
                    onPaymentComplete={handlePaymentComplete}
                    onBackToCart={() => { setShowPayment(false); setViewingTable(null); }}
                    restaurantId={restaurantId}
                    restaurant={restaurant}
                    orderType="dine_in"
                    posTheme={posTheme}
                />
            </div>
        );
    }

    // ── Table Detail ─────────────────────────────────────────────────────────
    // Shows exactly what is on the table before any money is taken, so a wrong
    // table can be spotted and corrected rather than served or voided.
    if (viewingTable && !showPayment) {
        const party = partyTables(viewingTable);
        const ordersForTable = partyOrders(viewingTable);
        const { total, service, percent } = billOf(viewingTable);
        const seats = party.reduce((n, tb) => n + (Number(tb.capacity) || 0), 0);
        const otherTables = tables.filter(tb => tb.id !== viewingTable.id && tb.is_active !== false);

        return (
            <div className="flex flex-col h-full min-h-0 gap-3">
                {v2 ? (
                    <PosScreenHeader
                        icon={UtensilsCrossed}
                        title={joinedName(party)}
                        subtitle={`${ordersForTable.length} order${ordersForTable.length !== 1 ? 's' : ''} · ${seats} seats${party.length > 1 ? ' · one bill' : ''}`}
                        actions={<PosButton variant="secondary" size="lg" icon={ArrowLeft} onClick={() => setViewingTable(null)}>All tables</PosButton>}
                    />
                ) : (
                <div className="flex items-center justify-between flex-shrink-0">
                    <div>
                        <h2 className={`${t.text} font-bold text-2xl`}>{joinedName(party)}</h2>
                        <p className={`${t.textSub} text-xs`}>
                            {ordersForTable.length} order{ordersForTable.length !== 1 ? 's' : ''} · {seats} seats{party.length > 1 ? ' · one bill' : ''}
                        </p>
                    </div>
                    <Button onClick={() => setViewingTable(null)} variant="outline" className={`${t.backBtn} h-11 px-4`}>Back</Button>
                </div>
                )}

                <div className={`flex-1 min-h-0 overflow-y-auto ${t.panel} border rounded-2xl p-3 space-y-3`}>
                    {ordersForTable.map(order => (
                        <div key={order.id} className={v2 ? 'border border-pos-line bg-pos-raised rounded-2xl p-4' : `border ${isDark ? 'border-white/10' : 'border-gray-200'} rounded-xl p-3`}>
                            <div className="flex items-center justify-between mb-2">
                                <span className={`${t.text} ${v2 ? 'font-extrabold text-base' : 'font-semibold text-sm'} flex items-center gap-2`}>
                                    {order.order_number ? `#${order.order_number}` : order.kept_on_till ? 'New order' : `#${order.id.slice(-6)}`}
                                    {party.length > 1 && <PosBadge>{order.table_number || party.find(tb => tb.id === order.table_id)?.table_number}</PosBadge>}
                                    {order.kept_on_till && <PosBadge tone="warning">Waiting to sync</PosBadge>}
                                    {waitingToBeServed(order) && <PosBadge tone="success">Ready to serve</PosBadge>}
                                    {!isUnpaid(order) && <PosBadge tone="info">Paid</PosBadge>}
                                </span>
                                <span className={`${t.text} font-bold tabular-nums`}>{money(Number(order.total || 0))}</span>
                            </div>
                            <div className="space-y-1 mb-3">
                                {(order.items || []).map((it, i) => (
                                    <div key={i} className={`flex items-center justify-between gap-2 ${v2 ? 'text-pos-text text-sm font-semibold py-0.5' : `${t.textSub} text-xs`}`}>
                                        <span className="pr-1 flex-1 min-w-0">
                                            <span className="block truncate">
                                                {it.quantity}x {it.name}
                                                {it.fired && <span className="ml-1 text-green-500">✓</span>}
                                            </span>
                                            {/* Two pizzas on one bill are told apart by what was chosen with them. */}
                                            {[optionsText(it.customizations), it.specialInstructions].filter(Boolean).map((line, k) => (
                                                <span key={k} className={`block ${v2 ? 'text-pos-muted text-sm font-medium' : `${t.textMuted} text-[11px]`}`}>{line}</span>
                                            ))}
                                        </span>
                                        {/* Course and seat, set per line. Changing them
                                            goes through posCourseUpdate, which can only
                                            write course/seat/fired - never a price. */}
                                        {!order.kept_on_till && <><select
                                            value={courseOf(it)}
                                            onChange={(e) => assignLine(order, i, { course: e.target.value })}
                                            aria-label={`Course for ${it.name}`}
                                            className={v2 ? 'h-11 rounded-xl px-2 text-sm font-semibold bg-pos-surface border border-pos-line text-pos-text' : `h-9 rounded-xl px-1 text-[11px] ${isDark ? 'bg-black/30 border border-white/10 text-white' : 'bg-white border border-gray-300'}`}
                                        >
                                            {COURSES.map(c => <option key={c} value={c}>{COURSE_LABELS[c]}</option>)}
                                        </select>
                                        <select
                                            value={seatOf(it) || ''}
                                            onChange={(e) => assignLine(order, i, { seat: e.target.value === '' ? 0 : Number(e.target.value) })}
                                            aria-label={`Seat for ${it.name}`}
                                            className={v2 ? 'h-11 rounded-xl px-2 text-sm font-semibold bg-pos-surface border border-pos-line text-pos-text' : `h-9 rounded-xl px-1 text-[11px] ${isDark ? 'bg-black/30 border border-white/10 text-white' : 'bg-white border border-gray-300'}`}
                                        >
                                            <option value="">Table</option>
                                            {Array.from({ length: Math.max(Number(viewingTable.capacity) || 0, 8) }, (_, n) => n + 1)
                                                .map(n => <option key={n} value={n}>Seat {n}</option>)}
                                        </select></>}
                                        <span className="tabular-nums flex-shrink-0 min-w-14 whitespace-nowrap text-right">{money((Number(it.price || 0) * (it.quantity || 1)))}</span>
                                    </div>
                                ))}

                                {/* Firing. A held course is shown as HELD, never merely
                                    absent - a waiter who thinks mains were sent must be
                                    able to see that they weren't. */}
                                {/* Courses are fired on the kitchen screen, which gets this order when it syncs. */}
                                {!order.kept_on_till && <div className="flex flex-wrap gap-1.5 pt-2">
                                    {groupByCourse(order.items || []).map(g => {
                                        // An order that is not in courses went to the kitchen whole. It said "Fire
                                        // Mains" all evening, and pressing that had the food made again.
                                        const waits = g.items.some(i => isHeldItem(order, i));
                                        return (
                                            <button
                                                key={g.course}
                                                disabled={!waits || firing === order.id + g.course}
                                                onClick={() => fireCourseNow(order, g.course)}
                                                className={v2
                                                    ? `h-12 px-4 rounded-xl text-sm font-bold ${waits ? 'bg-amber-500 text-amber-950 hover:bg-amber-400' : 'pos-tone-success'}`
                                                    : `h-11 px-3 rounded-xl text-xs font-bold ${
                                                    waits
                                                        ? 'bg-amber-500 text-black hover:bg-amber-400'
                                                        : 'bg-green-600/20 text-green-400 border border-green-600/30'
                                                }`}
                                            >
                                                {waits ? `Fire ${g.label}${g.partial ? ' (rest)' : ''}`
                                                    : !g.fired ? 'Sent to the kitchen'
                                                    : `${g.label} sent${minutesSinceFired(g) !== null ? ` · ${minutesSinceFired(g)}m` : ''}`}
                                            </button>
                                        );
                                    })}
                                </div>}
                            </div>
                            {/* Correct a table order in place: change what was rung
                                in, move it to the right table, or void it entirely.
                                Both dialogs route through the hardened backend -
                                posUpdateOrder re-prices from the live menu, and
                                posVoidOrder requires a reason code and refuses a
                                double void. */}
                            {v2 ? (
                                <div className="grid grid-cols-3 gap-2">
                                    <PosButton variant="secondary" size="lg" icon={Edit2} onClick={() => ifReachable(order, () => guard(PERMISSIONS.ORDER_EDIT, () => setEditingOrder(order), { label: 'edit an order', orderId: order.id, amount: order.total }))}>Edit items</PosButton>
                                    <PosButton variant="secondary" size="lg" icon={ArrowRightLeft} onClick={() => ifReachable(order, () => guard(PERMISSIONS.TABLE_MOVE, () => setMovingOrder(order), { label: 'move an order to another table', orderId: order.id }))}>Move table</PosButton>
                                    <PosButton variant="secondary" size="lg" icon={Ban} onClick={() => ifReachable(order, () => guard(PERMISSIONS.ORDER_VOID, (ovr) => setVoidingOrder({ ...order, __override: ovr }), { label: 'void an order', orderId: order.id, amount: order.total }))} className="pos-tone-text-danger hover:!bg-red-600/10">Void</PosButton>
                                </div>
                            ) : (
                            <div className="grid grid-cols-3 gap-2">
                                <Button
                                    onClick={() => ifReachable(order, () => guard(PERMISSIONS.ORDER_EDIT, () => setEditingOrder(order), { label: 'edit an order', orderId: order.id, amount: order.total }))}
                                    variant="outline"
                                    className={`h-11 text-xs ${t.backBtn}`}
                                >
                                    Edit items
                                </Button>
                                <Button
                                    onClick={() => ifReachable(order, () => guard(PERMISSIONS.TABLE_MOVE, () => setMovingOrder(order), { label: 'move an order to another table', orderId: order.id }))}
                                    variant="outline"
                                    className={`h-11 text-xs ${t.backBtn}`}
                                >
                                    Move table
                                </Button>
                                <Button
                                    onClick={() => ifReachable(order, () => guard(PERMISSIONS.ORDER_VOID, (ovr) => setVoidingOrder({ ...order, __override: ovr }), { label: 'void an order', orderId: order.id, amount: order.total }))}
                                    variant="outline"
                                    className={`h-11 text-xs ${t.voidBtn}`}
                                >
                                    Void
                                </Button>
                            </div>
                            )}
                        </div>
                    ))}
                </div>

                <div className={`flex items-center justify-between gap-3 flex-shrink-0 ${t.panel} border rounded-2xl p-3`}>
                    <div>
                        <p className={`${t.textSub} text-xs ${v2 ? 'font-extrabold uppercase tracking-wider' : 'font-semibold uppercase tracking-wide'}`}>Amount due</p>
                        <p className={`${t.text} ${v2 ? 'text-4xl font-extrabold tracking-tight' : 'text-3xl font-bold'} tabular-nums leading-none mt-1`}>{money(total)}</p>
                        {service > 0 && <p className={`${t.textSub} mt-1.5 text-sm font-semibold`}>With {money(service)} service charge ({percentText(percent)})</p>}
                    </div>
                    <div className="flex items-center gap-3">
                    {/* More for the same table: a new order on the same bill, with its
                        options and its kitchen ticket. Works with no connection too. */}
                    {onStartOrder && (v2
                        ? <PosButton variant="secondary" size="hero" icon={Plus} onClick={() => onStartOrder(viewingTable)}>Add items</PosButton>
                        : <Button onClick={() => onStartOrder(viewingTable)} variant="outline" className={`h-14 px-6 text-base font-bold rounded-xl ${t.backBtn}`}>Add items</Button>
                    )}
                    {/* Everything on the table already paid (e.g. paid at the
                        counter): nothing to charge, just close the table. */}
                    {ordersForTable.length > 0 && total <= 0 ? (
                        v2 ? (
                            <PosButton variant="primary" size="hero" onClick={handlePaymentComplete}>Close table</PosButton>
                        ) : (
                            <Button onClick={handlePaymentComplete} className="h-14 px-8 text-base font-bold bg-accent-500 hover:bg-accent-600 text-white rounded-xl">Close Table</Button>
                        )
                    ) : v2 ? (
                        <PosButton variant="primary" size="hero" icon={CreditCard} onClick={() => guard(PERMISSIONS.PAYMENT_TAKE, () => setShowPayment(true), { label: 'take payment' })} disabled={ordersForTable.length === 0}>
                            Take payment
                        </PosButton>
                    ) : (
                    <Button
                        onClick={() => guard(PERMISSIONS.PAYMENT_TAKE, () => setShowPayment(true), { label: 'take payment' })}
                        disabled={ordersForTable.length === 0}
                        className="h-14 px-8 text-base font-bold bg-accent-500 hover:bg-accent-600 text-white rounded-xl"
                    >
                        Take Payment
                    </Button>
                    )}
                    </div>
                </div>

                {editingOrder && (
                    <OrderEditDialog
                        order={editingOrder}
                        open={!!editingOrder}
                        onClose={() => setEditingOrder(null)}
                        onUpdate={async () => { await refreshTillTables(); await refetchAll(); }}
                        restaurantId={restaurantId}
                        restaurant={restaurant}
                    />
                )}

                {voidingOrder && (
                    <VoidOrderDialog
                        order={voidingOrder}
                        restaurant={restaurant}
                        open={!!voidingOrder}
                        onClose={() => setVoidingOrder(null)}
                        overrideToken={voidingOrder?.__override}
                        onUpdate={async () => {
                            setVoidingOrder(null);
                            await refreshTillTables();
                            await refetchTableOrders();
                            await refetchTables();
                            // If that was the last order, the table is free again.
                            const left = partyOrders(viewingTable).filter(o => o.id !== voidingOrder.id);
                            if (left.length === 0) {
                                try {
                                    await saveTable(restaurantId, voidingOrder.table_id || viewingTable.id, {
                                        status: 'available',
                                        current_order_id: null,
                                    });
                                    await refetchTables();
                                } catch { /* non-blocking - can be reset from the floor plan */ }
                                setViewingTable(null);
                            }
                        }}
                        isDark={isDark}
                    />
                )}

                {overrideDialog}

                {/* Destination picker for a mis-keyed table */}
                {movingOrder && (
                    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4" onClick={() => setMovingOrder(null)}>
                        <div className={`${t.panel} border rounded-2xl w-full max-w-md p-5 max-h-[80dvh] overflow-y-auto`} onClick={e => e.stopPropagation()}>
                            <h3 className={`${t.text} font-bold text-lg mb-1`}>Move to which table?</h3>
                            <p className={`${t.textSub} text-xs mb-4`}>
                                Moving {movingOrder.items?.length || 0} item{(movingOrder.items?.length || 0) !== 1 ? 's' : ''} from {viewingTable.table_number}
                            </p>
                            <div className="grid grid-cols-3 gap-2">
                                {otherTables.map(tb => (
                                    <button
                                        key={tb.id}
                                        disabled={moving}
                                        onClick={() => moveOrderToTable(movingOrder, tb)}
                                        className={`h-16 rounded-xl border-2 font-bold text-sm ${statusColor(tb.status)} disabled:opacity-50`}
                                    >
                                        {tb.table_number}
                                        <span className="block text-[11px] font-normal opacity-70 capitalize">
                                            {tb.status?.replace('_', ' ')}
                                        </span>
                                    </button>
                                ))}
                            </div>
                            <Button onClick={() => setMovingOrder(null)} variant="outline" className={`w-full mt-4 h-11 ${t.backBtn}`}>
                                Cancel
                            </Button>
                        </div>
                    </div>
                )}
            </div>
        );
    }

    /** Covers and how long they have been sat - the host's two key numbers. */
    const SeatedLine = ({ table }) => {
        const mins = minutesSeated(table, now);
        if (mins == null) return <p className={`${t.textMuted} text-[11px]`}>{table.capacity} seats</p>;
        const tone = seatedTone(mins);
        return (
            <p className={`text-[11px] font-bold flex items-center gap-1 ${v2 ? `pos-tone-text-${tone}` : tone === 'danger' ? 'text-red-400' : tone === 'warning' ? 'text-amber-400' : t.textSub}`}
                title={table.guest_name || undefined}>
                <Users className="h-3 w-3" aria-hidden="true" />{table.party_size || '?'}/{table.capacity} · {formatSeated(mins)}
            </p>
        );
    };
    const summary = floorSummary(tables, tableOrders);
    const summaryText = `${summary.free} free · ${summary.occupied} seated · ${summary.covers} covers${summary.cleaning ? ` · ${summary.cleaning} to clean` : ''}`;

    const hasPositions = tables.some(t => t.position);

    // ── Tables View ──────────────────────────────────────────────────────────
    return (
        <div className="flex flex-col h-full w-full gap-4">
            {/* Toolbar */}
            {v2 ? (
                <PosScreenHeader
                    icon={LayoutGrid}
                    title="Tables"
                    subtitle={summaryText}
                    actions={(
                        <>
                            <div className="hidden lg:flex items-center gap-1.5">
                                <PosBadge tone="success">Available</PosBadge>
                                <PosBadge tone="accent">Occupied</PosBadge>
                                <PosBadge tone="info">Reserved</PosBadge>
                                <PosBadge tone="warning">Needs cleaning</PosBadge>
                            </div>
                            {viewMode === 'floorplan' && (
                                <PosButton variant={editLayout ? 'primary' : 'secondary'} size="lg" icon={editLayout ? Check : Move} onClick={() => setEditLayout(v => !v)}>
                                    {editLayout ? 'Done' : 'Edit layout'}
                                </PosButton>
                            )}
                            <PosSegmented
                                ariaLabel="Table view"
                                value={viewMode}
                                onChange={(v) => { setViewMode(v); setEditLayout(false); }}
                                options={[
                                    { value: 'floorplan', label: 'Floor plan', icon: LayoutGrid },
                                    { value: 'grid', label: 'Grid', icon: Grid3x3 },
                                ]}
                            />
                        </>
                    )}
                />
            ) : (<>
            <div className="flex items-center justify-between">
                <div>
                    <h2 className={`${t.text} font-bold text-xl`}>Tables</h2>
                    <p className={`${t.textSub} text-xs`}>{summaryText}</p>
                </div>
                <div className="flex gap-2">
                    {viewMode === 'floorplan' && (
                        <Button size="sm" onClick={() => setEditLayout(v => !v)}
                            className={`h-11 px-3 ${editLayout ? 'bg-accent-500 hover:bg-accent-600 text-white' : t.toggle}`}>
                            {editLayout ? <><Check className="h-4 w-4 mr-1.5" /> Done</> : <><Move className="h-4 w-4 mr-1.5" /> Edit layout</>}
                        </Button>
                    )}
                    <Button
                        size="sm"
                        onClick={() => setViewMode('floorplan')}
                        className={`h-11 px-3 ${viewMode === 'floorplan' ? 'bg-accent-500 hover:bg-accent-600 text-white' : t.toggle}`}
                    >
                        <LayoutGrid className="h-4 w-4 mr-1.5" /> Floor Plan
                    </Button>
                    <Button
                        size="sm"
                        onClick={() => { setViewMode('grid'); setEditLayout(false); }}
                        className={`h-11 px-3 ${viewMode === 'grid' ? 'bg-accent-500 hover:bg-accent-600 text-white' : t.toggle}`}
                    >
                        <Grid3x3 className="h-4 w-4 mr-1.5" /> Grid
                    </Button>
                </div>
            </div>

            {/* Legend */}
            <div className={`flex gap-4 text-xs ${t.textSub} flex-wrap`}>
                {[
                    { label: 'Available', color: 'bg-green-500' },
                    { label: 'Occupied', color: 'bg-accent-500' },
                    { label: 'Reserved', color: 'bg-blue-500' },
                    { label: 'Needs Cleaning', color: 'bg-yellow-400' },
                ].map(s => (
                    <span key={s.label} className="flex items-center gap-1.5">
                        <span className={`w-2.5 h-2.5 rounded-full ${s.color}`} />
                        {s.label}
                    </span>
                ))}
            </div>
            </>)}

            {/* ── Floor Plan View ── */}
            {viewMode === 'floorplan' && editLayout && (
                <div role="status" className={`${v2 ? 'pos-tone-info' : 'bg-blue-500/15 text-blue-300 border border-blue-500/30'} rounded-xl px-4 py-3 text-sm font-bold`}>
                    Drag tables to arrange your floor. Each table saves when you let go. Tap Done when finished.
                </div>
            )}
            {viewMode === 'floorplan' && (
                <div
                    ref={floorRef}
                    className={`flex-1 ${t.panel} ${v2 ? 'rounded-2xl' : 'rounded-xl'} border relative overflow-auto`}
                    style={{
                        minHeight: '500px',
                        backgroundImage: `radial-gradient(circle, ${t.grid} 1px, transparent 1px)`,
                        backgroundSize: '20px 20px',
                    }}
                >
                    {tables.length === 0 && (
                        <div className={`absolute inset-0 flex flex-col items-center justify-center ${t.textMuted} pointer-events-none text-center px-6`}>
                            <LayoutGrid className="h-16 w-16 mb-3 opacity-20" />
                            <p>No tables configured. Set them up in Restaurant Settings → POS Configuration → Table Layout.</p>
                        </div>
                    )}
                    {tables.map((table, idx) => {
                        const pos = positionOf(table, { x: (idx % 6) * 110 + 20, y: Math.floor(idx / 6) * 110 + 20 });
                        const orders = partyOrders(table);
                        const { total } = billOf(table);
                        const rate = tableChargeRate(table, restaurant);
                        const hasOrders = orders.length > 0;
                        const w = (table.shape === 'rect') ? 130 : TABLE_W;
                        // A 90px tile holds the name and three lines above the gear button. What it
                        // owes comes first, then what staff must do; who looks after it, the seats
                        // and "2 orders" give way (the waiter's name is on most since the phones).
                        const joined = joinedTo(table).length > 0;
                        const bill = billAsked(table), foodReady = hasReadyFood(table.id);
                        const seated = minutesSeated(table, now) != null;
                        const fits = new Set([
                            joined && 'joined', 'state', bill && 'bill', hasOrders && foodReady && 'ready', seated && 'seats',
                            table.assigned_server && 'server', hasOrders && !joined && 'orders', rate > 0 && 'service', !hasOrders && table.status !== 'needs_cleaning' && 'seats',
                        ].filter(Boolean).slice(0, 3));

                        return (
                            <div
                                key={table.id}
                                data-table={table.id}
                                className={`absolute flex flex-col items-center justify-center pb-3 border-2 select-none transition-all ${shapeClass(table.shape || 'square')} ${floorPlanStatusColor(table.status, hasOrders)} ${editLayout ? (draggingId === table.id ? 'shadow-2xl z-20 scale-105 ring-2 ring-accent-500' : 'ring-1 ring-accent-500/50') : 'cursor-pointer hover:scale-105'}`}
                                style={{ left: `${pos.x}px`, top: `${pos.y}px`, width: `${w}px`, height: `${TABLE_H}px`, ...(dragStyle || {}), transition: draggingId === table.id ? 'none' : undefined }}
                                {...dragBind(table, { w, h: TABLE_H })}
                                onClick={() => { if (editLayout) return; openTable(table, hasOrders); }}
                            >
                                {/* Status dot (the new design's tint already says it) */}
                                {!v2 && <div className={`absolute top-2 right-2 w-2.5 h-2.5 rounded-full ${statusBadgeColor(table.status)}`} />}

                                {/* Actions button */}
                                {/* 24px was far below the touch floor and sat inside the
                                    tile's own tap zone, so on a touchscreen this and
                                    "open table" competed for the same finger. Now a
                                    proper 44px target pinned to the corner - the bottom one,
                                    because at the top it covered the start of the table name. */}
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    aria-label={`Actions for ${table.table_number}`}
                                    onClick={(e) => { e.stopPropagation(); setSelectedTableForActions(table); setTableActionsOpen(true); }}
                                    className={`absolute -bottom-4 -right-4 h-11 w-11 p-0 rounded-full z-10 ${t.tileAction}`}
                                >
                                    <Settings className="h-4 w-4" />
                                </Button>

                                <p className={`${t.text} ${v2 ? 'text-lg font-extrabold' : 'font-bold text-sm'} text-center leading-tight px-1`}>{table.table_number}</p>
                                {joined && <JoinedLine others={joinedTo(table)} v2={v2} short />}
                                {fits.has('server') && (
                                    <div className={`flex items-center gap-0.5 ${v2 ? 'text-pos-muted text-sm font-semibold' : 'text-indigo-300 text-[11px]'} mt-0.5`}>
                                        <Users className="h-3 w-3" /><span className="truncate max-w-[70px]">{table.assigned_server}</span>
                                    </div>
                                )}
                                {hasOrders ? (
                                    <>
                                        {fits.has('bill') && <WantsBill small />}
                                        {fits.has('orders') && <p className={`${v2 ? 'pos-tile-ink text-sm font-bold' : 'text-accent-300 text-[11px]'} mt-0.5`}>{orders.length} order{orders.length !== 1 ? 's' : ''}</p>}
                                        <p className={`${t.text} font-bold text-sm`}>{money(total)}</p>
                                        {fits.has('ready') && <p className="text-[11px] font-bold pos-tone-text-success text-green-500">Food ready</p>}
                                    </>
                                ) : (
                                    <p className={`${v2 ? 'pos-tile-ink text-xs font-bold' : `${t.textSub} text-[11px]`} capitalize text-center leading-tight mt-0.5`}>{table.status?.replace('_', ' ')}</p>
                                )}
                                {fits.has('service') && <ServiceMark percent={rate} v2={v2} />}
                                {fits.has('seats') && <SeatedLine table={table} />}
                            </div>
                        );
                    })}
                </div>
            )}

            {/* ── Grid View ── */}
            {viewMode === 'grid' && (
                <div className={`flex-1 min-h-0 ${t.panel} ${v2 ? 'rounded-2xl' : 'rounded-xl'} border p-4 overflow-y-auto`}>
                    {tables.length === 0 && (
                        <div className={`h-full flex flex-col items-center justify-center ${t.textMuted} text-center px-6 py-16`}>
                            <Grid3x3 className="h-16 w-16 mb-3 opacity-20" />
                            <p className="text-sm">No tables configured.</p>
                            <p className="text-xs mt-1 opacity-70">Set them up in Restaurant Settings &rarr; POS Configuration &rarr; Table Layout.</p>
                        </div>
                    )}
                    <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                        {tables.map(table => {
                            const orders = partyOrders(table);
                            const { total } = billOf(table);
                            const rate = tableChargeRate(table, restaurant);
                            const hasOrders = orders.length > 0;

                            return (
                                <div
                                    key={table.id}
                                    data-table={table.id}
                                    className={`aspect-square ${v2 ? 'rounded-2xl p-3' : 'rounded-xl p-2'} flex flex-col relative border-2 transition-all cursor-pointer hover:opacity-90 ${statusColor(table.status)}`}
                                    onClick={() => openTable(table, hasOrders)}
                                >
                                    {!v2 && <div className={`absolute top-2 right-2 w-2.5 h-2.5 rounded-full ${statusBadgeColor(table.status)}`} />}
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={(e) => { e.stopPropagation(); setSelectedTableForActions(table); setTableActionsOpen(true); }}
                                        aria-label={`Actions for ${table.table_number}`}
                                        className={`absolute ${v2 ? 'top-2 right-2 rounded-xl' : '-top-2 -left-2 rounded-full'} h-11 w-11 p-0 z-10 ${t.tileAction}`}
                                    >
                                        <Settings className={v2 ? 'h-5 w-5' : 'h-3 w-3'} />
                                    </Button>
                                    <div className="flex-1 flex flex-col items-center justify-center">
                                        <p className={`${t.text} ${v2 ? 'text-2xl font-extrabold' : 'font-bold text-sm'} text-center leading-tight`}>{table.table_number}</p>
                                        {joinedTo(table).length > 0 && <JoinedLine others={joinedTo(table)} v2={v2} />}
                                        {table.assigned_server && (
                                            <div className="flex items-center gap-0.5 text-indigo-400 text-[11px]">
                                                <Users className="h-3 w-3" /><span className="truncate max-w-[60px]">{table.assigned_server}</span>
                                            </div>
                                        )}
                                        {hasOrders ? (
                                            <>
                                                {billAsked(table) ? <WantsBill /> : <p className={v2 ? 'pos-tile-ink text-base font-bold' : 'text-accent-400 text-[11px]'}>{orders.length} order{orders.length !== 1 ? 's' : ''}</p>}
                                                <p className={`${t.text} font-bold ${v2 ? 'text-2xl tabular-nums' : 'text-sm'}`}>{money(total)}</p>
                                                {hasReadyFood(table.id) && <p className="text-[11px] font-bold pos-tone-text-success text-green-500">Food ready</p>}
                                            </>
                                        ) : (
                                            <p className={`${v2 ? 'pos-tile-ink text-base font-bold' : `${t.textSub} text-[11px]`} capitalize`}>{table.status?.replace('_', ' ')}</p>
                                        )}
                                        <SeatedLine table={table} />
                                        {rate > 0 && <ServiceMark percent={rate} v2={v2} />}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {seatingTable && (
                <SeatTableDialog
                    open={!!seatingTable}
                    table={seatingTable}
                    serviceRate={partyChargeRate(partyTables(seatingTable), restaurant)}
                    isDark={isDark}
                    onClose={() => setSeatingTable(null)}
                    onSeated={() => { refetchTables(); }}
                    onStartOrder={onStartOrder ? (tb) => onStartOrder(tb) : null}
                />
            )}

            {tableActionsOpen && selectedTableForActions && (
                <TableActionsDialog
                    open={tableActionsOpen}
                    onClose={() => { setTableActionsOpen(false); setSelectedTableForActions(null); }}
                    table={selectedTableForActions}
                    tables={tables}
                    tableOrders={getTableOrders(selectedTableForActions.id)}
                    onRefresh={refetchAll}
                />
            )}
        </div>
    );
}