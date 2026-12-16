import React from 'react';
import { LayoutGrid } from 'lucide-react';
import { categoryColor } from '@/lib/posTileColors';
import { POS_FOCUS } from '@/lib/posDesign';
import POSCategoryIcon from './POSCategoryIcon';

/** Categories with their menu icon and colour. narrow: icon above name (compact layout). strip: one row that scrolls sideways (portrait). */
export default function POSCategoryRailV2({ categories, selectedCategory, onSelect, itemCounts = {}, categoryImages = {}, colors, narrow = false, strip = false }) {
    const entries = [{ id: '', label: 'All items', count: itemCounts.__all }, ...categories.map(c => ({ id: c, label: c, count: itemCounts[c] }))];
    return (
        <nav aria-label="Categories" className={strip ? 'flex-shrink-0 overflow-x-auto [scrollbar-width:none] flex gap-1 pb-3' : 'h-full min-h-0 overflow-y-auto pos-scroll flex flex-col gap-1'}>
            {entries.map(({ id, label, count }) => {
                const active = selectedCategory === id;
                return (
                    <button key={id || '__all'} type="button" aria-pressed={active} title={label} onClick={() => onSelect(id)}
                        className={`pos-tint-${id ? categoryColor(id, colors) : 'grey'} ${POS_FOCUS} flex-shrink-0 rounded-2xl p-1.5 flex items-center transition-colors ${narrow ? 'flex-col gap-1 text-center text-xs' : 'gap-2.5 pr-3 min-h-[56px] text-left text-sm'} font-bold leading-tight ${active ? 'bg-pos-text text-pos-surface' : 'text-pos-text hover:bg-pos-line'}`}>
                        <span className="w-11 h-11 flex-shrink-0 rounded-xl pos-tile-tint flex items-center justify-center">
                            {id ? <POSCategoryIcon image={categoryImages[id]} className="w-8 h-8" /> : <LayoutGrid className="h-6 w-6 pos-tile-ink" aria-hidden="true" />}
                        </span>
                        <span className={strip ? 'whitespace-nowrap' : `min-w-0 break-words line-clamp-2 ${narrow ? 'w-full' : 'flex-1'}`}>{label}</span>
                        {!narrow && count > 0 && <span className="text-xs tabular-nums opacity-80">{count}</span>}
                    </button>
                );
            })}
        </nav>
    );
}
