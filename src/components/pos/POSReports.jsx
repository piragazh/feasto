import React, { useState, useMemo } from 'react';
import { base44 } from '@/api/base44Client';
import { useQuery } from '@tanstack/react-query';
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { BarChart, Bar, LineChart, Line, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Download, TrendingUp, Clock, DollarSign, Printer, FileText, Banknote, ReceiptText } from 'lucide-react';
import { usePosV2 } from '@/lib/PosDesignContext';
import { PosSegmented, PosButton, PosStat } from './POSUIKit';
import { generateReportPDF } from '@/lib/generatePDF';
import { toast } from 'sonner';
import moment from 'moment';
import { dayTakings, refundsGiven } from '@/lib/day-takings';
import { useMoney } from '@/lib/MoneyContext';
import { hourlySales } from '@/lib/pos-report-logic';
import { salesAndRefunds, saleTime } from '@/lib/salesHistory';
import POSReportNotice, { useReportConnection } from './POSReportNotice';
import { getRestaurantTimeZone } from '@/lib/region';

const NO_ORDERS = [];
const COLORS = ['#f97316', '#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899'];

const PRESETS = [
    { label: 'Today', key: 'today', start: () => moment().startOf('day'), end: () => moment().endOf('day') },
    { label: 'Yesterday', key: 'yesterday', start: () => moment().subtract(1, 'days').startOf('day'), end: () => moment().subtract(1, 'days').endOf('day') },
    { label: 'This Week', key: 'week', start: () => moment().startOf('isoWeek'), end: () => moment().endOf('isoWeek') },
    { label: 'Last Week', key: 'lastweek', start: () => moment().subtract(1, 'weeks').startOf('isoWeek'), end: () => moment().subtract(1, 'weeks').endOf('isoWeek') },
    { label: 'This Month', key: 'month', start: () => moment().startOf('month'), end: () => moment().endOf('month') },
    { label: 'Last Month', key: 'lastmonth', start: () => moment().subtract(1, 'months').startOf('month'), end: () => moment().subtract(1, 'months').endOf('month') },
    { label: 'Custom', key: 'custom', start: null, end: null },
];

