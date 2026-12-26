import React from 'react';
import { ArrowLeft, ArrowRight, ChevronDown, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import MenuPhoto from '@/components/order/MenuPhoto';
import { SECONDARY } from './fieldStyles';

/** The menu's categories in the order customers see them. Tap one to move, edit or remove it. */
export default function CategoryBar({ categories, images, onMove, onEdit, onRemove, onAdd, onUpdateFrom }) {
    return (
        <section aria-label="Categories" className="rounded-xl border border-pos-line bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="text-base font-bold text-pos-text">Categories</h2>
                    <p className="text-sm text-pos-muted">
                        {categories.length ? 'In the order customers see them. Tap one to move, edit or remove it.' : 'Add your first category to organise your menu, such as Starters or Drinks.'}
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" className={SECONDARY} onClick={onUpdateFrom} title="Refresh items whose options come from a category"><RefreshCw /> Update items</Button>
                    <Button variant="outline" className={SECONDARY} onClick={onAdd}><Plus /> Add category</Button>
                </div>
            </div>
            {categories.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-4">
                    {categories.map((category, index) => (
                        <DropdownMenu key={category}>
                            <DropdownMenuTrigger asChild>
                                <button type="button" className="h-11 px-3 rounded-lg border border-pos-line bg-white inline-flex items-center gap-2 text-sm font-semibold text-pos-text hover:bg-pos-ground data-[state=open]:bg-pos-ground">
                                    {images?.[category] && <MenuPhoto url={images[category]} width={64} alt="" className="h-7 w-7 -ml-1 rounded-md object-cover" />}
                                    {category}
                                    <ChevronDown className="h-4 w-4 text-pos-muted" />
                                </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="start" className="w-48">
                                <DropdownMenuItem disabled={index === 0} onSelect={() => onMove(index, 'up')}><ArrowLeft /> Move earlier</DropdownMenuItem>
                                <DropdownMenuItem disabled={index === categories.length - 1} onSelect={() => onMove(index, 'down')}><ArrowRight /> Move later</DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onSelect={() => onEdit(category)}><Pencil /> Edit category</DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => onRemove(category)} className="text-red-700 focus:text-red-700 focus:bg-red-50"><Trash2 /> Remove category</DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    ))}
                </div>
            )}
        </section>
    );
}
