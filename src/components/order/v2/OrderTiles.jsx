import React, { useState } from 'react';
import { Plus, Gift, Leaf, Flame } from 'lucide-react';
import { useMoney } from '@/lib/MoneyContext';
import { menuThumb } from '@/lib/menuImages';
import { POS_FOCUS } from '@/lib/posDesign';
import { usableOptionGroups } from '@/lib/option-groups';
import POSCategoryIcon from '@/components/pos/POSCategoryIcon';

/**
 * The ordering site's menu in the new design: each item is a tile in its
 * category's colour, as on the POS and kiosk. The online price, never the POS one.
 * Must sit inside an element with data-pos-v2="light".
 */
export function OrderTile({ item, color, icon, inBasket = 0, promotion, offLabel, onAdd }) {
    const { money } = useMoney();
    const [broken, setBroken] = useState(false);
    const out = item.is_available === false;
    const blocked = out || offLabel != null;
    const hasOptions = usableOptionGroups(item.customization_options).length > 0;
    const tag = out ? 'Sold out' : offLabel != null ? (offLabel ? `From ${offLabel}` : 'Not available now')
        : promotion ? (promotion.promotion_type === 'buy_one_get_one' ? 'Buy 1 get 1 free' : 'Buy 2 get 1 free')
        : hasOptions ? 'Options' : '';
    const label = `${item.name}, ${Number(item.price) > 0 || !hasOptions ? money(item.price) : 'price depends on options'}${inBasket ? `, ${inBasket} in your basket` : ''}${blocked ? `, ${tag}` : ''}`;

    return (
        <button type="button" onClick={() => !blocked && onAdd(item)} aria-disabled={blocked || undefined} aria-label={label}
            className={`pos-tint-${color} pos-tile-tint ${inBasket ? 'pos-tile-selected' : ''} ${POS_FOCUS} relative w-full h-full flex flex-col rounded-[20px] p-2 text-left text-pos-text transition-transform duration-100 ${blocked ? 'cursor-not-allowed' : 'active:scale-[0.98]'}`}>
            <span className={`relative block w-full aspect-[4/3] flex-shrink-0 rounded-[14px] overflow-hidden ${blocked ? 'opacity-50 grayscale' : ''}`}>
                {item.image_url && !broken
                    ? <img src={menuThumb(item.image_url)} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} className="w-full h-full object-cover" />
                    : <span className="w-full h-full flex items-center justify-center"><POSCategoryIcon image={icon} className="w-16 h-16" /></span>}
            </span>
            {tag && (
                <span className={`absolute left-3 top-3 rounded-full px-2.5 py-1 text-xs font-extrabold ${blocked ? 'bg-pos-text text-pos-surface' : 'bg-pos-surface pos-tile-ink'} inline-flex items-center gap-1`}>
                    {promotion && !blocked && <Gift className="h-3 w-3" aria-hidden="true" />}{tag}
                </span>
            )}
            {inBasket > 0 && (
                <span aria-hidden="true" className="absolute right-3 top-3 min-w-[30px] h-[30px] px-2 rounded-full text-white text-[15px] font-extrabold flex items-center justify-center"
                    style={{ background: 'var(--order-accent, #C2410C)', color: 'var(--order-on-accent, #fff)' }}>{inBasket}</span>
            )}
            <span className="px-1 pt-2 text-[15px] font-bold leading-snug line-clamp-2">{item.name}</span>
            {item.description && <span className="hidden sm:block px-1 mt-0.5 text-[13px] leading-snug text-pos-muted line-clamp-2">{item.description}</span>}
            <span className="mt-auto pt-2 px-1 pb-0.5 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 min-w-0">
                    <span className="text-lg sm:text-xl font-extrabold tabular-nums">{Number(item.price) > 0 || !hasOptions ? money(item.price) : <span className="text-[15px]">See options</span>}</span>
                    {item.is_vegetarian && <Leaf className="h-4 w-4 pos-tile-ink" aria-label="Vegetarian" />}
                    {item.is_spicy && <Flame className="h-4 w-4 pos-tile-ink" aria-label="Spicy" />}
                </span>
                {!blocked && (
                    <span aria-hidden="true" className="w-9 h-9 flex-shrink-0 rounded-xl bg-pos-surface pos-tile-ink flex items-center justify-center">
                        <Plus className="h-5 w-5" strokeWidth={2.6} />
                    </span>
                )}
            </span>
        </button>
    );
}

export function OrderTileGrid({ children }) {
    return <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3.5">{children}</div>;
}

/** The category row: a coloured chip per category, with its menu icon. */
export function OrderCategoryChips({ categories, active, colorOf, iconOf, onPick }) {
    return (
        <nav aria-label="Menu sections" className="flex gap-2 overflow-x-auto scrollbar-hide py-1 px-0.5">
            {categories.map(cat => {
                const on = active === cat;
                return (
                    <button key={cat} type="button" data-category={cat} aria-current={on ? 'true' : undefined} onClick={() => onPick(cat)}
                        className={`pos-tint-${colorOf(cat)} ${POS_FOCUS} flex-shrink-0 h-12 pl-1.5 pr-4 rounded-full flex items-center gap-2 text-[15px] font-bold whitespace-nowrap capitalize transition-colors ${on ? 'bg-pos-text text-pos-surface' : 'pos-tile-tint text-pos-text'}`}>
                        <span className={`w-9 h-9 rounded-full flex items-center justify-center ${on ? 'pos-tile-tint' : 'bg-pos-surface'}`}>
                            <POSCategoryIcon image={iconOf(cat)} className="w-6 h-6" />
                        </span>
                        {cat}
                    </button>
                );
            })}
        </nav>
    );
}

/** Delivery or collection, as one control. */
export function OrderTypeSwitch({ value, onChange, collectionEnabled, deliveryNote, collectionNote }) {
    const option = (key, label, note) => {
        const on = value === key;
        return (
            <button type="button" aria-pressed={on} onClick={() => onChange(key)}
                className={`${POS_FOCUS} flex-1 min-h-[44px] rounded-xl px-3 flex items-center justify-center gap-2 text-[15px] font-extrabold ${on ? 'bg-pos-surface text-pos-text shadow-sm' : 'text-pos-muted hover:text-pos-text'}`}>
                {label}{note && <span className="hidden sm:inline text-sm font-semibold text-pos-muted">{note}</span>}
            </button>
        );
    };
    return (
        <div role="group" aria-label="How you get your order" className="flex gap-1 p-1 rounded-2xl bg-pos-kbd">
            {option('delivery', 'Delivery', deliveryNote)}
            {collectionEnabled && option('collection', 'Collection', collectionNote)}
        </div>
    );
}