export default function POSReports({ restaurantId, posTheme = 'dark' }) {
    const { money } = useMoney();
    const isDark = posTheme === 'dark';
    const v2 = usePosV2();
    // New POS design: POS tokens; chart colours are the same tokens as hex,
    // because chart libraries draw with SVG attributes that can't read CSS variables.
    const tV2 = {
        panel: 'bg-pos-surface border-pos-line', label: 'text-pos-muted', text: 'text-pos-text', subtext: 'text-pos-muted',
        inactivBtn: 'bg-pos-surface hover:bg-pos-ground text-pos-text border border-pos-line',
        input: 'bg-pos-surface border-pos-line text-pos-text',
        tabActive: 'text-pos-text border-accent-500', tabInactive: 'text-pos-muted hover:text-pos-text', tabBorder: 'border-pos-line',
        chartGrid: isDark ? '#2e323a' : '#e3e1dc', chartAxis: isDark ? '#a9adb6' : '#5c5953',
        chartTip: isDark ? { backgroundColor: '#1a1d22', border: '1px solid #2e323a', borderRadius: 12 } : { backgroundColor: '#fff', border: '1px solid #e3e1dc', borderRadius: 12 },
        chartTipLabel: isDark ? { color: '#f1f1ef' } : { color: '#1b1a18' },
        row: 'border-pos-line hover:bg-pos-raised', badge: 'bg-pos-ground text-pos-text text-xs',
    };
    const t = v2 ? tV2 : {
        panel:      isDark ? 'bg-gray-800 border-gray-700'   : 'bg-white border-gray-200',
        label:      isDark ? 'text-gray-400'                  : 'text-gray-500',
        text:       isDark ? 'text-white'                     : 'text-gray-900',
        subtext:    isDark ? 'text-gray-300'                  : 'text-gray-600',
        inactivBtn: isDark ? 'bg-gray-700 hover:bg-gray-600 text-gray-300 border border-gray-600' : 'bg-gray-100 hover:bg-gray-200 text-gray-600 border border-gray-200',
        input:      isDark ? 'bg-gray-700 border-gray-600 text-white' : 'bg-gray-50 border-gray-300 text-gray-900',
        tabActive:  isDark ? 'text-accent-400 border-accent-400'  : 'text-accent-500 border-accent-500',
        tabInactive:isDark ? 'text-gray-400 hover:text-white'      : 'text-gray-500 hover:text-gray-900',
        tabBorder:  isDark ? 'border-gray-700'                     : 'border-gray-200',
        chartGrid:  isDark ? '#374151' : '#e5e7eb',
        chartAxis:  isDark ? '#9ca3af' : '#6b7280',
        chartTip:   isDark ? { backgroundColor: '#1f2937', border: '1px solid #374151' } : { backgroundColor: '#fff', border: '1px solid #e5e7eb' },
        chartTipLabel: isDark ? { color: '#fff' } : { color: '#111' },
        row:        isDark ? 'border-gray-700/50 hover:bg-gray-700/30' : 'border-gray-100 hover:bg-gray-50',
        badge:      isDark ? 'bg-gray-700 text-gray-300 text-xs'      : 'bg-gray-100 text-gray-600 text-xs',
    };
    const [preset, setPreset] = useState('today');
    const [startDate, setStartDate] = useState(moment().format('YYYY-MM-DD'));
    const [endDate, setEndDate] = useState(moment().format('YYYY-MM-DD'));
    const [isPrinting, setIsPrinting] = useState(false);
    const [activeChart, setActiveChart] = useState('sales'); // sales | items | hours | status

    const effectiveStart = useMemo(() => {
        if (preset === 'custom') return moment(startDate).startOf('day');
        const p = PRESETS.find(x => x.key === preset);
        return p?.start?.() || moment().startOf('day');
    }, [preset, startDate]);

    const effectiveEnd = useMemo(() => {
        if (preset === 'custom') return moment(endDate).endOf('day');
        const p = PRESETS.find(x => x.key === preset);
        return p?.end?.() || moment().endOf('day');
    }, [preset, endDate]);

    // Every order of the period, however many (salesHistory.js).
    const periodStart = effectiveStart.valueOf();
    const ordersQuery = useQuery({
        queryKey: ['pos-reports-orders', restaurantId, periodStart],
        queryFn: () => salesAndRefunds(restaurantId, new Date(periodStart)),
        enabled: !!restaurantId && Number.isFinite(periodStart),
    });
    const { data: loaded, isFetching: ordersLoading, error: ordersError, refetch: retryOrders } = ordersQuery;
    const orders = loaded?.orders || NO_ORDERS;
    const { offline, staleAt } = useReportConnection(ordersQuery);
    const notReady = offline || (orders.length === 0 && (!!ordersError || ordersLoading));

    const { data: restaurant } = useQuery({
        queryKey: ['restaurant-for-report', restaurantId],
        queryFn: async () => {
            const r = await base44.entities.Restaurant.filter({ id: restaurantId });
            return r[0];
        },
        enabled: !!restaurantId,
    });

    // What counts - no cancelled, refunded or still-unpaid orders - and how a split
    // payment is shared out are in day-takings.js, the same as End of Day.
    const takings = useMemo(() => dayTakings(orders.filter(order => moment(saleTime(order)).isBetween(effectiveStart, effectiveEnd, null, '[]')), refundsGiven(loaded?.refunded, effectiveStart.toDate(), effectiveEnd.toDate())), [orders, loaded, effectiveStart, effectiveEnd]);
    // Taken off revenue on the day they were given; the breakdowns below are of the sales.
    const refunds = takings.refunds;
    const filteredOrders = takings.paid;
    const totalRevenue = takings.totalSales;
    const cashRevenue = takings.cashTotal;
    const cardRevenue = takings.cardTotal;
    const averageOrder = takings.avgOrder;

    const salesData = useMemo(() => {
        const map = {};
        filteredOrders.forEach(o => {
            const day = moment(saleTime(o)).format('MMM DD');
            map[day] = (map[day] || 0) + (o.total || 0);
        });
        for (const r of refunds.list) {
            const day = moment(r.at).format('MMM DD');
            map[day] = (map[day] || 0) - Number(r.amount || 0);
        }
        return Object.entries(map).map(([date, total]) => ({ date, total: parseFloat(total.toFixed(2)) }));
    }, [filteredOrders, refunds]);

    const menuItemsData = useMemo(() => {
        const map = {};
        filteredOrders.forEach(o => {
            o.items?.forEach(item => {
                if (!map[item.name]) map[item.name] = { name: item.name, count: 0, revenue: 0 };
                map[item.name].count += item.quantity;
                map[item.name].revenue += item.price * item.quantity;
            });
        });
        return Object.values(map).sort((a, b) => b.count - a.count).slice(0, 10);
    }, [filteredOrders]);

    // Hourly sales on the restaurant's own clock (see pos-report-logic.js).
    const hourly = useMemo(() => hourlySales(filteredOrders, getRestaurantTimeZone(restaurant), saleTime), [filteredOrders, restaurant]);

    const statusData = useMemo(() => {
        const map = {};
        filteredOrders.forEach(o => {
            map[o.status || 'unknown'] = (map[o.status || 'unknown'] || 0) + 1;
        });
        return Object.entries(map).map(([name, value]) => ({ name, value }));
    }, [filteredOrders]);

    const orderTypeData = useMemo(() => {
        const map = {};
        filteredOrders.forEach(o => {
            const t = o.order_type || 'unknown';
            map[t] = (map[t] || 0) + 1;
        });
        return Object.entries(map).map(([name, value]) => ({ name, value }));
    }, [filteredOrders]);

    const peakHour = hourly.peak ? hourly.peak.range : 'N/A';

    const reportLabel = preset === 'custom'
        ? `${startDate} to ${endDate}`
        : PRESETS.find(p => p.key === preset)?.label || '';

    // ─── Export PDF ────────────────────────────────────────────────────────────
    const exportPDF = () => {
        generateReportPDF({
            title: `POS Report – ${restaurant?.name || ''}`,
            subtitle: reportLabel,
            metrics: [
                { label: 'Total Orders', value: filteredOrders.length },
                { label: 'Total Revenue', value: `${money(totalRevenue)}` },
                ...(refunds.count > 0 ? [{ label: 'Refunds (taken off)', value: `${money(refunds.total)}` }] : []),
                ...(takings.service.total > 0 ? [{ label: 'Service charge (not in revenue)', value: `${money(takings.service.total)}` }] : []),
                { label: 'Cash Revenue', value: `${money(cashRevenue)}` },
                { label: 'Card Revenue', value: `${money(cardRevenue)}` },
                { label: 'Average Order', value: `${money(averageOrder)}` },
                { label: 'Peak Hour', value: peakHour },
            ],
            tables: [
                {
                    title: 'Top Menu Items',
                    headers: ['Item', 'Qty', 'Revenue', 'Avg'],
                    rows: menuItemsData.map(i => [i.name, i.count, `${money(i.revenue)}`, `${money((i.revenue / i.count))}`]),
                },
                {
                    title: 'Daily Sales',
                    headers: ['Date', 'Revenue'],
                    rows: salesData.map(d => [d.date, `${money(d.total)}`]),
                },
                {
                    title: hourly.days > 1 ? `Hourly Sales (${hourly.days} days)` : 'Hourly Sales',
                    headers: hourly.days > 1 ? ['Hour', 'Orders', 'Revenue', 'Avg / day', '% of sales'] : ['Hour', 'Orders', 'Revenue', 'Avg order', '% of sales'],
                    rows: hourly.rows.map(r => [r.range, r.orders, money(r.revenue), money(hourly.days > 1 ? r.perDay : r.avgOrder), `${r.share}%`]),
                },
            ],
            filename: `pos-report-${reportLabel.replace(/ /g, '-')}.pdf`,
        });
    };

    // ─── Export CSV ────────────────────────────────────────────────────────────
    const exportCSV = () => {
        const rows = [
            [`POS Report - ${reportLabel}`],
            [],
            ['Summary'],
            ['Total Orders', filteredOrders.length],
            ['Total Revenue', `${money(totalRevenue)}`],
            ...(refunds.count > 0 ? [['Refunds (taken off)', `${money(refunds.total)}`]] : []),
            ...(takings.service.total > 0 ? [['Service charge (not in revenue)', `${money(takings.service.total)}`]] : []),
            ['Cash Revenue', `${money(cashRevenue)}`],
            ['Card Revenue', `${money(cardRevenue)}`],
            ['Average Order', `${money(averageOrder)}`],
            ['Peak Hour', peakHour],
            [],
            ['Top Menu Items', 'Qty', 'Revenue'],
            ...menuItemsData.map(i => [i.name, i.count, `${money(i.revenue)}`]),
            [],
            ['Daily Sales'],
            ['Date', 'Revenue'],
            ...salesData.map(d => [d.date, `${money(d.total)}`]),
            [],
            ['Hourly Sales' + (hourly.days > 1 ? ` (summed over ${hourly.days} days)` : '')],
            ['Hour', 'Orders', 'Revenue', 'Avg order', 'Avg per day', '% of sales'],
            ...hourly.rows.map(r => [r.range, r.orders, money(r.revenue), money(r.avgOrder), money(r.perDay), `${r.share}%`]),
        ];
        const cell = (v) => { const x = String(v ?? ''); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
        const csv = rows.map(r => r.map(cell).join(',')).join('\n');
        const blob = new Blob([csv], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `pos-report-${reportLabel.replace(/ /g, '-')}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        toast.success('CSV exported');
    };

    // ─── Print to Thermal Printer ──────────────────────────────────────────────
    const printReport = async () => {
        setIsPrinting(true);
        try {
            const { buildReportBytes } = await import('@/lib/escpos');
            const { printRawBytesToPosPrinter, resolvePosUtilityPrinter } = await import('@/lib/printUtils');
            const printer = resolvePosUtilityPrinter(restaurant);
            if (!printer) {
                toast.error('No printer assigned to POS Orders. Set one up in Settings > Printing.');
                return;
            }
            const reportBytes = buildReportBytes(restaurant, {
                reportLabel,
                filteredOrders,
                totalRevenue,
                refunds,
                cashRevenue,
                cardRevenue,
                averageOrder,
                peakHour,
                orderTypeData,
                menuItemsData,
                salesData,
            }, printer);
            const printerName = await printRawBytesToPosPrinter(restaurant, reportBytes);
            toast.success(`Report printed via ${printerName}`);
        } catch (e) {
            toast.error(`Print failed: ${e.message}`);
        } finally {
            setIsPrinting(false);
        }
    };

    return (
        <div className={v2 ? 'space-y-4' : 'space-y-4 max-h-[calc(100vh-200px)] overflow-y-auto pb-6'}>
            <POSReportNotice offline={offline} staleAt={staleAt} loading={ordersLoading && orders.length === 0} error={ordersError} onRetry={retryOrders} />

            {/* ── Filter Bar ── */}
            {v2 ? (
                <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                        <PosSegmented ariaLabel="Report period" value={preset} onChange={setPreset}
                            options={PRESETS.map(p => ({ value: p.key, label: p.label }))} />
                        <div className="ml-auto flex items-center gap-2">
                            <PosButton variant="secondary" size="lg" icon={Download} onClick={exportCSV}>CSV</PosButton>
                            <PosButton variant="secondary" size="lg" icon={FileText} onClick={exportPDF}>PDF</PosButton>
                            <PosButton variant="primary" size="lg" icon={Printer} onClick={printReport} disabled={isPrinting}>{isPrinting ? 'Printing…' : 'Print report'}</PosButton>
                        </div>
                    </div>
                    {preset === 'custom' && (
                        <div className="flex flex-wrap gap-3">
                            <label className="text-sm font-bold text-pos-muted">From
                                <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)}
                                    className="block mt-1 h-12 px-3 rounded-xl bg-pos-surface border border-pos-line text-base font-semibold text-pos-text" />
                            </label>
                            <label className="text-sm font-bold text-pos-muted">To
                                <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)}
                                    className="block mt-1 h-12 px-3 rounded-xl bg-pos-surface border border-pos-line text-base font-semibold text-pos-text" />
                            </label>
                        </div>
                    )}
                    <p className="text-sm font-semibold text-pos-muted">
                        {offline ? '' : `${filteredOrders.length} orders · `}{effectiveStart.format('DD MMM YYYY')} → {effectiveEnd.format('DD MMM YYYY')}
                    </p>
                </div>
            ) : (
            <div className={`${t.panel} rounded-xl border p-4`}>
                <div className="flex flex-wrap gap-2 mb-3">
                    {PRESETS.map(p => (
                        <Button
                            key={p.key}
                            size="sm"
                            onClick={() => setPreset(p.key)}
                            className={`h-11 px-4 font-bold text-sm ${
                                preset === p.key
                                    ? 'bg-accent-500 hover:bg-accent-600 text-white'
                                    : t.inactivBtn
                            }`}
                        >
                            {p.label}
                        </Button>
                    ))}
                </div>

                {preset === 'custom' && (
                    <div className="flex flex-wrap gap-3 mt-2">
                        <div>
                            <label className={`${t.label} text-xs block mb-1`}>From</label>
                            <Input type="date" value={startDate} onChange={e => setStartDate(e.target.value)}
                                className={`${t.input} h-9 w-40`} />
                        </div>
                        <div>
                            <label className={`${t.label} text-xs block mb-1`}>To</label>
                            <Input type="date" value={endDate} onChange={e => setEndDate(e.target.value)}
                                className={`${t.input} h-9 w-40`} />
                        </div>
                    </div>
                )}

                <div className="flex items-center gap-2 mt-3">
                    <span className={`${t.label} text-xs flex-1`}>
                        {offline ? '' : `${filteredOrders.length} orders · `}{effectiveStart.format('DD MMM YYYY')} → {effectiveEnd.format('DD MMM YYYY')}
                    </span>
                    <Button onClick={exportCSV} size="sm" className="bg-green-700 hover:bg-green-600 text-white h-11 px-3">
                        <Download className="h-3.5 w-3.5 mr-1.5" /> CSV
                    </Button>
                    <Button onClick={exportPDF} size="sm" className="bg-accent-600 hover:bg-accent-500 text-white h-11 px-3">
                        <FileText className="h-3.5 w-3.5 mr-1.5" /> PDF
                    </Button>
                    <Button onClick={printReport} disabled={isPrinting} size="sm"
                        className="bg-blue-700 hover:bg-blue-600 text-white h-11 px-3">
                        <Printer className="h-3.5 w-3.5 mr-1.5" />
                        {isPrinting ? 'Printing...' : 'Print Report'}
                    </Button>
                </div>
            </div>
            )}

            {!notReady && (<>
            {/* ── KPI Cards ── */}
            {v2 ? (
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                    <PosStat icon={Banknote} tone="success" label="Revenue" value={money(totalRevenue)} />
                    <PosStat icon={ReceiptText} tone="info" label="Orders" value={filteredOrders.length} />
                    <PosStat icon={TrendingUp} tone="accent" label="Avg order" value={money(averageOrder)} />
                    <PosStat icon={DollarSign} tone="warning" label="Cash" value={money(cashRevenue)} />
                    <PosStat icon={Clock} label="Peak hour" value={peakHour} />
                </div>
            ) : (
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                {[
                    { label: 'Revenue', value: `${money(totalRevenue)}`, icon: DollarSign, color: 'text-green-400' },
                    { label: 'Orders', value: filteredOrders.length, icon: TrendingUp, color: 'text-blue-400' },
                    { label: 'Avg Order', value: `${money(averageOrder)}`, icon: DollarSign, color: 'text-accent-400' },
                    { label: 'Cash', value: `${money(cashRevenue)}`, icon: DollarSign, color: 'text-yellow-400' },
                    { label: 'Peak Hour', value: peakHour, icon: Clock, color: 'text-purple-400' },
                ].map(({ label, value, icon: Icon, color }) => (
                    <Card key={label} className={`${t.panel} border`}>
                        <CardContent className="p-4">
                            <p className={`${t.label} text-xs mb-1`}>{label}</p>
                            <div className="flex items-center gap-2">
                                <Icon className={`h-5 w-5 ${color}`} />
                                <p className={`text-xl font-bold ${t.text}`}>{value}</p>
                            </div>
                        </CardContent>
                    </Card>
                ))}
            </div>
            )}

            {refunds.count > 0 && (
                <p role="status" className={`rounded-2xl border px-4 py-3 text-sm font-semibold ${v2 ? 'border-pos-line bg-pos-surface text-pos-text' : `${t.panel} ${t.text}`}`}>
                    Refunds: {money(refunds.total)} given back ({refunds.count}), already taken off revenue, cash and card. Items and hours below show sales before refunds.
                </p>
            )}

            {takings.service.total > 0 && (
                <p role="status" data-service-line="" className={`rounded-2xl border px-4 py-3 text-sm font-semibold ${v2 ? 'border-pos-line bg-pos-surface text-pos-text' : `${t.panel} ${t.text}`}`}>
                    Service charge: {money(takings.service.total)} taken on top, not counted in revenue.
                </p>
            )}

            {/* Empty state. Without it the page shows a full set of £0.00 KPI cards
                and blank charts, which reads as broken rather than "no trade in
                this period" - especially on a newly-opened site. */}
            {filteredOrders.length === 0 && (
                <div className={`${t.panel} rounded-xl border p-12 text-center`}>
                    <TrendingUp className={`h-12 w-12 mx-auto mb-3 opacity-20 ${t.text}`} />
                    <p className={`${t.text} font-semibold`}>No orders in this period</p>
                    <p className={`${t.label} text-sm mt-1`}>
                        Try a wider date range, or check back once you&rsquo;ve taken some orders.
                    </p>
                </div>
            )}

            {/* ── Chart Tabs ── */}
            {filteredOrders.length > 0 && (
            <div className={`${t.panel} rounded-xl border`}>
                <div className={`flex border-b ${t.tabBorder}`}>
                    {[
                        { key: 'sales', label: 'Sales Trend' },
                        { key: 'items', label: 'Top Items' },
                        { key: 'hours', label: 'Hourly Sales' },
                        { key: 'type', label: 'Order Types' },
                    ].map(tab => (
                        <button key={tab.key} onClick={() => setActiveChart(tab.key)}
                            className={`flex-1 py-2.5 text-sm font-semibold transition-colors ${
                                activeChart === tab.key
                                    ? `${t.tabActive} border-b-2`
                                    : t.tabInactive
                            }`}>
                            {tab.label}
                        </button>
                    ))}
                </div>
                <div className="p-4">
                    {activeChart === 'sales' && (
                        <ResponsiveContainer width="100%" height={260}>
                            <LineChart data={salesData}>
                                <CartesianGrid strokeDasharray="3 3" stroke={t.chartGrid} />
                                <XAxis dataKey="date" stroke={t.chartAxis} tick={{ fontSize: 12 }} />
                                <YAxis stroke={t.chartAxis} tick={{ fontSize: 12 }} />
                                <Tooltip contentStyle={t.chartTip} labelStyle={t.chartTipLabel} formatter={v => [`${money(v)}`, 'Revenue']} />
                                <Line type="monotone" dataKey="total" stroke="#f97316" strokeWidth={2} dot={{ r: 4 }} />
                            </LineChart>
                        </ResponsiveContainer>
                    )}
                    {activeChart === 'items' && (
                        <ResponsiveContainer width="100%" height={260}>
                            <BarChart data={menuItemsData}>
                                <CartesianGrid strokeDasharray="3 3" stroke={t.chartGrid} />
                                <XAxis dataKey="name" stroke={t.chartAxis} angle={-30} textAnchor="end" height={70} tick={{ fontSize: 12 }} />
                                <YAxis stroke={t.chartAxis} tick={{ fontSize: 12 }} />
                                <Tooltip contentStyle={t.chartTip} labelStyle={t.chartTipLabel} />
                                <Bar dataKey="count" fill="#f97316" name="Qty" />
                            </BarChart>
                        </ResponsiveContainer>
                    )}
                    {activeChart === 'hours' && (
                        <ResponsiveContainer width="100%" height={260}>
                            <BarChart data={hourly.rows}>
                                <CartesianGrid strokeDasharray="3 3" stroke={t.chartGrid} />
                                <XAxis dataKey="label" stroke={t.chartAxis} tick={{ fontSize: 12 }} />
                                <YAxis stroke={t.chartAxis} tick={{ fontSize: 12 }} />
                                <Tooltip contentStyle={t.chartTip} labelStyle={t.chartTipLabel}
                                    labelFormatter={(l, p) => p?.[0]?.payload?.range || l}
                                    formatter={(v, name, item) => [money(v), `Revenue · ${item?.payload?.orders || 0} orders`]} />
                                <Bar dataKey="revenue" fill="#3b82f6" name="Revenue" radius={[6, 6, 0, 0]} />
                            </BarChart>
                        </ResponsiveContainer>
                    )}
                    {activeChart === 'type' && (
                        <ResponsiveContainer width="100%" height={260}>
                            <PieChart>
                                <Pie data={orderTypeData} cx="50%" cy="50%" outerRadius={100}
                                    labelLine={false}
                                    label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}
                                    dataKey="value">
                                    {orderTypeData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                                </Pie>
                                <Tooltip contentStyle={t.chartTip} labelStyle={t.chartTipLabel} />
                            </PieChart>
                        </ResponsiveContainer>
                    )}
                </div>
            </div>
            )}

            {/* ── Payment Method Split ── */}
            <div className="grid grid-cols-2 gap-3">
                <Card className={`${t.panel} border`}>
                    <CardHeader className="pb-2 pt-4 px-4">
                        <CardTitle className={`${t.text} text-sm`}>Payment Methods</CardTitle>
                    </CardHeader>
                    <CardContent className="px-4 pb-4">
                        {[['cash', cashRevenue], ['card', cardRevenue]].map(([method, rev]) => {
                            const pct = totalRevenue > 0 ? (rev / totalRevenue * 100).toFixed(0) : 0;
                            return (
                                <div key={method} data-pay={method} className="flex items-center gap-3 mb-2">
                                    <div className={`w-3 h-3 rounded-full ${method === 'cash' ? 'bg-green-400' : 'bg-blue-400'}`} />
                                    <span className={`${t.subtext} text-sm capitalize flex-1`}>{method}</span>
                                    <span className={`${t.text} font-bold text-sm`}>{money(rev)}</span>
                                    <Badge className={t.badge}>{pct}%</Badge>
                                </div>
                            );
                        })}
                    </CardContent>
                </Card>

                <Card className={`${t.panel} border`}>
                    <CardHeader className="pb-2 pt-4 px-4">
                        <CardTitle className={`${t.text} text-sm`}>Order Types</CardTitle>
                    </CardHeader>
                    <CardContent className="px-4 pb-4">
                        {orderTypeData.map((ot, i) => (
                            <div key={ot.name} className="flex items-center gap-3 mb-2">
                                <div className="w-3 h-3 rounded-full" style={{ backgroundColor: COLORS[i % COLORS.length] }} />
                                <span className={`${t.subtext} text-sm capitalize flex-1`}>{ot.name.replace('_', ' ')}</span>
                                <span className={`${t.text} font-bold text-sm`}>{ot.value}</span>
                            </div>
                        ))}
                    </CardContent>
                </Card>
            </div>

            {/* ── Hourly Sales Table ── */}
            {hourly.rows.length > 0 && (
            <Card className={`${t.panel} border`}>
                <CardHeader className="pb-2">
                    <CardTitle className={`${t.text} text-sm`}>
                        Hourly Sales{hourly.days > 1 ? ` · ${hourly.days} days combined` : ''}{hourly.peak ? ` · busiest ${hourly.peak.range}` : ''}
                    </CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                    <div className="overflow-x-auto">
                        <table className="w-full">
                            <thead>
                                <tr className={`border-b ${t.tabBorder}`}>
                                    <th className={`text-left ${t.label} text-xs py-2 px-4`}>Hour</th>
                                    <th className={`text-right ${t.label} text-xs py-2 px-4`}>Orders</th>
                                    <th className={`text-right ${t.label} text-xs py-2 px-4`}>Revenue</th>
                                    <th className={`text-right ${t.label} text-xs py-2 px-4`}>Avg order</th>
                                    {hourly.days > 1 && <th className={`text-right ${t.label} text-xs py-2 px-4`}>Avg / day</th>}
                                    <th className={`text-left ${t.label} text-xs py-2 px-4 w-1/3`}>Share of sales</th>
                                </tr>
                            </thead>
                            <tbody>
                                {hourly.rows.map(r => (
                                    <tr key={r.hour} className={`border-b ${t.row} ${r.orders === 0 ? 'opacity-60' : ''}`}>
                                        <td className={`${t.text} text-sm py-2 px-4 tabular-nums font-semibold`}>{r.range}{hourly.peak?.hour === r.hour ? ' ★' : ''}</td>
                                        <td className={`${t.text} text-sm text-right py-2 px-4 tabular-nums`}>{r.orders}</td>
                                        <td className={`${t.text} text-sm text-right py-2 px-4 tabular-nums font-bold`}>{money(r.revenue)}</td>
                                        <td className={`${t.subtext} text-sm text-right py-2 px-4 tabular-nums`}>{r.orders ? money(r.avgOrder) : '–'}</td>
                                        {hourly.days > 1 && <td className={`${t.subtext} text-sm text-right py-2 px-4 tabular-nums`}>{money(r.perDay)}</td>}
                                        <td className="py-2 px-4">
                                            <div className="flex items-center gap-2">
                                                <div className={`flex-1 h-2 rounded-full ${v2 ? 'bg-pos-ground' : isDark ? 'bg-gray-700' : 'bg-gray-100'}`}>
                                                    <div className="h-2 rounded-full bg-blue-500" style={{ width: `${Math.min(100, r.share)}%` }} />
                                                </div>
                                                <span className={`${t.subtext} text-xs tabular-nums w-12 text-right`}>{r.share}%</span>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </CardContent>
            </Card>
            )}

            {/* ── Top Items Table ── */}
            <Card className={`${t.panel} border`}>
                <CardHeader className="pb-2">
                    <CardTitle className={`${t.text} text-sm`}>Menu Item Breakdown</CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                    <div className="overflow-x-auto">
                        <table className="w-full">
                            <thead>
                                <tr className={`border-b ${t.tabBorder}`}>
                                    <th className={`text-left ${t.label} text-xs py-2 px-4`}>Item</th>
                                    <th className={`text-right ${t.label} text-xs py-2 px-4`}>Qty</th>
                                    <th className={`text-right ${t.label} text-xs py-2 px-4`}>Revenue</th>
                                    <th className={`text-right ${t.label} text-xs py-2 px-4`}>Avg</th>
                                </tr>
                            </thead>
                            <tbody>
                                {menuItemsData.map((item, idx) => (
                                    <tr key={idx} className={`border-b ${t.row}`}>
                                        <td className={`${t.text} text-sm py-2 px-4`}>{item.name}</td>
                                        <td className={`${t.text} text-sm text-right py-2 px-4`}>{item.count}</td>
                                        <td className="text-green-500 text-sm text-right py-2 px-4">{money(item.revenue)}</td>
                                        <td className={`${t.subtext} text-sm text-right py-2 px-4`}>{money((item.revenue / item.count))}</td>
                                    </tr>
                                ))}
                                {menuItemsData.length === 0 && (
                                    <tr>
                                        <td colSpan={4} className={`${t.label} text-center py-8 text-sm`}>No data for this period</td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </CardContent>
            </Card>
            </>)}
        </div>
    );
}
