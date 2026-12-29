import React, { useEffect, useRef, useState } from 'react';
import { PauseCircle, Trash2, Users } from 'lucide-react';
import { useMoney } from '@/lib/MoneyContext';
import { POS_FOCUS } from '@/lib/posDesign';
import POSCartLineV2 from './POSCartLineV2';
import POSCartRowV2 from './POSCartRowV2';
import POSConfirmDialog from './POSConfirmDialog';
import POSNoSaleButton from './POSNoSaleButton';

const PRIMARY = `${POS_FOCUS} w-full h-16 rounded-xl bg-accent-700 hover:bg-accent-800 text-white text-xl font-extrabold tabular-nums flex items-center justify-center gap-2.5 disabled:opacity-40`;

/**
 * The order in the new POS design. Same actions and confirmations as POSCart.
 * locked: item options are open, so the order is for reading until they close.
 * oneLine: a line per item (Quick Sale), with the buttons of one item out at a time and Hold here.
 */
export default function POSCartV2({ t, isDark, optimisticCart, orderType, selectedTable, tables, onRemoveItem, onUpdateQuantity, onClearCart, onSelectTable, onAddToTable, onCharge, isAddingToTable, discount, restaurant, onEditItem, canEdit, colorOf, locked = false, oneLine = false, onHold }) {
    const { money } = useMoney();
    const [ask, setAsk] = useState(null); // { title, message, confirmLabel, run }
    const units = optimisticCart.reduce((sum, i) => sum + i.quantity, 0);
    const subtotal = optimisticCart.reduce((sum, i) => sum + (i.pos_price != null ? i.pos_price : i.price) * i.quantity, 0);
    const total = discount ? Math.max(0, subtotal - discount.amount) : subtotal;
    const empty = optimisticCart.length === 0;
    const dineIn = orderType === 'dine_in';

    // One line per item: the buttons are out for the item just added, or added to,
    // so "make that two" is one tap. It is also brought into view.
    const [out, setOut] = useState({ id: null });
    const before = useRef(optimisticCart);
    const list = useRef(null);
    useEffect(() => {
        const was = new Map(before.current.map(l => [l.id, l.quantity]));
        const grown = optimisticCart.filter(l => !(was.get(l.id) >= l.quantity)).pop();
        before.current = optimisticCart;
        if (oneLine && grown) setOut({ id: grown.id });
    }, [optimisticCart, oneLine]);
    useEffect(() => {
        if (out.id != null) [...(list.current?.children || [])].find(el => el.dataset.line === String(out.id))?.scrollIntoView?.({ block: 'nearest' });
    }, [out]);

    const askRemove = (item) => setAsk({ title: `Remove ${item.name}?`, message: 'It will be taken off this order.', confirmLabel: 'Remove', run: () => onRemoveItem(item.id) });
    const decrease = (item) => (item.quantity === 1 ? askRemove(item) : onUpdateQuantity(item.id, item.quantity - 1));

    return (
        <section aria-label="Order" className="h-full min-h-0 flex flex-col overflow-hidden rounded-2xl border border-pos-line bg-pos-surface text-pos-text">
            <div className="flex-shrink-0 px-4 pt-4 pb-2 flex items-baseline justify-between gap-3">
                <h2 className="text-xl font-extrabold">Order{dineIn && selectedTable ? `, ${selectedTable.table_number}` : ''}</h2>
                <span className="text-sm font-semibold text-pos-muted">{units} {units === 1 ? 'item' : 'items'}</span>
            </div>
            <div className={`flex-1 min-h-0 flex flex-col ${locked ? 'pointer-events-none' : ''}`} inert={locked ? '' : undefined}>
                <ul ref={list} className={`flex-1 min-h-0 overflow-y-auto overflow-x-hidden pos-scroll ${oneLine ? 'px-2.5' : 'px-4'}`}>
                    {empty && <li className="py-16 text-center text-base font-semibold text-pos-muted">Tap an item to start the order</li>}
                    {optimisticCart.map(item => {
                        const line = {
                            item, color: colorOf(item), onEdit: canEdit(item) ? () => onEditItem(item) : null,
                            onDecrease: () => decrease(item), onIncrease: () => onUpdateQuantity(item.id, item.quantity + 1), onRemove: () => askRemove(item),
                        };
                        return oneLine
                            ? <POSCartRowV2 key={item.id} {...line} open={out.id === item.id} onToggle={() => setOut({ id: out.id === item.id ? null : item.id })} />
                            : <POSCartLineV2 key={item.id} {...line} />;
                    })}
                </ul>
                <div className={`flex-shrink-0 ${oneLine ? 'p-3 xl:p-4' : 'p-4'} border-t border-pos-line bg-pos-raised flex flex-col gap-3 ${locked ? 'opacity-50' : ''}`}>
                    <div className="flex items-end justify-between gap-3">
                        <span className="text-base font-bold text-pos-muted">Total</span>
                        <span className="text-right">
                            {discount && <span className="block text-sm font-semibold text-pos-muted line-through tabular-nums">{money(subtotal)}</span>}
                            <span className={`${oneLine ? 'text-3xl xl:text-4xl whitespace-nowrap' : 'text-4xl'} font-extrabold tabular-nums leading-none`}>{money(total)}</span>
                        </span>
                    </div>
                    {!dineIn && <button type="button" onClick={onCharge} disabled={empty || locked} className={PRIMARY}>Charge {money(total)}</button>}
                    {dineIn && !selectedTable && <button type="button" onClick={onSelectTable} disabled={tables.length === 0} className={PRIMARY}><Users className="h-6 w-6" />Select table ({tables.length})</button>}
                    {dineIn && selectedTable && (
                        <>
                            <button type="button" onClick={onAddToTable} disabled={empty || isAddingToTable} className={PRIMARY}>{isAddingToTable ? 'Sending' : `Send to ${selectedTable.table_number}`}</button>
                            <button type="button" onClick={() => onSelectTable(null)} className={`${POS_FOCUS} h-11 rounded-xl bg-pos-ground hover:bg-pos-line text-sm font-bold`}>Change table</button>
                        </>
                    )}
                    <div className={`grid gap-2 ${oneLine ? 'grid-cols-3' : 'grid-cols-2'}`}>
                        {oneLine && <button type="button" disabled={empty} onClick={onHold} className={`${POS_FOCUS} h-11 rounded-xl border border-pos-line bg-pos-surface hover:bg-pos-ground text-sm font-bold flex items-center justify-center gap-1.5 disabled:opacity-40`}><PauseCircle className="h-4 w-4" />Hold</button>}
                        <button type="button" disabled={empty} onClick={() => setAsk({ title: 'Clear the whole order?', message: 'This cannot be undone.', confirmLabel: 'Clear order', run: onClearCart })}
                            className={`${POS_FOCUS} h-11 rounded-xl pos-tone-danger text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-40`}><Trash2 className="h-4 w-4" />Clear</button>
                        <POSNoSaleButton restaurant={restaurant} isDark={isDark} t={t} />
                    </div>
                </div>
            </div>
            {ask && <POSConfirmDialog title={ask.title} message={ask.message} confirmLabel={ask.confirmLabel} onConfirm={() => { ask.run(); setAsk(null); }} onCancel={() => setAsk(null)} />}
        </section>
    );
}
