import React from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { useMoney } from '@/lib/MoneyContext';
import { POS_FOCUS } from '@/lib/posDesign';

const STEP = `${POS_FOCUS} w-11 h-11 flex-shrink-0 rounded-xl bg-pos-ground hover:bg-pos-line flex items-center justify-center`;

/** What was chosen, in one line: "Spicy, Meal, Pepsi Max". */
export function choicesOf(item) {
    const labels = Object.values(item.customizations || {}).flat().filter(Boolean).map(label => String(label).trim());
    return [item.isMeal && 'Meal', ...labels].filter(Boolean).join(', ');
}

export default function POSCartLineV2({ item, color, onEdit, onDecrease, onIncrease, onRemove }) {
    const { money } = useMoney();
    const unit = item.pos_price != null ? item.pos_price : item.price;
    const choices = choicesOf(item);
    return (
        <li data-line={item.id} className={`pos-tint-${color} py-3 border-t border-pos-line first:border-t-0`}>
            <div className="flex items-start gap-2.5">
                <span aria-hidden="true" className="pos-tile-dot w-3 h-3 mt-1.5 flex-shrink-0 rounded-full" />
                <div className="flex-1 min-w-0">
                    <p className="text-base font-bold leading-snug break-words">{item.name}</p>
                    {choices && <p className="text-sm font-medium leading-snug text-pos-muted mt-0.5">{choices}</p>}
                    {item.specialInstructions && <p className="text-sm font-semibold leading-snug mt-0.5">Note: {item.specialInstructions}</p>}
                </div>
                <span className="text-base font-extrabold tabular-nums">{money(unit * item.quantity)}</span>
            </div>
            {/* Wraps: on a small till the column is too narrow for both halves, and
                Remove was pushed out of it. */}
            <div className="flex flex-wrap items-center gap-1 mt-2">
                <button type="button" onClick={onDecrease} aria-label={`Decrease quantity of ${item.name}`} className={STEP}><Minus className="h-5 w-5" /></button>
                <span className="w-8 text-center text-lg font-extrabold tabular-nums">{item.quantity}</span>
                <button type="button" onClick={onIncrease} aria-label={`Increase quantity of ${item.name}`} className={STEP}><Plus className="h-5 w-5" /></button>
                <span className="ml-auto flex items-center gap-1">
                    {onEdit && <button type="button" onClick={onEdit} aria-label={`Change options for ${item.name}`} className={`${POS_FOCUS} h-11 px-2 rounded-xl text-sm font-bold text-accent-400 hover:bg-pos-ground`}>Change</button>}
                    <button type="button" onClick={onRemove} aria-label={`Remove ${item.name}`} className={`${POS_FOCUS} w-11 h-11 flex-shrink-0 rounded-xl text-pos-muted hover:bg-pos-ground flex items-center justify-center`}><X className="h-5 w-5" /></button>
                </span>
            </div>
        </li>
    );
}
