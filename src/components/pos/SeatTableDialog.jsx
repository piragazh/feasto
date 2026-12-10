import React, { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Minus, Plus, Users, UtensilsCrossed, Sparkles, LogOut } from 'lucide-react';
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import { usePosV2 } from '@/lib/PosDesignContext';
import { PosButton, PosSectionLabel } from './POSUIKit';
import { seatPatch, SEATING_RESET, minutesSeated, formatSeated } from '@/lib/pos-table-logic';

/**
 * Tap an empty table: seat a party on it, and optionally start their order.
 * Tap a seated table with nothing ordered yet: start the order or un-seat.
 *
 * Same flow as Toast / Lightspeed: the host seats, the table timer starts, and
 * the server rings the order against a table that is already marked occupied.
 */
export default function SeatTableDialog({ open, onClose, table, onSeated, onStartOrder, isDark = true }) {
    const v2 = usePosV2();
    const seated = table?.status === 'occupied' && !!table?.seated_at;
    const [size, setSize] = useState(() => Math.min(Number(table?.capacity) || 2, 2) || 2);
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);

    if (!table) return null;

    const seat = async (andOrder) => {
        setBusy(true);
        try {
            const patch = seatPatch({ partySize: size, guestName: name });
            await base44.entities.RestaurantTable.update(table.id, patch);
            toast.success(`${size} seated at ${table.table_number}`);
            onSeated?.();
            onClose();
            if (andOrder) onStartOrder?.({ ...table, ...patch });
        } catch (e) {
            toast.error('Could not seat the table: ' + (e?.message || 'unknown error'));
        } finally {
            setBusy(false);
        }
    };

    const unseat = async () => {
        setBusy(true);
        try {
            await base44.entities.RestaurantTable.update(table.id, { status: 'available', current_order_id: null, ...SEATING_RESET });
            toast.success(`${table.table_number} is free`);
            onSeated?.();
            onClose();
        } catch (e) {
            toast.error('Could not free the table: ' + (e?.message || 'unknown error'));
        } finally {
            setBusy(false);
        }
    };

    const over = size > (Number(table.capacity) || 0);
    const surface = v2 ? 'pos-sheet bg-pos-surface border-pos-line text-pos-text'
        : isDark ? 'bg-gray-900 border-gray-700 text-white' : 'bg-white text-gray-900';
    const field = v2 ? 'bg-pos-ground border-pos-line text-pos-text'
        : isDark ? 'bg-gray-800 border-gray-700 text-white' : 'bg-gray-50 border-gray-300 text-gray-900';
    const stepBtn = v2 ? 'bg-pos-ground hover:bg-pos-line text-pos-text'
        : isDark ? 'bg-gray-800 hover:bg-gray-700 text-white' : 'bg-gray-100 hover:bg-gray-200 text-gray-900';
    const muted = v2 ? 'text-pos-muted' : isDark ? 'text-gray-400' : 'text-gray-500';

    return (
        <Dialog open={open} onOpenChange={onClose}>
            <DialogContent className={`${surface} max-w-md p-6`}>
                <DialogHeader>
                    <DialogTitle className="text-2xl font-extrabold">{table.table_number}</DialogTitle>
                    <p className={`text-sm font-semibold ${muted}`}>
                        {table.capacity} seats{table.location ? ` · ${table.location}` : ''}
                        {seated && ` · ${table.party_size || '?'} seated ${formatSeated(minutesSeated(table))} ago`}
                    </p>
                </DialogHeader>

                {seated ? (
                    <div className="space-y-3">
                        {table.guest_name && <p className="text-base font-bold">{table.guest_name}</p>}
                        <p className={`text-sm ${muted}`}>Nothing has been ordered on this table yet.</p>
                        <PosButton variant="primary" size="xl" block icon={UtensilsCrossed} disabled={busy} onClick={() => { onClose(); onStartOrder?.(table); }}>Start order</PosButton>
                        <PosButton variant="secondary" size="lg" block icon={LogOut} disabled={busy} onClick={unseat}>Guests left - free table</PosButton>
                    </div>
                ) : (
                    <div className="space-y-5">
                        {table.status === 'needs_cleaning' && (
                            <div role="status" className={`rounded-xl p-3 text-sm font-bold ${v2 ? 'pos-tone-warning' : 'bg-amber-100 text-amber-900'}`}>
                                <Sparkles className="inline h-4 w-4 mr-1" aria-hidden="true" />
                                Marked for cleaning - seating here marks it clean.
                            </div>
                        )}
                        {table.status === 'reserved' && (
                            <div role="status" className={`rounded-xl p-3 text-sm font-bold ${v2 ? 'pos-tone-info' : 'bg-blue-100 text-blue-900'}`}>
                                This table is reserved. Seat only the party it is held for.
                            </div>
                        )}
                        <section>
                            <PosSectionLabel>Party size</PosSectionLabel>
                            <div className="flex items-center gap-2">
                                <button type="button" aria-label="One fewer guest" onClick={() => setSize(s => Math.max(1, s - 1))}
                                    className={`h-14 w-14 rounded-xl flex items-center justify-center ${stepBtn}`}><Minus className="h-5 w-5" /></button>
                                <span className={`flex-1 h-14 rounded-xl border flex items-center justify-center gap-2 text-3xl font-extrabold tabular-nums ${field}`} aria-live="polite">
                                    <Users className="h-6 w-6 opacity-60" aria-hidden="true" />{size}
                                </span>
                                <button type="button" aria-label="One more guest" onClick={() => setSize(s => Math.min(50, s + 1))}
                                    className={`h-14 w-14 rounded-xl flex items-center justify-center ${stepBtn}`}><Plus className="h-5 w-5" /></button>
                            </div>
                            {over && <p className="mt-2 text-sm font-bold text-amber-500">More guests than seats - push a table over or merge tables.</p>}
                        </section>
                        <label className="block">
                            <PosSectionLabel>Name (optional)</PosSectionLabel>
                            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Smith"
                                className={`w-full h-12 px-3 rounded-xl border text-base font-semibold outline-none focus:border-accent-500 ${field}`} />
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                            <PosButton variant="secondary" size="xl" icon={Users} disabled={busy} onClick={() => seat(false)}>Seat</PosButton>
                            <PosButton variant="primary" size="xl" icon={UtensilsCrossed} disabled={busy} onClick={() => seat(true)}>Seat &amp; order</PosButton>
                        </div>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}
