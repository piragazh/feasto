import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, ChevronDown, ChevronUp, Calendar, Filter, Printer, Loader2, History, ReceiptText, Banknote, TrendingUp, Undo2 } from 'lucide-react';
import { usePosV2 } from '@/lib/PosDesignContext';
import { PosScreenHeader, PosSegmented, PosStat, PosBadge, PosEmpty } from './POSUIKit';
import { toast } from 'sonner';
import { printOrderTicket } from '@/lib/printUtils';
import { Input } from '@/components/ui/input';
import { format, subDays, startOfDay, endOfDay } from 'date-fns';
import { useMoney } from '@/lib/MoneyContext';
import { ordersSince, saleTime } from '@/lib/salesHistory';
import POSReportNotice, { useReportConnection } from './POSReportNotice';
import { isTakings } from '@/lib/day-takings';
import { paidByText } from '@/lib/receipt-payment';
import { tableLabel } from '@/lib/pos-table-logic';
import { onTillSent } from '@/lib/tillFirst';
import { sumRevenue } from '@/lib/pos-money-logic';
import { REFUND_REASONS, refundable, refundedSoFar, refundHow, refundOf } from '@/lib/pos-refund-logic';
import { PERMISSIONS } from '@/lib/posPermissions';
import usePermissionGate from '@/lib/usePermissionGate';
import { usePosStaff } from '@/lib/PosStaffContext';
import RefundDialog from './RefundDialog';

const NO_ORDERS = [];

const STATUS_COLORS = {
    pending:               'bg-yellow-500/10 text-yellow-400 border-yellow-500/30',
    confirmed:             'bg-blue-500/10 text-blue-400 border-blue-500/30',
    preparing:             'bg-accent-500/10 text-accent-400 border-accent-500/30',
    out_for_delivery:      'bg-purple-500/10 text-purple-400 border-purple-500/30',
    ready_for_collection:  'bg-teal-500/10 text-teal-400 border-teal-500/30',
    delivered:             'bg-green-500/10 text-green-400 border-green-500/30',
    collected:             'bg-green-500/10 text-green-400 border-green-500/30',
    cancelled:             'bg-red-500/10 text-red-400 border-red-500/30',
    refunded:              'bg-gray-500/10 text-gray-400 border-gray-500/30',
};

const STATUS_LABELS = {
    pending: 'Pending', confirmed: 'Confirmed', preparing: 'Preparing',
    out_for_delivery: 'Out for Delivery', ready_for_collection: 'Ready', delivered: 'Delivered',
    collected: 'Collected', completed: 'Completed', cancelled: 'Cancelled', refunded: 'Refunded',
    refund_requested: 'Refund Req.', refund_rejected_by_restaurant: 'Refund Rejected',
};

const ORDER_TYPE_LABELS = { delivery: 'Delivery', collection: 'Collection', takeaway: 'Takeaway', dine_in: 'Dine In', phone_collection: 'Phone collection', phone_delivery: 'Phone delivery' };
// Any status or type not listed above still reads as words, not a code ("completed" -> "Completed").
const wordsOf = (code) => { const t = String(code || '').replace(/_/g, ' ').trim(); return t ? t[0].toUpperCase() + t.slice(1) : ''; };

const DATE_PRESETS = [
    { label: 'Today',      getDates: () => ({ from: startOfDay(new Date()), to: endOfDay(new Date()) }) },
    { label: 'Yesterday',  getDates: () => ({ from: startOfDay(subDays(new Date(), 1)), to: endOfDay(subDays(new Date(), 1)) }) },
    { label: 'Last 7 days',getDates: () => ({ from: startOfDay(subDays(new Date(), 6)), to: endOfDay(new Date()) }) },
    { label: 'Last 30 days',getDates: () => ({ from: startOfDay(subDays(new Date(), 29)), to: endOfDay(new Date()) }) },
    { label: 'All time',   getDates: () => ({ from: null, to: null }) },
];

const STATUS_TONE = {
    pending: 'warning', confirmed: 'info', preparing: 'accent', out_for_delivery: 'info',
    ready_for_collection: 'success', delivered: 'success', collected: 'success', completed: 'success',
    cancelled: 'danger', refunded: 'neutral', refund_requested: 'warning', refund_rejected_by_restaurant: 'danger',
};

