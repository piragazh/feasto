import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { categoryColor } from '@/lib/posTileColors';
import { POS_FOCUS } from '@/lib/posDesign';
import POSCategoryIcon from './POSCategoryIcon';

/** Category layout, inside a category: where you are, and the way back to the tiles. */
export default function POSCategoryHeadV2({ category, count = 0, image, colors, onBack }) {
    return (
        <div className={`pos-tint-${categoryColor(category, colors)} pos-tile-tint flex-shrink-0 rounded-2xl p-2 flex items-center gap-3 text-pos-text`}>
            <button type="button" onClick={onBack} className={`${POS_FOCUS} h-14 px-5 flex-shrink-0 rounded-xl bg-pos-surface hover:bg-pos-ground text-base font-bold flex items-center gap-2`}>
                <ArrowLeft className="h-5 w-5" aria-hidden="true" />Categories
            </button>
            <span className="w-12 h-12 flex-shrink-0 flex items-center justify-center"><POSCategoryIcon image={image} className="w-10 h-10" /></span>
            <h2 className="text-xl font-extrabold leading-tight truncate">{category}</h2>
            <span className="ml-auto pr-3 flex-shrink-0 text-sm font-semibold pos-tile-ink">{count} {count === 1 ? 'item' : 'items'}</span>
        </div>
    );
}
