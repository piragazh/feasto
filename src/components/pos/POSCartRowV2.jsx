import React from 'react';
import { Minus, Plus } from 'lucide-react';
import { useMoney } from '@/lib/MoneyContext';
import { POS_FOCUS } from '@/lib/posDesign';
import { choicesOf } from './POSCartLineV2';

const BUTTON = `${POS_FOCUS} h-11 rounded-xl bg-pos-surface border border-pos-line hover:bg-pos-line flex items-center justify-center text-sm font-bold`;

/** Quick Sale: an item of the order in one line. A tap brings out its buttons. */
export default function POSCartRowV2({ item, color, open, onToggle, onEdit, onDecrease, onIncrease, onRemove }) {
    const { money } = useMoney();
    const price = money((item.pos_price != null ? item.pos_price : item.price) * item.quantity);
    const choices = choicesOf(item);
    return (
        <li data-line={item.id} className={`pos-tint-${color} border-t border-pos-line first:border-t-0 ${open ? 'bg-pos-ground rounded-xl' : ''}`}>
            <button type="button" aria-expanded={open} aria-label={[item.name, item.quantity, choices, price].filter(Boolean).join(', ')} onClick={onToggle}
                className={`${POS_FOCUS} w-full min-h-[48px] px-1.5 py-1.5 rounded-xl flex items-center gap-2.5 text-left`}>
                <span className="pos-tile-tint pos-tile-ink min-w-[32px] h-8 px-1 flex-shrink-0 rounded-xl flex items-center justify-center text-base font-extrabold tabular-nums">{item.quantity}</span>
                <span className="flex-1 min-w-0">
                    <span className="block text-sm font-bold leading-tight break-words">{item.name}</span>
                    {choices && <span className="block text-xs font-medium leading-tight text-pos-muted">{choices}</span>}
                    {item.specialInstructions && <span className="block text-xs font-semibold leading-tight">Note: {item.specialInstructions}</span>}
                </span>
                <span className="text-sm font-extrabold tabular-nums">{price}</span>
            </button>
            {open && (
                <div className="flex flex-wrap items-center gap-1.5 px-1.5 pb-2">
                    <button type="button" onClick={onDecrease} aria-label={`Decrease quantity of ${item.name}`} className={`${BUTTON} w-12`}><Minus className="h-5 w-5" /></button>
                    <button type="button" onClick={onIncrease} aria-label={`Increase quantity of ${item.name}`} className={`${BUTTON} w-12`}><Plus className="h-5 w-5" /></button>
                    <span className="ml-auto flex gap-1.5">
                        {onEdit && <button type="button" onClick={onEdit} aria-label={`Change options for ${item.name}`} className={`${BUTTON} px-2.5`}>Change</button>}
                        <button type="button" onClick={onRemove} aria-label={`Remove ${item.name}`} className={`${BUTTON} px-2.5`}>Remove</button>
                    </span>
                </div>
            )}
        </li>
    );
}
