import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format, subDays, startOfDay, endOfDay } from 'date-fns';
import { toast } from 'sonner';
import POSConfirmDialog from './POSConfirmDialog';
import { sumRevenue, sumTips } from '@/lib/pos-money-logic';
import { isTakings } from '@/lib/day-takings';
import { ordersSince, saleTime } from '@/lib/salesHistory';
import POSReportNotice, { useReportConnection } from './POSReportNotice';
import {
    UserPlus, Edit2, Trash2, ToggleLeft, ToggleRight,
    TrendingUp, ShoppingCart, DollarSign, Search
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
    Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter
} from '@/components/ui/dialog';
import { useMoney } from '@/lib/MoneyContext';
import { usePosV2 } from '@/lib/PosDesignContext';
import { createRecord, deleteRecord, listStaff, updateRecord } from '@/lib/restaurantData';
import { staffErrorMessage } from '@/lib/function-errors';
import { nextStaffNumber } from '@/lib/staff-numbers';

const ROLES = [
    { value: 'waiter',        label: 'Waiter',        color: 'bg-blue-500/10 border-blue-500/30',     dark: 'text-blue-400',   light: 'text-blue-800' },
    { value: 'cashier',       label: 'Cashier',       color: 'bg-green-500/10 border-green-500/30',   dark: 'text-green-400',  light: 'text-green-800' },
    { value: 'kitchen_staff', label: 'Kitchen Staff', color: 'bg-accent-500/10 border-accent-500/30', dark: 'text-accent-400', light: 'text-accent-800' },
    { value: 'manager',       label: 'Manager',       color: 'bg-purple-500/10 border-purple-500/30', dark: 'text-purple-400', light: 'text-purple-800' },
];

const NO_ORDERS = [];

const DATE_PRESETS = [
    { label: 'Today',      getDates: () => ({ from: startOfDay(new Date()), to: endOfDay(new Date()) }) },
    { label: 'Last 7 days',getDates: () => ({ from: startOfDay(subDays(new Date(), 6)), to: endOfDay(new Date()) }) },
    { label: 'Last 30 days',getDates: () => ({ from: startOfDay(subDays(new Date(), 29)), to: endOfDay(new Date()) }) },
    { label: 'All time',   getDates: () => ({ from: null, to: null }) },
];

function RoleBadge({ role, isDark }) {
    const r = ROLES.find(x => x.value === role) || { label: role, color: 'bg-gray-500/10 border-gray-500/30', dark: 'text-gray-400', light: 'text-gray-700' };
    return (
        <span className={`text-[11px] font-semibold border px-2 py-0.5 rounded-full ${r.color} ${isDark ? r.dark : r.light}`}>{r.label}</span>
    );
}

