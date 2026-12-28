import React, { useState, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { Trash2, Clock, Users, ListOrdered, Minus, Plus, UserPlus, MessageSquare, Armchair, Sparkles, UtensilsCrossed, ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { usePosV2 } from '@/lib/PosDesignContext';
import { PosScreenHeader, PosCard, PosButton, PosBadge, PosEmpty, PosSectionLabel } from './POSUIKit';
import { tablesForParty, seatPatch, SEATING_RESET, OPEN_TABLE_STATUSES, isOpenTableOrder } from '@/lib/pos-table-logic';
import { updateRecord } from '@/lib/restaurantData';
import { loadTables } from '@/lib/tillTables';
import { staffErrorMessage } from '@/lib/function-errors';

const QUOTES = [5, 10, 15, 20, 30, 45];
const waitedMinutes = (iso, now) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000) || 0);

/**
 * Waitlist + host stand.
 *
 * Industry-grade (Toast / OpenTable host stand) rather than a note pad:
 *  - Shared by every till and tablet (database, not one device's storage).
 *  - Each waiting party shows the FREE tables that fit it, best fit first;
 *    one tap seats them there, marks the table occupied and starts its timer.
 *  - Quoted wait vs actual wait, colour-coded when a party is over its quote.
 *  - "Table ready" text to the guest's mobile.
 *  - The free / to-clean tables sit alongside, so the host sees supply and
 *    demand on one screen. Average wait today for quoting.
 */
