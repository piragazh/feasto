import React, { useState } from 'react';
import { stockState } from '@/lib/pos-stock-logic';
import { menuThumb } from '@/lib/menuImages';
import { useMoney } from '@/lib/MoneyContext';
import { POS_FOCUS } from '@/lib/posDesign';
import POSCategoryIcon from './POSCategoryIcon';

const PHOTO = { comfortable: 'h-32', standard: 'h-24', compact: 'h-16', quick: 'h-10', quickLarge: 'h-14' };
const ICON = { comfortable: 'w-20 h-20', standard: 'w-16 h-16', compact: 'w-12 h-12', quick: 'w-9 h-9 !p-1', quickLarge: 'w-12 h-12 !p-1' };
const SMALL = new Set(['compact', 'quick', 'quickLarge']);   // no room for the word Options
const TEXT = {
    s: { name: 'text-xs leading-tight', price: 'text-base' },
    m: { name: 'text-sm leading-snug', price: 'text-xl' },
    l: { name: 'text-lg leading-snug', price: 'text-2xl' },
};
// Quick Sale tiles are lower: two lines of name and the price under a strip of photo.
const QUICK_TEXT = {
    s: { name: 'text-xs leading-tight', price: 'text-sm' },
    m: { name: 'text-xs leading-tight', price: 'text-base' },
    l: { name: 'text-sm leading-tight', price: 'text-base' },
};
const TAG = 'absolute top-3 left-3 rounded-xl px-2 py-1 text-xs font-extrabold';

/** One menu item: the whole tile takes the item's colour. */
export default function POSMenuTileV2({ item, color, icon, inOrder = 0, density = 'standard', textSize, showNumber = false, onClick }) {
    const { money } = useMoney();
    const [broken, setBroken] = useState(false);
    const quick = density.startsWith('quick');
    const sizes = density === 'quick' ? QUICK_TEXT : TEXT;
    const type = sizes[textSize] || sizes.m;
    const photo = PHOTO[density] || PHOTO.standard;
    const price = item.pos_price != null ? item.pos_price : item.price;
    const onOffer = item._base_price != null;
    const low = stockState(item) === 'low';

    return (
        <button type="button" onClick={onClick} title={item.name}
            className={`pos-tint-${color} pos-tile-tint ${inOrder ? 'pos-tile-selected' : ''} ${POS_FOCUS} relative h-full min-h-0 overflow-hidden flex flex-col rounded-2xl ${quick ? 'p-1.5' : 'p-2'} text-left text-pos-text transition-transform duration-100 active:scale-[0.97]`}>
            {item.image_url && !broken
                ? <img src={menuThumb(item.image_url)} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} className={`${photo} w-full flex-shrink-0 object-cover rounded-xl`} />
                : <span className={`${photo} w-full flex-shrink-0 flex items-center justify-center`}><POSCategoryIcon image={icon} className={ICON[density] || ICON.standard} /></span>}
            <span className={`${quick ? 'mt-1' : 'mt-2'} px-1 font-semibold line-clamp-2 ${type.name}`}>{showNumber && item.menu_item_no && <b data-tile-number="" className="mr-0.5 font-extrabold tabular-nums">{item.menu_item_no}</b>}{showNumber && item.menu_item_no ? ' ' : ''}{item.name}</span>
            <span className={`mt-auto px-1 pb-0.5 flex ${quick ? 'pt-0.5' : 'pt-1.5 flex-wrap'} items-baseline justify-between gap-x-1`}>
                <span className={`font-extrabold tabular-nums leading-none ${type.price}`}>{money(price)}</span>
                {onOffer
                    ? <span className="text-xs font-semibold pos-tile-ink">was {money(Number(item._base_price))}</span>
                    : item.customization_options?.length > 0 && !SMALL.has(density) && <span className="text-xs font-semibold pos-tile-ink">Options</span>}
            </span>
            {low
                ? <span className={`${TAG} bg-amber-400 text-black`}>{Math.floor(Number(item.stock_quantity))} left</span>
                : onOffer && <span className={`${TAG} bg-green-800 text-white`}>{item._price_label}</span>}
            {inOrder > 0 && (
                <span aria-label={`${inOrder} in the order`} className={`absolute ${quick ? 'top-2 right-2 min-w-[26px] h-[26px] text-sm' : 'top-3 right-3 min-w-[30px] h-[30px] text-base'} px-1.5 rounded-full bg-accent-700 text-white font-extrabold tabular-nums flex items-center justify-center`}>{inOrder}</span>
            )}
        </button>
    );
}
