import React, { useState } from 'react';
import { Check, Minus, Plus, X } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import AllergenNotice from '@/components/shared/AllergenNotice';
import { useMoney } from '@/lib/MoneyContext';
import { menuThumb } from '@/lib/menuImages';
import { POS_FOCUS } from '@/lib/posDesign';
import { choicesText, missingLabel, questionName } from '@/lib/orderDesign';

const accent = { background: 'var(--order-accent, #C2410C)', color: 'var(--order-on-accent, #fff)' };

function Hint({ group, count }) {
    const needed = group.required && count === 0;
    const text = group.type === 'multiple' && group.max_quantity ? `${count} of ${group.max_quantity} chosen`
        : needed ? 'Choose one' : group.required ? '' : group.type === 'multiple' ? 'Optional' : '';
    if (!text) return null;
    return <span className={`text-[13px] font-extrabold ${needed ? 'pos-tone-warning rounded-full px-2.5 py-0.5' : 'text-pos-muted font-bold'}`}>{text}</span>;
}

function Price({ value }) {
    const { money } = useMoney();
    if (!value) return null;
    return <span className="block text-[13px] font-bold tabular-nums mt-0.5">{value > 0 ? '+' : '−'}{money(Math.abs(value))}</span>;
}

/** A question answered with one choice. */
function OneOf({ group, value, onPick }) {
    const pair = (group.options || []).length <= 2;
    return (
        <div role="radiogroup" aria-label={questionName(group)} className={`grid gap-2 auto-rows-[minmax(56px,auto)] ${pair ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'}`}>
            {(group.options || []).map(opt => {
                const on = value === opt.label;
                return (
                    <button key={opt.label} type="button" role="radio" aria-checked={on} onClick={() => onPick(opt.label)}
                        className={`${POS_FOCUS} h-full rounded-[14px] px-3.5 py-2 flex items-center gap-2 text-left text-[15px] font-bold leading-tight transition-colors ${on ? 'pos-tile-chosen' : 'bg-pos-ground text-pos-text hover:bg-pos-line'}`}>
                        <span className="flex-1 min-w-0 break-words">{opt.label}<Price value={Number(opt.price) || 0} /></span>
                        {on && <Check className="h-[18px] w-[18px] flex-shrink-0" strokeWidth={3} aria-hidden="true" />}
                    </button>
                );
            })}
        </div>
    );
}

