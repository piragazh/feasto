import React, { useState } from 'react';
import { Trash2, Plus, Minus, ShoppingCart, X, Users, AlertTriangle, Pencil } from 'lucide-react';
import { POS_RADIUS, POS_TEXT, POS_TOUCH, POS_FOCUS, POS_TRANSITION } from '@/lib/posDesign';
import POSNoSaleButton from './POSNoSaleButton';
import { useMoney } from '@/lib/MoneyContext';

// Inline mini confirm dialog
function ConfirmPopup({ message, onConfirm, onCancel, isDark }) {
    return (
        <div className={`fixed inset-0 z-[200] flex items-center justify-center ${isDark ? 'bg-black/50' : 'bg-black/30'}`}>
            <div className={`${isDark ? 'bg-[#1a1d27] border-white/[0.1] text-white' : 'bg-white border-gray-200 text-gray-900'} border rounded-2xl p-5 w-72 shadow-2xl`}>
                <div className="flex items-center gap-2 mb-3">
                    <AlertTriangle className="h-5 w-5 text-accent-400 flex-shrink-0" />
                    <p className="text-sm font-semibold">{message}</p>
                </div>
                <div className="flex gap-2">
                    <button onClick={onCancel} className={`flex-1 h-12 rounded-xl text-sm font-semibold border transition-colors ${isDark ? 'border-white/[0.1] text-gray-400 hover:bg-white/5' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
                        Cancel
                    </button>
                    <button onClick={onConfirm} className="flex-1 h-12 rounded-xl text-sm font-semibold bg-red-500 hover:bg-red-600 active:bg-red-700 text-white transition-colors">
                        Confirm
                    </button>
                </div>
            </div>
        </div>
    );
}

export default function POSCart({
    t, isDark, optimisticCart, cartTotal, orderType,
    selectedTable, tables,
    onRemoveItem, onUpdateQuantity, onClearCart,
    onSelectTable, onAddToTable, onCharge,
    isAddingToTable,
    discount,
    restaurant,
    onEditItem,
}) {
    const { money } = useMoney();
    const [confirmAction, setConfirmAction] = useState(null); // { message, onConfirm }

    const ask = (message, onConfirm) => setConfirmAction({ message, onConfirm });
    const dismiss = () => setConfirmAction(null);

    const handleRemove = (id, name) => ask(`Remove "${name}" from order?`, () => { onRemoveItem(id); dismiss(); });
    const handleClear = () => ask(`Clear entire order? This cannot be undone.`, () => { onClearCart(); dismiss(); });
    const handleDecrement = (item) => {
        if (item.quantity === 1) {
            ask(`Remove "${item.name}" from order?`, () => { onUpdateQuantity(item.id, 0); dismiss(); });
        } else {
            onUpdateQuantity(item.id, item.quantity - 1);
        }
    };

    const totalUnits = optimisticCart.reduce((s, i) => s + i.quantity, 0);
    const cartSubtotal = optimisticCart.reduce((s, i) => s + (i.pos_price != null ? i.pos_price : i.price) * i.quantity, 0);
    const discountedTotal = discount ? Math.max(0, cartSubtotal - discount.amount) : cartSubtotal;
    return (
        <div className={`col-span-1 md:col-span-3 ${t.panel} border rounded-2xl overflow-hidden flex flex-col relative h-full`}>
        {confirmAction && <ConfirmPopup message={confirmAction.message} onConfirm={confirmAction.onConfirm} onCancel={dismiss} isDark={isDark} />}
            <div className={`px-4 py-3 border-b ${t.panelHead} flex-shrink-0 flex items-center justify-between`}>
                <div className="flex items-center gap-2">
                    <h2 className={`${t.text} font-bold text-base`}>Order</h2>
                    {totalUnits > 0 && (
                        <span className="text-xs bg-accent-500 text-white rounded-full min-w-[22px] h-[22px] px-1.5 flex items-center justify-center font-bold flex-shrink-0 tabular-nums">
                            {totalUnits}
                        </span>
                    )}
                </div>
                {orderType === 'dine_in' && selectedTable && (
                    <span className="text-xs bg-accent-500/20 text-accent-500 border border-accent-500/30 px-2 py-0.5 rounded-xl font-medium">
                        {selectedTable.table_number}
                    </span>
                )}
            </div>

            <div className="h-0 flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5 scrollbar-hide">
                {optimisticCart.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-full py-12 text-center">
                        <ShoppingCart className={`h-10 w-10 ${t.emptyIcon} mb-3`} />
                        <p className={`${t.emptyText} text-sm font-medium`}>Cart is empty</p>
                        <p className={`${t.emptySub} text-xs mt-1`}>Tap items to add them</p>
                    </div>
                ) : (
                    optimisticCart.map(item => (
                        <div key={item.id} data-line={item.id} className={`${t.cartItem} rounded-xl border p-2.5`}>
                            <div className="flex justify-between items-start mb-2">
                                <button
                                    type="button"
                                    onClick={() => onEditItem?.(item)}
                                    title="Tap to change options"
                                    className="flex-1 pr-2 min-w-0 text-left group"
                                >
                                    <p className={`${t.text} font-semibold text-sm leading-snug flex items-center gap-1.5`}>
                                        {item.name}
                                        {onEditItem && <Pencil className={`h-3 w-3 flex-shrink-0 opacity-40 group-hover:opacity-100 transition-opacity`} />}
                                    </p>
                                    {item.customizations && Object.keys(item.customizations).length > 0 && (
                                        <div className={`${t.textSub} text-[11px] mt-1 space-y-0.5`}>
                                            {Object.entries(item.customizations)
                                                // Skip blank selections - an option group left unset was
                                                // rendering as a stray ": value" line with no label.
                                                .filter(([key, value]) => {
                                                    if (value === null || value === undefined || value === '') return false;
                                                    if (Array.isArray(value) && value.length === 0) return false;
                                                    return true;
                                                })
                                                .map(([key, value]) => (
                                                    <p key={key}>{key ? `${key}: ` : ''}{Array.isArray(value) ? value.join(', ') : value}</p>
                                                ))}
                                        </div>
                                    )}
                                    {item.specialInstructions && (
                                        <p className={`${t.textSub} text-[11px] italic mt-0.5`}>"{item.specialInstructions}"</p>
                                    )}
                                    <p className={`text-accent-500 mt-1 ${POS_TEXT.moneySmall}`}>{money(((item.pos_price != null ? item.pos_price : item.price) * item.quantity))}</p>
                                </button>
                                <button
                                    onClick={() => handleRemove(item.id, item.name)}
                                    aria-label={`Remove ${item.name}`}
                                    className="w-11 h-11 rounded-xl bg-red-500/10 hover:bg-red-500/20 active:bg-red-500/30 text-red-400 flex items-center justify-center transition-colors flex-shrink-0"
                                >
                                    <X className="h-5 w-5" />
                                </button>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={() => handleDecrement(item)}
                                    aria-label={`Decrease quantity of ${item.name}`}
                                    className={`h-11 w-11 ${POS_RADIUS.control} flex items-center justify-center ${POS_TRANSITION} ${POS_FOCUS} active:scale-95 ${t.qtyMinus}`}
                                >
                                    <Minus className="h-5 w-5" />
                                </button>
                                <span className={`${t.text} font-bold text-lg flex-1 text-center tabular-nums`}>{item.quantity}</span>
                                <button
                                    onClick={() => onUpdateQuantity(item.id, item.quantity + 1)}
                                    aria-label={`Increase quantity of ${item.name}`}
                                    className={`h-11 w-11 ${POS_RADIUS.control} flex items-center justify-center ${POS_TRANSITION} ${POS_FOCUS} active:scale-95 ${t.qtyPlus}`}
                                >
                                    <Plus className="h-5 w-5" />
                                </button>
                            </div>
                        </div>
                    ))
                )}
            </div>

            <div className={`border-t ${t.panelHead} p-3 space-y-2`}>
                <div className="flex items-center justify-between px-1">
                    <span className={`${t.textMuted} text-xs font-semibold uppercase tracking-wide`}>Total</span>
                    <div className="text-right">
                        {discount && (
                            <p className={`${t.textMuted} text-xs line-through`}>{money(cartSubtotal)}</p>
                        )}
                        <span className={`${t.text} ${POS_TEXT.moneyLarge}`}>{money(discountedTotal)}</span>
                    </div>
                </div>

                {orderType === 'dine_in' ? (
                    <>
                        {!selectedTable ? (
                            <button
                                onClick={onSelectTable}
                                disabled={tables.length === 0}
                                className={`w-full bg-accent-500 hover:bg-accent-600 active:bg-accent-700 disabled:opacity-40 disabled:cursor-not-allowed disabled:shadow-none text-white font-bold ${POS_TOUCH.controlLarge} ${POS_RADIUS.control} text-sm ${POS_TRANSITION} ${POS_FOCUS} shadow-lg shadow-accent-500/25 flex items-center justify-center gap-2`}
                            >
                                <Users className="h-4 w-4" />
                                Select Table ({tables.length})
                            </button>
                        ) : (
                            <>
                                <div className="bg-accent-500/10 border border-accent-500/30 rounded-xl p-2.5 text-center">
                                    <p className={`text-accent-400 ${POS_TEXT.micro} uppercase tracking-wide`}>Selected</p>
                                    <p className={`${t.text} font-bold text-base`}>{selectedTable.table_number}</p>
                                </div>
                                <button
                                    onClick={onAddToTable}
                                    disabled={optimisticCart.length === 0 || isAddingToTable}
                                    className={`w-full bg-accent-500 hover:bg-accent-600 active:bg-accent-700 disabled:opacity-40 disabled:shadow-none text-white font-bold ${POS_TOUCH.controlLarge} ${POS_RADIUS.control} text-sm ${POS_TRANSITION} ${POS_FOCUS} shadow-lg shadow-accent-500/25 flex items-center justify-center gap-2`}
                                >
                                    <ShoppingCart className="h-4 w-4" />
                                    {isAddingToTable ? 'Adding...' : 'Send to Table'}
                                </button>
                                <button
                                    onClick={() => onSelectTable(null)}
                                    className={`w-full ${isDark ? 'bg-white/5 hover:bg-white/10 text-gray-300' : 'bg-gray-100 hover:bg-gray-200 text-gray-600'} font-semibold h-11 rounded-xl text-xs transition-colors`}
                                >
                                    Change Table
                                </button>
                            </>
                        )}
                        <div className="grid grid-cols-2 gap-2">
                            <button
                                onClick={handleClear}
                                disabled={optimisticCart.length === 0}
                                className={`bg-red-500/10 hover:bg-red-500/20 active:bg-red-500/30 disabled:opacity-40 text-red-400 font-semibold ${POS_TOUCH.control} ${POS_RADIUS.control} text-xs ${POS_TRANSITION} ${POS_FOCUS} flex items-center justify-center gap-1.5`}
                            >
                                <Trash2 className="h-3.5 w-3.5" />
                                Clear
                            </button>
                            <POSNoSaleButton restaurant={restaurant} isDark={isDark} t={t} />
                        </div>
                    </>
                ) : (
                    <>
                        {/* The most-tapped control in the POS. It was previously the
                            same height and text size as the secondary buttons below
                            it, so nothing signalled which one completes the sale. */}
                        <button
                            onClick={onCharge}
                            disabled={optimisticCart.length === 0}
                            className={`w-full bg-accent-500 hover:bg-accent-600 active:bg-accent-700 disabled:opacity-40 disabled:shadow-none text-white ${POS_RADIUS.control} ${POS_TOUCH.primary} ${POS_TRANSITION} ${POS_FOCUS} shadow-lg shadow-accent-500/25 flex items-center justify-center gap-2.5 active:scale-[0.99]`}
                        >
                            <ShoppingCart className="h-5 w-5" />
                            <span>Charge</span>
                            <span className="tabular-nums">{money(discountedTotal)}</span>
                        </button>
                        {/* Secondary actions share one row: stacked full-width they
                            ate ~40px of height that the cart list needs more. */}
                        <div className="grid grid-cols-2 gap-2">
                            <button
                                onClick={handleClear}
                                disabled={optimisticCart.length === 0}
                                className={`bg-red-500/10 hover:bg-red-500/20 active:bg-red-500/30 disabled:opacity-40 text-red-400 font-semibold ${POS_TOUCH.control} ${POS_RADIUS.control} text-xs ${POS_TRANSITION} ${POS_FOCUS} flex items-center justify-center gap-1.5`}
                            >
                                <Trash2 className="h-3.5 w-3.5" />
                                Clear
                            </button>
                            <POSNoSaleButton restaurant={restaurant} isDark={isDark} t={t} />
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}