import React from 'react';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Plus, Trash2 } from 'lucide-react';
import { INPUT, SECONDARY } from './menu-editor/fieldStyles';
import { toMinutes } from '@/lib/pos-schedule-logic';
import { useMoney } from '@/lib/MoneyContext';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Editor for a list of time windows.
 *
 * Used twice on a menu item: once for WHEN it can be ordered (availability) and
 * once for timed PRICES (happy hour). Same shape, so one component.
 *
 * Validation is shown inline, not on save, because the common mistakes are easy
 * to make and easy to miss:
 *  - an end time earlier than the start looks like a typo but is how a late
 *    menu crossing midnight is expressed, so it is explained, not rejected
 *  - a timed price at or above the normal price does nothing - the server only
 *    ever lets a timed price LOWER a price - so the owner is told why
 *
 * All times are the restaurant's local time; the note says so, because an owner
 * setting "17:00" should never have to think about BST.
 */
export default function ScheduleWindowsEditor({ value = [], onChange, withPrice = false, basePrice = null, emptyHint }) {
    const { money, symbol } = useMoney();
    const windows = Array.isArray(value) ? value : [];

    const update = (i, patch) => onChange(windows.map((w, idx) => (idx === i ? { ...w, ...patch } : w)));
    const remove = (i) => onChange(windows.filter((_, idx) => idx !== i));
    const add = () => onChange([
        ...windows,
        { days: [1, 2, 3, 4, 5], start: '17:00', end: '19:00', ...(withPrice ? { price: '', label: 'Happy Hour' } : {}) },
    ]);

    const toggleDay = (i, d) => {
        const days = windows[i].days || [];
        update(i, { days: days.includes(d) ? days.filter(x => x !== d) : [...days, d].sort() });
    };

    return (
        <div className="space-y-2">
            {windows.length === 0 && (
                <p className="text-sm text-pos-muted">{emptyHint}</p>
            )}

            {windows.map((w, i) => {
                const start = toMinutes(w.start);
                const end = toMinutes(w.end);
                const badTime = start === null || end === null;
                const overnight = !badTime && start > end;
                const price = Number(w.price);
                const priceIneffective = withPrice && basePrice != null && w.price !== '' && Number.isFinite(price) && price >= Number(basePrice);

                return (
                    <div key={i} className="p-3 sm:p-4 border border-pos-line rounded-xl space-y-3">
                        <div className="grid grid-cols-7 gap-1 sm:max-w-md" role="group" aria-label="Days">
                            {DAY_LABELS.map((lbl, d) => {
                                const on = (w.days || []).includes(d);
                                return (
                                    <button
                                        key={d}
                                        type="button"
                                        aria-pressed={on}
                                        onClick={() => toggleDay(i, d)}
                                        className={`h-11 !min-w-0 rounded-lg text-[13px] font-semibold border ${
                                            on ? 'bg-orange-50 text-orange-800 border-orange-700 ring-1 ring-orange-700' : 'bg-white text-pos-muted border-pos-line hover:bg-pos-ground'
                                        }`}
                                    >
                                        {lbl}
                                    </button>
                                );
                            })}
                        </div>

                        <div className="flex flex-wrap items-end gap-2">
                            <div>
                                <Label className="block text-xs font-medium text-pos-muted mb-1">From</Label>
                                <Input type="time" value={w.start || ''} onChange={e => update(i, { start: e.target.value })} className={`${INPUT} w-[124px]`} />
                            </div>
                            <div>
                                <Label className="block text-xs font-medium text-pos-muted mb-1">Until</Label>
                                <Input type="time" value={w.end || ''} onChange={e => update(i, { end: e.target.value })} className={`${INPUT} w-[124px]`} />
                            </div>
                            {withPrice && (
                                <>
                                    <div>
                                        <Label className="block text-xs font-medium text-pos-muted mb-1">Price ({symbol})</Label>
                                        <Input
                                            type="number" step="0.01" min="0"
                                            value={w.price ?? ''}
                                            onChange={e => update(i, { price: e.target.value === '' ? '' : Number(e.target.value) })}
                                            className={`${INPUT} w-24`} onWheel={e => e.currentTarget.blur()}
                                        />
                                    </div>
                                    <div className="flex-1 min-w-[120px]">
                                        <Label className="block text-xs font-medium text-pos-muted mb-1">Label on till</Label>
                                        <Input value={w.label || ''} onChange={e => update(i, { label: e.target.value })} className={INPUT} placeholder="Happy Hour" />
                                    </div>
                                </>
                            )}
                            <Button type="button" variant="ghost" size="icon" onClick={() => remove(i)}
                                aria-label="Remove this time window"
                                className="text-pos-muted hover:text-red-700 hover:bg-red-50">
                                <Trash2 className="h-4 w-4" />
                            </Button>
                        </div>

                        {badTime && (
                            <p className="text-xs text-red-700">Enter both times — this window will be ignored until you do.</p>
                        )}
                        {overnight && (
                            <p className="text-xs text-blue-700">
                                Crosses midnight &mdash; runs until {w.end} the next morning.
                                After midnight it still counts as the previous day&rsquo;s window.
                            </p>
                        )}
                        {(w.days || []).length === 0 && (
                            <p className="text-xs text-pos-muted">No days selected &mdash; applies every day.</p>
                        )}
                        {priceIneffective && (
                            <p className="text-xs text-amber-800">
                                This isn&rsquo;t lower than the normal price ({money(Number(basePrice))}), so it won&rsquo;t
                                apply. Timed prices can only reduce a price.
                            </p>
                        )}
                    </div>
                );
            })}

            <Button type="button" variant="outline" onClick={add} className={SECONDARY}>
                <Plus /> Add time window
            </Button>
            <p className="text-xs text-pos-muted">Times are your restaurant&rsquo;s local time, including British Summer Time.</p>
        </div>
    );
}
