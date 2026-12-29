import React from 'react';
import { useMoney } from '@/lib/MoneyContext';
import { findByNumber, readEntry } from '@/lib/item-number';

/**
 * What the cashier is typing: the number, and the item it means, before Enter.
 * error: said after Enter on a number that can't be sold.
 */
export default function ItemNumberStrip({ typed, items, error, isDark, v2, flipped }) {
    const { money } = useMoney();
    if (!typed && !error) return null;
    const { quantity, number } = readEntry(typed);
    const { item, soldOut } = findByNumber(items, number);
    const price = item && Number(item.pos_price != null ? item.pos_price : item.price);
    const say = error || (!number ? 'Now the item number'
        : !item ? 'No item with this number yet'
            : soldOut ? `${item.name} is not on sale now` : item.name);
    const more = item && !soldOut && !error ? `${money(price * quantity)}${item.customization_options?.length ? ', Enter to choose options' : ', Enter to add'}` : '';
    return (
        <div data-item-number="" data-pos-v2={v2 ? undefined : (isDark ? 'dark' : 'light')} role="status" aria-live="polite"
            className={`absolute bottom-20 ${flipped ? 'right-4' : 'left-4'} z-40 max-w-[min(560px,92%)] flex items-center gap-5 rounded-2xl border-2 px-6 py-4 shadow-xl bg-pos-surface text-pos-text ${error ? 'border-red-600' : 'border-accent-700'}`}>
            <span className="text-5xl font-extrabold tabular-nums leading-none whitespace-nowrap">{typed.replace('*', ' × ') || '!'}</span>
            <span className="min-w-0">
                <span className={`block text-xl font-extrabold leading-tight ${item && !error ? '' : 'text-pos-muted'} ${error ? 'pos-tone-text-danger' : ''}`}>{say}</span>
                {more && <span className="block mt-1 text-base font-semibold text-pos-muted tabular-nums">{more}</span>}
            </span>
        </div>
    );
}
