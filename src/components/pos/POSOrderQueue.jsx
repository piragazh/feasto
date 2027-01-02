import React, { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Edit2, Split, Percent, Ban, Globe, Store, Monitor, QrCode, Truck, UtensilsCrossed, Bike, Phone, Printer, Loader2, ReceiptText, Search, MoreHorizontal, X, Undo2, Banknote, ShoppingBag, ChefHat } from 'lucide-react';
import {
    DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { usePosV2 } from '@/lib/PosDesignContext';
import { PosScreenHeader, PosBadge, PosEmpty } from './POSUIKit';
import { toast } from 'sonner';
import OrderSearch from './OrderSearch';
import OrderEditDialog from './OrderEditDialog';
import SplitBillDialog from './SplitBillDialog';
import ApplyPromotionDialog from './ApplyPromotionDialog';
import VoidOrderDialog from './VoidOrderDialog';
import RefundDialog from './RefundDialog';
import POSPayment from './POSPayment';
import usePermissionGate from '@/lib/usePermissionGate';
import { getStaffSessionToken } from '@/lib/posStaffSession';
import POSKioskPaymentLane, { isAwaitingKioskPayment } from './POSKioskPaymentLane';
import UberPushWarning from './UberPushWarning';
import { statusUpdateFor, byPlacedTime, kitchenStateOf } from '@/lib/kds-board';
import { autoMinutes, finishNow, minutesLeft, onTheClock } from '@/lib/auto-kitchen';
import { saleTime } from '@/lib/saleTime';
import { PERMISSIONS } from '@/lib/posPermissions';
import { formatMoney } from '@/lib/money';
import { hasKitchenPrinter, orderPrintChannel, printOrderTicket } from '@/lib/printUtils';
import { hasParcelPrinter } from '@/lib/printer-routing';
import { sayMissedTickets } from '@/lib/missedTickets';
import { orderSourceKey, sourceCounts } from '@/lib/order-source';
import { isUnpaid, paysLater, tableLabel } from '@/lib/pos-table-logic';
import { itemsLeft, refundable, refundedSoFar } from '@/lib/pos-refund-logic';
import { usePhoneBills } from '@/lib/tillTables';
import { settleTableBill } from '@/lib/settleTable';
import { updateRecord } from '@/lib/restaurantData';

const NO_ORDERS = [];
const newestFirst = (orders) => [...(orders || [])].sort((a, b) => byPlacedTime(b, a));

/** Food a driver could not deliver: say so on its card, not "out for delivery" as if all were well. */
const comingBack = (order) => (order.status === 'out_for_delivery' && order.delivery_problem && !order.driver_id
    ? `Not delivered, coming back: ${order.delivery_problem.reason}${order.delivery_problem.note ? `. ${order.delivery_problem.note}` : ''}` : '');

export default function POSOrderQueue({ restaurantId, posTheme = 'dark', restaurant, activeStaffMember, terminal = null }) {
    const isDark = posTheme === 'dark';
    const t = {
        bg:         isDark ? 'bg-[#151720]'               : 'bg-white',
        border:     isDark ? 'border-gray-700'             : 'border-gray-200',
        colHeader:  isDark ? 'bg-gray-700/50'              : 'bg-gray-100',
        card:       isDark ? 'bg-[#1a1d27] border-white/[0.06]' : 'bg-white border-gray-200',
        text:       isDark ? 'text-white'                  : 'text-gray-900',
        textMuted:  isDark ? 'text-gray-400'               : 'text-gray-500',
        textSub:    isDark ? 'text-gray-300'               : 'text-gray-600',
        emptyText:  isDark ? 'text-gray-400'               : 'text-gray-400',
        clearBtn:   isDark ? 'bg-gray-700 border-gray-600 text-white hover:bg-gray-600' : 'bg-gray-100 border-gray-300 text-gray-800 hover:bg-gray-200',
    };

    const [searchResults, setSearchResults] = useState(null);
    // The minutes on the cards. The list is read every few seconds, but when nothing
    // on it has changed nothing was drawn again, and "3 min" stayed 3 min.
    const [, setClock] = useState(0);
    useEffect(() => { const timer = setInterval(() => setClock(n => n + 1), 15000); return () => clearInterval(timer); }, []);
/**
 * Where an order came from, at a glance.
 *
 * During service a cashier needs to know instantly whether a ticket is a walk-in,
 * a phone order, an online delivery or a table QR order - each has a different
 * urgency and a different person waiting. Reading the order type as text is too
 * slow, so this is an icon with a colour, and a tooltip for the full label.
 */
function SourceBadge({ order }) {
    const src = order.order_source;
    const type = order.order_type;

    let Icon = Globe, label = 'Online order', cls = 'bg-blue-500/15 text-blue-400 border-blue-500/30';
    if (src === 'pos') {
        Icon = Store; label = 'Walk-in (POS)'; cls = 'bg-gray-500/15 text-gray-300 border-gray-500/30';
    } else if (src === 'kiosk') {
        Icon = Monitor; label = 'Self-service kiosk'; cls = 'bg-purple-500/15 text-purple-300 border-purple-500/30';
    } else if (src === 'qr') {
        Icon = QrCode; label = 'Table QR order'; cls = 'bg-teal-500/15 text-teal-300 border-teal-500/30';
    } else if (src === 'third_party') {
        // Name the platform. On a busy pass "Uber Eats" tells staff which bag and
        // which courier; "third-party" tells them nothing useful.
        const PLATFORMS = { uber_eats: 'Uber Eats', deliveroo: 'Deliveroo', just_eat: 'Just Eat' };
        Icon = Truck;
        label = PLATFORMS[order.third_party_platform] || 'Third-party platform';
        cls = 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    } else if (type === 'dine_in') {
        Icon = UtensilsCrossed; label = 'Dine in'; cls = 'bg-teal-500/15 text-teal-300 border-teal-500/30';
    } else if (type === 'delivery') {
        Icon = Bike; label = 'Online delivery'; cls = 'bg-blue-500/15 text-blue-400 border-blue-500/30';
    } else if (type === 'phone') {
        Icon = Phone; label = 'Phone order'; cls = 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30';
    }

    // New design: a 36px tile on the status tones, readable in both modes.
    if (v2) {
        const tone = src === 'pos' ? 'neutral' : src === 'kiosk' ? 'accent' : src === 'third_party' ? 'warning'
            : (src === 'qr' || type === 'dine_in') ? 'success' : 'info';
        return (
            <span title={label} aria-label={label} className={`badge inline-flex items-center justify-center h-9 w-9 rounded-xl flex-shrink-0 pos-tone-${tone}`}>
                <Icon className="h-5 w-5" />
            </span>
        );
    }
    return (
        <span
            title={label}
            aria-label={label}
            className={`inline-flex items-center justify-center h-6 w-6 rounded-xl border flex-shrink-0 ${cls}`}
        >
            <Icon className="h-3.5 w-3.5" />
        </span>
    );
}

    // Terminal states - an order here is done and must not be re-edited.
    const FINISHED = ['collected', 'delivered', 'cancelled', 'refunded'];
    const isFinished = (o) => FINISHED.includes(o?.status);

    const { guard, overrideDialog } = usePermissionGate({ restaurant, activeStaffMember });

    const [editingOrder, setEditingOrder] = useState(null);
    const [splittingOrder, setSplittingOrder] = useState(null);
    const [applyingPromo, setApplyingPromo] = useState(null);
    const [voidingOrder, setVoidingOrder] = useState(null);
    const [refundingOrder, setRefundingOrder] = useState(null);
    const [payingOrder, setPayingOrder] = useState(null);   // a phone order whose customer is paying now
    const [printingId, setPrintingId] = useState(null);

    // Print / reprint an order's ticket - the same routing as Live Orders on the
    // Restaurant Dashboard (online, kiosk and phone orders included).
    // role: only that kind of ticket. None: every printer, as when the order comes in.
    const printOrder = async (order, { quiet = false, role } = {}) => {
        if (!order) return;
        setPrintingId(order.id);
        try {
            // Said on the ticket, or the kitchen makes it a second time.
            const ticket = role === 'kitchen' ? { ...order, id: `${order.id}:copy:${Date.now()}`, ticket_banner: 'COPY' } : order;
            const result = await printOrderTicket(ticket, restaurant, role ? { role } : undefined);
            const missed = sayMissedTickets(result, { order: ticket, restaurant, channel: orderPrintChannel(order) });
            if (result.printed.length > 0) {
                if (!quiet) toast.success(`Printed via ${result.printed.map(p => p.name).join(', ')}`);
            } else if (!missed) {
                toast.error(`Print failed: ${result.failed[0]?.error || 'no printer set up - see Settings > Printing'}`, { duration: 6000 });
            }
        } catch (e) {
            toast.error('Print failed: ' + (e?.message || 'unknown error'), { duration: 6000 });
        } finally {
            setPrintingId(null);
        }
    };

    const { data: sentOrders = NO_ORDERS, refetch, isLoading } = useQuery({
        queryKey: ['pos-orders', restaurantId],
        queryFn: () => base44.entities.Order.filter({ restaurant_id: restaurantId, status: { $in: ['pending', 'confirmed', 'preparing', 'ready_for_collection', 'out_for_delivery'] } }, '-created_date', 100),
        enabled: !!restaurantId,
        refetchInterval: 5000,
        // Newest first by when it was sold: offline sales sync later.
        select: newestFirst,
    });
    // With phone orders to be paid later that this till has not been able to send, less
    // any paid for here: with no internet they could be neither found nor paid.
    const bills = usePhoneBills(restaurantId, sentOrders, refetch);
    const orders = React.useMemo(() => (bills === sentOrders ? sentOrders : newestFirst(bills)), [bills, sentOrders]);

    // New POS design (per-till switch). Search filters as you type.
    const v2 = usePosV2();
    const [query, setQuery] = useState('');

    // Filter by where the order came from (walk-in, phone, QR, kiosk, online,
    // Uber Eats...). Remembered per till - a counter that only handles
    // marketplace bags can leave it on.
    const sourceKeyStore = `pos_orders_source:${restaurantId || ''}`;
    const [sourceFilter, setSourceFilterState] = useState(() => {
        try { return localStorage.getItem(sourceKeyStore) || 'all'; } catch { return 'all'; }
    });
    const setSourceFilter = (v) => {
        setSourceFilterState(v);
        try { localStorage.setItem(sourceKeyStore, v); } catch { /* ignore */ }
    };
    const sources = sourceCounts(orders);
    const visibleOrders = sourceFilter === 'all' ? orders : orders.filter(o => orderSourceKey(o) === sourceFilter);
    const sourceOptions = [{ value: 'all', label: 'All', count: orders.length }, ...sources.map(s => ({ value: s.key, label: s.label, count: s.count }))];
    // A remembered filter whose source has no orders now still shows, so staff
    // can see it is on and switch it off.
    if (sourceFilter !== 'all' && !sources.some(s => s.key === sourceFilter)) {
        const label = { pos: 'Walk-in', phone: 'Phone', qr: 'Table QR', kiosk: 'Kiosk', online: 'Online', whatsapp: 'WhatsApp / chat', uber_eats: 'Uber Eats', deliveroo: 'Deliveroo', just_eat: 'Just Eat' }[sourceFilter] || sourceFilter;
        sourceOptions.push({ value: sourceFilter, label, count: 0 });
    }

    // A kitchen with no screen: the clock finishes these (src/lib/auto-kitchen.js).
    // They are cooking from the start, so there is nothing to "start" or "mark ready".
    const auto = autoMinutes(restaurant);
    const clocked = (o) => auto > 0 && onTheClock(o);
    const servedToPay = (o) => auto > 0 && isUnpaidDineIn(o) && kitchenStateOf(o)?.stage === 'bumped';
    const finish = async (order) => {
        const update = finishNow(order);
        if (!update) { refetch(); return; }
        try {
            await updateRecord('Order', order.id, update);
            toast.success(`${order.order_number || 'The order'} is ${order.order_type === 'dine_in' ? 'served' : 'done'}`);
            refetch();
        } catch (e) { toast.error(`Not changed: ${e?.message || 'try again'}`); }
    };
    // An order that has been in before goes to the customer's printer only: the kitchen
    // would take a second ticket for a second order. It has its own line in the menu.
    const again = (order) => printOrder(order, order.status !== 'pending' && hasKitchenPrinter(restaurant) ? { role: 'receipt' } : {});

    const statusGroups = {
        // Unpaid kiosk orders are NOT pending kitchen work - they wait in their own
        // lane above until paid, so they never look like something to cook.
        pending: visibleOrders.filter(o => o.status === 'pending' && !isAwaitingKioskPayment(o)),
        confirmed: visibleOrders.filter(o => o.status === 'confirmed' && !clocked(o)),
        preparing: visibleOrders.filter(o => o.status === 'preparing' || (o.status === 'confirmed' && clocked(o))),
        ready: visibleOrders.filter(o => o.status === 'ready_for_collection'),
        out_for_delivery: visibleOrders.filter(o => o.status === 'out_for_delivery'),
    };

    /**
     * Free the table when a DINE-IN order reaches a terminal state.
     *
     * Without this a table stays 'occupied' with a stale current_order_id
     * forever if staff complete the order from the Queue or KDS rather than
     * through the Tables payment screen - which is the normal flow for a table
     * that paid at the counter. The floor plan then shows a full restaurant
     * with no way to seat anyone.
     *
     * Mirrors POSTablesView: the table goes to 'needs_cleaning', not straight
     * to 'available', so staff still confirm it has been reset.
     */
    const releaseTableIfFinished = async (order, newStatus) => {
        const TERMINAL = ['collected', 'delivered', 'cancelled'];
        if (!order?.table_id || order.order_type !== 'dine_in') return;
        if (!TERMINAL.includes(newStatus)) return;
        try {
            const tables = await base44.entities.RestaurantTable.filter({ id: order.table_id });
            const table = tables?.[0];
            if (!table) return;
            // Only release if this order is the one holding the table - another
            // order may have been started on it in the meantime.
            const patch = { status: 'needs_cleaning' };
            if (!table.current_order_id || table.current_order_id === order.id) {
                patch.current_order_id = null;
            } else {
                return; // a different live order owns this table; leave it alone
            }
            await updateRecord('RestaurantTable', table.id, patch);
        } catch (e) {
            // Non-blocking: the order status change is what matters, and staff
            // can always reset a table manually from the floor plan.
            console.warn('[POS-QUEUE] Could not release table:', e?.message || e);
        }
    };

    /**
     * An unpaid dine-in order must not be completable from the queue.
     *
     * The Complete/Mark Collected buttons here (and on the KDS) set a terminal
     * status directly. For a table order the bill is settled later via
     * Tables > pay, so completing from the queue closed the order, freed the
     * table and left the food paid for by nobody - with no warning and nothing
     * in the figures to show it.
     *
     * Takeaway and online orders are already paid at creation, so they are
     * unaffected.
     */
    const TERMINAL_STATUSES = ['collected', 'delivered'];
    const isUnpaidDineIn = (order) =>
        order?.order_type === 'dine_in'
        && (!order.payment_status || order.payment_status === 'pending_payment');

    const updateOrderStatus = async (orderId, newStatus) => {
        try {
            // SECURITY: Route card order cancellations through rejectOrderWithRefund
            const order = orders.find(o => o.id === orderId);

            if (TERMINAL_STATUSES.includes(newStatus) && isUnpaidDineIn(order)) {
                toast.error(
                    `${tableLabel(order.table_number) || 'This table'} hasn't paid yet — take payment from the Tables tab first`,
                    { duration: 6000 }
                );
                return;
            }

            // A phone order still to be paid for: the money first, then it is finished.
            if (TERMINAL_STATUSES.includes(newStatus) && paysLater(order)) { setPayingOrder(order); return; }

            if (newStatus === 'cancelled' && order?.payment_method === 'card' && order?.payment_intent_id) {
                // Use refund workflow for card payments
                const result = await base44.functions.invoke('rejectOrderWithRefund', {
                    order_id: orderId,
                    rejection_reason: 'Cancelled by staff (POS)',
                });
                if (result?.data?.success) {
                    const msg = result.data.refunded 
                        ? `Order cancelled and refunded (ID: ${result.data.refund_id})`
                        : 'Order cancelled. Refund pending manual review.';
                    toast.success(msg);
                } else {
                    toast.error(result?.data?.message || 'Failed to cancel order');
                }
            } else {
                // Non-card or non-cancelled: use regular status update. For a kiosk
                // order both status fields are written - writing only `status` left
                // a collected kiosk order on the kitchen board forever.
                await updateRecord('Order', orderId, statusUpdateFor(order, { status: newStatus }));
                await releaseTableIfFinished(order, newStatus);
                toast.success('Order status updated');
                // Accepting an online / kiosk / phone order prints its ticket, as
                // Accept does in Live Orders. Till sales already printed at payment.
                if (newStatus === 'confirmed' && order?.status === 'pending' && order?.order_source !== 'pos') {
                    printOrder({ ...order, status: newStatus }, { quiet: true });
                }
            }
            refetch();
        } catch (error) {
            console.error('Failed to update order:', error);
            toast.error('Failed to update order');
        }
    };

    // Matches what the search box promises: order number, customer name and
    // phone as well as the id and notes (it used to search only id and notes).
    const matchesSearch = (order, q) => {
        const s = String(q || '').trim().toLowerCase();
        if (!s) return true;
        return [order.id, order.order_number, order.notes, order.guest_name, order.customer_name, order.phone, order.customer_phone, order.table_number]
            .some(v => v !== null && v !== undefined && String(v).toLowerCase().includes(s));
    };
    const handleSearch = (q) => {
        const results = visibleOrders.filter(order => matchesSearch(order, q));
        setSearchResults(results.length > 0 ? results : []);
    };

    // A coupon for an order already placed. The server checks it again, works out
    // the amount, counts the use and logs who gave it. Throws with the reason if it
    // refuses: ApplyPromotionDialog shows that, and says "applied" only once it is.
    const handleApplyCouponToOrder = async (couponResult) => {
        const order = applyingPromo;
        if (!order || !couponResult?.valid) return;
        const had = Array.isArray(order.coupon_codes) && order.coupon_codes.length ? order.coupon_codes : (order.coupon_code ? [order.coupon_code] : []);
        const res = await base44.functions.invoke('posUpdateOrder', {
            order_id: order.id,
            updates: {
                coupon_codes: [...had, couponResult.coupon_code],
                coupon_code: had[0] || couponResult.coupon_code,
                discount: Math.round((Number(order.discount || 0) + couponResult.discount_amount) * 100) / 100,
                discount_reason_code: 'coupon',
            },
            staff_session: getStaffSessionToken(restaurantId),
        });
        const data = res?.data ?? res;
        if (data?.error) throw new Error(data.error);
        refetch();
    };

    // The payment screen for a phone order, in place of the board until it is paid.
    // Everything it needs is on the order: it was taken with its customer's details.
    const canRefund = (order) => !order.kept_on_till && refundable(order).ok;
    const startRefund = (order) => guard(PERMISSIONS.PAYMENT_REFUND, (ovr) => setRefundingOrder({ ...order, __override: ovr }), {
        label: 'give a refund', orderId: order.id, amount: order.total, context: `Refund on order ${order.order_number || order.id.slice(-6)}`,
    });
    if (payingOrder) {
        const o = payingOrder;
        const number = `#${o.order_number || o.id.slice(-6)}`;
        return (
            <div className="h-full min-h-0 flex flex-col">
                {!v2 && <h2 className={`${t.text} font-bold text-xl mb-3 flex-shrink-0`}>Payment · {[number, o.guest_name].filter(Boolean).join(' · ')}</h2>}
                <div className="flex-1 min-h-0">
                <POSPayment cart={itemsLeft(o)} cartTotal={Number(o.total || 0)} skipOrderCreation existingOrderIds={[o.id]}
                    ticketTitle={[number, o.guest_name].filter(Boolean).join(' · ')} orderNumber={o.order_number || o.id.slice(-6)}
                    orderType={o.order_type === 'delivery' ? 'phone_delivery' : 'phone_collection'}
                    phoneDetails={{ name: o.guest_name, phone: o.phone, address: o.delivery_address }}
                    onSettleBill={(payment) => settleTableBill({ restaurantId, label: number, terminal, payment, staffId: activeStaffMember?.id })}
                    onBackToCart={() => setPayingOrder(null)} onPaymentComplete={() => { setPayingOrder(null); refetch(); }}
                    restaurantId={restaurantId} restaurantName={restaurant?.name} restaurant={restaurant} posTheme={posTheme} terminal={terminal} />
                </div>
            </div>
        );
    }

    const StatusBadge = ({ status }) => {
        const styles = {
            pending: 'bg-red-500',
            confirmed: 'bg-yellow-500',
            preparing: 'bg-blue-500',
            ready_for_collection: 'bg-green-500',
        };
        return <Badge className={`capitalize ${styles[status] || 'bg-gray-500'}`}>{String(status || '').replace(/_/g, ' ')}</Badge>;
    };

    const displayOrders = searchResults !== null ? { search: searchResults } : statusGroups;

    // ── New POS design ────────────────────────────────────────────────────────────────
    // A service board (Toast standard): five stage columns, each ticket shows
    // who it is for, how long it has waited, what to make, and ONE next-step
    // action. Edit / Split / Discount / Void move to a menu so the board isn't
    // a wall of coloured buttons. Same handlers and permission checks as classic.
    if (v2) {
        const STAGES = [
            { key: 'pending', label: 'New', tone: 'danger', dot: 'bg-red-600' },
            ...(auto && !statusGroups.confirmed.length ? [] : [{ key: 'confirmed', label: 'Accepted', tone: 'warning', dot: 'bg-amber-500' }]),
            { key: 'preparing', label: auto ? 'Cooking' : 'Preparing', tone: 'info', dot: 'bg-blue-600' },
            { key: 'ready', label: 'Ready', tone: 'success', dot: 'bg-green-600' },
            { key: 'out_for_delivery', label: 'Out for delivery', tone: 'accent', dot: 'bg-accent-500' },
        ];
        const TYPE_LABEL = { collection: 'Collection', takeaway: 'Takeaway', delivery: 'Delivery', dine_in: 'Dine in', phone: 'Phone' };
        const stageOf = (o) => (o.status === 'ready_for_collection' ? 'ready' : o.status === 'confirmed' && clocked(o) ? 'preparing' : o.status);
        const searching = query.trim().length > 0;
        const results = searching ? visibleOrders.filter(o => matchesSearch(o, query)) : [];
        const activeCount = Object.values(statusGroups).reduce((n, g) => n + g.length, 0);

        const nextAction = (order, stage) => {
            // Handing it over is taking the money. Not sent yet: that is all that can be done here.
            if (paysLater(order) && (order.kept_on_till || ['ready', 'out_for_delivery'].includes(stage))) return { label: 'Take payment', pay: true, cls: 'bg-emerald-600 hover:bg-emerald-700' };
            if (servedToPay(order)) return null;   // the bill is paid on the Tables screen
            if (stage === 'preparing' && order.order_type !== 'delivery' && !order.kept_on_till && clocked(order)) return { label: order.order_type === 'dine_in' ? 'Served' : 'Done now', finish: true, cls: 'bg-green-600 hover:bg-green-700' };
            if (stage === 'pending') return { label: order.order_source === 'pos' ? 'Accept' : 'Accept & print', to: 'confirmed', cls: 'bg-yellow-600 hover:bg-yellow-700' };
            if (stage === 'confirmed') return { label: 'Start preparing', to: 'preparing', cls: 'bg-blue-600 hover:bg-blue-700' };
            if (stage === 'preparing') return order.order_type === 'delivery'
                ? { label: 'Send out', to: 'out_for_delivery', cls: 'bg-green-600 hover:bg-green-700' }
                : { label: 'Mark ready', to: 'ready_for_collection', cls: 'bg-green-600 hover:bg-green-700' };
            if (stage === 'ready' || stage === 'out_for_delivery') return order.order_type === 'delivery'
                ? { label: 'Delivered', to: 'delivered', cls: 'bg-emerald-600 hover:bg-emerald-700' }
                : { label: 'Collected', to: 'collected', cls: 'bg-emerald-600 hover:bg-emerald-700' };
            return null;
        };

        const ticket = (order) => {
            const stage = stageOf(order);
            const mins = Math.max(0, Math.floor((Date.now() - new Date(saleTime(order)).getTime()) / 60000));
            const waitTone = isFinished(order) ? 'neutral' : mins >= 25 ? 'danger' : mins >= 15 ? 'warning' : 'neutral';
            const who = [tableLabel(order.table_number), order.guest_name || order.customer_name].filter(Boolean).join(' · ') || null;
            const action = !isFinished(order) && nextAction(order, stage);
            const num = order.order_number ? `#${order.order_number}` : `#${order.id.slice(0, 6)}`;
            return (
                <article key={order.id} aria-label={`Order ${num}`} className="rounded-2xl bg-pos-surface border border-pos-line shadow-sm">
                    {/* The number first and whole: it is what staff call out. Beside the
                        source and the time, a column this narrow cut it to "#C-100…". */}
                    <header className="px-3 pt-3">
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                            <p className="text-lg font-extrabold text-pos-text leading-tight whitespace-nowrap">{num}</p>
                            <PosBadge tone={waitTone}>{mins < 1 ? 'Now' : `${mins} min`}</PosBadge>
                        </div>
                        <div className="mt-1.5 flex items-center gap-2 min-w-0">
                            <SourceBadge order={order} />
                            <p className="text-sm font-semibold text-pos-muted truncate min-w-0">
                                {who || TYPE_LABEL[order.order_type] || 'Order'}
                            </p>
                        </div>
                    </header>
                    <ul className="px-3 pt-2 pb-1 space-y-1">
                        {itemsLeft(order).map((item, idx) => (
                            <li key={idx} className="flex gap-2 text-sm leading-snug">
                                <span className="font-extrabold tabular-nums text-pos-text flex-shrink-0">{item.quantity}×</span>
                                <span className="font-semibold text-pos-text min-w-0 break-words">{item.name}</span>
                            </li>
                        ))}
                    </ul>
                    <div className="px-3 pb-2 flex items-baseline justify-between gap-2">
                        <span className="text-xs font-bold text-pos-muted truncate">{TYPE_LABEL[order.order_type] || ''}{order.payment_status === 'pending_payment' && !order.pay_on ? ' · Unpaid' : ''}</span>
                        <span className="text-base font-extrabold tabular-nums text-pos-text">{formatMoney(order.total, restaurant)}</span>
                    </div>
                    {comingBack(order) && <p className="mx-3 mb-2 rounded-xl pos-tone-danger px-3 py-2 text-sm font-bold leading-snug">{comingBack(order)}</p>}
                    {(paysLater(order) || order.kept_on_till || order.refunds?.length > 0 || clocked(order) || servedToPay(order)) && (
                        <div className="px-3 pb-2 flex flex-wrap gap-1.5">
                            {clocked(order) && <PosBadge tone="info">{minutesLeft(order, auto) > 0 ? `Done in ${minutesLeft(order, auto)} min` : 'Finishing'}</PosBadge>}
                            {servedToPay(order) && <PosBadge tone="warning">Served, still to pay</PosBadge>}
                            {paysLater(order) && <PosBadge tone="warning">To pay on {order.pay_on}</PosBadge>}
                            {order.kept_on_till && <PosBadge tone="neutral">Waiting to sync</PosBadge>}
                            {order.refunds?.length > 0 && <PosBadge tone="neutral">{formatMoney(refundedSoFar(order).amount, restaurant)} refunded</PosBadge>}
                        </div>
                    )}
                    <div className="px-2"><UberPushWarning order={order} isDark={isDark} onRetried={refetch} /></div>
                    {/* The next step gets the full card width - a column is
                        only ~200px on a landscape tablet. Print and the menu
                        sit beneath it, quieter. */}
                    <footer className="p-2 pt-1 space-y-2">
                        {action && (
                            <button type="button" onClick={() => (action.pay ? setPayingOrder(order) : action.finish ? finish(order) : updateOrderStatus(order.id, action.to))}
                                className={`pos-action w-full px-3 text-white rounded-xl transition-colors ${action.cls}`}>
                                {action.label}
                            </button>
                        )}
                        <div className="flex gap-2">
                        <button type="button" onClick={() => again(order)} disabled={printingId === order.id}
                            className="h-11 flex-1 gap-2 px-3 rounded-xl bg-pos-ground hover:bg-pos-line text-pos-text flex items-center justify-center font-bold text-sm disabled:opacity-40"
                            title="Print this order's ticket">
                            {printingId === order.id ? <Loader2 className="h-5 w-5 animate-spin" /> : <Printer className="h-5 w-5" />}
                            Print
                        </button>
                        {!isFinished(order) && !order.kept_on_till && (
                            <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                    <button type="button" aria-label="More actions" className="h-11 flex-1 gap-2 px-3 rounded-xl bg-pos-ground hover:bg-pos-line text-pos-text flex items-center justify-center font-bold text-sm">
                                        <MoreHorizontal className="h-5 w-5" />More
                                    </button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-56">
                                    {paysLater(order) && (
                                        <DropdownMenuItem className="h-12 text-base font-semibold" onSelect={() => setPayingOrder(order)}><Banknote className="h-5 w-5 mr-3" />Take payment</DropdownMenuItem>
                                    )}
                                    {hasParcelPrinter(restaurant) && (
                                        <DropdownMenuItem className="h-12 text-base font-semibold" onSelect={() => printOrder(order, { role: 'parcel' })}><ShoppingBag className="h-5 w-5 mr-3" />Parcel ticket</DropdownMenuItem>
                                    )}
                                    {hasKitchenPrinter(restaurant) && order.status !== 'pending' && (
                                        <DropdownMenuItem className="h-12 text-base font-semibold" onSelect={() => printOrder(order, { role: 'kitchen' })}><ChefHat className="h-5 w-5 mr-3" />Kitchen ticket again</DropdownMenuItem>
                                    )}
                                    {/* Part of it refunded: the refund names its items by their place, so they stay put. */}
                                    {!order.refunds?.length && <DropdownMenuItem className="h-12 text-base font-semibold" onSelect={() => guard(PERMISSIONS.ORDER_EDIT, () => setEditingOrder(order), {
                                        label: 'edit an order', orderId: order.id, context: `Edit order ${order.order_number || order.id.slice(-6)}`,
                                    })}><Edit2 className="h-5 w-5 mr-3" />Edit items</DropdownMenuItem>}
                                    {/* Paid: its total is settled, so there is nothing left to split or take off. */}
                                    {isUnpaid(order) && (<>
                                    <DropdownMenuItem className="h-12 text-base font-semibold" onSelect={() => setSplittingOrder(order)}>
                                        <Split className="h-5 w-5 mr-3" />Split bill
                                    </DropdownMenuItem>
                                    <DropdownMenuItem className="h-12 text-base font-semibold" onSelect={() => guard(PERMISSIONS.DISCOUNT_APPLY, () => setApplyingPromo(order), {
                                        label: 'apply a discount', orderId: order.id, amount: order.total, context: `Discount on order ${order.order_number || order.id.slice(-6)}`,
                                    })}><Percent className="h-5 w-5 mr-3" />Discount / coupon</DropdownMenuItem>
                                    </>)}
                                    <DropdownMenuSeparator />
                                    {canRefund(order) && (
                                        <DropdownMenuItem className="h-12 text-base font-semibold" onSelect={() => startRefund(order)}><Undo2 className="h-5 w-5 mr-3" />Refund</DropdownMenuItem>
                                    )}
                                    {/* Part of it given back already: the rest is refunded too, not voided. */}
                                    {!order.refunds?.length && <DropdownMenuItem className="h-12 text-base font-semibold pos-tone-text-danger" onSelect={() => guard(PERMISSIONS.ORDER_VOID, (ovr) => setVoidingOrder({ ...order, __override: ovr }), {
                                        label: 'void an order', orderId: order.id, amount: order.total,
                                        context: `Void order ${order.order_number || order.id.slice(-6)} - ${formatMoney(Number(order.total || 0), restaurant)}`,
                                    })}><Ban className="h-5 w-5 mr-3" />Void order</DropdownMenuItem>}
                                </DropdownMenuContent>
                            </DropdownMenu>
                        )}
                        </div>
                    </footer>
                </article>
            );
        };

        return (
            <div className="flex flex-col h-full min-h-0 gap-4">
                <PosScreenHeader
                    icon={ReceiptText}
                    title="Orders"
                    subtitle={isLoading && orders.length === 0 ? 'Loading orders…' : `${activeCount} active · updates every few seconds`}
                    actions={(
                        <label className="relative block w-[min(360px,40vw)]">
                            <span className="sr-only">Search orders</span>
                            <Search className="h-5 w-5 text-pos-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                            <input type="search" value={query} onChange={e => setQuery(e.target.value)}
                                placeholder="Order number, name or phone"
                                className="w-full h-12 pl-10 pr-11 rounded-xl bg-pos-surface border border-pos-line text-base font-semibold text-pos-text placeholder:text-pos-muted outline-none focus:border-accent-500" />
                            {query && (
                                <button type="button" onClick={() => setQuery('')} aria-label="Clear search"
                                    className="absolute right-0.5 top-1/2 -translate-y-1/2 h-11 w-11 flex items-center justify-center rounded-xl text-pos-muted hover:text-pos-text">
                                    <X className="h-5 w-5" />
                                </button>
                            )}
                        </label>
                    )}
                />

                {sourceOptions.length > 1 ? (
                    <div role="group" aria-label="Filter by order source" className="flex flex-wrap gap-2 flex-shrink-0">
                        {sourceOptions.map(o => {
                            const on = sourceFilter === o.value;
                            return (
                                <button key={o.value} type="button" aria-pressed={on} onClick={() => setSourceFilter(o.value)}
                                    className={`h-11 px-4 rounded-xl border-2 text-sm font-extrabold flex items-center gap-2 ${on ? 'border-accent-500 bg-accent-500/15 text-pos-text' : 'border-pos-line bg-pos-surface text-pos-text hover:border-accent-500/60'}`}>
                                    {o.label}
                                    <span className="min-w-6 h-6 px-1.5 rounded-full bg-pos-ground text-xs font-extrabold tabular-nums flex items-center justify-center">{o.count}</span>
                                </button>
                            );
                        })}
                    </div>
                ) : null}

                {!searching && (
                    <POSKioskPaymentLane orders={orders} restaurantId={restaurantId} terminal={terminal} isDark={isDark}
                        onPaid={() => { if (typeof refetch === 'function') refetch(); }} />
                )}

                {searching ? (
                    <div className="flex-1 min-h-0 overflow-y-auto">
                        {results.length === 0 ? (
                            <PosEmpty icon={Search} title="No matching orders" hint="Search covers the active orders on this board." />
                        ) : (
                            <div className="grid gap-3 grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">{results.map(ticket)}</div>
                        )}
                    </div>
                ) : (
                    <div className={`flex-1 min-h-0 grid gap-3 ${STAGES.length === 4 ? 'grid-cols-4' : 'grid-cols-5'} max-lg:grid-flow-col max-lg:auto-cols-[minmax(240px,1fr)] max-lg:grid-cols-none max-lg:overflow-x-auto`}>
                        {STAGES.map(s => {
                            const list = statusGroups[s.key] || [];
                            return (
                                <section key={s.key} aria-label={`${s.label}, ${list.length}`} className="min-h-0 flex flex-col rounded-2xl bg-pos-raised border border-pos-line">
                                    <div className="flex items-center gap-2 px-3 h-14 border-b border-pos-line flex-shrink-0">
                                        <span className={`w-2.5 h-2.5 rounded-full ${s.dot}`} aria-hidden="true" />
                                        <h2 className="text-base font-extrabold text-pos-text truncate">{s.label}</h2>
                                        <PosBadge tone={list.length ? s.tone : 'neutral'} className="ml-auto">{list.length}</PosBadge>
                                    </div>
                                    <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-2">
                                        {isLoading && orders.length === 0
                                            ? [0, 1].map(j => <div key={j} className="h-32 rounded-2xl bg-pos-surface border border-pos-line animate-pulse" />)
                                            : list.length === 0
                                                ? <p className="text-center text-sm font-semibold text-pos-muted py-8">No orders</p>
                                                : list.map(ticket)}
                                    </div>
                                </section>
                            );
                        })}
                    </div>
                )}

                {editingOrder && <OrderEditDialog order={editingOrder} open={!!editingOrder} onClose={() => setEditingOrder(null)} onUpdate={refetch} restaurantId={restaurantId} restaurant={restaurant} />}
                {splittingOrder && <SplitBillDialog open orders={[splittingOrder]} title={`#${splittingOrder.order_number || splittingOrder.id.slice(0, 6)}`} country={restaurant?.country} onClose={() => setSplittingOrder(null)} />}
                {applyingPromo && (
                    <ApplyPromotionDialog
                        open={!!applyingPromo}
                        onClose={() => setApplyingPromo(null)}
                        onApplyCoupon={handleApplyCouponToOrder}
                        restaurantId={restaurantId}
                        cartSubtotal={applyingPromo?.subtotal || applyingPromo?.total || 0}
                        customerPhone={applyingPromo?.customer_phone || applyingPromo?.phone || null}
                        customerEmail={applyingPromo?.customer_email || null}
                        hasManualDiscount={!!applyingPromo?.discount && !applyingPromo?.coupon_codes?.length && !applyingPromo?.coupon_code}
                        appliedCouponCount={Array.isArray(applyingPromo?.coupon_codes) ? applyingPromo.coupon_codes.length : (applyingPromo?.coupon_code ? 1 : 0)}
                        posTheme={posTheme}
                    />
                )}
                {overrideDialog}
                {refundingOrder && <RefundDialog order={refundingOrder} open onClose={() => { setRefundingOrder(null); refetch(); }} restaurant={restaurant} terminal={terminal || 1} isDark={isDark} overrideToken={refundingOrder.__override} />}
                {voidingOrder && <VoidOrderDialog order={voidingOrder} open={!!voidingOrder} onClose={() => setVoidingOrder(null)} onUpdate={refetch} isDark={isDark} overrideToken={voidingOrder?.__override} restaurant={restaurant} />}
            </div>
        );
    }

    // Explicit first-load state. Without it the queue renders as five empty
    // columns while data is in flight, which reads as "no orders" during service
    // and leads staff to re-tap or assume the till has lost the order.
    if (isLoading && orders.length === 0) {
        return (
            <div className="grid gap-4 grid-cols-4">
                {[0, 1, 2, 3].map(i => (
                    <div key={i} className={`${t.bg} rounded-xl border ${t.border} p-4`}>
                        <div className={`h-8 rounded-xl mb-4 animate-pulse ${t.colHeader}`} />
                        <div className="space-y-2">
                            {[0, 1].map(j => (
                                <div key={j} className={`h-24 rounded-xl animate-pulse ${t.colHeader} opacity-60`} />
                            ))}
                        </div>
                    </div>
                ))}
            </div>
        );
    }

    // Grid is 5 columns now that Out for Delivery exists as its own group.
    return (
        <div>
            <OrderSearch onSearch={handleSearch} />

            {(sourceOptions.length > 1) && (
                <div role="group" aria-label="Filter by order source" className="flex flex-wrap gap-2 mb-4">
                    {sourceOptions.map(o => (
                        <button key={o.value} type="button" aria-pressed={sourceFilter === o.value} onClick={() => setSourceFilter(o.value)}
                            className={`h-11 px-3 rounded-xl border text-sm font-semibold ${sourceFilter === o.value ? 'bg-accent-500 border-accent-500 text-white' : t.clearBtn}`}>
                            {o.label} <span className="opacity-70 tabular-nums">({o.count})</span>
                        </button>
                    ))}
                </div>
            )}

            {searchResults !== null && (
                <Button
                    onClick={() => setSearchResults(null)}
                    variant="outline"
                    className={`mb-4 border ${t.clearBtn}`}
                >
                    Clear Search
                </Button>
            )}

            {searchResults === null && (
                <POSKioskPaymentLane
                    orders={orders}
                    restaurantId={restaurantId}
                    terminal={terminal}
                    isDark={posTheme === 'dark'}
                    onPaid={() => { if (typeof refetch === 'function') refetch(); }}
                />
            )}

            {/* All five stages need to be visible at once during service.
                Previously five columns only appeared at xl (1280px+), so a
                landscape tablet (1024-1280px) dropped to TWO columns and pushed
                Preparing, Ready and Out for Delivery below the fold - they looked
                like they had disappeared.

                Now: five columns from lg (1024px), which covers landscape
                tablets. Below that the row scrolls sideways with each column at a
                readable minimum width, rather than wrapping out of sight. */}
            <div className={
                searchResults !== null
                    ? 'grid gap-4 grid-cols-1'
                    : 'grid gap-4 grid-cols-2 lg:grid-cols-5 max-lg:grid-flow-col max-lg:auto-cols-[minmax(260px,1fr)] max-lg:grid-cols-none max-lg:overflow-x-auto max-lg:pb-2'
            }>
                {Object.entries(displayOrders).map(([status, statusOrders]) => (
                <div key={status} className={`${t.bg} rounded-xl border ${t.border} p-4`}>
                    <h3 className={`${t.text} font-bold mb-4 capitalize text-center p-2 ${t.colHeader} rounded-xl text-sm`}>
                        {auto && status === 'preparing' ? 'Cooking' : status.replace(/_/g, ' ')} ({statusOrders.length})
                    </h3>
                    <div className="space-y-3 max-h-[calc(100vh-300px)] overflow-y-auto">
                        {statusOrders.length === 0 ? (
                            <p className={`${t.emptyText} text-center text-sm py-4`}>No orders</p>
                        ) : (
                            statusOrders.map(order => (
                                <Card key={order.id} className={`${t.card} border`}>
                                    <CardContent className="p-3">
                                        {/* The label goes under the number when there is no room for both:
                                            the number is what staff call out. */}
                                        <div className="flex flex-wrap justify-between items-start gap-x-2 gap-y-1 mb-2">
                                            <div className="flex-shrink-0 max-w-full">
                                                <div className="flex items-center gap-1.5">
                                                    <SourceBadge order={order} />
                                                    <p className={`${t.text} font-bold truncate`}>
                                                        {order.order_number ? `#${order.order_number}` : `#${order.id.slice(0, 8)}`}
                                                    </p>
                                                </div>
                                                <p className={`${t.textMuted} text-xs mt-0.5`}>
                                                    {new Date(saleTime(order)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                    {order.table_number ? ` · ${tableLabel(order.table_number)}` : ''}
                                                    {order.guest_name ? ` · ${order.guest_name}` : ''}
                                                </p>
                                            </div>
                                            {clocked(order) && order.status !== 'ready_for_collection' ? <Badge className="bg-blue-500">Cooking</Badge> : <StatusBadge status={order.status} />}
                                        </div>
                                        
                                        <div className={`mb-3 border-t ${isDark ? 'border-white/[0.06]' : 'border-gray-100'} pt-2`}>
                                            {itemsLeft(order).map((item, idx) => (
                                                <p key={idx} className={`${t.textSub} text-sm`}>
                                                    {item.quantity}x {item.name}
                                                </p>
                                            ))}
                                        </div>

                                        <p className="text-accent-500 font-bold mb-3">{formatMoney(order.total, restaurant)}</p>
                                        {comingBack(order) && <p className={`mb-3 text-sm font-bold ${isDark ? 'text-red-300' : 'text-red-700'}`}>{comingBack(order)}</p>}
                                        {(paysLater(order) || order.kept_on_till || order.refunds?.length > 0 || clocked(order) || servedToPay(order)) && (
                                            <p className={`mb-3 text-sm font-bold ${isDark ? 'text-amber-300' : 'text-amber-700'}`}>
                                                {[clocked(order) && (minutesLeft(order, auto) > 0 ? `Done in ${minutesLeft(order, auto)} min` : 'Finishing'), servedToPay(order) && 'Served, still to pay', paysLater(order) && `To pay on ${order.pay_on}`, order.kept_on_till && 'Waiting to sync', order.refunds?.length > 0 && `${formatMoney(refundedSoFar(order).amount, restaurant)} refunded`].filter(Boolean).join(' · ')}
                                            </p>
                                        )}

                                        {/* Uber was not told about a status change - say so on the ticket. */}
                                        <UberPushWarning order={order} isDark={isDark} onRetried={refetch} />

                                        {/* Order actions.
                                            - 28px buttons were well under the touch floor, which is
                                              why these felt unresponsive rather than broken; the
                                              dialogs behind them were wired correctly all along.
                                            - Hidden once an order is finished: posUpdateOrder has no
                                              status guard, so editing a delivered order silently
                                              succeeded and rewrote a completed bill. */}
                                        {!isFinished(order) && !order.kept_on_till && (
                                        <div className="space-y-2 flex flex-col gap-1 mb-3">
                                            <div className={`grid gap-1.5 ${isUnpaid(order) ? 'grid-cols-3' : 'grid-cols-1'}`}>
                                                {!order.refunds?.length && <Button
                                                    onClick={() => guard(PERMISSIONS.ORDER_EDIT, () => setEditingOrder(order), {
                                                        label: 'edit an order',
                                                        orderId: order.id,
                                                        context: `Edit order ${order.order_number || order.id.slice(-6)}`,
                                                    })}
                                                    className="bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white text-xs h-11 rounded-xl flex-col gap-0.5"
                                                    title="Edit items, add/remove, change quantities"
                                                >
                                                    <Edit2 className="h-4 w-4" />
                                                    Edit
                                                </Button>}
                                                {/* Paid: its total is settled, so there is nothing left to split or take off. */}
                                                {isUnpaid(order) && (<>
                                                <Button
                                                    onClick={() => setSplittingOrder(order)}
                                                    className="bg-purple-600 hover:bg-purple-700 active:bg-purple-800 text-white text-xs h-11 rounded-xl flex-col gap-0.5"
                                                    title="Split bill between customers"
                                                >
                                                    <Split className="h-4 w-4" />
                                                    Split
                                                </Button>
                                                <Button
                                                    onClick={() => guard(PERMISSIONS.DISCOUNT_APPLY, () => setApplyingPromo(order), {
                                                        label: 'apply a discount',
                                                        orderId: order.id,
                                                        amount: order.total,
                                                        context: `Discount on order ${order.order_number || order.id.slice(-6)}`,
                                                    })}
                                                    className="bg-green-600 hover:bg-green-700 active:bg-green-800 text-white text-xs h-11 rounded-xl flex-col gap-0.5"
                                                    title="Apply discount or promotion"
                                                >
                                                    <Percent className="h-4 w-4" />
                                                    Promo
                                                </Button>
                                                </>)}
                                            </div>
                                            {canRefund(order) && (
                                                <Button onClick={() => startRefund(order)} title="Give money back for an item or the whole order"
                                                    className={`w-full text-xs h-11 rounded-xl border ${isDark ? 'bg-white/5 border-white/10 text-gray-200 hover:bg-white/10' : 'bg-gray-50 border-gray-200 text-gray-700 hover:bg-gray-100'}`}>
                                                    <Undo2 className="h-4 w-4 mr-1.5" />Refund
                                                </Button>
                                            )}
                                            {!order.refunds?.length && <Button
                                                onClick={() => guard(PERMISSIONS.ORDER_VOID, (ovr) => setVoidingOrder({ ...order, __override: ovr }), {
                                                    label: 'void an order',
                                                    orderId: order.id,
                                                    amount: order.total,
                                                    context: `Void order ${order.order_number || order.id.slice(-6)} - ${formatMoney(Number(order.total || 0), restaurant)}`,
                                                })}
                                                className="w-full bg-red-600/90 hover:bg-red-600 active:bg-red-700 text-white text-xs h-11 rounded-xl"
                                                title="Void / cancel this order"
                                            >
                                                <Ban className="h-4 w-4 mr-1.5" />
                                                Void
                                            </Button>}
                                        </div>
                                        )}

                                        <div className="space-y-1 flex flex-col gap-1">
                                            <Button
                                                onClick={() => again(order)}
                                                disabled={printingId === order.id}
                                                variant="outline"
                                                className={`w-full text-xs h-11 rounded-xl ${isDark ? 'bg-white/5 border-white/10 text-gray-200 hover:bg-white/10' : 'bg-gray-50 border-gray-200 text-gray-700 hover:bg-gray-100'}`}
                                                title="Print this order's ticket"
                                            >
                                                {printingId === order.id
                                                    ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                                                    : <Printer className="h-4 w-4 mr-1.5" />}
                                                Print
                                            </Button>
                                            {[hasParcelPrinter(restaurant) && ['parcel', 'Parcel ticket', ShoppingBag], hasKitchenPrinter(restaurant) && order.status !== 'pending' && ['kitchen', 'Kitchen ticket again', ChefHat]].filter(Boolean).map(([role, label, Icon]) => (
                                                <Button key={role} onClick={() => printOrder(order, { role })} disabled={printingId === order.id} variant="outline"
                                                    className={`w-full text-xs h-11 rounded-xl ${isDark ? 'bg-white/5 border-white/10 text-gray-200 hover:bg-white/10' : 'bg-gray-50 border-gray-200 text-gray-700 hover:bg-gray-100'}`}>
                                                    <Icon className="h-4 w-4 mr-1.5" />{label}
                                                </Button>
                                            ))}
                                            {paysLater(order) && (
                                                <Button onClick={() => setPayingOrder(order)}
                                                    className="pos-action w-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs h-11">
                                                    Take payment
                                                </Button>
                                            )}
                                            {status === 'pending' && (
                                                <Button
                                                    onClick={() => updateOrderStatus(order.id, 'confirmed')}
                                                    className="pos-action w-full bg-yellow-600 hover:bg-yellow-700 text-white text-xs h-11"
                                                >
                                                    {order.order_source === 'pos' ? 'Confirm' : 'Confirm & Print'}
                                                </Button>
                                            )}
                                            {status === 'confirmed' && !order.kept_on_till && (
                                                <Button
                                                    onClick={() => updateOrderStatus(order.id, 'preparing')}
                                                    className="pos-action w-full bg-blue-600 hover:bg-blue-700 text-white text-xs h-11"
                                                >
                                                    Start Preparing
                                                </Button>
                                            )}
                                            {status === 'preparing' && order.order_type !== 'delivery' && !order.kept_on_till && clocked(order) ? (
                                                <Button onClick={() => finish(order)} className="pos-action w-full bg-green-600 hover:bg-green-700 text-white text-xs h-11">
                                                    {order.order_type === 'dine_in' ? 'Served' : 'Done now'}
                                                </Button>
                                            ) : status === 'preparing' && !order.kept_on_till && (
                                                <Button
                                                    onClick={() => updateOrderStatus(order.id, order.order_type === 'delivery' ? 'out_for_delivery' : 'ready_for_collection')}
                                                    className="pos-action w-full bg-green-600 hover:bg-green-700 text-white text-xs h-11"
                                                >
                                                    {order.order_type === 'delivery' ? 'Send Out' : 'Mark Ready'}
                                                </Button>
                                            )}
                                            {/* Final step - without this the order stays in the queue forever.
                                                Delivery orders complete as 'delivered', everything else as
                                                'collected'; both are terminal so the order leaves the queue. */}
                                            {(status === 'ready' || status === 'out_for_delivery') && !paysLater(order) && !servedToPay(order) && (
                                                <Button
                                                    onClick={() => updateOrderStatus(order.id, order.order_type === 'delivery' ? 'delivered' : 'collected')}
                                                    className="pos-action w-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs h-11"
                                                >
                                                    {order.order_type === 'delivery' ? 'Mark Delivered' : 'Mark Collected'}
                                                </Button>
                                            )}
                                        </div>
                                    </CardContent>
                                </Card>
                            ))
                        )}
                    </div>
                </div>
                ))}
                </div>

                {editingOrder && (
                <OrderEditDialog
                    order={editingOrder}
                    open={!!editingOrder}
                    onClose={() => setEditingOrder(null)}
                    onUpdate={refetch}
                    restaurantId={restaurantId}
                    restaurant={restaurant}
                />
                )}

                {splittingOrder && (
                <SplitBillDialog
                    open
                    orders={[splittingOrder]}
                    title={`#${splittingOrder.order_number || splittingOrder.id.slice(0, 6)}`}
                    country={restaurant?.country}
                    onClose={() => setSplittingOrder(null)}
                    isDark={isDark}
                />
                )}

                {applyingPromo && (
                <ApplyPromotionDialog
                    open={!!applyingPromo}
                    onClose={() => setApplyingPromo(null)}
                    onApplyCoupon={handleApplyCouponToOrder}
                    restaurantId={restaurantId}
                    cartSubtotal={applyingPromo?.subtotal || applyingPromo?.total || 0}
                    customerPhone={applyingPromo?.customer_phone || applyingPromo?.phone || null}
                    customerEmail={applyingPromo?.customer_email || null}
                    hasManualDiscount={!!applyingPromo?.discount && !applyingPromo?.coupon_codes?.length && !applyingPromo?.coupon_code}
                    appliedCouponCount={Array.isArray(applyingPromo?.coupon_codes) ? applyingPromo.coupon_codes.length : (applyingPromo?.coupon_code ? 1 : 0)}
                    posTheme={posTheme}
                />
                )}

                {/* Manager override prompt. Without this rendered, guard() would
                    set state that nothing displays and the action would silently
                    never happen. */}
                {overrideDialog}

                {refundingOrder && <RefundDialog order={refundingOrder} open onClose={() => { setRefundingOrder(null); refetch(); }} restaurant={restaurant} terminal={terminal || 1} isDark={isDark} overrideToken={refundingOrder.__override} />}

                {voidingOrder && (
                <VoidOrderDialog
                    order={voidingOrder}
                    open={!!voidingOrder}
                    onClose={() => setVoidingOrder(null)}
                    onUpdate={refetch}
                    isDark={isDark}
                    overrideToken={voidingOrder?.__override}
                    restaurant={restaurant}
                />
                )}
                </div>
                );
                }