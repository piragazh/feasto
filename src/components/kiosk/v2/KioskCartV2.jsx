import React, { useState } from 'react';
import { Minus, Plus, ShoppingBag, Trash2, X } from 'lucide-react';
import { useMoney } from '@/lib/MoneyContext';
import { itemColor } from '@/lib/posTileColors';
import { POS_FOCUS } from '@/lib/posDesign';
import { kioskChoicesText } from '@/lib/kioskDesign';
import { usableOptionGroups } from '@/lib/option-groups';
import { menuThumb } from '@/lib/menuImages';
import POSCategoryIcon from '@/components/pos/POSCategoryIcon';
import { KioskButton, KioskTopBar } from './KioskUI';

/** "Your order" in the new design. KioskCart keeps the editing and the totals. */
export default function KioskCartV2({ cart, cartTotal, orderTypeLabel, restaurant, onUpdateQuantity, onRemoveItem, onBack, onCheckout, onClearCart, onEdit }) {
    const { money } = useMoney();
    const [confirmClear, setConfirmClear] = useState(false);
    const colors = { categoryColors: restaurant?.category_colors, categories: restaurant?.menu_categories };
    const count = cart.reduce((s, i) => s + (Number(i.quantity) || 1), 0);

    return (
        <div className="h-screen bg-pos-ground text-pos-text flex flex-col overflow-hidden">
            <KioskTopBar onBack={onBack} backLabel="Back to the menu" title="Your order" subtitle={`${orderTypeLabel} · ${count} ${count === 1 ? 'item' : 'items'}`}>
                {cart.length > 0 && (confirmClear
                    ? <div className="flex items-center gap-2"><KioskButton size="md" onClick={() => setConfirmClear(false)}>Keep</KioskButton><KioskButton size="md" className="bg-red-700 hover:bg-red-800 text-white border-0" onClick={() => { onClearCart(); setConfirmClear(false); }}>Remove all</KioskButton></div>
                    : <KioskButton size="md" variant="soft" icon={Trash2} onClick={() => setConfirmClear(true)}>Start over</KioskButton>)}
            </KioskTopBar>

            {cart.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
                    <span className="w-24 h-24 rounded-[28px] bg-pos-surface border border-pos-line flex items-center justify-center mb-6"><ShoppingBag className="h-12 w-12 text-pos-muted" /></span>
                    <p className="text-3xl font-extrabold">Your order is empty</p>
                    <p className="mt-2 text-xl text-pos-muted">Pick something tasty from the menu.</p>
                    <KioskButton variant="primary" size="lg" className="mt-8" onClick={onBack}>Back to the menu</KioskButton>
                </div>
            ) : (
                <ul className="flex-1 min-h-0 overflow-y-auto px-6 space-y-3 max-w-4xl w-full mx-auto">
                    {cart.map(line => {
                        const color = itemColor(line, colors);
                        const choices = kioskChoicesText(line.customizations);
                        const editable = usableOptionGroups(line.customization_options).length > 0;
                        return (
                            <li key={line.cartId} className={`pos-tint-${color} rounded-2xl bg-pos-surface border border-pos-line p-4 flex items-center gap-4`}>
                                <span className="pos-tile-tint w-24 h-24 flex-shrink-0 rounded-xl overflow-hidden flex items-center justify-center">
                                    {line.image_url ? <img src={menuThumb(line.image_url)} alt="" className="w-full h-full object-cover" /> : <POSCategoryIcon image={restaurant?.category_images?.[line.category]} className="w-16 h-16" />}
                                </span>
                                <div className="flex-1 min-w-0">
                                    <p className="text-2xl font-extrabold leading-tight">{line.name}</p>
                                    {choices && <p className="mt-1 text-lg font-medium text-pos-muted line-clamp-2">{choices}</p>}
                                    {editable && <button type="button" onClick={() => onEdit(line)} className={`${POS_FOCUS} mt-1 h-11 -ml-2 px-2 rounded-xl text-lg font-bold text-accent-800`}>Change</button>}
                                </div>
                                <div className="flex items-center gap-1.5 rounded-2xl bg-pos-ground p-1.5" role="group" aria-label={`How many ${line.name}`}>
                                    <button type="button" onClick={() => onUpdateQuantity(line.cartId, line.quantity - 1)} aria-label={line.quantity === 1 ? `Remove ${line.name}` : 'One fewer'} className={`${POS_FOCUS} w-14 h-14 rounded-xl bg-pos-surface flex items-center justify-center`}>{line.quantity === 1 ? <Trash2 className="h-6 w-6" /> : <Minus className="h-6 w-6" />}</button>
                                    <span className="w-10 text-center text-2xl font-extrabold tabular-nums">{line.quantity}</span>
                                    <button type="button" onClick={() => onUpdateQuantity(line.cartId, line.quantity + 1)} aria-label="One more" className={`${POS_FOCUS} w-14 h-14 rounded-xl bg-pos-surface flex items-center justify-center`}><Plus className="h-6 w-6" /></button>
                                </div>
                                <span className="w-32 text-right text-2xl font-extrabold tabular-nums">{money(line.price * line.quantity)}</span>
                                <button type="button" onClick={() => onRemoveItem(line.cartId)} aria-label={`Remove ${line.name}`} className={`${POS_FOCUS} w-14 h-14 flex-shrink-0 rounded-xl hover:bg-pos-ground flex items-center justify-center text-pos-muted`}><X className="h-7 w-7" /></button>
                            </li>
                        );
                    })}
                </ul>
            )}

            {cart.length > 0 && (
                <div className="flex-shrink-0 px-6 py-5 max-w-4xl w-full mx-auto flex items-center gap-6">
                    <div>
                        <p className="text-lg font-bold text-pos-muted">Total</p>
                        <p className="text-5xl font-extrabold tabular-nums leading-none">{money(cartTotal)}</p>
                    </div>
                    <KioskButton variant="primary" size="hero" className="flex-1" onClick={onCheckout}>Go to payment</KioskButton>
                </div>
            )}
        </div>
    );
}
