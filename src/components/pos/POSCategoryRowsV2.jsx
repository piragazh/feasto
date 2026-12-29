import React from 'react';
import { Star } from 'lucide-react';
import { categoryColor } from '@/lib/posTileColors';
import { POS_FOCUS } from '@/lib/posDesign';

/** Shown in place of a category: the whole menu. */
export const ALL_ITEMS = '__all';

/** Quick Sale: Popular, every category and All items as slim rows that share the height. strip: one row that scrolls sideways (portrait). */
export default function POSCategoryRowsV2({ categories, selectedCategory, onSelect, itemCounts = {}, popularCount, colors, strip = false }) {
    const rows = [
        { id: '', label: 'Popular', count: popularCount },
        ...categories.map(c => ({ id: c, label: c, count: itemCounts[c] })),
        { id: ALL_ITEMS, label: 'All items', count: itemCounts.__all },
    ];
    return (
        <nav aria-label="Categories" className={strip ? 'flex-shrink-0 overflow-x-auto [scrollbar-width:none] flex gap-1.5 pb-3' : 'h-full min-h-0 overflow-y-auto pos-scroll flex flex-col gap-1.5'}>
            {rows.map(({ id, label, count }) => {
                const active = selectedCategory === id;
                return (
                    <button key={id || 'popular'} type="button" aria-pressed={active} title={label} onClick={() => onSelect(id)}
                        className={`pos-tint-${id && id !== ALL_ITEMS ? categoryColor(id, colors) : 'grey'} ${POS_FOCUS} ${strip ? 'flex-shrink-0' : 'flex-[1_0_44px] max-h-16'} min-h-[44px] rounded-xl overflow-hidden border flex items-stretch text-left text-sm font-bold leading-tight transition-colors ${active ? 'bg-pos-text border-pos-text text-pos-surface' : 'bg-pos-surface border-pos-line text-pos-text hover:bg-pos-line'}`}>
                        {id && <span aria-hidden="true" className="pos-tile-dot w-1.5 flex-shrink-0" />}
                        <span className="flex-1 min-w-0 flex items-center gap-1.5 px-2.5 py-1">
                            {!id && <Star className="h-4 w-4 flex-shrink-0 fill-current" aria-hidden="true" />}
                            <span className={strip ? 'whitespace-nowrap' : 'flex-1 min-w-0 break-words line-clamp-2'}>{label}</span>
                            {count > 0 && <span className="hidden xl:block text-xs font-semibold tabular-nums opacity-80">{count}</span>}
                        </span>
                    </button>
                );
            })}
        </nav>
    );
}
