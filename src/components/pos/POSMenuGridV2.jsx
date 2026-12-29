import React from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { itemColor } from '@/lib/posTileColors';
import POSMenuTileV2 from './POSMenuTileV2';

// Columns follow the space there is, so every layout and screen gets full tiles.
const COLUMNS = {
    comfortable: 'grid-cols-[repeat(auto-fill,minmax(190px,1fr))] auto-rows-[240px] gap-3',
    standard: 'grid-cols-[repeat(auto-fill,minmax(148px,1fr))] auto-rows-[206px] gap-2.5',
    compact: 'grid-cols-[repeat(auto-fill,minmax(118px,1fr))] auto-rows-[158px] gap-2',
    // Quick Sale: 30 items in view on a 1366 x 768 till; the second for a big screen, or a till set to Large.
    quick: 'grid-cols-[repeat(auto-fill,minmax(116px,1fr))] auto-rows-[114px] gap-2',
    quickLarge: 'grid-cols-[repeat(auto-fill,minmax(148px,1fr))] auto-rows-[144px] gap-2.5',
};

/** The menu in the new POS design: search, then tiles in their category colour. tools: buttons beside the search. */
export default function POSMenuGridV2({ filteredItems, searchQuery, onSearchChange, onSearchFocus, onItemClick, density = 'standard', textSize = 'm', showNumbers = false, categoryImages = {}, colors, orderCounts = {}, loading = false, tools = null }) {
    return (
        <div className="h-full min-h-0 flex flex-col gap-3">
            <div className="flex-shrink-0 flex gap-2"><div className="relative flex-1 min-w-0">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-pos-muted" aria-hidden="true" />
                <Input data-pos-search type="text" aria-label="Search menu items" aria-keyshortcuts="/" placeholder={tools ? 'Search' : 'Search the menu'}
                    value={searchQuery} onChange={(e) => onSearchChange(e.target.value)} onFocus={onSearchFocus}
                    className="h-12 pl-12 rounded-xl text-base md:text-base bg-pos-surface border-pos-line text-pos-text" />
            </div>{tools}</div>
            {filteredItems.length === 0 && loading ? (
                <p role="status" className="flex-1 flex items-center justify-center text-base font-semibold text-pos-muted">Loading the menu</p>
            ) : filteredItems.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
                    <p className="text-lg font-bold text-pos-text">{searchQuery ? `No items match “${searchQuery}”` : 'No items in this category'}</p>
                    {searchQuery
                        ? <button type="button" onClick={() => onSearchChange('')} className="h-11 px-4 mt-2 rounded-xl text-base font-bold text-accent-800 underline">Clear search</button>
                        : <p className="text-base text-pos-muted mt-1">Add items in Menu Management, or pick another category.</p>}
                </div>
            ) : (
                <div className={`flex-1 min-h-0 overflow-y-auto rounded-2xl p-0.5 grid content-start ${COLUMNS[density] || COLUMNS.standard}`}>
                    {filteredItems.map(item => (
                        <POSMenuTileV2 key={item.id} item={item} color={itemColor(item, colors)} icon={categoryImages[item.category]}
                            inOrder={orderCounts[item.id] || 0} density={density} textSize={textSize} showNumber={showNumbers} onClick={() => onItemClick(item)} />
                    ))}
                </div>
            )}
        </div>
    );
}
