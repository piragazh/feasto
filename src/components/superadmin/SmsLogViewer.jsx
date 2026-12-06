import React, { useState, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { MessageSquare, CheckCircle, XCircle, Activity, Download, ChevronLeft, ChevronRight, Smartphone, Clock, RefreshCw } from 'lucide-react';
import { format, subDays } from 'date-fns';
import { toast } from 'sonner';

const PAGE_SIZE = 50;

// Channel of a log row (rows before 6 Dec 2026 have no `channel` field)
const channelOf = (l) => l.channel
    || (l.provider === 'whatsapp_meta' || String(l.idempotency_key || '').startsWith('wa_') || /whatsapp/i.test(String(l.error_details || '')) ? 'whatsapp' : 'sms');

const PROVIDER_LABEL = { httpsms: 'httpSMS', twilio: 'Twilio', whatsapp_meta: 'Meta', none: '—' };
const RATE_LABELS = {
    httpsms: 'httpSMS (SMS)',
    twilio_sms: 'Twilio SMS',
    twilio_whatsapp: 'Twilio WhatsApp',
    whatsapp_meta: 'Meta WhatsApp',
};
const pounds = (p) => `£${((Number(p) || 0) / 100).toFixed(2)}`;

function StatusBadge({ status }) {
    const map = {
        delivered: ['bg-green-100 text-green-800', <CheckCircle key="i" className="h-3 w-3 mr-1" />, 'Delivered'],
        sent: ['bg-green-50 text-green-700', <CheckCircle key="i" className="h-3 w-3 mr-1" />, 'Sent'],
        pending: ['bg-blue-50 text-blue-700', <Clock key="i" className="h-3 w-3 mr-1" />, 'Pending'],
        uncertain: ['bg-amber-100 text-amber-800', <Activity key="i" className="h-3 w-3 mr-1" />, 'Uncertain'],
        failed: ['bg-red-100 text-red-800', <XCircle key="i" className="h-3 w-3 mr-1" />, 'Failed'],
        expired: ['bg-red-50 text-red-700', <XCircle key="i" className="h-3 w-3 mr-1" />, 'Expired'],
        simulated: ['bg-gray-100 text-gray-700', <Activity key="i" className="h-3 w-3 mr-1" />, 'Simulated'],
    };
    const [cls, icon, label] = map[status] || map.simulated;
    return <Badge className={cls}>{icon}{label}</Badge>;
}

// ── Report: per-restaurant totals, estimated cost, httpSMS health ─────────────
function MessageReport() {
    const queryClient = useQueryClient();
    const [from, setFrom] = useState(format(subDays(new Date(), 30), 'yyyy-MM-dd'));
    const [to, setTo] = useState(format(new Date(), 'yyyy-MM-dd'));
    const [rates, setRates] = useState(null);
    const [savingRates, setSavingRates] = useState(false);

    const { data, isLoading, refetch, isFetching } = useQuery({
        queryKey: ['message-report', from, to],
        queryFn: async () => (await base44.functions.invoke('notifyReport', { action: 'report', from, to }))?.data,
    });

    useEffect(() => { if (data?.rates && !rates) setRates(data.rates); }, [data, rates]);

    const saveRates = async () => {
        setSavingRates(true);
        try {
            await base44.functions.invoke('notifyReport', { action: 'set_rates', rates });
            toast.success('Rates saved');
            queryClient.invalidateQueries(['message-report']);
        } catch (e) {
            toast.error('Could not save rates');
        } finally {
            setSavingRates(false);
        }
    };

    const h = data?.httpsms;
    const t = data?.total;

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <Card>
                    <CardContent className="pt-4">
                        <div className="flex items-center gap-2 text-sm text-gray-500"><Smartphone className="h-4 w-4" /> httpSMS phone</div>
                        {h ? (
                            <>
                                <div className={`text-xl font-bold mt-1 ${h.online ? 'text-green-700' : 'text-red-700'}`}>{h.online ? 'Online' : 'Offline'}</div>
                                <div className="text-xs text-gray-500 mt-1">
                                    Last heartbeat {h.last_heartbeat ? format(new Date(h.last_heartbeat), 'dd MMM HH:mm') : 'never'}
                                    {!h.online && ' · texts are going through Twilio'}
                                </div>
                            </>
                        ) : <div className="text-sm text-gray-500 mt-1">Not checked yet</div>}
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="pt-4">
                        <div className="text-sm text-gray-500">Messages ({from} → {to})</div>
                        <div className="text-xl font-bold mt-1">{t ? t.total : '…'}</div>
                        {t && <div className="text-xs text-gray-500 mt-1">{t.sms} SMS · {t.whatsapp} WhatsApp · {t.delivered} delivered · {t.failed} failed · {t.fallbacks} fallbacks</div>}
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="pt-4">
                        <div className="text-sm text-gray-500">Estimated cost</div>
                        <div className="text-xl font-bold mt-1">{t ? pounds(t.cost_pence) : '…'}</div>
                        {t && <div className="text-xs text-gray-500 mt-1">{t.httpsms} httpSMS · {t.twilio_sms} Twilio SMS · {t.twilio_whatsapp} Twilio WA · {t.whatsapp_meta} Meta WA</div>}
                    </CardContent>
                </Card>
            </div>

            <Card>
                <CardHeader>
                    <div className="flex items-center justify-between flex-wrap gap-2">
                        <CardTitle className="text-base">By restaurant</CardTitle>
                        <div className="flex items-center gap-2">
                            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-40" />
                            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-40" />
                            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
                                <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
                            </Button>
                        </div>
                    </div>
                </CardHeader>
                <CardContent>
                    {isLoading ? <p className="text-center text-gray-500 py-6">Loading…</p> : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="border-b text-left text-gray-500">
                                        <th className="pb-2 pr-4">Restaurant</th>
                                        <th className="pb-2 pr-4 text-right">Total</th>
                                        <th className="pb-2 pr-4 text-right">SMS</th>
                                        <th className="pb-2 pr-4 text-right">WhatsApp</th>
                                        <th className="pb-2 pr-4 text-right">httpSMS</th>
                                        <th className="pb-2 pr-4 text-right">Twilio</th>
                                        <th className="pb-2 pr-4 text-right">Meta</th>
                                        <th className="pb-2 pr-4 text-right">Delivered</th>
                                        <th className="pb-2 pr-4 text-right">Failed</th>
                                        <th className="pb-2 pr-4 text-right">Fallbacks</th>
                                        <th className="pb-2 text-right">Est. cost</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {(data?.restaurants || []).map((r) => (
                                        <tr key={r.restaurant_id || 'none'} className="border-b last:border-0">
                                            <td className="py-2 pr-4 font-medium">{r.restaurant_name}</td>
                                            <td className="py-2 pr-4 text-right">{r.total}</td>
                                            <td className="py-2 pr-4 text-right">{r.sms}</td>
                                            <td className="py-2 pr-4 text-right">{r.whatsapp}</td>
                                            <td className="py-2 pr-4 text-right">{r.httpsms}</td>
                                            <td className="py-2 pr-4 text-right">{r.twilio_sms + r.twilio_whatsapp}</td>
                                            <td className="py-2 pr-4 text-right">{r.whatsapp_meta}</td>
                                            <td className="py-2 pr-4 text-right">{r.delivered}</td>
                                            <td className={`py-2 pr-4 text-right ${r.failed ? 'text-red-700' : ''}`}>{r.failed}</td>
                                            <td className="py-2 pr-4 text-right">{r.fallbacks}</td>
                                            <td className="py-2 text-right font-medium">{pounds(r.cost_pence)}</td>
                                        </tr>
                                    ))}
                                    {!data?.restaurants?.length && (
                                        <tr><td colSpan={11} className="py-6 text-center text-gray-500">No messages in this period</td></tr>
                                    )}
                                </tbody>
                            </table>
                            {data?.truncated && <p className="text-xs text-amber-700 mt-2">Only the newest 10,000 messages were counted. Pick a shorter period for exact totals.</p>}
                        </div>
                    )}
                </CardContent>
            </Card>

            {rates && (
                <Card>
                    <CardHeader><CardTitle className="text-base">Cost per message (pence) — used for the estimate</CardTitle></CardHeader>
                    <CardContent>
                        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end">
                            {Object.keys(RATE_LABELS).map((k) => (
                                <label key={k} className="text-xs text-gray-600 space-y-1">
                                    <span>{RATE_LABELS[k]}</span>
                                    <Input type="number" min="0" step="0.1" value={rates[k] ?? 0}
                                        onChange={(e) => setRates({ ...rates, [k]: e.target.value })} className="h-8" />
                                </label>
                            ))}
                            <Button size="sm" onClick={saveRates} disabled={savingRates}>Save rates</Button>
                        </div>
                        <p className="text-xs text-gray-500 mt-2">Enter the prices from your Twilio and Meta invoices. Messages counted: sent, delivered, or still pending at the provider.</p>
                    </CardContent>
                </Card>
            )}
        </div>
    );
}

