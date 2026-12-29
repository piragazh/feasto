import React, { useState } from 'react';
import { Hash, Loader2, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { numberKey, proposeNumbers } from '@/lib/item-number';
import { printNumberList } from '@/lib/item-number-list';
import { numberMenu } from '@/lib/restaurantData';
import { INPUT, PRIMARY, SECONDARY } from './fieldStyles';

const STYLES = [
    ['category', 'By category', 'Each category starts a new ten, with room for new items'],
    ['straight', 'One after another', '1, 2, 3 through the whole menu'],
];
const given = (groups) => Object.fromEntries(groups.flatMap((g) => g.items).map((i) => [i.id, i.menu_item_no || '']));

/**
 * Item numbers for the whole menu, to type at the till. Fills in the missing ones,
 * shows them, and saves only when asked. groups: [{ name, items }] in menu order.
 */
export default function NumberMenuDialog({ groups, restaurant, onClose, onSaved }) {
    const saved = given(groups);
    const items = groups.flatMap((g) => g.items);
    const missing = items.filter((i) => !numberKey(i.menu_item_no)).length;
    const [style, setStyle] = useState('category');
    const [numbers, setNumbers] = useState(() => ({ ...saved, ...proposeNumbers(groups) }));
    const [busy, setBusy] = useState(false);

    const uses = {};
    for (const i of items) { const key = numberKey(numbers[i.id]); if (key) uses[key] = (uses[key] || 0) + 1; }
    const repeated = (id) => uses[numberKey(numbers[id])] > 1;
    const changed = items.filter((i) => (numbers[i.id] || '').trim() !== saved[i.id]);
    const repeats = items.filter((i) => repeated(i.id));

    const choose = (next) => { setStyle(next); setNumbers({ ...saved, ...proposeNumbers(groups, next) }); };
    const save = async () => {
        setBusy(true);
        try {
            await numberMenu(restaurant.id, changed.map((i) => ({ id: i.id, menu_item_no: (numbers[i.id] || '').trim() })));
            toast.success(`${changed.length} item number${changed.length === 1 ? '' : 's'} saved`);
            await onSaved();
        } catch (e) {
            toast.error(e.message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
            <DialogContent className="max-w-2xl max-h-[90dvh] p-0 gap-0 flex flex-col bg-white text-pos-text">
                <DialogHeader className="p-5 pb-3 text-left">
                    <DialogTitle className="flex items-center gap-2 text-xl font-bold"><Hash className="h-5 w-5" aria-hidden="true" />Number the menu</DialogTitle>
                    <DialogDescription className="text-sm text-pos-muted">
                        Staff type an item's number at the till to add it. {missing ? `${missing} of ${items.length} items have no number yet: check the ones suggested below, then save. Numbers already given stay as they are.` : 'Every item has a number. Change any you like.'}
                    </DialogDescription>
                </DialogHeader>
                {missing > 0 && (
                    <div role="group" aria-label="How to number" className="px-5 pb-3 grid sm:grid-cols-2 gap-2">
                        {STYLES.map(([key, name, hint]) => (
                            <button key={key} type="button" aria-pressed={style === key} disabled={busy} onClick={() => choose(key)}
                                className={`rounded-lg border px-4 py-3 text-left ${style === key ? 'border-orange-700 bg-orange-50' : 'border-pos-line hover:bg-pos-ground'}`}>
                                <span className="block text-sm font-bold">{name}</span><span className="block text-sm text-pos-muted">{hint}</span>
                            </button>
                        ))}
                    </div>
                )}
                <div className="flex-1 min-h-0 overflow-y-auto border-y border-pos-line px-5 py-2">
                    {groups.map((group) => (
                        <section key={group.name} aria-label={group.name}>
                            <h3 className="pt-3 pb-1 text-sm font-bold">{group.name}</h3>
                            <ul className="divide-y divide-pos-line">
                                {group.items.map((item) => (
                                    <li key={item.id} className="flex items-center gap-3 py-1.5">
                                        <Input aria-label={`Number for ${item.name}`} aria-invalid={repeated(item.id)} maxLength={12} disabled={busy} value={numbers[item.id] || ''}
                                            onChange={(e) => setNumbers((n) => ({ ...n, [item.id]: e.target.value }))}
                                            className={`${INPUT} w-24 font-bold tabular-nums ${repeated(item.id) ? 'border-red-600 bg-red-50' : ''}`} />
                                        <span className="flex-1 min-w-0 text-sm font-medium">{item.name}{item.is_available === false && <span className="text-pos-muted"> (off sale)</span>}</span>
                                        {repeated(item.id) ? <span className="text-sm font-semibold text-red-700">Used twice</span>
                                            : (numbers[item.id] || '').trim() !== saved[item.id] && <span className="text-sm font-semibold text-green-800">{saved[item.id] ? `was ${saved[item.id]}` : 'New'}</span>}
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ))}
                </div>
                <div className="flex flex-wrap items-center gap-2 p-4">
                    <Button type="button" variant="outline" className={`${SECONDARY} flex-1 sm:flex-none`} disabled={busy || repeats.length > 0}
                        onClick={() => printNumberList({ shop: restaurant, groups, numbers })}><Printer />Print the list</Button>
                    <span className="flex-1 hidden sm:block" />
                    <Button type="button" variant="outline" className={`${SECONDARY} flex-1 sm:flex-none`} disabled={busy} onClick={onClose}>{changed.length ? 'Cancel' : 'Close'}</Button>
                    <Button type="button" className={`${PRIMARY} w-full order-first sm:w-auto sm:order-none`} disabled={busy || !changed.length || repeats.length > 0} onClick={save}>
                        {busy && <Loader2 className="animate-spin" />}{repeats.length ? 'A number is used twice' : `Save ${changed.length} number${changed.length === 1 ? '' : 's'}`}
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