/** Money given back at the till: how much, which way, when, who and why. */
function RefundsGiven({ order, className }) {
    const { money } = useMoney();
    if (!order.refunds?.length) return null;
    return (
        <ul className={`space-y-1 rounded-xl px-3 py-2 text-sm font-semibold ${className}`}>
            {order.refunds.map((r) => (
                <li key={r.id}>
                    Refunded {refundHow(r, money)}
                    {refundOf(r, order) && `: ${refundOf(r, order)}`}
                    <span className="block text-xs">{[format(new Date(r.at), 'dd MMM, HH:mm'), r.staff_name, r.authorised_by && `approved by ${r.authorised_by}`, REFUND_REASONS[r.reason], r.note].filter(Boolean).join(' · ')}</span>
                </li>
            ))}
        </ul>
    );
}

/** History row in the new POS design: 64px row, status chip, large total; tap to expand. */
function OrderRowV2({ order, restaurant, onRefund }) {
    const { money } = useMoney();
    const [expanded, setExpanded] = useState(false);
    const [printing, setPrinting] = useState(false);
    const reprint = async () => {
        setPrinting(true);
        try {
            const result = await printOrderTicket(order, restaurant, { role: 'receipt' });
            if (result.printed.length > 0) toast.success(`Printed via ${result.printed.map(p => p.name).join(', ')}`);
            else toast.error(`Print failed: ${result.failed[0]?.error || 'no printer set up - see Settings > Printing'}`, { duration: 6000 });
        } catch (e) {
            toast.error('Print failed: ' + (e?.message || 'unknown error'));
        } finally {
            setPrinting(false);
        }
    };
    return (
        <div className="bg-pos-surface border border-pos-line rounded-2xl overflow-hidden">
            <button onClick={() => setExpanded(p => !p)} aria-expanded={expanded}
                className="w-full min-h-[64px] flex items-center gap-4 px-4 py-3 text-left hover:bg-pos-raised transition-colors">
                <div className="min-w-0 w-40 flex-shrink-0">
                    <p className="text-base font-extrabold text-pos-text truncate">{order.order_number || `#${order.id.slice(-6).toUpperCase()}`}</p>
                    <p className="text-sm font-semibold text-pos-muted tabular-nums">{format(new Date(saleTime(order)), 'dd MMM, HH:mm')}</p>
                </div>
                <PosBadge tone={STATUS_TONE[order.status] || 'neutral'}>{STATUS_LABELS[order.status] || wordsOf(order.status)}</PosBadge>
                <span className="hidden md:block text-sm font-semibold text-pos-muted truncate">
                    {ORDER_TYPE_LABELS[order.order_type] || wordsOf(order.order_type)}{order.guest_name ? ` · ${order.guest_name}` : ''}
                </span>
                {order.status !== 'refunded' && order.refunds?.length > 0 && <PosBadge tone="neutral" className="ml-auto">{money(refundedSoFar(order).amount)} refunded</PosBadge>}
                <span className={`${order.status !== 'refunded' && order.refunds?.length > 0 ? '' : 'ml-auto '}text-lg font-extrabold tabular-nums text-pos-text`}>{money(order.total)}</span>
                {expanded ? <ChevronUp className="h-5 w-5 text-pos-muted" /> : <ChevronDown className="h-5 w-5 text-pos-muted" />}
            </button>
            {expanded && (
                <div className="border-t border-pos-line px-4 py-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_280px]">
                    <div className="space-y-2">
                        {(order.items || []).map((item, i) => (
                            <div key={i} className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                    <p className="text-sm font-bold text-pos-text">{item.quantity}× {item.name}</p>
                                    {item.customizations && Object.keys(item.customizations).length > 0 && (
                                        <p className="text-sm text-pos-muted">
                                            {Object.entries(item.customizations).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join(' · ')}
                                        </p>
                                    )}
                                </div>
                                <p className="text-sm font-bold tabular-nums text-pos-text flex-shrink-0">{money(item.price * item.quantity)}</p>
                            </div>
                        ))}
                        {order.notes && <p className="mt-2 rounded-xl pos-tone-warning px-3 py-2 text-sm font-semibold">{order.notes}</p>}
                    </div>
                    <div className="space-y-3">
                        {(order.guest_name || order.delivery_address || order.phone || order.table_number) && (
                            <div className="rounded-xl bg-pos-ground p-3 text-sm">
                                <p className="text-xs font-extrabold uppercase tracking-wider text-pos-muted mb-1">Customer</p>
                                {order.guest_name && <p className="font-bold text-pos-text">{order.guest_name}</p>}
                                {order.phone && <p className="text-pos-muted">{order.phone}</p>}
                                {order.delivery_address && <p className="text-pos-muted">{order.delivery_address}</p>}
                                {order.table_number && <p className="text-pos-muted">{tableLabel(order.table_number)}</p>}
                            </div>
                        )}
                        <div className="space-y-1 text-sm">
                            {order.discount > 0 && <div className="flex justify-between"><span className="text-pos-muted font-semibold">Discount</span><span className="pos-tone-text-success font-bold">−{money(order.discount)}</span></div>}
                            {order.delivery_fee > 0 && <div className="flex justify-between"><span className="text-pos-muted font-semibold">Delivery</span><span className="text-pos-text font-bold">{money(order.delivery_fee)}</span></div>}
                            <div className="flex justify-between items-baseline"><span className="text-pos-text font-extrabold">Total</span><span className="text-xl font-extrabold tabular-nums text-pos-text">{money(order.total)}</span></div>
                            <p className="text-pos-muted font-semibold text-right">{paidByText(order, money)}</p>
                        </div>
                        <RefundsGiven order={order} className="pos-tone-warning" />
                        {refundable(order).ok && (
                            <button type="button" onClick={() => onRefund(order)}
                                className="w-full h-12 rounded-xl border border-pos-line bg-pos-surface hover:bg-pos-ground text-pos-text text-sm font-extrabold flex items-center justify-center gap-2">
                                <Undo2 className="h-5 w-5" />Refund
                            </button>
                        )}
                        <button type="button" onClick={reprint} disabled={printing}
                            className="w-full h-12 rounded-xl border border-pos-line bg-pos-surface hover:bg-pos-ground text-pos-text text-sm font-extrabold flex items-center justify-center gap-2 disabled:opacity-50">
                            {printing ? <Loader2 className="h-5 w-5 animate-spin" /> : <Printer className="h-5 w-5" />}
                            Reprint receipt
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}

function OrderRow({ order, t, isDark, restaurant, onRefund }) {
    const { money } = useMoney();
    const [expanded, setExpanded] = useState(false);
    const [printing, setPrinting] = useState(false);

    const reprint = async () => {
        setPrinting(true);
        try {
            const result = await printOrderTicket(order, restaurant, { role: 'receipt' });
            if (result.printed.length > 0) toast.success(`Printed via ${result.printed.map(p => p.name).join(', ')}`);
            else toast.error(`Print failed: ${result.failed[0]?.error || 'no printer set up - see Settings > Printing'}`, { duration: 6000 });
        } catch (e) {
            toast.error('Print failed: ' + (e?.message || 'unknown error'));
        } finally {
            setPrinting(false);
        }
    };
    const statusClass = STATUS_COLORS[order.status] || 'bg-gray-500/10 text-gray-400 border-gray-500/30';

    return (
        <div className={`${isDark ? 'bg-[#1a1d27] border-white/[0.06]' : 'bg-white border-gray-200'} border rounded-2xl overflow-hidden transition-all`}>
            {/* Row header */}
            <button
                onClick={() => setExpanded(p => !p)}
                className="w-full flex items-center justify-between px-4 py-3 text-left gap-3"
            >
                <div className="flex items-center gap-3 min-w-0">
                    <div>
                        <p className={`${t.text} font-bold text-sm`}>
                            {order.order_number || `#${order.id.slice(-6).toUpperCase()}`}
                        </p>
                        <p className={`${t.textSub} text-xs`}>
                            {format(new Date(saleTime(order)), 'dd MMM yyyy, HH:mm')}
                        </p>
                    </div>
                    <span className={`text-[11px] font-semibold border px-2 py-0.5 rounded-full ${statusClass}`}>
                        {STATUS_LABELS[order.status] || wordsOf(order.status)}
                    </span>
                    <span className={`text-[11px] font-medium ${isDark ? 'text-gray-500' : 'text-gray-400'} capitalize hidden sm:block`}>
                        {ORDER_TYPE_LABELS[order.order_type] || wordsOf(order.order_type)}
                    </span>
                </div>

                <div className="flex items-center gap-3 flex-shrink-0">
                    {order.status !== 'refunded' && order.refunds?.length > 0 && <span className={`text-xs font-semibold ${isDark ? 'text-amber-300' : 'text-amber-700'}`}>{money(refundedSoFar(order).amount)} refunded</span>}
                    <span className={`${t.text} font-bold text-base`}>{money(order.total)}</span>
                    {expanded
                        ? <ChevronUp className={`h-4 w-4 ${t.textSub}`} />
                        : <ChevronDown className={`h-4 w-4 ${t.textSub}`} />
                    }
                </div>
            </button>

            {/* Expanded details */}
            {expanded && (
                <div className={`border-t ${isDark ? 'border-white/[0.05]' : 'border-gray-100'} px-4 py-3 space-y-3`}>
                    {/* Customer info */}
                    {(order.guest_name || order.delivery_address || order.phone || order.table_number) && (
                        <div className={`${isDark ? 'bg-white/[0.03]' : 'bg-gray-50'} rounded-xl p-3 space-y-1`}>
                            <p className={`${t.textMuted} text-[11px] font-semibold uppercase tracking-wider mb-1`}>Customer</p>
                            {order.guest_name && <p className={`${t.text} text-xs font-medium`}>{order.guest_name}</p>}
                            {order.phone && <p className={`${t.textSub} text-xs`}>{order.phone}</p>}
                            {order.delivery_address && <p className={`${t.textSub} text-xs`}>{order.delivery_address}</p>}
                            {order.table_number && <p className={`${t.textSub} text-xs`}>Table: {order.table_number}</p>}
                        </div>
                    )}

                    {/* Items */}
                    <div>
                        <p className={`${t.textMuted} text-[11px] font-semibold uppercase tracking-wider mb-2`}>Items</p>
                        <div className="space-y-1.5">
                            {(order.items || []).map((item, i) => (
                                <div key={i} className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <p className={`${t.text} text-xs font-medium`}>{item.quantity}× {item.name}</p>
                                        {item.customizations && Object.keys(item.customizations).length > 0 && (
                                            <p className={`${t.textSub} text-[11px] truncate`}>
                                                {Object.entries(item.customizations).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join(' · ')}
                                            </p>
                                        )}
                                    </div>
                                    <p className="text-accent-500 text-xs font-bold flex-shrink-0">{money((item.price * item.quantity))}</p>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Totals */}
                    <div className={`border-t ${isDark ? 'border-white/[0.05]' : 'border-gray-100'} pt-2 space-y-1`}>
                        {order.discount > 0 && (
                            <div className="flex justify-between text-xs">
                                <span className={t.textMuted}>Discount</span>
                                <span className="text-green-400">-{money(order.discount)}</span>
                            </div>
                        )}
                        {order.delivery_fee > 0 && (
                            <div className="flex justify-between text-xs">
                                <span className={t.textMuted}>Delivery</span>
                                <span className={t.text}>{money(order.delivery_fee)}</span>
                            </div>
                        )}
                        <div className="flex justify-between text-sm font-bold">
                            <span className={t.text}>Total</span>
                            <span className="text-accent-500">{money(order.total)}</span>
                        </div>
                        <p className={`${t.textMuted} text-xs text-right`}>{paidByText(order, money)}</p>
                    </div>

                    {order.notes && (
                        <div className={`${isDark ? 'bg-yellow-500/5 border-yellow-500/20' : 'bg-yellow-50 border-yellow-200'} border rounded-xl px-3 py-2`}>
                            <p className={`${isDark ? 'text-yellow-400' : 'text-yellow-700'} text-xs`}>📝 {order.notes}</p>
                        </div>
                    )}

                    <RefundsGiven order={order} className={isDark ? 'bg-amber-500/10 text-amber-300 border border-amber-500/30' : 'bg-amber-50 text-amber-800 border border-amber-200'} />
                    {refundable(order).ok && (
                        <button type="button" onClick={() => onRefund(order)}
                            className={`w-full h-11 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${isDark ? 'bg-white/5 border-white/10 text-gray-200 hover:bg-white/10' : 'bg-gray-50 border-gray-200 text-gray-700 hover:bg-gray-100'}`}>
                            <Undo2 className="h-4 w-4" />Refund
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={reprint}
                        disabled={printing}
                        className={`w-full h-11 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60 ${isDark ? 'bg-white/5 border-white/10 text-gray-200 hover:bg-white/10' : 'bg-gray-50 border-gray-200 text-gray-700 hover:bg-gray-100'}`}
                    >
                        {printing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
                        Reprint receipt
                    </button>
                </div>
            )}
        </div>
    );
}

export default function POSOrderHistory({ restaurantId, posTheme = 'dark', restaurant }) {
    const { money } = useMoney();
    const isDark = posTheme === 'dark';
    const v2 = usePosV2();
    const t = {
        text:     isDark ? 'text-white'     : 'text-gray-900',
        textMuted:isDark ? 'text-gray-400'  : 'text-gray-500',
        textSub:  isDark ? 'text-gray-500'  : 'text-gray-400',
        panel:    isDark ? 'bg-[#151720] border-white/[0.06]' : 'bg-white border-gray-200',
        input:    isDark ? 'bg-[#0f1117] border-white/[0.08] text-white placeholder-gray-500' : 'bg-gray-50 border-gray-200 text-gray-900 placeholder-gray-400',
        select:   isDark ? 'bg-[#0f1117] border-white/[0.08] text-white' : 'bg-gray-50 border-gray-200 text-gray-900',
        pill:     isDark ? 'bg-white/5 hover:bg-white/10 border-white/[0.08] text-gray-300' : 'bg-gray-100 hover:bg-gray-200 border-gray-200 text-gray-600',
        pillActive:'bg-accent-500 text-white border-accent-500',
    };

    const [datePreset, setDatePreset] = useState('Today');
    const [statusFilter, setStatusFilter] = useState('all');
    const [typeFilter, setTypeFilter] = useState('all');
    const [search, setSearch] = useState('');
    const { activeStaffMember, terminal } = usePosStaff();
    const { guard, overrideDialog } = usePermissionGate({ restaurant, activeStaffMember, terminal });
    const [refunding, setRefunding] = useState(null);   // { order, override }
    const startRefund = (order) => guard(PERMISSIONS.PAYMENT_REFUND, (override) => setRefunding({ order, override }), {
        label: 'give a refund', orderId: order.id, amount: order.total, context: `Refund on order ${order.order_number || order.id.slice(-6)}`,
    });

    const { from, to } = DATE_PRESETS.find(p => p.label === datePreset)?.getDates() || {};

    // NOTE: do NOT add a server-side created_date range filter here.
    // `created_date` is a platform-managed field and range operators ($gte/$lte)
    // against it match NOTHING through the entity filter API - verified: even
    // { created_date: { $gte: '2026-01-01' } } returns zero rows while the same
    // query without it returns orders normally. A previous version filtered
    // server-side and silently showed an empty History for every date preset.
    // Fetch the period's orders page by page and narrow by date on the client instead.
    const ordersQuery = useQuery({
        queryKey: ['pos-order-history', restaurantId, datePreset],
        queryFn: () => ordersSince(restaurantId, from || null),
        enabled: !!restaurantId,
        // Today is worth keeping live; reading a month again every 30 seconds is not.
        refetchInterval: datePreset === 'Today' ? 30000 : false,
    });
    const { data: orders = NO_ORDERS, isLoading, error: ordersError, refetch: retryOrders } = ordersQuery;
    // A sale just taken is on its way to the cloud for a second or two (src/lib/tillFirst.js).
    // Opened in that time, this list would have been without it for half a minute.
    useEffect(() => onTillSent(({ saved }) => { if (saved) retryOrders(); }), [retryOrders]);
    const { offline, staleAt } = useReportConnection(ordersQuery);

    const filtered = orders.filter(order => {
        // Date range applied client-side (see note on the query above)
        if (from || to) {
            const created = saleTime(order) ? new Date(saleTime(order)) : null;
            if (!created || isNaN(created)) return false;
            if (from && created < from) return false;
            if (to && created > to) return false;
        }
        if (statusFilter !== 'all' && order.status !== statusFilter) return false;
        if (typeFilter !== 'all' && order.order_type !== typeFilter) return false;
        if (search) {
            const s = search.toLowerCase();
            const matches = (order.order_number || '').toLowerCase().includes(s)
                || (order.guest_name || '').toLowerCase().includes(s)
                || (order.delivery_address || '').toLowerCase().includes(s)
                || order.id.toLowerCase().includes(s);
            if (!matches) return false;
        }
        return true;
    });

    const paidOrders = filtered.filter(isTakings);   // the same rule as Reports and End of day
    const totalRevenue = sumRevenue(paidOrders);     // less what was refunded on them
    const averageOrder = paidOrders.length ? paidOrders.reduce((sum, o) => sum + Number(o.total || 0), 0) / paidOrders.length : 0;   // as rung up, like End of day

    const refundWindow = (<>
        {overrideDialog}
        {refunding && <RefundDialog order={refunding.order} open onClose={() => { setRefunding(null); retryOrders(); }} restaurant={restaurant} terminal={terminal || 1} isDark={isDark} overrideToken={refunding.override} />}
    </>);

    // ── New POS design ───────────────────────────────────────────────────────────────────
    if (v2) {
        const selectCls = 'h-12 px-3 rounded-xl bg-pos-surface border border-pos-line text-sm font-bold text-pos-text outline-none focus:border-accent-500';
        return (
            <div className="flex flex-col h-full min-h-0 gap-4">
                <PosScreenHeader
                    icon={History}
                    title="Order history"
                    subtitle={offline ? datePreset : `${datePreset} · ${filtered.length} order${filtered.length === 1 ? '' : 's'}`}
                    actions={(
                        <label className="relative block w-[min(320px,32vw)]">
                            <span className="sr-only">Search orders</span>
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-pos-muted pointer-events-none" aria-hidden="true" />
                            <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Number, name or address"
                                className="w-full h-12 pl-10 pr-3 rounded-xl bg-pos-surface border border-pos-line text-base font-semibold text-pos-text placeholder:text-pos-muted outline-none focus:border-accent-500" />
                        </label>
                    )}
                />
                <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                    <PosSegmented ariaLabel="Date range" value={datePreset} onChange={setDatePreset}
                        options={DATE_PRESETS.map(p => ({ value: p.label, label: p.label }))} />
                    <div className="ml-auto flex items-center gap-2">
                        <select aria-label="Status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className={selectCls}>
                            <option value="all">All statuses</option>
                            {Object.entries(STATUS_LABELS).map(([val, label]) => <option key={val} value={val}>{label}</option>)}
                        </select>
                        <select aria-label="Order type" value={typeFilter} onChange={e => setTypeFilter(e.target.value)} className={selectCls}>
                            <option value="all">All types</option>
                            {Object.entries(ORDER_TYPE_LABELS).map(([val, label]) => <option key={val} value={val}>{label}</option>)}
                        </select>
                    </div>
                </div>
                {!offline && <div className="grid grid-cols-3 gap-3 flex-shrink-0">
                    <PosStat icon={ReceiptText} label="Orders" value={filtered.length} />
                    <PosStat icon={Banknote} tone="accent" label="Revenue" value={money(totalRevenue)} hint="Paid orders, less refunds" />
                    <PosStat icon={TrendingUp} label="Average order" value={money(averageOrder)} />
                </div>}
                <POSReportNotice offline={offline} staleAt={staleAt} error={ordersError} onRetry={retryOrders} />
                <div className="flex-1 min-h-0 overflow-y-auto space-y-2">
                    {offline ? null : isLoading ? (
                        [0, 1, 2, 3].map(i => <div key={i} className="h-16 rounded-2xl bg-pos-surface border border-pos-line animate-pulse" />)
                    ) : filtered.length === 0 ? (
                        <PosEmpty icon={Filter} title="No orders found" hint="Try another date range or clear the filters." />
                    ) : (
                        filtered.map(order => <OrderRowV2 key={order.id} order={order} restaurant={restaurant} onRefund={startRefund} />)
                    )}
                </div>
                {refundWindow}
            </div>
        );
    }

    return (
        <div className="flex flex-col h-full min-h-0 gap-3">
            {/* Filters */}
            <div className={`${t.panel} border rounded-2xl p-3 flex flex-wrap gap-2 items-center flex-shrink-0`}>
                {/* Date presets */}
                <div className="flex items-center gap-1 flex-wrap">
                    <Calendar className={`h-4 w-4 ${t.textMuted} mr-1`} />
                    {DATE_PRESETS.map(p => (
                        <button key={p.label} onClick={() => setDatePreset(p.label)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${datePreset === p.label ? t.pillActive : t.pill}`}>
                            {p.label}
                        </button>
                    ))}
                </div>

                <div className="flex items-center gap-2 ml-auto flex-wrap">
                    {/* Status filter */}
                    <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
                        className={`${t.select} border rounded-xl px-3 py-2 text-xs font-medium outline-none`}>
                        <option value="all">All Statuses</option>
                        {Object.entries(STATUS_LABELS).map(([val, label]) => <option key={val} value={val}>{label}</option>)}
                    </select>

                    {/* Order type filter */}
                    <select value={typeFilter} onChange={e => setTypeFilter(e.target.value)}
                        className={`${t.select} border rounded-xl px-3 py-2 text-xs font-medium outline-none`}>
                        <option value="all">All Types</option>
                        {Object.entries(ORDER_TYPE_LABELS).map(([val, label]) => <option key={val} value={val}>{label}</option>)}
                    </select>

                    {/* Search */}
                    <div className="relative">
                        <Search className={`absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 ${t.textSub}`} />
                        <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search orders..."
                            className={`${t.input} h-9 pl-8 rounded-xl text-xs w-44 focus:ring-0`} />
                    </div>
                </div>
            </div>

            {/* Summary bar */}
            {!offline && <div className={`${t.panel} border rounded-2xl px-4 py-2.5 flex items-center gap-6 flex-shrink-0`}>
                <div>
                    <p className={`${t.textMuted} text-[11px] font-semibold uppercase tracking-wider`}>Orders</p>
                    <p className={`${t.text} font-bold text-lg`}>{filtered.length}</p>
                </div>
                <div>
                    <p className={`${t.textMuted} text-[11px] font-semibold uppercase tracking-wider`}>Revenue</p>
                    <p className="text-accent-500 font-bold text-lg">{money(totalRevenue)}</p>
                </div>
                <div>
                    <p className={`${t.textMuted} text-[11px] font-semibold uppercase tracking-wider`}>Avg. Order</p>
                    <p className={`${t.text} font-bold text-lg`}>{money(averageOrder)}</p>
                </div>
            </div>}

            {/* Order list */}
            <POSReportNotice offline={offline} staleAt={staleAt} error={ordersError} onRetry={retryOrders} />
            <div className="flex-1 min-h-0 overflow-y-auto space-y-2 scrollbar-hide">
                {offline ? null : isLoading ? (
                    <div className="flex items-center justify-center h-40">
                        <div className="w-8 h-8 rounded-full border-4 border-accent-500/30 border-t-accent-500 animate-spin" />
                    </div>
                ) : filtered.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-40 text-center">
                        <Filter className={`h-8 w-8 ${t.textSub} mb-2`} />
                        <p className={`${t.textMuted} text-sm font-medium`}>No orders found</p>
                        <p className={`${t.textSub} text-xs mt-1`}>Try adjusting your filters</p>
                    </div>
                ) : (
                    filtered.map(order => <OrderRow key={order.id} order={order} t={t} isDark={isDark} restaurant={restaurant} onRefund={startRefund} />)
                )}
            </div>
            {refundWindow}
        </div>
    );
}