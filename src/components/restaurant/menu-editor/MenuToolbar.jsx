import React from 'react';
import { Search, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { INPUT, SELECT } from './fieldStyles';

/** Search, filters and bulk actions for the item list. */
export default function MenuToolbar({ search, onSearch, categories, category, onCategory, availability, onAvailability, shown, total, selectedCount, allSelected, onSelectAll, onClearSelection, onDeleteSelected, deleting }) {
    return (
        <div className="rounded-xl border border-pos-line bg-white">
            <div className="flex flex-wrap gap-2 p-3 sm:p-4">
                <div className="relative w-full lg:w-auto lg:flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-pos-muted" />
                    <Input type="search" aria-label="Search the menu" placeholder="Search by name or item number" value={search} onChange={(e) => onSearch(e.target.value)} className={`${INPUT} pl-9`} />
                </div>
                <select aria-label="Category" value={category} onChange={(e) => onCategory(e.target.value)} className={`${SELECT} flex-1 min-w-[140px] lg:flex-none lg:w-48`}>
                    <option value="all">All categories</option>
                    {categories.map(cat => <option key={cat} value={cat}>{cat}</option>)}
                </select>
                <select aria-label="Availability" value={availability} onChange={(e) => onAvailability(e.target.value)} className={`${SELECT} flex-1 min-w-[140px] lg:flex-none lg:w-44`}>
                    <option value="all">On and off sale</option>
                    <option value="available">On sale</option>
                    <option value="unavailable">Off sale</option>
                </select>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 sm:px-4 py-1 border-t border-pos-line min-h-[52px]">
                <label className="flex items-center gap-3 min-h-[44px] text-sm font-medium text-pos-text cursor-pointer">
                    <input type="checkbox" checked={allSelected} onChange={onSelectAll} />
                    {selectedCount > 0 ? `${selectedCount} selected` : 'Select all'}
                </label>
                {selectedCount > 0 && (
                    <>
                        <Button variant="ghost" onClick={onDeleteSelected} disabled={deleting} className="rounded-lg text-red-700 hover:text-red-700 hover:bg-red-50"><Trash2 /> Delete {selectedCount}</Button>
                        <Button variant="ghost" onClick={onClearSelection} className="rounded-lg text-pos-muted">Clear</Button>
                    </>
                )}
                <span className="ml-auto text-sm text-pos-muted tabular-nums">{shown === total ? `${total} item${total === 1 ? '' : 's'}` : `${shown} of ${total} items`}</span>
            </div>
        </div>
    );
}