/** A question answered with several choices, each up to the question's limit. */
function SomeOf({ group, prefix, quantities, onStep }) {
    const total = (group.options || []).reduce((s, o) => s + (Number(quantities[`${prefix}${o.label}`]) || 0), 0);
    const limit = Number(group.max_quantity) > 0 ? Number(group.max_quantity) : 10;
    const full = total >= limit;
    return (
        <div className="grid gap-2 auto-rows-[minmax(56px,auto)] grid-cols-2 sm:grid-cols-3">
            {(group.options || []).map(opt => {
                const n = Number(quantities[`${prefix}${opt.label}`]) || 0;
                const on = n > 0;
                return (
                    <div key={opt.label} className={`rounded-[14px] flex items-stretch overflow-hidden ${on ? 'pos-tile-chosen' : 'bg-pos-ground text-pos-text'} ${!on && full ? 'opacity-50' : ''}`}>
                        <button type="button" aria-pressed={on} onClick={() => onStep(opt.label, on ? -n : 1)} disabled={!on && full}
                            className={`${POS_FOCUS} flex-1 min-w-0 px-3.5 py-2 flex items-center gap-2 text-left text-[15px] font-bold leading-tight ${on ? '' : 'hover:bg-pos-line'} disabled:cursor-not-allowed`}>
                            <span className="flex-1 min-w-0 break-words">{n > 1 ? `${n}× ` : ''}{opt.label}<Price value={Number(opt.price) || 0} /></span>
                            {on && n === 1 && <Check className="h-[18px] w-[18px] flex-shrink-0" strokeWidth={3} aria-hidden="true" />}
                        </button>
                        {on && limit > 1 && (
                            <span className="flex flex-col border-l border-white/25">
                                <button type="button" onClick={() => onStep(opt.label, 1)} disabled={full} aria-label={`One more ${opt.label}`}
                                    className={`${POS_FOCUS} flex-1 w-11 flex items-center justify-center disabled:opacity-40`}><Plus className="h-4 w-4" aria-hidden="true" /></button>
                                <button type="button" onClick={() => onStep(opt.label, -1)} aria-label={`One fewer ${opt.label}`}
                                    className={`${POS_FOCUS} flex-1 w-11 flex items-center justify-center border-t border-white/25`}><Minus className="h-4 w-4" aria-hidden="true" /></button>
                            </span>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

function Question({ group, count, children }) {
    return (
        <section aria-label={questionName(group)} className="flex-shrink-0">
            <div className="flex items-center gap-2 mb-2 min-h-[24px]">
                <h3 className="text-[17px] font-extrabold leading-tight text-pos-text">{questionName(group)}</h3>
                <Hint group={group} count={count} />
            </div>
            {children}
        </section>
    );
}

/**
 * The item options in the new design: a sheet from the bottom on a phone, a
 * window on a computer. ItemCustomizationModal keeps the state and the rules;
 * this only draws them.
 */
export default function OrderItemSheetV2({ open, onClose, item, color, vars, customizations, itemQuantities, quantity, setQuantity,
    onSingle, onMealSingle, onStep, missing, total, onAdd }) {
    const { money } = useMoney();
    const [broken, setBroken] = useState(false);
    const summary = choicesText(customizations, itemQuantities);
    const count = (v) => (Array.isArray(v) ? v.length : v ? 1 : 0);

    return (
        <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
            <DialogContent hideClose data-pos-v2="light" style={vars}
                className="order-v2 p-0 gap-0 max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden bg-pos-surface text-pos-text border-0 sm:rounded-[28px]
                    max-sm:top-auto max-sm:bottom-0 max-sm:translate-y-0 max-sm:rounded-t-[28px] max-sm:rounded-b-none max-sm:max-h-[94vh]">
                <div className={`pos-tint-${color} pos-tile-tint flex-shrink-0 px-3.5 pt-3.5 pb-4 flex gap-3 items-start`}>
                    {item.image_url && !broken && (
                        <img src={menuThumb(item.image_url)} alt="" onError={() => setBroken(true)} className="w-[104px] h-[84px] rounded-2xl object-cover flex-shrink-0" />
                    )}
                    <div className="flex-1 min-w-0 pt-0.5">
                        <DialogTitle className="text-[22px] font-extrabold leading-tight">{item.name}</DialogTitle>
                        <DialogDescription className="mt-1 text-sm font-semibold pos-tile-ink">{summary || money(item.price)}</DialogDescription>
                    </div>
                    <button type="button" onClick={onClose} aria-label="Close"
                        className={`${POS_FOCUS} w-11 h-11 rounded-[14px] bg-pos-surface text-pos-text flex items-center justify-center flex-shrink-0`}>
                        <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                </div>

                <div className={`pos-tint-${color} flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-[18px]`}>
                    {item.description && <p className="text-[15px] leading-relaxed text-pos-muted line-clamp-3 flex-shrink-0">{item.description}</p>}
                    {(item.customization_options || []).map(group => {
                        const value = customizations[group.name];
                        if (group.type === 'multiple') {
                            return (
                                <Question key={group.name} group={group} count={count(value)}>
                                    <SomeOf group={group} prefix={`${group.name}_`} quantities={itemQuantities}
                                        onStep={(label, delta) => onStep({ path: [group.name], prefix: `${group.name}_`, label, delta, max: group.max_quantity })} />
                                </Question>
                            );
                        }
                        const mealKey = `${group.name}_meal_customizations`;
                        const meal = customizations[mealKey] || {};
                        return (
                            <React.Fragment key={group.name}>
                                <Question group={group} count={count(value)}>
                                    <OneOf group={group} value={value} onPick={(label) => onSingle(group.name, label)} />
                                </Question>
                                {group.type === 'meal_upgrade' && value === 'Meal' && (group.meal_customizations || []).map(sub => (
                                    <Question key={`${group.name}-${sub.name}`} group={sub} count={count(meal[sub.name])}>
                                        {sub.type === 'single'
                                            ? <OneOf group={sub} value={meal[sub.name]} onPick={(label) => onMealSingle(group.name, sub.name, label)} />
                                            : <SomeOf group={sub} prefix={`${group.name}_meal_${sub.name}_`} quantities={itemQuantities}
                                                onStep={(label, delta) => onStep({ path: [mealKey, sub.name], prefix: `${group.name}_meal_${sub.name}_`, label, delta, max: sub.max_quantity })} />}
                                    </Question>
                                ))}
                            </React.Fragment>
                        );
                    })}
                    <AllergenNotice item={item} />
                </div>

                <div className="flex-shrink-0 px-3.5 pt-3 pb-[calc(env(safe-area-inset-bottom)+16px)] border-t border-pos-line bg-pos-raised flex gap-2.5 items-center">
                    <div role="group" aria-label="How many" className="flex items-center gap-1 p-1 rounded-2xl bg-pos-ground">
                        <button type="button" onClick={() => setQuantity(Math.max(1, quantity - 1))} disabled={quantity <= 1} aria-label="One fewer"
                            className={`${POS_FOCUS} w-11 h-12 rounded-xl bg-pos-surface flex items-center justify-center disabled:opacity-45`}><Minus className="h-[18px] w-[18px]" aria-hidden="true" /></button>
                        <span className="w-7 text-center text-[19px] font-extrabold tabular-nums" aria-live="polite">{quantity}</span>
                        <button type="button" onClick={() => setQuantity(quantity + 1)} aria-label="One more"
                            className={`${POS_FOCUS} w-11 h-12 rounded-xl bg-pos-surface flex items-center justify-center`}><Plus className="h-[18px] w-[18px]" aria-hidden="true" /></button>
                    </div>
                    <button type="button" onClick={onAdd} aria-disabled={missing ? 'true' : undefined} style={missing ? undefined : accent}
                        className={`${POS_FOCUS} flex-1 h-14 rounded-2xl text-[17px] font-extrabold px-3 ${missing ? 'bg-pos-kbd text-pos-text cursor-not-allowed' : ''}`}>
                        {missing ? missingLabel(missing) : `Add to basket ${money(total)}`}
                    </button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
