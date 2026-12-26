import React, { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { Button } from "@/components/ui/button";
import { Printer, RefreshCw, TrendingUp, DollarSign, CreditCard, Banknote, XCircle, Receipt, Calendar } from 'lucide-react';
import { toast } from 'sonner';
import { format, startOfDay, endOfDay } from 'date-fns';
import { useMoney } from '@/lib/MoneyContext';
import { usePosV2 } from '@/lib/PosDesignContext';
import { isUnpaid } from '@/lib/pos-table-logic';
import { ordersSince, saleTime } from '@/lib/salesHistory';
import POSReportNotice from './POSReportNotice';

const NO_ORDERS = [];

export default function POSEndOfDay({ restaurantId, restaurant, posTheme }) {
    const { money } = useMoney();
    const isDark = posTheme === 'dark';
    const [reportDate, setReportDate] = useState(format(new Date(), 'yyyy-MM-dd'));
    const [isPrinting, setIsPrinting] = useState(false);

    const v2 = usePosV2();
    const tClassic = {
        bg:        isDark ? 'bg-[#151720]'    : 'bg-white',
        outerBg:   isDark ? 'bg-[#0f1117]'    : 'bg-gray-50',
        border:    isDark ? 'border-white/[0.07]' : 'border-gray-200',
        text:      isDark ? 'text-white'       : 'text-gray-900',
        textMuted: isDark ? 'text-gray-400'   : 'text-gray-500',
        card:      isDark ? 'bg-[#1a1d27] border border-white/[0.07]' : 'bg-white border border-gray-200',
        divider:   isDark ? 'border-white/[0.07]' : 'border-gray-100',
        input:     isDark ? 'bg-[#0f1117] border-white/[0.07] text-white' : 'bg-white border-gray-200 text-gray-900',
    };
    const t = v2 ? { ...tClassic, bg: 'bg-pos-surface', outerBg: 'bg-pos-ground', border: 'border-pos-line', text: 'text-pos-text', textMuted: 'text-pos-muted', card: 'bg-pos-surface border border-pos-line', divider: 'border-pos-line', input: 'bg-pos-ground border-pos-line text-pos-text placeholder:text-pos-muted' } : tClassic;

    const selectedStart = startOfDay(new Date(reportDate + 'T00:00:00'));
    const selectedEnd = endOfDay(new Date(reportDate + 'T23:59:59'));

    const { data: orders = NO_ORDERS, isFetching, error: ordersError, refetch } = useQuery({
        queryKey: ['eod-orders', restaurantId, reportDate],
        // The whole day, however many orders (salesHistory.js).
        queryFn: () => ordersSince(restaurantId, selectedStart),
        staleTime: 0,
    });

    const stats = useMemo(() => {
        const dayOrders = orders.filter(o => {
            const d = new Date(saleTime(o));
            return d >= selectedStart && d <= selectedEnd;
        });

        // Must match REVENUE_STATUSES in POSReports so the Z-report and the
        // Reports screen never disagree on the same day's takings.
        // 'out_for_delivery' is included: a delivery in flight is a real sale
        // that has been paid for, and omitting it under-reported the day.
        // A table bill not yet paid is NOT takings: it has no tender (it used
        // to land under "cash" because payment_method is empty), and counting it
        // put money in the Z-report that was never taken. Shown on its own line.
        const isOpenBill = (o) => o.order_type === 'dine_in' && isUnpaid(o) && !['cancelled', 'refunded', 'refund_requested'].includes(o.status);
        const openBills = dayOrders.filter(isOpenBill);
        const completed = dayOrders.filter(o =>
            ['confirmed', 'preparing', 'ready_for_collection', 'out_for_delivery', 'delivered', 'collected'].includes(o.status)
            && !isOpenBill(o)
        );
        const cancelled = dayOrders.filter(o => o.status === 'cancelled');
        const refunded = dayOrders.filter(o => ['refunded', 'refund_requested'].includes(o.status));

        const totalSales = completed.reduce((s, o) => s + (o.total || 0), 0);
        const totalDiscount = completed.reduce((s, o) => s + (o.discount || 0), 0);
        const orderCount = completed.length;

        const byMethod = {};
        for (const o of completed) {
            const m = o.payment_method || 'cash';
            if (!byMethod[m]) byMethod[m] = { count: 0, total: 0 };
            byMethod[m].count++;
            byMethod[m].total += o.total || 0;
        }

        // Estimate cash collected & change given (best-effort from notes)
        const cashOrders = completed.filter(o => o.payment_method === 'cash');
        const cashTotal = cashOrders.reduce((s, o) => s + (o.total || 0), 0);

        return {
            totalSales,
            totalDiscount,
            orderCount,
            avgOrder: orderCount > 0 ? totalSales / orderCount : 0,
            byMethod,
            cashTotal,
            cancelled,
            refunded,
            allCompleted: completed,
            openBills,
            openBillsTotal: Math.round(openBills.reduce((s, o) => s + Number(o.total || 0), 0) * 100) / 100,
        };
    }, [orders, reportDate]);

    // Never print or show a day's total worked out from part of its orders.
    const notReady = !!ordersError || (isFetching && orders.length === 0);
    const printEOD = async () => {
        setIsPrinting(true);
        try {
            const { buildEODBytes } = await import('@/lib/escpos');
            const { printRawBytesToPosPrinter, resolvePosUtilityPrinter } = await import('@/lib/printUtils');
            const printer = resolvePosUtilityPrinter(restaurant);
            if (!printer) {
                toast.error('No printer assigned to POS Orders. Set one up in Settings > Printing.');
                setIsPrinting(false);
                return;
            }
            const eodBytes = buildEODBytes(restaurant, stats, format(new Date(reportDate), 'dd MMM yyyy'), printer);
            const printerName = await printRawBytesToPosPrinter(restaurant, eodBytes);
            toast.success(`EOD report printed via ${printerName}`);
        } catch (e) {
            toast.error('Print failed: ' + e.message);
        } finally {
            setIsPrinting(false);
        }
    };

    const PAYMENT_ICONS = {
        cash: <Banknote className="h-4 w-4 text-green-400" />,
        card: <CreditCard className="h-4 w-4 text-blue-400" />,
        apple_pay: <CreditCard className="h-4 w-4 text-purple-400" />,
        google_pay: <CreditCard className="h-4 w-4 text-yellow-400" />,
    };

    const PAYMENT_LABELS = {
        cash: 'Cash', card: 'Card', apple_pay: 'Apple Pay', google_pay: 'Google Pay',
    };

    return (
        <div className={`h-full overflow-y-auto ${t.outerBg} p-4 space-y-4`}>
            {/* Header */}
            <div className={`${t.card} rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3`}>
                <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-accent-500/15 rounded-xl flex items-center justify-center">
                        <Receipt className="h-5 w-5 text-accent-400" />
                    </div>
                    <div>
                        <h2 className={`${t.text} font-bold text-lg`}>End of Day Report</h2>
                        <p className={`${t.textMuted} text-sm`}>Daily sales summary & reconciliation</p>
                    </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                    <div className="relative flex items-center gap-2">
                        <Calendar className={`h-4 w-4 ${t.textMuted} absolute left-3 pointer-events-none`} />
                        <input
                            type="date"
                            value={reportDate}
                            onChange={e => setReportDate(e.target.value)}
                            className={`pl-9 pr-3 py-2 rounded-xl border text-sm font-medium ${t.input} focus:outline-none focus:ring-2 focus:ring-accent-500/50`}
                        />
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => refetch()} className={`h-11 ${t.textMuted}`}>
                        <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
                    </Button>
                    <Button
                        size="sm"
                        onClick={printEOD}
                        disabled={isPrinting || notReady}
                        className="h-11 bg-accent-500 hover:bg-accent-600 text-white gap-2"
                    >
                        <Printer className="h-4 w-4" />
                        {isPrinting ? 'Printing...' : 'Print Z-Report'}
                    </Button>
                </div>
            </div>

            {/* Empty state. An all-zero Z-report looks identical to a broken screen,
                and staff running end-of-day need to be sure the till genuinely took
                nothing rather than that the data failed to load. */}
            <POSReportNotice loading={isFetching && orders.length === 0} error={ordersError} onRetry={refetch} />
            {!notReady && stats.orderCount === 0 && stats.cancelled.length === 0 && (
                <div className={`${t.card} rounded-2xl p-12 text-center`}>
                    <Receipt className={`h-12 w-12 mx-auto mb-3 opacity-20 ${t.text}`} />
                    <p className={`${t.text} font-semibold`}>No orders on this date</p>
                    <p className={`${t.textMuted} text-sm mt-1`}>
                        Nothing was taken on {format(new Date(reportDate), 'dd MMM yyyy')}. Pick another date above if this looks wrong.
                    </p>
                </div>
            )}

            {/* Table bills still open on this day: not takings until paid. */}
            {stats.openBills.length > 0 && (
                <div role="status" className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm font-semibold text-amber-500">
                    {stats.openBills.length} table bill{stats.openBills.length !== 1 ? 's' : ''} still unpaid ({money(stats.openBillsTotal)}) - not counted in sales below. Take payment on the Tables screen before closing the day.
                </div>
            )}

            {/* KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                    { label: 'Total Sales', value: `${money(stats.totalSales)}`, icon: TrendingUp, color: 'text-green-400', bg: 'bg-green-500/10' },
                    { label: 'Orders', value: stats.orderCount, icon: Receipt, color: 'text-blue-400', bg: 'bg-blue-500/10' },
                    { label: 'Avg Order', value: `${money(stats.avgOrder)}`, icon: DollarSign, color: 'text-accent-400', bg: 'bg-accent-500/10' },
                    { label: 'Cancelled', value: stats.cancelled.length, icon: XCircle, color: 'text-red-400', bg: 'bg-red-500/10' },
                ].map(({ label, value, icon: Icon, color, bg }) => (
                    <div key={label} className={`${t.card} rounded-2xl p-4 flex items-center gap-3`}>
                        <div className={`w-10 h-10 ${bg} rounded-xl flex items-center justify-center flex-shrink-0`}>
                            <Icon className={`h-5 w-5 ${color}`} />
                        </div>
                        <div>
                            <p className={`${t.textMuted} text-xs`}>{label}</p>
                            <p className={`${t.text} font-bold text-lg`}>{value}</p>
                        </div>
                    </div>
                ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Payment Breakdown */}
                <div className={`${t.card} rounded-2xl p-5`}>
                    <h3 className={`${t.text} font-bold mb-4 flex items-center gap-2`}>
                        <CreditCard className="h-4 w-4 text-accent-400" /> Payment Breakdown
                    </h3>
                    {Object.keys(stats.byMethod).length === 0 ? (
                        <p className={`${t.textMuted} text-sm text-center py-6`}>No completed orders for this date</p>
                    ) : (
                        <div className="space-y-3">
                            {Object.entries(stats.byMethod).map(([method, data]) => (
                                <div key={method} className={`flex items-center justify-between py-2 border-b ${t.divider} last:border-0`}>
                                    <div className="flex items-center gap-2">
                                        {PAYMENT_ICONS[method] || <DollarSign className="h-4 w-4 text-gray-400" />}
                                        <span className={`${t.text} font-medium`}>{PAYMENT_LABELS[method] || method}</span>
                                        <span className={`${t.textMuted} text-xs`}>({data.count} orders)</span>
                                    </div>
                                    <span className={`${t.text} font-bold`}>{money(data.total)}</span>
                                </div>
                            ))}
                            <div className={`flex items-center justify-between pt-2`}>
                                <span className={`${t.text} font-bold`}>Total</span>
                                <span className="text-accent-400 font-bold text-lg">{money(stats.totalSales)}</span>
                            </div>
                            {stats.totalDiscount > 0 && (
                                <div className={`flex items-center justify-between text-sm`}>
                                    <span className={t.textMuted}>Discounts Applied</span>
                                    <span className="text-red-400 font-semibold">-{money(stats.totalDiscount)}</span>
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Cash Summary */}
                <div className={`${t.card} rounded-2xl p-5`}>
                    <h3 className={`${t.text} font-bold mb-4 flex items-center gap-2`}>
                        <Banknote className="h-4 w-4 text-green-400" /> Cash Summary
                    </h3>
                    <div className="space-y-3">
                        <div className={`flex justify-between py-2 border-b ${t.divider}`}>
                            <span className={t.textMuted}>Cash Orders</span>
                            <span className={`${t.text} font-semibold`}>{stats.byMethod?.cash?.count || 0}</span>
                        </div>
                        <div className={`flex justify-between py-2 border-b ${t.divider}`}>
                            <span className={t.textMuted}>Cash Collected</span>
                            <span className="text-green-400 font-bold text-lg">{money(stats.cashTotal)}</span>
                        </div>
                        <div className={`rounded-xl p-3 ${isDark ? 'bg-green-500/10 border border-green-500/20' : 'bg-green-50 border border-green-100'}`}>
                            <p className={`text-xs ${t.textMuted} mb-1`}>Expected in cash drawer</p>
                            <p className="text-green-400 font-bold text-xl">{money(stats.cashTotal)}</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Cancelled / Voided Orders */}
            <div className={`${t.card} rounded-2xl p-5`}>
                <h3 className={`${t.text} font-bold mb-4 flex items-center gap-2`}>
                    <XCircle className="h-4 w-4 text-red-400" />
                    Cancelled / Voided Orders
                    <span className={`ml-auto text-sm font-normal ${t.textMuted}`}>{stats.cancelled.length} total</span>
                </h3>
                {stats.cancelled.length === 0 ? (
                    <p className={`${t.textMuted} text-sm text-center py-6`}>No cancelled orders today</p>
                ) : (
                    <div className="space-y-2">
                        {stats.cancelled.map(o => (
                            <div key={o.id} className={`flex items-center justify-between py-2 px-3 rounded-xl ${isDark ? 'bg-red-500/5 border border-red-500/10' : 'bg-red-50 border border-red-100'}`}>
                                <div>
                                    <span className={`${t.text} font-semibold text-sm`}>
                                        {o.order_number || `#${o.id.slice(-6)}`}
                                    </span>
                                    {o.rejection_reason && (
                                        <p className={`${t.textMuted} text-xs mt-0.5`}>{o.rejection_reason}</p>
                                    )}
                                </div>
                                <div className="text-right">
                                    <span className="text-red-400 font-bold">{money((o.total || 0))}</span>
                                    <p className={`${t.textMuted} text-xs`}>{format(new Date(saleTime(o)), 'HH:mm')}</p>
                                </div>
                            </div>
                        ))}
                        <div className={`flex justify-between pt-2 text-sm font-semibold`}>
                            <span className={t.textMuted}>Total voided</span>
                            <span className="text-red-400">{money(stats.cancelled.reduce((s, o) => s + (o.total || 0), 0))}</span>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}