function StaffFormDialog({ open, onClose, staff, staffList, restaurantId, onSaved, isDark }) {
    const qc = useQueryClient();
    const [form, setForm] = useState(staff ? { ...staff } : { full_name: '', email: '', role: 'waiter', staff_number: nextStaffNumber(staffList), pin: '', notes: '' });
    const [saving, setSaving] = useState(false);
    const v2 = usePosV2();
    const tClassic = {
        bg:    isDark ? 'bg-[#151720]' : 'bg-white',
        text:  isDark ? 'text-white' : 'text-gray-900',
        label: isDark ? 'text-gray-400' : 'text-gray-600',
        input: isDark ? 'bg-[#0f1117] border-white/[0.08] text-white placeholder-gray-500' : 'bg-gray-50 border-gray-200 text-gray-900',
        select:isDark ? 'bg-[#0f1117] border-white/[0.08] text-white' : 'bg-gray-50 border-gray-200 text-gray-900',
    };
    const t = v2 ? { ...tClassic, bg: 'bg-pos-surface', text: 'text-pos-text', label: 'text-pos-muted font-bold', input: 'bg-pos-ground border-pos-line text-pos-text placeholder:text-pos-muted', select: 'bg-pos-ground border-pos-line text-pos-text placeholder:text-pos-muted' } : tClassic;

    const save = async () => {
        if (!form.full_name.trim() || !form.role) {
            toast.error('Name and role are required');
            return;
        }
        if (form.pin && !/^\d{4}$/.test(form.pin)) {
            toast.error('PIN must be 4 digits');
            return;
        }
        if (form.role === 'manager' && !form.pin && !staff?.has_pin) {
            toast.error('A manager needs a 4-digit PIN: it is what approves voids and refunds.');
            return;
        }
        setSaving(true);
        try {
            if (staff?.id) {
                await updateRecord('StaffMember', staff.id, form);
                toast.success('Staff member updated');
            } else {
                await createRecord('StaffMember', { ...form, restaurant_id: restaurantId });
                toast.success('Staff member added');
            }
            qc.invalidateQueries({ queryKey: ['pos-staff', restaurantId] });
            onSaved();
            onClose();
        } catch (e) {
            toast.error('Failed to save: ' + staffErrorMessage(e, 'try again'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={onClose}>
            <DialogContent className={`${t.bg} border ${isDark ? 'border-white/[0.08]' : 'border-gray-200'} max-w-md`}>
                <DialogHeader>
                    <DialogTitle className={t.text}>{staff ? 'Edit Staff Member' : 'Add Staff Member'}</DialogTitle>
                </DialogHeader>
                <div className="space-y-4 py-2">
                    {[
                        { key: 'full_name',    label: 'Full Name',                   placeholder: 'Jane Smith' },
                        { key: 'staff_number', label: 'Staff number (3 to 6 digits, typed to sign in)', placeholder: '1001', maxLength: 6, digits: true },
                        { key: 'email',        label: 'Email (optional)',             placeholder: 'jane@restaurant.com', type: 'email' },
                        // The PIN is never shown or sent back: the server stores only a hash.
                        { key: 'pin',          label: staff?.has_pin ? 'New PIN (4 digits) - leave blank to keep the current PIN' : form.role === 'manager' ? 'PIN (4 digits) - a manager needs one' : 'PIN (4 digits, optional)', placeholder: staff?.has_pin ? '••••' : '1234', maxLength: 4, type: 'password', digits: true },
                    ].map(({ key, label, placeholder, type, maxLength, digits }) => (
                        <div key={key}>
                            <label className={`${t.label} text-xs font-medium block mb-1`}>{label}</label>
                            <Input
                                type={type || 'text'}
                                placeholder={placeholder}
                                value={form[key] || ''}
                                maxLength={digits ? undefined : maxLength}
                                inputMode={digits ? 'numeric' : undefined}
                                aria-label={label}
                                onChange={e => { const v = digits ? e.target.value.replace(/\D/g, '').slice(0, maxLength) : e.target.value; setForm(p => ({ ...p, [key]: v })); }}
                                className={`${t.input} border`}
                            />
                        </div>
                    ))}
                    <div>
                        <label className={`${t.label} text-xs font-medium block mb-1`}>Role</label>
                        <select
                            value={form.role}
                            onChange={e => setForm(p => ({ ...p, role: e.target.value }))}
                            className={`${t.select} border rounded-xl px-3 py-2 text-sm w-full outline-none`}
                        >
                            {ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                        </select>
                    </div>
                    <div>
                        <label className={`${t.label} text-xs font-medium block mb-1`}>Notes (optional)</label>
                        <Input
                            placeholder="Any internal notes..."
                            value={form.notes || ''}
                            onChange={e => setForm(p => ({ ...p, notes: e.target.value }))}
                            className={`${t.input} border`}
                        />
                    </div>
                </div>
                <DialogFooter>
                    <Button variant="ghost" onClick={onClose} className={isDark ? 'text-gray-400' : 'text-gray-600'}>Cancel</Button>
                    <Button onClick={save} disabled={saving} className="bg-accent-500 hover:bg-accent-600 text-white">
                        {saving ? 'Saving...' : (staff ? 'Save Changes' : 'Add Staff')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

export default function POSStaffManager({ restaurantId, posTheme = 'dark', currentUser, canManage }) {
    const { money, prefix } = useMoney();
    const isDark = posTheme === 'dark';
    // Who may add and edit staff here. The POS shows this screen only to
    // someone holding staff.manage (or to the owner before any staff exist) and
    // passes canManage; restaurantData checks the account manages this
    // restaurant. It used to be the MealDrop platform admin only, so a
    // restaurant could never set or reset its own staff PINs.
    const isAdmin = canManage ?? currentUser?.role === 'admin';
    const qc = useQueryClient();
    const v2 = usePosV2();
    const tClassic = {
        bg:      isDark ? 'bg-[#0c0e16]' : 'bg-gray-50',
        panel:   isDark ? 'bg-[#151720] border-white/[0.06]' : 'bg-white border-gray-200',
        card:    isDark ? 'bg-[#1a1d27] border-white/[0.06]' : 'bg-white border-gray-200',
        text:    isDark ? 'text-white' : 'text-gray-900',
        textMuted:isDark ? 'text-gray-400' : 'text-gray-500',
        textSub: isDark ? 'text-gray-500' : 'text-gray-400',
        input:   isDark ? 'bg-[#0f1117] border-white/[0.08] text-white placeholder-gray-500' : 'bg-gray-50 border-gray-200 text-gray-900',
        pill:    isDark ? 'bg-white/5 hover:bg-white/10 border-white/[0.08] text-gray-300' : 'bg-gray-100 hover:bg-gray-200 border-gray-200 text-gray-600',
        pillActive: 'bg-accent-500 text-white border-accent-500',
    };
    // The 400 shades are for dark screens: on white they were 1.5 to 2.8 to 1.
    const tone = isDark ? { green: 'text-green-400', red: 'text-red-400', blue: 'text-sky-400', amber: 'text-yellow-400' }
        : { green: 'text-green-800', red: 'text-red-700', blue: 'text-sky-800', amber: 'text-amber-800' };
    const t = v2 ? { ...tClassic, bg: 'bg-pos-ground', panel: 'bg-pos-surface border-pos-line', card: 'bg-pos-surface border-pos-line', text: 'text-pos-text', textMuted: 'text-pos-muted', textSub: 'text-pos-muted', input: 'bg-pos-ground border-pos-line text-pos-text placeholder:text-pos-muted', pill: 'bg-pos-raised hover:bg-pos-line border-pos-line text-pos-text', pillActive: 'bg-accent-500 text-white border-accent-500' } : tClassic;

    const [search, setSearch] = useState('');
    const [roleFilter, setRoleFilter] = useState('all');
    const [datePreset, setDatePreset] = useState('Last 7 days');
    const [formOpen, setFormOpen] = useState(false);
    const [editingStaff, setEditingStaff] = useState(null);
    const [selectedStaff, setSelectedStaff] = useState(null);

    const { data: staffList = [] } = useQuery({
        queryKey: ['pos-staff', restaurantId],
        queryFn: () => listStaff(restaurantId),
        enabled: !!restaurantId,
    });

    const { from, to } = DATE_PRESETS.find(p => p.label === datePreset)?.getDates() || {};

    // Every order of the period (it was the last 500, whatever the period), by when it
    // was sold: one taken with no internet counts on that day, not when it synced.
    const ordersQuery = useQuery({
        queryKey: ['pos-staff-orders', restaurantId, datePreset],
        queryFn: () => ordersSince(restaurantId, from),
        enabled: !!restaurantId,
    });
    const orders = ordersQuery.data || NO_ORDERS;
    const { offline, staleAt } = useReportConnection(ordersQuery);

    const filteredOrders = orders.filter(o => {
        const at = new Date(saleTime(o));
        return (!from || at >= from) && (!to || at <= to);
    });

    /**
     * Sales vs voids, split using the TESTED rules in pos-money-logic.js.
     *
     * Staff revenue previously summed o.total over EVERY order, cancelled and
     * refunded included. That did more than overstate figures - it inverted
     * them: a staff member who voided a lot showed HIGHER sales, because their
     * voided orders still counted. The leaderboard rewarded exactly the
     * behaviour an owner most needs to see.
     *
     * Imported, not copied: this is client code, so it can use the tested
     * functions directly and cannot drift from them.
     */
    const salesOrders = filteredOrders.filter(isTakings);   // as Reports and End of Day: not an unpaid table bill
    const voidedOrders = filteredOrders.filter(o => o.status === 'cancelled');

    const statsFor = (staffId) => {
        const sales = salesOrders.filter(o => o.staff_id === staffId);
        const revenue = sumRevenue(sales);
        return {
            orderCount: sales.length,
            revenue,
            avgOrder: sales.length ? revenue / sales.length : 0,
            // Tips belong to staff, not the business - reported beside revenue,
            // never inside it (Employment (Allocation of Tips) Act 2023).
            tips: sumTips(sales),
            voidCount: voidedOrders.filter(o => o.staff_id === staffId).length,
        };
    };

    const filtered = staffList.filter(s => {
        if (roleFilter !== 'all' && s.role !== roleFilter) return false;
        if (search && !s.full_name.toLowerCase().includes(search.toLowerCase()) && !(s.email || '').toLowerCase().includes(search.toLowerCase())) return false;
        return true;
    });

    const toggleActive = async (staff) => {
        try { await updateRecord('StaffMember', staff.id, { is_active: !staff.is_active }); }
        catch (e) { toast.error('Not changed: ' + staffErrorMessage(e, 'try again')); return; }
        qc.invalidateQueries({ queryKey: ['pos-staff', restaurantId] });
        toast.success(staff.is_active ? 'Staff member deactivated' : 'Staff member activated');
    };

    // Themed dialog rather than window.confirm() - native dialogs are tiny on a
    // touch terminal and are suppressed outright in some kiosk/fullscreen browser
    // setups, where confirm() returns false and the delete silently never runs.
    const [pendingDelete, setPendingDelete] = useState(null);

    const deleteStaff = (staff) => setPendingDelete(staff);

    const confirmDeleteStaff = async () => {
        const staff = pendingDelete;
        setPendingDelete(null);
        if (!staff) return;
        try {
            await deleteRecord('StaffMember', staff.id);
            qc.invalidateQueries({ queryKey: ['pos-staff', restaurantId] });
            if (selectedStaff?.id === staff.id) setSelectedStaff(null);
            toast.success('Staff member removed');
        } catch (e) {
            toast.error('Could not remove staff member: ' + staffErrorMessage(e, 'try again'));
        }
    };

    // Stats for selected staff
    const selectedOrders = selectedStaff
        ? salesOrders.filter(o => o.staff_id === selectedStaff.id)
        : [];
    const selectedRevenue = sumRevenue(selectedOrders);

    // Aggregate stats per staff
    const staffStats = staffList
        .map(s => ({ ...s, ...statsFor(s.id) }))
        .sort((a, b) => b.revenue - a.revenue);

    return (
        <div className={`flex h-full min-h-0 gap-3 ${t.bg}`}>
            {/* Left: Staff list */}
            <div className={`w-80 flex-shrink-0 ${t.panel} border rounded-2xl flex flex-col overflow-hidden`}>
                {/* Header */}
                <div className={`p-4 border-b ${isDark ? 'border-white/[0.06]' : 'border-gray-100'} flex items-center justify-between flex-shrink-0`}>
                    <h2 className={`${t.text} font-bold text-base`}>Staff Members</h2>
                    {isAdmin && (
                        <Button onClick={() => { setEditingStaff(null); setFormOpen(true); }}
                            className="bg-accent-500 hover:bg-accent-600 text-white h-11 px-3 text-xs gap-1">
                            <UserPlus className="h-3.5 w-3.5" /> Add
                        </Button>
                    )}
                </div>

                {/* Filters */}
                <div className={`p-3 border-b ${isDark ? 'border-white/[0.06]' : 'border-gray-100'} flex-shrink-0 space-y-2`}>
                    <div className="relative">
                        <Search className={`absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 ${t.textSub}`} />
                        <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search staff..."
                            className={`${t.input} h-8 pl-8 text-xs border rounded-xl`} />
                    </div>
                    <div className="flex gap-1 flex-wrap">
                        {['all', ...ROLES.map(r => r.value)].map(r => (
                            <button key={r} onClick={() => setRoleFilter(r)}
                                className={`px-2 py-1 rounded-xl text-[11px] font-semibold border transition-all ${roleFilter === r ? t.pillActive : t.pill}`}>
                                {r === 'all' ? 'All' : ROLES.find(x => x.value === r)?.label || r}
                            </button>
                        ))}
                    </div>
                </div>

                {/* List */}
                <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5 scrollbar-hide">
                    {filtered.length === 0 ? (
                        <div className="flex flex-col items-center justify-center h-32 text-center">
                            <p className={`${t.textMuted} text-sm`}>No staff found</p>
                        </div>
                    ) : filtered.map(s => {
                        const stat = staffStats.find(x => x.id === s.id);
                        const isSelected = selectedStaff?.id === s.id;
                        return (
                            <button key={s.id} onClick={() => setSelectedStaff(isSelected ? null : s)}
                                className={`w-full text-left p-3 rounded-xl border transition-all ${
                                    isSelected
                                        ? 'border-accent-500/50 bg-accent-500/5'
                                        : `${t.card} border hover:border-accent-500/30`
                                } ${!s.is_active ? 'opacity-50' : ''}`}>
                                <div className="flex items-center justify-between mb-1">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <div className={`w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold text-white flex-shrink-0 ${
                                            s.is_active ? 'bg-accent-500' : 'bg-gray-500'
                                        }`}>
                                            {s.full_name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
                                        </div>
                                        <div className="min-w-0">
                                            <p className={`${t.text} text-xs font-semibold truncate`}>{s.full_name}</p>
                                            <p className={`${t.textSub} text-[11px] truncate`}>{s.email}</p>
                                        </div>
                                    </div>
                                    <RoleBadge role={s.role} isDark={isDark} />
                                </div>
                                <div className="flex items-center gap-3 mt-1.5 ml-9">
                                    <span className={`${t.textSub} text-[11px]`}>{stat?.orderCount || 0} {stat?.orderCount === 1 ? 'order' : 'orders'}</span>
                                    <span className={`${tone.green} text-[11px] font-semibold`}>{money((stat?.revenue || 0))}</span>
                                    {!s.is_active && <span className={`text-[11px] ${tone.red}`}>Inactive</span>}
                                </div>
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Right: Detail / Stats */}
            <div className="flex-1 flex flex-col gap-3 overflow-hidden min-w-0">
                {/* Date preset bar */}
                <div className={`${t.panel} border rounded-2xl px-4 py-2.5 flex items-center gap-2 flex-shrink-0 flex-wrap`}>
                    <span className={`${t.textMuted} text-xs font-semibold`}>Period:</span>
                    {DATE_PRESETS.map(p => (
                        <button key={p.label} onClick={() => setDatePreset(p.label)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${datePreset === p.label ? t.pillActive : t.pill}`}>
                            {p.label}
                        </button>
                    ))}
                </div>

                <POSReportNotice offline={offline} staleAt={staleAt} loading={ordersQuery.isFetching && !ordersQuery.data} error={ordersQuery.error} onRetry={() => ordersQuery.refetch()} />

                {selectedStaff ? (
                    /* Selected staff detail */
                    <div className="flex-1 min-h-0 overflow-y-auto space-y-3 scrollbar-hide">
                        {/* Profile card */}
                        <div className={`${t.panel} border rounded-2xl p-5`}>
                            <div className="flex items-start justify-between">
                                <div className="flex items-center gap-4">
                                    <div className={`w-14 h-14 rounded-2xl flex items-center justify-center text-xl font-bold text-white ${selectedStaff.is_active ? 'bg-accent-500' : 'bg-gray-500'}`}>
                                        {selectedStaff.full_name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
                                    </div>
                                    <div>
                                        <h3 className={`${t.text} font-bold text-lg`}>{selectedStaff.full_name}</h3>
                                        <p className={`${t.textSub} text-sm`}>{selectedStaff.email}</p>
                                        <div className="flex items-center gap-2 mt-1">
                                            <RoleBadge role={selectedStaff.role} isDark={isDark} />
                                            <span className={`text-[11px] font-semibold ${selectedStaff.is_active ? tone.green : tone.red}`}>
                                                {selectedStaff.is_active ? '● Active' : '● Inactive'}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                                {isAdmin && (
                                    <div className="flex items-center gap-2">
                                        <Button onClick={() => { setEditingStaff(selectedStaff); setFormOpen(true); }}
                                            aria-label={`Edit ${selectedStaff.full_name}`} title="Edit" size="sm" className={isDark ? 'h-11 w-11 bg-white/5 hover:bg-white/10 text-gray-300 border border-white/[0.08]' : 'h-11 w-11 bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-200'}>
                                            <Edit2 className="h-3.5 w-3.5" />
                                        </Button>
                                        <Button onClick={() => toggleActive(selectedStaff)} size="sm"
                                            className={selectedStaff.is_active
                                                ? `h-11 bg-yellow-500/10 hover:bg-yellow-500/20 ${tone.amber} border border-yellow-500/30`
                                                : `h-11 bg-green-500/10 hover:bg-green-500/20 ${tone.green} border border-green-500/30`}>
                                            {selectedStaff.is_active ? <ToggleRight className="h-3.5 w-3.5" /> : <ToggleLeft className="h-3.5 w-3.5" />}
                                            {selectedStaff.is_active ? 'Deactivate' : 'Activate'}
                                        </Button>
                                        <Button onClick={() => deleteStaff(selectedStaff)} size="sm" aria-label={`Remove ${selectedStaff.full_name}`} title="Remove"
                                            className={`h-11 w-11 bg-red-500/10 hover:bg-red-500/20 ${tone.red} border border-red-500/30`}>
                                            <Trash2 className="h-3.5 w-3.5" />
                                        </Button>
                                    </div>
                                )}
                            </div>
                            {selectedStaff.notes && (
                                <p className={`${t.textSub} text-xs mt-3 border-t ${isDark ? 'border-white/[0.05]' : 'border-gray-100'} pt-3`}>
                                    📝 {selectedStaff.notes}
                                </p>
                            )}
                        </div>

                        {/* KPI cards */}
                        <div className="grid grid-cols-3 gap-3">
                            {[
                                { label: 'Orders', value: selectedOrders.length, icon: ShoppingCart, color: 'text-accent-400' },
                                { label: 'Revenue', value: `${money(selectedRevenue)}`, icon: TrendingUp, color: tone.green },
                                { label: 'Avg. Order', value: selectedOrders.length ? `${money((selectedRevenue / selectedOrders.length))}` : `${prefix}0.00`, icon: DollarSign, color: tone.blue },
                            ].map(({ label, value, icon: Icon, color }) => (
                                <div key={label} className={`${t.panel} border rounded-2xl p-4`}>
                                    <Icon className={`h-5 w-5 ${color} mb-2`} />
                                    <p className={`${t.text} font-bold text-xl`}>{value}</p>
                                    <p className={`${t.textMuted} text-xs`}>{label}</p>
                                </div>
                            ))}
                        </div>

                        {/* Recent orders */}
                        <div className={`${t.panel} border rounded-2xl overflow-hidden`}>
                            <div className={`px-4 py-3 border-b ${isDark ? 'border-white/[0.06]' : 'border-gray-100'}`}>
                                <h4 className={`${t.text} font-semibold text-sm`}>Recent Orders ({selectedOrders.length})</h4>
                            </div>
                            <div className="divide-y divide-white/[0.04] max-h-64 overflow-y-auto scrollbar-hide">
                                {selectedOrders.length === 0 ? (
                                    <div className="p-8 text-center">
                                        <p className={`${t.textMuted} text-sm`}>No orders in this period</p>
                                    </div>
                                ) : selectedOrders.slice(0, 20).map(order => (
                                    <div key={order.id} className="px-4 py-3 flex items-center justify-between">
                                        <div>
                                            <p className={`${t.text} text-xs font-semibold`}>
                                                {order.order_number || `#${order.id.slice(-6).toUpperCase()}`}
                                            </p>
                                            <p className={`${t.textSub} text-[11px]`}>
                                                {format(new Date(saleTime(order)), 'dd MMM, HH:mm')} · {order.order_type?.replace('_', ' ')}
                                            </p>
                                        </div>
                                        <p className="text-accent-500 text-sm font-bold">{money(order.total)}</p>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                ) : (
                    /* Overview: leaderboard */
                    <div className="flex-1 min-h-0 overflow-y-auto space-y-3 scrollbar-hide">
                        <div className={`${t.panel} border rounded-2xl overflow-hidden`}>
                            <div className={`px-4 py-3 border-b ${isDark ? 'border-white/[0.06]' : 'border-gray-100'} flex items-center gap-2`}>
                                <TrendingUp className="h-4 w-4 text-accent-400" />
                                <h4 className={`${t.text} font-semibold text-sm`}>Staff Leaderboard · {datePreset}</h4>
                            </div>
                            <div className="divide-y divide-white/[0.03]">
                                {staffStats.map((s, i) => (
                                    <div key={s.id} className={`px-4 py-3 flex items-center gap-4 ${!s.is_active ? 'opacity-40' : ''}`}>
                                        <span className={`w-6 text-center text-sm font-bold ${i === 0 ? tone.amber : i === 1 ? t.textMuted : i === 2 ? 'text-accent-400' : t.textSub}`}>
                                            {i + 1}
                                        </span>
                                        <div className={`w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold text-white ${s.is_active ? 'bg-accent-500' : 'bg-gray-500'}`}>
                                            {s.full_name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <p className={`${t.text} text-sm font-semibold truncate`}>{s.full_name}</p>
                                            <RoleBadge role={s.role} isDark={isDark} />
                                        </div>
                                        <div className="text-right">
                                            <p className={`${tone.green} font-bold text-sm tabular-nums`}>{money(s.revenue)}</p>
                                            <p className={`${t.textSub} text-[11px] tabular-nums`}>
                                                {s.orderCount} {s.orderCount === 1 ? 'order' : 'orders'}
                                                {s.orderCount > 0 && ` · avg ${money(s.avgOrder)}`}
                                            </p>
                                            {/* Tips shown beside sales, never inside them - they
                                                belong to staff, not the business. */}
                                            {s.tips > 0 && (
                                                <p className={`${tone.blue} text-[11px] tabular-nums`}>+{money(s.tips)} tips</p>
                                            )}
                                            {/* Voids surfaced here so a high seller who also
                                                voids a lot is visible, not hidden by their total. */}
                                            {s.voidCount > 0 && (
                                                <p className={`${tone.red} text-[11px] tabular-nums`}>{s.voidCount} voided</p>
                                            )}
                                        </div>
                                    </div>
                                ))}
                                {staffStats.length === 0 && (
                                    <div className="p-8 text-center">
                                        <p className={`${t.textMuted} text-sm`}>No staff added yet</p>
                                        <p className={`${t.textSub} text-xs mt-1`}>Add staff members to start tracking performance</p>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {formOpen && (
                <StaffFormDialog
                    open={formOpen}
                    onClose={() => setFormOpen(false)}
                    staff={editingStaff}
                    staffList={staffList}
                    restaurantId={restaurantId}
                    onSaved={() => setEditingStaff(null)}
                    isDark={isDark}
                />
            )}

            {pendingDelete && (
                <POSConfirmDialog
                    title="Remove staff member?"
                    message={`${pendingDelete.full_name} will be permanently removed. This cannot be undone.`}
                    confirmLabel="Remove"
                    onConfirm={confirmDeleteStaff}
                    onCancel={() => setPendingDelete(null)}
                    isDark={isDark}
                />
            )}
        </div>
    );
}