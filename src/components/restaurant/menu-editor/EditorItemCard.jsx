import React from 'react';
import { ArrowLeft, ArrowRight, Clipboard, Copy, ImageIcon, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';
import MenuPhoto from '@/components/order/MenuPhoto';
import { useMoney } from '@/lib/MoneyContext';
import { MenuItemBadges } from '../MenuItemAdvancedFields';
import { SECONDARY } from './fieldStyles';

const NoPhoto = () => <div className="h-full w-full flex items-center justify-center"><ImageIcon className="h-6 w-6 text-pos-muted/50" /></div>;

/** One item on the menu page. Everyday actions are visible; the rest are in the "more" menu. */
export default function EditorItemCard({ item, selected, canPaste, onToggleSelect, onToggleAvailability, onEdit, onDelete, onCopyCustomizations, onPasteCustomizations, onMoveItem }) {
    const { money } = useMoney();
    const onSale = item.is_available !== false;
    const groupCount = item.customization_options?.length || 0;
    const channel = { online_only: 'Online only', pos_only: 'In store only' }[item.availability_channel];

    return (
        <div className={`flex flex-col rounded-xl border bg-white ${selected ? 'border-orange-700 ring-1 ring-orange-700' : 'border-pos-line'}`}>
            <div className="flex gap-3 p-4 flex-1">
                <input type="checkbox" checked={selected} onChange={() => onToggleSelect(item.id)} aria-label={`Select ${item.name}`} className="mt-0.5" />
                <div className={`flex-1 min-w-0 ${onSale ? '' : 'opacity-60'}`}>
                    <h4 className="font-semibold text-[15px] leading-snug text-pos-text break-words">
                        {item.menu_item_no && <span className="font-normal text-pos-muted tabular-nums mr-1.5" title="Item number">{item.menu_item_no}</span>}
                        {item.name}
                    </h4>
                    <p className="flex flex-wrap items-baseline gap-x-3 mt-1 text-sm tabular-nums">
                        <span className="font-semibold text-pos-text" title="Online price">{money(Number(item.price || 0))}</span>
                        {item.pos_price != null && item.pos_price !== item.price && <span className="text-pos-muted">In store {money(Number(item.pos_price))}</span>}
                        {item.platform_prices?.default != null && <span className="text-pos-muted" title="Price on Just Eat, Deliveroo and Uber Eats">Delivery apps {money(Number(item.platform_prices.default))}</span>}
                    </p>
                    {item.description && <p className="text-sm text-pos-muted line-clamp-2 mt-1.5">{item.description}</p>}
                    <div className="flex flex-wrap items-center gap-1 mt-2 empty:hidden">
                        <MenuItemBadges item={item} />
                        {channel && <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-pos-ground text-pos-text">{channel}</span>}
                        {groupCount > 0 && <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-pos-ground text-pos-text">{groupCount} option group{groupCount > 1 ? 's' : ''}</span>}
                    </div>
                </div>
                <div className={`relative h-20 w-20 flex-shrink-0 rounded-lg overflow-hidden bg-pos-ground ${onSale ? '' : 'opacity-60'}`}>
                    <MenuPhoto url={item.image_url} width={240} alt="" className="h-full w-full object-cover" fallback={<NoPhoto />} />
                    {item.ai_generated_image && <span title="AI-generated photo" className="absolute bottom-1 right-1 rounded bg-black/70 text-white text-[10px] font-semibold px-1.5 py-0.5 leading-none">AI</span>}
                </div>
            </div>
            <div className="flex items-center gap-1 pl-4 pr-2 py-2 border-t border-pos-line">
                <label className="flex items-center gap-2.5 flex-1 min-h-[44px] text-sm font-medium text-pos-text cursor-pointer">
                    <Switch checked={onSale} onCheckedChange={() => onToggleAvailability(item)} aria-label={`${item.name} on sale`} />
                    {onSale ? 'On sale' : 'Off sale'}
                </label>
                <Button variant="outline" onClick={() => onEdit(item)} className={SECONDARY} aria-label={`Edit ${item.name}`}><Pencil /> Edit</Button>
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={`More actions for ${item.name}`} className="text-pos-muted"><MoreHorizontal /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-56">
                        {onMoveItem && (
                            <>
                                <DropdownMenuItem onSelect={() => onMoveItem(item.id, 'left')}><ArrowLeft /> Move earlier</DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => onMoveItem(item.id, 'right')}><ArrowRight /> Move later</DropdownMenuItem>
                                <DropdownMenuSeparator />
                            </>
                        )}
                        <DropdownMenuItem disabled={!groupCount} onSelect={() => onCopyCustomizations(item)}><Copy /> Copy options</DropdownMenuItem>
                        <DropdownMenuItem disabled={!canPaste} onSelect={() => onPasteCustomizations(item)}><Clipboard /> Paste options here</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem className="text-red-700 focus:text-red-700 focus:bg-red-50"
                            onSelect={() => { if (confirm(`Delete "${item.name}"?`)) onDelete(item.id); }}>
                            <Trash2 /> Delete item
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            </div>
        </div>
    );
}
