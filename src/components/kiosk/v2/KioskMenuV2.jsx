import React from 'react';
import { Search, ShoppingBag, X, ChevronRight } from 'lucide-react';
import { useMoney } from '@/lib/MoneyContext';
import { itemColor } from '@/lib/posTileColors';
import { POS_FOCUS } from '@/lib/posDesign';
import POSCategoryRailV2 from '@/components/pos/POSCategoryRailV2';
import POSMenuTileV2 from '@/components/pos/POSMenuTileV2';
import { KioskTopBar } from './KioskUI';

/**
 * The kiosk menu in the new design: the POS's category rail and tiles, at
 * kiosk size, with the order always one tap away at the bottom.
 * KioskMenu keeps the data and the rules; this only draws them.
 */
export default function KioskMenuV2({ restaurant, categories, menuItems, filteredItems, selectedCategory, onSelectCategory, searchQuery, onSearch,
    cart, cartCount, cartTotal, orderTypeLabel, onBack, onViewCart, onItemClick }) {
    const { money } = useMoney();
    const colors = { categoryColors: restaurant?.category_colors, categories };
    const counts = { __all: menuItems.length };
    for (const item of menuItems) counts[item.category] = (counts[item.category] || 0) + 1;
    const inOrder = {};
    for (const line of cart) inOrder[line.id] = (inOrder[line.id] || 0) + (Number(line.quantity) || 1);
    const heading = searchQuery ? `Results for “${searchQuery}”` : selectedCategory || 'All items';

    return (
        <div className="h-screen bg-pos-ground text-pos-text flex flex-col overflow-hidden">
            <KioskTopBar onBack={onBack} backLabel="Start again" title={restaurant.name} subtitle={orderTypeLabel}>
                <div className="relative w-[340px] max-w-[40vw]">
                    <Search className="absolute left-5 top-1/2 -translate-y-1/2 h-6 w-6 text-pos-muted" aria-hidden="true" />
                    <input type="search" value={searchQuery} onChange={(e) => onSearch(e.target.value)} placeholder="Search the menu" aria-label="Search the menu"
                        className="w-full h-14 rounded-2xl bg-pos-surface border border-pos-line pl-14 pr-14 text-lg font-semibold text-pos-text placeholder:text-pos-muted focus:outline-none focus:border-accent-700" />
                    {searchQuery && (
                        <button type="button" onClick={() => onSearch('')} aria-label="Clear search" className={`${POS_FOCUS} absolute right-1.5 top-1/2 -translate-y-1/2 w-11 h-11 rounded-xl flex items-center justify-center`}>
                            <X className="h-6 w-6" aria-hidden="true" />
                        </button>
                    )}
                </div>
            </KioskTopBar>

            <div className="flex-1 min-h-0 flex gap-4 px-6 pb-4">
                <div className="w-[260px] flex-shrink-0 min-h-0">
                    <POSCategoryRailV2 categories={categories} selectedCategory={selectedCategory} onSelect={onSelectCategory} itemCounts={counts}
                        categoryImages={restaurant?.category_images || {}} colors={colors} />
                </div>
                <main className="flex-1 min-w-0 min-h-0 flex flex-col">
                    <h2 className="flex-shrink-0 text-2xl font-extrabold mb-3 truncate">{heading}</h2>
                    {filteredItems.length === 0 ? (
                        <div className="flex-1 flex flex-col items-center justify-center text-center">
                            <p className="text-2xl font-extrabold">Nothing found</p>
                            <p className="mt-2 text-lg text-pos-muted">Try another word, or pick a category.</p>
                        </div>
                    ) : (
                        <div className="flex-1 min-h-0 overflow-y-auto p-0.5 grid content-start gap-4 grid-cols-[repeat(auto-fill,minmax(210px,1fr))] auto-rows-[260px]">
                            {filteredItems.map(item => (
                                <POSMenuTileV2 key={item.id} item={item} color={itemColor(item, colors)} icon={restaurant?.category_images?.[item.category]}
                                    inOrder={inOrder[item.id] || 0} density="comfortable" textSize="l" onClick={() => onItemClick(item)} />
                            ))}
                        </div>
                    )}
                </main>
            </div>

            {cartCount > 0 && (
                <div className="flex-shrink-0 px-6 pb-6">
                    <button type="button" onClick={onViewCart} className={`${POS_FOCUS} w-full h-20 rounded-2xl bg-accent-700 hover:bg-accent-800 text-white flex items-center gap-4 px-6 active:scale-[0.99] transition-transform`}>
                        <span className="w-12 h-12 rounded-xl bg-white/20 flex items-center justify-center text-xl font-extrabold tabular-nums">{cartCount}</span>
                        <ShoppingBag className="h-7 w-7" aria-hidden="true" />
                        <span className="text-2xl font-extrabold">View my order</span>
                        <span className="ml-auto text-3xl font-extrabold tabular-nums">{money(cartTotal)}</span>
                        <ChevronRight className="h-8 w-8" aria-hidden="true" />
                    </button>
                </div>
            )}
        </div>
    );
}
