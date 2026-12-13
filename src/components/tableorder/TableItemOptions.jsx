import React, { useMemo, useState } from 'react';
import { X, Check, Minus, Plus } from 'lucide-react';
import { priceSelection, optionPrice, missingRequired, isOwnChoice } from '@/lib/item-pricing';
import { usableOptionGroups } from '@/lib/option-groups';

const clean = (s) => String(s || '').replace(/\s*:+\s*$/, '').trim();

/**
 * Choose an item's options on the table QR page (size, meal, drink, extras).
 *
 * Writes the selection in the same shape as the kiosk - group name -> label or
 * [labels], meal choices under "<group>_meal_<choice>", multi-choice counts in
 * itemQuantities - so tableCreateOrder prices it with the shared rule
 * (src/lib/item-pricing.js), refuses it if a required choice is missing, and
 * the kitchen ticket reads it like any kiosk order.
 */
export default function TableItemOptions({ item, money, onAdd, onClose }) {
    // Option groups with nothing in them are not shown (src/lib/option-groups.js).
    const groups = usableOptionGroups(item?.customization_options);
    const [picks, setPicks] = useState(() => {
        const p = {};
        // A meal upgrade starts on its first choice (usually "On its own");
        // every other choice - sizes included - is the customer's to make.
        for (const g of groups) if (g.type === 'meal_upgrade' && g.options?.length) p[g.name] = g.options[0].label;
        return p;
    });
    const [qty, setQty] = useState(1);
    const [tried, setTried] = useState(false);

    const itemQuantities = useMemo(() => {
        const q = {};
        for (const g of groups) if (g.type === 'multiple') for (const l of picks[g.name] || []) q[`${g.name}_${l}`] = 1;
        return q;
    }, [picks, groups]);

    const priced = priceSelection(item, picks, itemQuantities);
    const unit = priced.unit ?? 0;
    const missing = missingRequired(item, picks);

    const setSingle = (key, label) => setPicks(p => ({ ...p, [key]: p[key] === label ? undefined : label }));
    const setMeal = (g, label) => setPicks(p => {
        const next = { ...p, [g.name]: label };
        const opt = (g.options || []).find(o => o.label === label);
        // Back to "on its own": drop the meal's drink / side.
        if (!opt || isOwnChoice(opt)) for (const k of Object.keys(next)) if (k.startsWith(`${g.name}_meal_`)) delete next[k];
        return next;
    });
    const toggleMulti = (key, label, max) => setPicks(p => {
        const cur = Array.isArray(p[key]) ? p[key] : [];
        if (cur.includes(label)) return { ...p, [key]: cur.filter(x => x !== label) };
        if (max && cur.length >= max) return p;
        return { ...p, [key]: [...cur, label] };
    });

    const add = () => {
        setTried(true);
        if (missing.length || priced.error) return;
        const chosen = {};
        for (const [k, v] of Object.entries(picks)) if (v != null && v !== '' && !(Array.isArray(v) && !v.length)) chosen[k] = v;
        onAdd({ customizations: chosen, itemQuantities, unit, qty });
    };

    const Choice = ({ on, label, price, onClick, multi }) => (
        <button type="button" onClick={onClick} aria-pressed={on}
            className={`w-full min-h-12 px-4 py-2.5 rounded-xl border-2 flex items-center justify-between gap-3 text-left transition-colors ${on ? 'border-orange-500 bg-orange-50' : 'border-gray-200 bg-white'}`}>
            <span className="flex items-center gap-3 min-w-0">
                <span className={`h-5 w-5 flex-shrink-0 flex items-center justify-center border-2 ${multi ? 'rounded-md' : 'rounded-full'} ${on ? 'bg-orange-500 border-orange-500' : 'border-gray-300'}`}>
                    {on && <Check className="h-3.5 w-3.5 text-white" />}
                </span>
                <span className="font-medium text-gray-900 text-sm">{String(label).trim()}</span>
            </span>
            {price !== 0 && <span className="text-sm font-semibold text-gray-600 flex-shrink-0">{price > 0 ? '+' : ''}{money(price)}</span>}
        </button>
    );

    const Group = ({ g, keyName, isMealSub = false }) => {
        const title = clean(g.name) || (g.type === 'multiple' ? 'Add extras' : 'Choose one');
        const max = g.type === 'multiple' ? (Number(g.max_quantity) || null) : null;
        const value = picks[keyName];
        const needed = tried && missing.includes(clean(g.name) || (isMealSub ? 'a meal option' : 'an option'));
        return (
            <section className="space-y-2">
                <div className="flex items-center gap-2">
                    <h3 className="font-bold text-gray-900">{title}</h3>
                    {g.required && <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${needed ? 'bg-red-100 text-red-700' : 'bg-gray-100 text-gray-600'}`}>Required</span>}
                    {max && <span className="text-xs text-gray-500">up to {max}</span>}
                </div>
                {(g.options || []).map((o, i) => {
                    const on = g.type === 'multiple' ? (Array.isArray(value) && value.includes(o.label)) : value === o.label;
                    return (
                        <Choice key={i} on={on} label={o.label} price={optionPrice(o)} multi={g.type === 'multiple'}
                            onClick={() => (g.type === 'multiple' ? toggleMulti(keyName, o.label, max)
                                : g.type === 'meal_upgrade' ? setMeal(g, o.label) : setSingle(keyName, o.label))} />
                    );
                })}
                {needed && <p className="text-sm font-semibold text-red-600">Please choose {title.toLowerCase()}</p>}
            </section>
        );
    };

    return (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={onClose}>
            <div role="dialog" aria-label={`Choose options for ${item.name}`} onClick={e => e.stopPropagation()}
                className="bg-white w-full sm:max-w-lg max-h-[92dvh] rounded-t-3xl sm:rounded-3xl flex flex-col">
                <div className="flex items-start gap-3 p-4 border-b">
                    {item.image_url && <img src={item.image_url} alt="" className="h-14 w-14 rounded-xl object-cover flex-shrink-0" />}
                    <div className="flex-1 min-w-0">
                        <h2 className="font-bold text-lg text-gray-900 leading-tight">{item.name}</h2>
                        {item.description && <p className="text-xs text-gray-500 line-clamp-2 mt-0.5">{item.description}</p>}
                    </div>
                    <button type="button" onClick={onClose} aria-label="Close" className="h-10 w-10 rounded-full hover:bg-gray-100 flex items-center justify-center"><X className="h-5 w-5" /></button>
                </div>
                <div className="flex-1 overflow-y-auto p-4 space-y-6">
                    {groups.map((g, gi) => {
                        if (g.type !== 'meal_upgrade') return <Group key={gi} g={g} keyName={g.name} />;
                        const opt = (g.options || []).find(o => o.label === picks[g.name]);
                        const subs = opt && !isOwnChoice(opt) ? (g.meal_customizations || opt.meal_customizations || []) : [];
                        return (
                            <div key={gi} className="space-y-6">
                                <Group g={{ ...g, name: clean(g.name) ? g.name : 'Make it a meal?' }} keyName={g.name} />
                                {subs.map((sub, si) => <Group key={si} g={sub} keyName={`${g.name}_meal_${sub.name}`} isMealSub />)}
                            </div>
                        );
                    })}
                </div>
                <div className="border-t p-4 flex items-center gap-3">
                    <div className="flex items-center gap-2">
                        <button type="button" aria-label="One fewer" onClick={() => setQty(q => Math.max(1, q - 1))} className="h-11 w-11 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center"><Minus className="h-4 w-4" /></button>
                        <span className="w-6 text-center font-bold" aria-live="polite">{qty}</span>
                        <button type="button" aria-label="One more" onClick={() => setQty(q => Math.min(99, q + 1))} className="h-11 w-11 rounded-full bg-orange-500 text-white flex items-center justify-center"><Plus className="h-4 w-4" /></button>
                    </div>
                    <button type="button" onClick={add}
                        className={`flex-1 h-12 rounded-2xl font-semibold text-white ${missing.length ? 'bg-orange-300' : 'bg-orange-500 hover:bg-orange-600'}`}>
                        {missing.length ? `Choose ${clean(missing[0]).toLowerCase() || 'options'}` : `Add · ${money(Math.round(unit * qty * 100) / 100)}`}
                    </button>
                </div>
            </div>
        </div>
    );
}
