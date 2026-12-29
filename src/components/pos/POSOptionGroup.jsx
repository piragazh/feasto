import React from 'react';
import { Check } from 'lucide-react';
import { optionPrice } from '@/lib/item-pricing';
import { groupTitle } from '@/lib/pos-item-options';
import { useMoney } from '@/lib/MoneyContext';
import { POS_FOCUS } from '@/lib/posDesign';

function hint(group, chosen) {
    if (group.type === 'multiple' && group.max_quantity) return `${chosen.length} of ${group.max_quantity} chosen`;
    if (group.required && chosen.length === 0) return group.type === 'multiple' ? 'Choose at least one' : 'Choose one';
    return group.required ? '' : 'Optional';
}

/**
 * One question and its choices. A chosen option fills with the item's colour. large: kiosk size.
 * marked: the keyboard is on this question, at this choice (-1: at none of them yet).
 */
export default function POSOptionGroup({ group, chosen, onToggle, large = false, question = 0, marked = null }) {
    const { money } = useMoney();
    const needed = group.required && chosen.length === 0;
    const full = group.type === 'multiple' && group.max_quantity > 0 && chosen.length >= group.max_quantity;
    const pair = group.options.length <= 2;
    return (
        <div role="group" data-question={question} aria-label={groupTitle(group)} className={pair ? 'flex-1 basis-[300px] min-w-0' : 'w-full'}>
            <div className="flex items-center gap-2.5 mb-2 min-h-[26px]">
                <h3 className={`${large ? 'text-2xl' : 'text-lg'} font-extrabold leading-tight`}>{groupTitle(group)}</h3>
                <span className={`text-sm font-bold ${needed ? 'pos-tone-warning rounded-xl px-2.5 py-0.5' : 'text-pos-muted'}`}>{hint(group, chosen)}</span>
            </div>
            <div className={`grid gap-2 ${large ? 'auto-rows-[minmax(76px,auto)] gap-3' : 'auto-rows-[minmax(58px,auto)]'} ${pair ? 'grid-cols-2' : large ? 'grid-cols-[repeat(auto-fill,minmax(210px,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(172px,1fr))]'}`}>
                {group.options.map((opt, index) => {
                    const on = chosen.includes(opt.label);
                    const price = optionPrice(opt);
                    return (
                        <button key={opt.label} type="button" data-choice="" data-marked={marked === index ? '' : undefined} aria-pressed={on} onClick={() => onToggle(opt)}
                            className={`${POS_FOCUS} h-full px-3.5 py-2 rounded-xl flex items-center gap-2 text-left ${large ? 'px-5 text-xl' : 'text-base'} font-bold leading-tight transition-colors ${marked === index ? 'outline outline-4 outline-offset-2 outline-accent-600' : ''} ${on ? 'pos-tile-chosen' : `bg-pos-ground text-pos-text hover:bg-pos-line ${full ? 'opacity-50' : ''}`}`}>
                            {marked !== null && index < 9 && <span aria-hidden="true" className="w-6 h-6 flex-shrink-0 rounded-full border border-current flex items-center justify-center text-sm tabular-nums opacity-70">{index + 1}</span>}
                            <span className="flex-1 min-w-0 break-words">{opt.label}
                                {price !== 0 && <span className={`block ${large ? 'text-base' : 'text-sm'} tabular-nums mt-0.5`}>{price > 0 ? '+' : '−'}{money(Math.abs(price))}</span>}
                            </span>
                            {on && <Check className="h-5 w-5 flex-shrink-0" strokeWidth={3} aria-hidden="true" />}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}