export default function POSWaitlist({ posTheme = 'dark', restaurantId = null, restaurant = null, onStartOrder = null }) {
    const isDark = posTheme === 'dark';
    const v2 = usePosV2();
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(id); }, []);

    const [guestName, setGuestName] = useState('');
    const [phone, setPhone] = useState('');
    const [size, setSize] = useState(2);
    const [quote, setQuote] = useState(15);
    const [notes, setNotes] = useState('');
    const [busyId, setBusyId] = useState(null);
    const [pickFor, setPickFor] = useState(null); // entry choosing from ALL free tables

    const { data: waiting = [], refetch: refetchWaiting } = useQuery({
        queryKey: ['waitlist', restaurantId],
        queryFn: () => base44.entities.WaitlistEntry.filter({ restaurant_id: restaurantId, status: { $in: ['waiting', 'notified'] } }, 'added_at', 100),
        enabled: !!restaurantId,
        refetchInterval: 10000,
    });
    const startOfDay = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); }, []);
    const { data: seatedToday = [], refetch: refetchSeated } = useQuery({
        queryKey: ['waitlist-seated', restaurantId, startOfDay],
        queryFn: () => base44.entities.WaitlistEntry.filter({ restaurant_id: restaurantId, status: 'seated', seated_at: { $gte: startOfDay } }, '-seated_at', 100),
        enabled: !!restaurantId,
        refetchInterval: 60000,
    });
    const { data: tables = [], refetch: refetchTables } = useQuery({
        queryKey: ['pos-tables', restaurantId],
        networkMode: 'always',
        queryFn: () => loadTables(restaurantId),
        enabled: !!restaurantId,
        refetchInterval: 10000,
    });
    // A table with a live bill is never offered, whatever its status says.
    const { data: openOrders = [] } = useQuery({
        queryKey: ['waitlist-open-orders', restaurantId],
        queryFn: async () => ((await base44.entities.Order.filter({ restaurant_id: restaurantId, order_type: 'dine_in', status: { $in: OPEN_TABLE_STATUSES } })) || []).filter(isOpenTableOrder),
        enabled: !!restaurantId,
        refetchInterval: 15000,
    });
    const busy = useMemo(() => new Set(openOrders.map(o => o.table_id)), [openOrders]);
    const freeTables = useMemo(() => tables.filter(t => !busy.has(t.id)), [tables, busy]);
    const toClean = useMemo(() => tables.filter(t => t.status === 'needs_cleaning' && !busy.has(t.id)), [tables, busy]);
    const allFree = useMemo(() => tablesForParty(freeTables, 1), [freeTables]);

    // One-time move of a waitlist kept on this device by the old version.
    useEffect(() => {
        if (!restaurantId) return;
        const key = `pos_waitlist:${restaurantId}`;
        let old = [];
        try { old = JSON.parse(localStorage.getItem(key) || '[]'); } catch { old = []; }
        const toMove = (old || []).filter(g => g?.status === 'waiting' && g?.name);
        try { localStorage.removeItem(key); } catch { /* ignore */ }
        if (toMove.length === 0) return;
        Promise.all(toMove.map(g => base44.entities.WaitlistEntry.create({
            restaurant_id: restaurantId, guest_name: String(g.name).slice(0, 80),
            party_size: Math.max(1, Number(g.partySize) || 1), status: 'waiting',
            added_at: new Date(g.timestamp || Date.now()).toISOString(),
        }))).then(() => refetchWaiting()).catch(() => { /* best effort */ });
    }, [restaurantId]); // eslint-disable-line react-hooks/exhaustive-deps

    const avgWait = useMemo(() => {
        const w = seatedToday.filter(e => e.added_at && e.seated_at)
            .map(e => (new Date(e.seated_at) - new Date(e.added_at)) / 60000).filter(m => m >= 0 && m < 600);
        return w.length ? Math.round(w.reduce((a, b) => a + b, 0) / w.length) : null;
    }, [seatedToday]);

    const addGuest = async () => {
        if (!guestName.trim()) { toast.error('Enter the guest’s name'); return; }
        try {
            await base44.entities.WaitlistEntry.create({
                restaurant_id: restaurantId, guest_name: guestName.trim().slice(0, 80),
                phone: phone.trim() || undefined, party_size: size, quoted_minutes: quote,
                notes: notes.trim() || undefined, status: 'waiting', added_at: new Date().toISOString(),
            });
            toast.success(`${guestName.trim()} (${size}) added - quoted ${quote} min`);
            setGuestName(''); setPhone(''); setSize(2); setNotes('');
            refetchWaiting();
        } catch (e) {
            toast.error('Could not add to the waitlist: ' + staffErrorMessage(e, 'try again'));
        }
    };

    const removeEntry = async (entry) => {
        setBusyId(entry.id);
        try {
            await base44.entities.WaitlistEntry.update(entry.id, { status: 'left' });
            refetchWaiting();
        } catch (e) {
            toast.error('Could not remove: ' + staffErrorMessage(e, 'try again'));
        } finally { setBusyId(null); }
    };

    const notify = async (entry) => {
        if (!entry.phone) return;
        setBusyId(entry.id);
        try {
            const res = await base44.functions.invoke('sendSMS', {
                to: entry.phone,
                message: `${restaurant?.name || 'Your table'}: Hi ${entry.guest_name}, your table for ${entry.party_size} is ready. Please come to the front desk.`,
                restaurantId, restaurantName: restaurant?.name, smsType: 'waitlist_ready', dedupeKey: `waitlist_${entry.id}`,
            });
            const data = res?.data ?? res;
            if (data?.error || data?.success === false) throw new Error(data?.error || 'not sent');
            await base44.entities.WaitlistEntry.update(entry.id, { status: 'notified', notified_at: new Date().toISOString() });
            toast.success(`Texted ${entry.guest_name}`);
            refetchWaiting();
        } catch (e) {
            toast.error('Text NOT sent: ' + staffErrorMessage(e, 'try again'));
        } finally { setBusyId(null); }
    };

    const seat = async (entry, table) => {
        setBusyId(entry.id);
        try {
            // Re-read the table: another till may have just taken it.
            const fresh = (await base44.entities.RestaurantTable.filter({ id: table.id }))?.[0];
            if (!fresh || fresh.status !== 'available' || fresh.current_order_id || busy.has(table.id)) {
                toast.error(`${table.table_number} has just been taken - pick another table`);
                refetchTables();
                return;
            }
            const patch = seatPatch({ partySize: entry.party_size, guestName: entry.guest_name, waitlistEntryId: entry.id });
            await updateRecord('RestaurantTable', table.id, patch);
            await base44.entities.WaitlistEntry.update(entry.id, {
                status: 'seated', seated_at: new Date().toISOString(), table_id: table.id, table_number: table.table_number,
            });
            setPickFor(null);
            refetchWaiting(); refetchTables(); refetchSeated();
            toast.success(`${entry.guest_name} (${entry.party_size}) seated at ${table.table_number}`, onStartOrder ? {
                action: { label: 'Start order', onClick: () => onStartOrder({ ...table, ...patch }) },
                duration: 8000,
            } : undefined);
        } catch (e) {
            toast.error('Could not seat: ' + staffErrorMessage(e, 'try again'));
        } finally { setBusyId(null); }
    };

    const markClean = async (table) => {
        try {
            await updateRecord('RestaurantTable', table.id, { status: 'available', current_order_id: null, ...SEATING_RESET });
            toast.success(`${table.table_number} is ready`);
            refetchTables();
        } catch (e) {
            toast.error('Could not update the table: ' + staffErrorMessage(e, 'try again'));
        }
    };

    const field = 'w-full h-12 px-3 rounded-xl bg-pos-ground border border-pos-line text-base font-semibold text-pos-text placeholder:text-pos-muted outline-none focus:border-accent-500';

    return (
        // On the classic till the POS tokens are switched on for this screen only.
        <div data-pos-v2={v2 ? undefined : (isDark ? 'dark' : 'light')} className={`flex flex-col h-full min-h-0 gap-4 ${v2 ? '' : 'bg-pos-ground rounded-2xl p-3 text-pos-text'}`}>
            <PosScreenHeader
                icon={ListOrdered}
                title="Waitlist"
                subtitle={`${waiting.length} waiting · ${allFree.length} tables free · ${seatedToday.length} seated today${avgWait != null ? ` · avg wait ${avgWait}m` : ''}`}
            />
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(280px,1fr)_minmax(0,1.6fr)_minmax(240px,1fr)] gap-4 overflow-y-auto lg:overflow-hidden">
                {/* Add a party */}
                <PosCard className="h-fit lg:max-h-full lg:overflow-y-auto" padded={false}>
                    <div className="p-5 space-y-4">
                        <h2 className="text-lg font-extrabold text-pos-text">Add party</h2>
                        <label className="block">
                            <span className="text-sm font-bold text-pos-muted">Name</span>
                            <input type="text" placeholder="e.g. Smith" value={guestName} onChange={(e) => setGuestName(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && addGuest()} className={`mt-1.5 ${field}`} />
                        </label>
                        <label className="block">
                            <span className="text-sm font-bold text-pos-muted">Mobile (to text when ready)</span>
                            <input type="tel" inputMode="tel" placeholder="Optional" value={phone} onChange={(e) => setPhone(e.target.value)} className={`mt-1.5 ${field}`} />
                        </label>
                        <div>
                            <span className="text-sm font-bold text-pos-muted">Party size</span>
                            <div className="mt-1.5 flex items-center gap-2">
                                <button type="button" aria-label="One fewer guest" onClick={() => setSize(s => Math.max(1, s - 1))}
                                    className="h-12 w-12 rounded-xl bg-pos-ground hover:bg-pos-line text-pos-text flex items-center justify-center"><Minus className="h-5 w-5" /></button>
                                <span className="flex-1 h-12 rounded-xl border border-pos-line flex items-center justify-center text-2xl font-extrabold tabular-nums text-pos-text" aria-live="polite">{size}</span>
                                <button type="button" aria-label="One more guest" onClick={() => setSize(s => Math.min(50, s + 1))}
                                    className="h-12 w-12 rounded-xl bg-pos-ground hover:bg-pos-line text-pos-text flex items-center justify-center"><Plus className="h-5 w-5" /></button>
                            </div>
                        </div>
                        <div>
                            <span className="text-sm font-bold text-pos-muted">Quoted wait{avgWait != null ? ` (today's average ${avgWait}m)` : ''}</span>
                            <div className="mt-1.5 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Quoted wait">
                                {QUOTES.map(q => (
                                    <button key={q} type="button" role="radio" aria-checked={quote === q} onClick={() => setQuote(q)}
                                        className={`h-12 rounded-xl border-2 text-base font-bold ${quote === q ? 'border-accent-500 bg-accent-500/15 text-pos-text' : 'border-pos-line text-pos-text hover:border-accent-500/60'}`}>
                                        {q}m
                                    </button>
                                ))}
                            </div>
                        </div>
                        <label className="block">
                            <span className="text-sm font-bold text-pos-muted">Notes</span>
                            <input type="text" placeholder="High chair, window, booth…" value={notes} onChange={(e) => setNotes(e.target.value)} className={`mt-1.5 ${field}`} />
                        </label>
                        {tablesForParty(freeTables, size).length > 0 && (
                            <p className="text-sm font-bold pos-tone-text-success">A table for {size} is free now - seat them straight away from the list.</p>
                        )}
                        <PosButton variant="primary" size="xl" block icon={UserPlus} onClick={addGuest}>Add to waitlist</PosButton>
                    </div>
                </PosCard>

                {/* Waiting */}
                <PosCard as="section" aria-label="Waiting" padded={false} className="min-h-0 flex flex-col">
                    <div className="flex items-center gap-2 px-4 h-14 border-b border-pos-line flex-shrink-0">
                        <h2 className="text-base font-extrabold text-pos-text">Waiting</h2>
                        <PosBadge tone={waiting.length ? 'warning' : 'neutral'} className="ml-auto">{waiting.length}</PosBadge>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 pos-scroll">
                        {waiting.length === 0 ? (
                            <PosEmpty icon={Clock} title="No one waiting" hint="Add a party when every table is full." />
                        ) : waiting.map((entry, index) => {
                            const mins = waitedMinutes(entry.added_at || entry.created_date, now);
                            const quoted = Number(entry.quoted_minutes) || null;
                            const over = quoted != null && mins > quoted;
                            const fits = tablesForParty(freeTables, entry.party_size).slice(0, 4);
                            const disabled = busyId === entry.id;
                            return (
                                <div key={entry.id} className="rounded-2xl bg-pos-raised border border-pos-line p-3 space-y-3">
                                    <div className="flex items-center gap-3">
                                        <span className="h-11 w-11 rounded-xl bg-pos-ground text-pos-text text-lg font-extrabold flex items-center justify-center flex-shrink-0">{index + 1}</span>
                                        <div className="min-w-0 flex-1">
                                            <p className="text-base font-extrabold text-pos-text truncate">
                                                {entry.guest_name}
                                                {entry.status === 'notified' && <PosBadge tone="info" className="ml-2">Texted</PosBadge>}
                                            </p>
                                            <p className="text-sm font-semibold text-pos-muted flex items-center gap-1 flex-wrap">
                                                <Users className="h-4 w-4" aria-hidden="true" />{entry.party_size} {entry.party_size === 1 ? 'guest' : 'guests'}
                                                {entry.notes && <span className="truncate">· {entry.notes}</span>}
                                            </p>
                                        </div>
                                        <PosBadge tone={over ? 'danger' : quoted && mins >= quoted * 0.8 ? 'warning' : 'neutral'}>
                                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />{mins}m{quoted ? ` / ${quoted}m` : ''}
                                        </PosBadge>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        {fits.length > 0 ? fits.map((tb, i) => (
                                            <PosButton key={tb.id} variant={i === 0 ? 'primary' : 'secondary'} size="lg" icon={Armchair} disabled={disabled}
                                                onClick={() => seat(entry, tb)} aria-label={`Seat ${entry.guest_name} at ${tb.table_number}`}>
                                                {tb.table_number} · {tb.capacity}
                                            </PosButton>
                                        )) : (
                                            <span className="text-sm font-bold text-pos-muted">No free table for {entry.party_size} yet</span>
                                        )}
                                        {allFree.length > fits.length && (
                                            <PosButton variant="soft" size="lg" icon={ChevronDown} disabled={disabled} onClick={() => setPickFor(pickFor?.id === entry.id ? null : entry)}>Other table</PosButton>
                                        )}
                                        <span className="flex-1" />
                                        {entry.phone && (
                                            <PosButton variant="secondary" size="lg" icon={MessageSquare} disabled={disabled} onClick={() => notify(entry)}>
                                                {entry.status === 'notified' ? 'Text again' : 'Text: ready'}
                                            </PosButton>
                                        )}
                                        <button type="button" onClick={() => removeEntry(entry)} disabled={disabled} aria-label={`Remove ${entry.guest_name} (left)`}
                                            className="h-12 w-12 rounded-xl pos-tone-text-danger hover:bg-red-600/10 flex items-center justify-center disabled:opacity-50"><Trash2 className="h-5 w-5" /></button>
                                    </div>
                                    {pickFor?.id === entry.id && (
                                        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 pt-1">
                                            {allFree.map(tb => (
                                                <button key={tb.id} type="button" disabled={disabled} onClick={() => seat(entry, tb)}
                                                    className={`h-14 rounded-xl border-2 text-sm font-bold text-pos-text ${(Number(tb.capacity) || 0) < entry.party_size ? 'border-amber-500/60' : 'border-pos-line hover:border-accent-500'}`}>
                                                    {tb.table_number}
                                                    <span className="block text-xs font-semibold text-pos-muted">{tb.capacity} seats{(Number(tb.capacity) || 0) < entry.party_size ? ' · small' : ''}</span>
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </PosCard>

                {/* Tables right now */}
                <PosCard as="section" aria-label="Tables now" padded={false} className="min-h-0 flex flex-col">
                    <div className="flex items-center gap-2 px-4 h-14 border-b border-pos-line flex-shrink-0">
                        <h2 className="text-base font-extrabold text-pos-text">Free tables</h2>
                        <PosBadge tone={allFree.length ? 'success' : 'neutral'} className="ml-auto">{allFree.length}</PosBadge>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-4 pos-scroll">
                        {allFree.length === 0 ? (
                            <PosSectionLabel className="justify-center py-4">Every table is in use</PosSectionLabel>
                        ) : (
                            <div className="grid grid-cols-2 gap-2">
                                {allFree.map(tb => (
                                    <div key={tb.id} className="rounded-xl pos-tone-success p-3">
                                        <p className="text-base font-extrabold">{tb.table_number}</p>
                                        <p className="text-sm font-semibold flex items-center gap-1"><Users className="h-4 w-4" aria-hidden="true" />{tb.capacity}{tb.location ? ` · ${tb.location}` : ''}</p>
                                        {onStartOrder && (
                                            <button type="button" onClick={() => onStartOrder(tb)} className="mt-2 h-11 w-full rounded-xl text-sm font-bold bg-black/10 hover:bg-black/20 flex items-center justify-center gap-1">
                                                <UtensilsCrossed className="h-4 w-4" aria-hidden="true" /> Walk-in order
                                            </button>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                        {toClean.length > 0 && (
                            <div>
                                <PosSectionLabel>To clean ({toClean.length})</PosSectionLabel>
                                <div className="space-y-2">
                                    {toClean.map(tb => (
                                        <div key={tb.id} className="flex items-center gap-2 rounded-xl pos-tone-warning p-2 pl-3">
                                            <span className="flex-1 text-base font-extrabold">{tb.table_number}</span>
                                            <PosButton variant="secondary" size="md" icon={Sparkles} onClick={() => markClean(tb)}>Clean</PosButton>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </PosCard>
            </div>
        </div>
    );
}
