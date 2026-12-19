import React from 'react';
import { Minus, Plus, Trash2, ShoppingBag } from 'lucide-react';
import { useMoney } from '@/lib/MoneyContext';
import { POS_FOCUS } from '@/lib/posDesign';
import { choicesText } from '@/lib/orderDesign';

/** The key the ordering page matches a basket line by (as CartDrawer does). */
export function lineKey(line) {
    return (line.customizations || line.itemQuantities)
        ? JSON.stringify({ customizations: line.customizations || {}, itemQuantities: line.itemQuantities || {} })
        : null;
}

export function lineChoices(line) {
    if (line.is_category_deal && line.selected_items) return line.selected_items.map(s => s.name).join(', ');
    return choicesText(line.customizations, line.itemQuantities);
}

const accent = { background: 'var(--order-accent, #C2410C)', color: 'var(--order-on-accent, #fff)' };

/** Plus and minus for one basket line; at one, minus becomes remove. */
export function LineStepper({ line, onChange, size = 'm' }) {
    const h = size === 's' ? 'h-9 w-10' : 'h-11 w-11';
    return (
        <div role="group" aria-label={`How many ${line.name}`} className="inline-flex items-center gap-0.5 p-[3px] rounded-[13px] bg-pos-ground">
            <button type="button" onClick={() => onChange(line.quantity - 1)} aria-label={line.quantity === 1 ? `Remove ${line.name}` : `One fewer ${line.name}`}
                className={`${POS_FOCUS} ${h} rounded-[10px] bg-pos-surface text-pos-text flex items-center justify-center`}>
                {line.quantity === 1 ? <Trash2 className="h-4 w-4" aria-hidden="true" /> : <Minus className="h-4 w-4" aria-hidden="true" />}
            </button>
            <span className="w-7 text-center text-base font-extrabold tabular-nums" aria-live="polite">{line.quantity}</span>
            <button type="button" onClick={() => onChange(line.quantity + 1)} aria-label={`One more ${line.name}`}
                className={`${POS_FOCUS} ${h} rounded-[10px] bg-pos-surface text-pos-text flex items-center justify-center`}>
                <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
        </div>
    );
}

/** Phone: the basket is always one tap away at the bottom. */
export function OrderBasketBar({ count, total, disabled, onOpen, className = '' }) {
    const { money } = useMoney();
    return (
        <div className={`order-basket-bar fixed left-0 right-0 bottom-0 z-40 px-3 pt-2 pb-[calc(env(safe-area-inset-bottom)+5rem)] md:pb-4 pointer-events-none ${className}`}>
            <div className="max-w-xl mx-auto pointer-events-auto">
                <button type="button" onClick={onOpen} disabled={disabled} style={disabled ? undefined : accent}
                    className={`${POS_FOCUS} w-full h-16 rounded-[20px] flex items-center gap-3 px-4 shadow-[0_8px_24px_rgba(0,0,0,0.22)] disabled:bg-pos-kbd disabled:text-pos-muted disabled:cursor-not-allowed`}>
                    <span className="min-w-[36px] h-9 px-2 rounded-[11px] bg-white/20 flex items-center justify-center text-base font-extrabold tabular-nums">{count}</span>
                    <span className="text-lg font-extrabold">{disabled ? 'Not taking orders right now' : 'View basket'}</span>
                    <span className="ml-auto text-xl font-extrabold tabular-nums">{money(total)}</span>
                </button>
            </div>
        </div>
    );
}

/** Desktop: the basket stays beside the menu. Checkout opens the full basket. */
export function OrderBasketPanel({ cart, colorOf, subtotal, minimumOrder, orderType, deliveryFee, disabled, onQuantity, onCheckout }) {
    const { money } = useMoney();
    const count = cart.reduce((n, l) => n + l.quantity, 0);
    const short = minimumOrder > 0 && orderType === 'delivery' ? Math.max(0, minimumOrder - subtotal) : 0;
    return (
        <aside aria-label="Your basket" className="sticky top-[88px] rounded-3xl bg-pos-surface border border-pos-line p-[18px] flex flex-col gap-3.5 max-h-[calc(100vh-110px)]">
            <div className="flex items-baseline justify-between">
                <h2 className="text-xl font-extrabold text-pos-text">Your basket</h2>
                {count > 0 && <span className="text-sm font-semibold text-pos-muted">{count} {count === 1 ? 'item' : 'items'}</span>}
            </div>
            {cart.length === 0 ? (
                <div className="py-8 flex flex-col items-center text-center gap-2">
                    <ShoppingBag className="h-9 w-9 text-pos-muted" aria-hidden="true" />
                    <p className="text-base font-bold text-pos-text">Your basket is empty</p>
                    <p className="text-sm text-pos-muted">Tap a tile to add it.</p>
                </div>
            ) : (
                <>
                    <ul className="flex flex-col gap-3 overflow-y-auto min-h-0 -mr-2 pr-2">
                        {cart.map((line, i) => {
                            const choices = lineChoices(line);
                            return (
                                <li key={`${line.menu_item_id}-${i}`} className="flex gap-2.5">
                                    <span aria-hidden="true" className={`pos-tint-${colorOf(line)} pos-tile-dot w-2.5 h-2.5 rounded-full mt-[7px] flex-shrink-0`} />
                                    <div className="flex-1 min-w-0">
                                        <div className="flex justify-between gap-2 text-[15px] font-bold text-pos-text">
                                            <span className="min-w-0">{line.name}</span>
                                            <span className="tabular-nums">{money(line.price * line.quantity)}</span>
                                        </div>
                                        {choices && <p className="mt-0.5 text-[13px] leading-snug text-pos-muted">{choices}</p>}
                                        <div className="mt-1.5"><LineStepper size="s" line={line} onChange={(q) => onQuantity(line, q)} /></div>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                    <div className="border-t border-pos-line pt-3 flex flex-col gap-1.5 text-[15px]">
                        <div className="flex justify-between text-pos-muted font-semibold"><span>Subtotal</span><span className="text-pos-text tabular-nums">{money(subtotal)}</span></div>
                        {orderType === 'delivery' && deliveryFee != null && (
                            <div className="flex justify-between text-pos-muted font-semibold"><span>Delivery</span><span className="text-pos-text tabular-nums">{deliveryFee > 0 ? money(deliveryFee) : 'Free'}</span></div>
                        )}
                    </div>
                    {short > 0 && (
                        <p className="pos-tint-amber pos-tile-tint pos-tile-ink rounded-[14px] px-3 py-2.5 text-sm font-bold">
                            Add {money(short)} more for delivery ({money(minimumOrder)} minimum)
                        </p>
                    )}
                    <button type="button" onClick={onCheckout} disabled={disabled} style={disabled ? undefined : accent}
                        className={`${POS_FOCUS} h-14 rounded-2xl text-[17px] font-extrabold disabled:bg-pos-kbd disabled:text-pos-muted disabled:cursor-not-allowed`}>
                        {disabled ? 'Not taking orders right now' : 'Go to checkout'}
                    </button>
                </>
            )}
        </aside>
    );
}