export default function SmsLogViewer() {
    const [restaurantFilter, setRestaurantFilter] = useState('all');
    const [statusFilter, setStatusFilter] = useState('all');
    const [providerFilter, setProviderFilter] = useState('all');
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');
    const [page, setPage] = useState(0);

    const { data: restaurants = [] } = useQuery({
        queryKey: ['all-restaurants-sms'],
        queryFn: () => base44.entities.Restaurant.list(),
    });

    // Build filter query
    const filterQuery = {};
    if (restaurantFilter !== 'all') filterQuery.restaurant_id = restaurantFilter;
    if (statusFilter !== 'all') filterQuery.status = statusFilter;
    if (providerFilter !== 'all') filterQuery.provider = providerFilter;

    const { data: logs = [], isLoading } = useQuery({
        queryKey: ['sms-logs', restaurantFilter, statusFilter, providerFilter, dateFrom, dateTo, page],
        queryFn: () => base44.entities.SmsLog.filter(filterQuery, '-created_date', PAGE_SIZE, page * PAGE_SIZE),
        keepPreviousData: true,
    });

    // Client-side date filtering (since date range isn't supported server-side easily)
    const filtered = logs.filter(log => {
        if (dateFrom && new Date(log.created_date) < new Date(dateFrom)) return false;
        if (dateTo) {
            const to = new Date(dateTo);
            to.setHours(23, 59, 59, 999);
            if (new Date(log.created_date) > to) return false;
        }
        return true;
    });

    const hasNextPage = logs.length === PAGE_SIZE;

    const handleFilterChange = (setter) => (value) => {
        setter(value);
        setPage(0);
    };

    const handleExportCSV = () => {
        const rows = [
            ['Date', 'Restaurant', 'To', 'Channel', 'Provider', 'Fallback', 'Type', 'Status', 'Order ID', 'Message ID', 'Reason', 'Message'],
            ...filtered.map(l => [
                format(new Date(l.created_date), 'yyyy-MM-dd HH:mm'),
                l.restaurant_name || l.restaurant_id || '-',
                l.to,
                channelOf(l),
                PROVIDER_LABEL[l.provider] || l.provider || '-',
                l.is_fallback ? 'yes' : '',
                l.type || '-',
                l.status,
                l.order_id || '-',
                l.provider_message_id || l.message_sid || '-',
                `"${(l.failure_reason || l.error_details || '').replace(/"/g, '""')}"`,
                `"${(l.message || '').replace(/"/g, '""')}"`,
            ])
        ];
        const csv = rows.map(r => r.join(',')).join('\n');
        const blob = new Blob([csv], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `messages-${format(new Date(), 'yyyy-MM-dd')}.csv`;
        a.click();
    };

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center justify-between">
                <div>
                    <h2 className="text-2xl font-bold">Messages</h2>
                    <p className="text-sm text-gray-500">SMS and WhatsApp across all restaurants: report, provider health and the full log</p>
                </div>
                <Button onClick={handleExportCSV} variant="outline" className="gap-2">
                    <Download className="h-4 w-4" /> Export CSV
                </Button>
            </div>

            <MessageReport />

            {/* Filters */}
            <Card>
                <CardContent className="pt-4">
                    <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                        <Select value={restaurantFilter} onValueChange={handleFilterChange(setRestaurantFilter)}>
                            <SelectTrigger><SelectValue placeholder="All Restaurants" /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="all">All Restaurants</SelectItem>
                                {restaurants.map(r => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
                            </SelectContent>
                        </Select>
                        <Select value={providerFilter} onValueChange={handleFilterChange(setProviderFilter)}>
                            <SelectTrigger><SelectValue placeholder="All Providers" /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="all">All Providers</SelectItem>
                                <SelectItem value="httpsms">httpSMS</SelectItem>
                                <SelectItem value="twilio">Twilio</SelectItem>
                                <SelectItem value="whatsapp_meta">Meta WhatsApp</SelectItem>
                            </SelectContent>
                        </Select>
                        <Select value={statusFilter} onValueChange={handleFilterChange(setStatusFilter)}>
                            <SelectTrigger><SelectValue placeholder="All Statuses" /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="all">All Statuses</SelectItem>
                                <SelectItem value="delivered">Delivered</SelectItem>
                                <SelectItem value="sent">Sent</SelectItem>
                                <SelectItem value="pending">Pending</SelectItem>
                                <SelectItem value="uncertain">Uncertain</SelectItem>
                                <SelectItem value="failed">Failed</SelectItem>
                                <SelectItem value="expired">Expired</SelectItem>
                                <SelectItem value="simulated">Simulated</SelectItem>
                            </SelectContent>
                        </Select>
                        <Input type="date" value={dateFrom} onChange={e => { setDateFrom(e.target.value); setPage(0); }} />
                        <Input type="date" value={dateTo} onChange={e => { setDateTo(e.target.value); setPage(0); }} />
                    </div>
                </CardContent>
            </Card>

            {/* Log table */}
            <Card>
                <CardHeader>
                    <div className="flex items-center justify-between flex-wrap gap-2">
                        <CardTitle className="flex items-center gap-2">
                            <MessageSquare className="h-5 w-5" />
                            {filtered.length} messages (page {page + 1})
                            {restaurantFilter !== 'all' && (
                                <button onClick={() => { setRestaurantFilter('all'); setPage(0); }} className="text-xs text-orange-600 underline ml-2">Clear filter</button>
                            )}
                        </CardTitle>
                        <div className="flex items-center gap-2">
                            <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(p => p - 1)} className="h-8 px-3">
                                <ChevronLeft className="h-4 w-4" /> Prev
                            </Button>
                            <span className="text-sm text-gray-500 px-1">Page {page + 1}</span>
                            <Button variant="outline" size="sm" disabled={!hasNextPage || isLoading} onClick={() => setPage(p => p + 1)} className="h-8 px-3">
                                Next <ChevronRight className="h-4 w-4" />
                            </Button>
                        </div>
                    </div>
                </CardHeader>
                <CardContent>
                    {isLoading ? (
                        <p className="text-center text-gray-500 py-8">Loading...</p>
                    ) : filtered.length === 0 ? (
                        <p className="text-center text-gray-500 py-8">No messages found</p>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="border-b text-left text-gray-500">
                                        <th className="pb-2 pr-4">Date</th>
                                        <th className="pb-2 pr-4">Restaurant</th>
                                        <th className="pb-2 pr-4">To</th>
                                        <th className="pb-2 pr-4">Channel</th>
                                        <th className="pb-2 pr-4">Type</th>
                                        <th className="pb-2 pr-4">Status</th>
                                        <th className="pb-2">Message</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filtered.map(log => (
                                        <tr key={log.id} className="border-b last:border-0 hover:bg-gray-50">
                                            <td className="py-2 pr-4 text-gray-500 whitespace-nowrap">
                                                {format(new Date(log.created_date), 'dd MMM HH:mm')}
                                            </td>
                                            <td className="py-2 pr-4 font-medium max-w-[140px] truncate">
                                                {log.restaurant_name || '-'}
                                            </td>
                                            <td className="py-2 pr-4 text-gray-600">{log.to}</td>
                                            <td className="py-2 pr-4 whitespace-nowrap">
                                                <span className="capitalize">{channelOf(log) === 'whatsapp' ? 'WhatsApp' : 'SMS'}</span>
                                                <span className="text-xs text-gray-500"> · {PROVIDER_LABEL[log.provider] || log.provider || '—'}</span>
                                                {log.is_fallback && <Badge variant="outline" className="ml-1 text-[10px]">fallback</Badge>}
                                            </td>
                                            <td className="py-2 pr-4">
                                                <Badge variant="outline" className="text-xs capitalize">
                                                    {(log.type || 'other').replace(/_/g, ' ')}
                                                </Badge>
                                            </td>
                                            <td className="py-2 pr-4"><StatusBadge status={log.status} /></td>
                                            <td className="py-2 text-gray-600 max-w-[300px]">
                                                <div className="truncate" title={log.message}>{log.message}</div>
                                                {(log.failure_reason || (log.error_details && log.status === 'failed')) && (
                                                    <div className="text-xs text-red-600 mt-0.5 truncate" title={log.failure_reason || log.error_details}>
                                                        ⚠️ {log.failure_reason || log.error_details}
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                    {filtered.length > 0 && (
                        <div className="flex justify-center items-center gap-3 mt-4 pt-4 border-t">
                            <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(p => p - 1)}>
                                <ChevronLeft className="h-4 w-4" /> Previous
                            </Button>
                            <span className="text-sm text-gray-500">Page {page + 1}</span>
                            <Button variant="outline" size="sm" disabled={!hasNextPage || isLoading} onClick={() => setPage(p => p + 1)}>
                                Next <ChevronRight className="h-4 w-4" />
                            </Button>
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
