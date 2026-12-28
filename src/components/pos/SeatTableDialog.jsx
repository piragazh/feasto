import React, { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Minus, Plus, Users, UtensilsCrossed, Sparkles, LogOut } from 'lucide-react';
import { toast } from 'sonner';
import { usePosV2 } from '@/lib/PosDesignContext';
import { PosButton, PosSectionLabel } from './POSUIKit';
import { seatPatch, SEATING_RESET, minutesSeated, formatSeated } from '@/lib/pos-table-logic';
import { percentText } from '@/lib/service-charge';
import { saveTable } from '@/lib/tillTables';
import { staffErrorMessage } from '@/lib/function-errors';

/**
 * Tap an empty table: seat a party on it, and optionally start their order.
 * Tap a seated table with nothing ordered yet: start the order or un-seat.
 *
 * Same flow as Toast / Lightspeed: the host seats, the table timer starts, and
 * the server rings the order against a table that is already marked occupied.
 */
export default function SeatTableDialog({ open, onClose, table, onSeated, onStartOrder, serviceRate = 0, isDark = true }) {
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
            await saveTable(table.restaurant_id, table.id, patch);
            toast.success(`${size} seated at ${table.table_number}`);
            onSeated?.();
            onClose();
            if (andOrder) onStartOrder?.({ ...table, ...patch });
        } catch (e) {
            toast.error('Could not seat the table: ' + staffErrorMessage(e, 'try again'));
        } finally {
            setBusy(false);
        }
    };

    const unseat = async () => {
        setBusy(true);
        try {
            await saveTable(table.restaurant_id, table.id, { status: 'available', current_order_id: null, ...SEATING_RESET });
            toast.success(`${table.table_number} is free`);
            onSeated?.();
            onClose();
        } catch (e) {
            toast.error('Could not free the table: ' + staffErrorMessage(e, 'try again'));
        } finally {
            setBusy(false);
        }
    };

    const over = size > (Number(table.capacity) || 0);
    // Drawn with the POS tokens in both designs. On the classic till the
    // tokens are switched on for this sheet only (data-pos-v2 on the sheet).
    const surface = 'bg-pos-surface border-pos-line text-pos-text rounded-[20px]';
    const field = 'bg-pos-ground border-pos-line text-pos-text';
    const stepBtn = 'bg-pos-ground hover:bg-pos-line text-pos-text';
    const muted = 'text-pos-muted';

    return (
        <Dialog open={open} onOpenChange={onClose}>
            <DialogContent data-pos-v2={v2 ? undefined : (isDark ? 'dark' : 'light')} className={`pos-sheet ${surface} max-w-md p-6`}>
                <DialogHeader>
                    <DialogTitle className="text-2xl font-extrabold">{table.table_number}</DialogTitle>
                    <p className={`text-sm font-semibold ${muted}`}>
                        {table.capacity} seats{table.location ? ` · ${table.location}` : ''}
                        {seated && ` · ${table.party_size || '?'} seated ${formatSeated(minutesSeated(table))} ago`}
                    </p>
                </DialogHeader>

                {serviceRate > 0 && (
                    <p role="note" className="rounded-xl p-3 text-base font-bold pos-tone-info">A {percentText(serviceRate)} service charge is added at this table. Tell the guests before they order.</p>
                )}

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
                            <div role="status" className={`rounded-xl p-3 text-sm font-bold pos-tone-warning`}>
                                <Sparkles className="inline h-4 w-4 mr-1" aria-hidden="true" />
                                Marked for cleaning - seating here marks it clean.
                            </div>
                        )}
                        {table.status === 'reserved' && (
                            <div role="status" className={`rounded-xl p-3 text-sm font-bold pos-tone-info`}>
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
                            {over && <p className="mt-2 text-sm font-bold pos-tone-text-warning">More guests than seats - push a table over or merge tables.</p>}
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
