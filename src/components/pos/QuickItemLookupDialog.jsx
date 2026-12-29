import React, { useState } from 'react';
import { Check, Delete, Hash } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useMoney } from '@/lib/MoneyContext';
import { usePosV2 } from '@/lib/PosDesignContext';
import { addKey, findByNumber, readEntry } from '@/lib/item-number';
import { playError } from '@/lib/posSound';
import { POS_FOCUS } from '@/lib/posDesign';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', 'back'];

/**
 * Item # for a till without a keyboard: type the number, press Add. It stays open
 * for the next one. onItemFound(item, quantity) returns true when the item went
 * straight in; an item with options closes this and it comes back afterwards.
 */
export default function QuickItemLookupDialog({ open, onClose, menuItems, onItemFound, isDark }) {
    const v2 = usePosV2();
    const { money } = useMoney();
    const [typed, setTyped] = useState('');
    const [error, setError] = useState('');
    const [added, setAdded] = useState('');
    const { quantity, number } = readEntry(typed);
    const { item, soldOut } = findByNumber(menuItems, number);
    const price = item && Number(item.pos_price != null ? item.pos_price : item.price);

    const change = (next) => { setTyped(next); setError(''); setAdded(''); };
    const close = () => { change(''); onClose(); };
    const press = (key) => change(key === 'back' ? typed.slice(0, -1) : addKey(typed, key));
    const add = () => {
        if (!number) return;
        if (!item || soldOut) {
            playError();
            setTyped('');
            setError(item ? `${item.name} is not on sale now` : `No item has the number ${number}`);
            return;
        }
        const wentIn = onItemFound(item, quantity);
        change('');
        if (wentIn) setAdded(`${quantity > 1 ? `${quantity} × ` : ''}${item.name}`);
        else onClose();
    };
    const key = `${POS_FOCUS} h-16 rounded-xl border border-pos-line bg-pos-raised hover:bg-pos-line text-2xl font-extrabold flex items-center justify-center`;

    return (
        <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
            <DialogContent data-pos-v2={v2 ? undefined : (isDark ? 'dark' : 'light')} className="pos-sheet bg-pos-surface border-pos-line text-pos-text max-w-md p-5 gap-3">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-xl font-extrabold"><Hash className="h-5 w-5" aria-hidden="true" />Item number</DialogTitle>
                    <DialogDescription className="text-base font-medium text-pos-muted">For three of number 15, press 3 × 15.</DialogDescription>
                </DialogHeader>
                <Input autoFocus aria-label="Item number" autoComplete="off" value={typed.replace('*', ' × ')} placeholder="e.g. 43"
                    onChange={(e) => change([...e.target.value.replace('×', '*')].reduce(addKey, ''))}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) add(); } }}
                    className="h-16 rounded-xl bg-pos-ground border-pos-line text-pos-text text-3xl md:text-3xl font-extrabold tabular-nums" />
                <div role="status" className="min-h-[56px] flex items-center text-lg font-bold leading-tight">
                    {error ? <span className="pos-tone-text-danger">{error}</span>
                        : added ? <span className="flex items-center gap-2 pos-tone-text-success"><Check className="h-5 w-5" aria-hidden="true" />Added: {added}</span>
                            : !number ? null
                                : !item ? <span className="text-pos-muted">No item with this number yet</span>
                                    : <span>{item.name}<span className="block text-base font-semibold text-pos-muted tabular-nums">{soldOut ? 'Not on sale now' : money(price * quantity)}</span></span>}
                </div>
                <div className="grid grid-cols-3 gap-2">
                    {KEYS.map((k) => (
                        <button key={k} type="button" onClick={() => press(k)} aria-label={k === 'back' ? 'Delete last digit' : k === '*' ? 'Times' : k} className={key}>
                            {k === 'back' ? <Delete className="h-6 w-6" aria-hidden="true" /> : k === '*' ? '×' : k}
                        </button>
                    ))}
                </div>
                <div className="grid grid-cols-[1fr_2fr] gap-2">
                    <button type="button" onClick={close} className={`${POS_FOCUS} h-14 rounded-xl border border-pos-line text-base font-bold`}>Done</button>
                    <button type="button" onClick={add} disabled={!number} className={`${POS_FOCUS} h-14 rounded-xl bg-accent-700 hover:bg-accent-800 text-white text-lg font-extrabold disabled:opacity-40`}>
                        {item && !soldOut && item.customization_options?.length ? 'Choose options' : 'Add to order'}
                    </button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
