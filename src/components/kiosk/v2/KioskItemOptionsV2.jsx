import React from 'react';
import { Minus, Plus, X } from 'lucide-react';
import AllergenNotice from '@/components/shared/AllergenNotice';
import { useMoney } from '@/lib/MoneyContext';
import { menuThumb } from '@/lib/menuImages';
import { POS_FOCUS } from '@/lib/posDesign';
import { isOwnChoice } from '@/lib/item-pricing';
import { usableOptionGroups } from '@/lib/option-groups';
import POSCategoryIcon from '@/components/pos/POSCategoryIcon';
import POSOptionGroup from '@/components/pos/POSOptionGroup';

const labels = (v) => (Array.isArray(v) ? v : v ? [v] : []);

/** The meal's own questions (drink, side) - only once a meal is picked. */
export function mealQuestions(group, picked) {
    const opt = group.options?.find(o => o.label === picked);
    if (!opt || isOwnChoice(opt)) return [];
    return usableOptionGroups(group.meal_customizations || opt.meal_customizations);
}

/**
 * Item options on the kiosk in the new design: the POS's options panel at
 * kiosk size. KioskItemModal keeps the choices, the price and the checks -
 * the same ones kioskCreateOrder applies - and hands them in.
 */
export default function KioskItemOptionsV2({ item, color, icon, customizations, quantity, onQuantity, onPick, onPickMeal, missing, error, total,
    editing, showAllergens, onClose, onAdd }) {
    const { money } = useMoney();
    const groups = usableOptionGroups(item.customization_options);
    const summary = Object.values(customizations).flatMap(labels).map(l => String(l).trim()).filter(Boolean).join(', ');

    return (
        <div className="fixed inset-0 z-50 bg-black/50 p-6 flex" role="dialog" aria-modal="true" aria-label={`Choose options for ${item.name}`}>
            <section className={`pos-tint-${color} flex-1 min-h-0 flex flex-col overflow-hidden rounded-[28px] bg-pos-surface text-pos-text shadow-2xl`}>
                <div className="pos-tile-tint flex-shrink-0 flex items-center gap-5 p-5">
                    {item.image_url
                        ? <img src={menuThumb(item.image_url)} alt="" className="w-40 h-28 flex-shrink-0 object-cover rounded-2xl" />
                        : <span className="w-28 h-28 flex-shrink-0 flex items-center justify-center"><POSCategoryIcon image={icon} className="w-24 h-24" /></span>}
                    <div className="flex-1 min-w-0">
                        <h2 className="text-4xl font-extrabold leading-tight">{item.name}</h2>
                        <p aria-live="polite" className="mt-1 text-xl font-semibold line-clamp-2">{summary || item.description || 'Choose how you would like it'}</p>
                    </div>
                    <button type="button" onClick={onClose} aria-label="Close" className={`${POS_FOCUS} w-16 h-16 flex-shrink-0 rounded-2xl bg-pos-surface flex items-center justify-center`}><X className="h-8 w-8" /></button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto p-6 flex flex-wrap content-start gap-x-8 gap-y-7">
                    {showAllergens && <div className="w-full"><AllergenNotice item={item} /></div>}
                    {groups.map((group) => (
                        <React.Fragment key={group.name}>
                            <POSOptionGroup large group={group} chosen={labels(customizations[group.name])} onToggle={(opt) => onPick(group, opt)} />
                            {group.type === 'meal_upgrade' && mealQuestions(group, customizations[group.name]).map(sub => (
                                <POSOptionGroup large key={`${group.name}-${sub.name}`} group={sub} chosen={labels(customizations[`${group.name}_meal_${sub.name}`])} onToggle={(opt) => onPickMeal(group, sub, opt)} />
                            ))}
                        </React.Fragment>
                    ))}
                    {error && <p role="alert" className="w-full rounded-2xl pos-tone-danger px-5 py-4 text-lg font-bold">{error}</p>}
                </div>

                <div className="flex-shrink-0 flex items-center gap-4 p-5 border-t border-pos-line bg-pos-raised">
                    <div className="flex items-center gap-2 rounded-2xl bg-pos-ground p-1.5" role="group" aria-label="How many">
                        <button type="button" onClick={() => onQuantity(Math.max(1, quantity - 1))} disabled={quantity <= 1} aria-label="One fewer" className={`${POS_FOCUS} w-16 h-16 rounded-xl bg-pos-surface flex items-center justify-center disabled:opacity-40`}><Minus className="h-7 w-7" /></button>
                        <span className="w-14 text-center text-3xl font-extrabold tabular-nums" aria-live="polite">{quantity}</span>
                        <button type="button" onClick={() => onQuantity(quantity + 1)} aria-label="One more" className={`${POS_FOCUS} w-16 h-16 rounded-xl bg-pos-surface flex items-center justify-center`}><Plus className="h-7 w-7" /></button>
                    </div>
                    <button type="button" onClick={onClose} className={`${POS_FOCUS} h-20 px-8 rounded-2xl border border-pos-line bg-pos-surface hover:bg-pos-ground text-xl font-bold`}>Cancel</button>
                    <button type="button" onClick={onAdd} aria-disabled={!!missing}
                        className={`${POS_FOCUS} flex-1 h-20 px-8 rounded-2xl text-2xl font-extrabold tabular-nums ${missing ? 'bg-pos-line text-pos-text' : 'bg-accent-700 hover:bg-accent-800 text-white'}`}>
                        {missing || `${editing ? 'Update my order' : 'Add to my order'} · ${money(total)}`}
                    </button>
                </div>
            </section>
        </div>
    );
}
