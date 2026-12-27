import React from 'react';
import { categoryColor } from '@/lib/posTileColors';
import { POS_FOCUS } from '@/lib/posDesign';
import POSCategoryIcon from './POSCategoryIcon';

/** Category tiles for the "category" sales layout. */
export default function POSCategoryGridV2({ categories, onSelectCategory, itemCounts = {}, categoryImages = {}, colors }) {
    return (
        <div className="h-full overflow-y-auto p-0.5 grid content-start auto-rows-[176px] gap-3 grid-cols-[repeat(auto-fill,minmax(170px,1fr))]">
            {categories.map(category => (
                <button key={category} type="button" onClick={() => onSelectCategory(category)}
                    className={`pos-tint-${categoryColor(category, colors)} pos-tile-tint ${POS_FOCUS} rounded-2xl p-4 min-h-0 overflow-hidden flex flex-col items-center justify-center gap-3 text-center text-pos-text active:scale-[0.97] transition-transform duration-100`}>
                    <POSCategoryIcon image={categoryImages[category]} className="w-16 h-16 flex-shrink-0" />
                    <span className="text-base font-bold leading-tight line-clamp-2">{category}</span>
                    {itemCounts[category] > 0 && <span className="text-xs font-semibold pos-tile-ink">{itemCounts[category]} {itemCounts[category] === 1 ? 'item' : 'items'}</span>}
                </button>
            ))}
        </div>
    );
}
