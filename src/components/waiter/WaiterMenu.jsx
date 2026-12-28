import React, { useEffect, useRef, useState } from 'react';
import { LayoutGrid, Minus, Plus, Search, UtensilsCrossed, X } from 'lucide-react';
import { PosEmpty } from '@/components/pos/POSUIKit';
import { useMoney } from '@/lib/MoneyContext';
import { menuThumb } from '@/lib/menuImages';
import { categoryColor, itemColor } from '@/lib/posTileColors';
import { usableOptionGroups } from '@/lib/option-groups';
import { fromPrice } from '@/lib/waiter-logic';
import { MainButton, SquareButton, TAP, WaiterScreen, WaiterSheet, cx } from './WaiterKit';

function Photo({ item, colors }) {
    const [broken, setBroken] = useState(false);
    const box = `pos-tint-${itemColor(item, colors)} pos-tile-tint pos-tile-ink h-16 w-16 flex-shrink-0 rounded-xl`;
    if (item.image_url && !broken) return <img src={menuThumb(item.image_url)} alt="" loading="lazy" onError={() => setBroken(true)} className={cx(box, 'object-cover', item.soldOut && 'grayscale opacity-60')} />;
    return <span aria-hidden="true" className={cx(box, 'flex items-center justify-center text-2xl font-extrabold')}>{String(item.name || '?').trim().charAt(0).toUpperCase()}</span>;
}

/**
 * One dish. Its name opens it (size, notes, allergies); the big button on the
 * right adds it, or asks what must be chosen first.
 */
function MenuRow({ item, count, colors, onOpen, onAdd, onLess }) {
    const { money } = useMoney();
    const { price, varies } = fromPrice(item);
    const choose = usableOptionGroups(item.customization_options).length > 0;
    return (
        <div data-item={item.name} className={cx('rounded-2xl border-2 p-3 flex items-center gap-3', item.soldOut ? 'bg-pos-kbd border-transparent' : 'bg-pos-surface', count ? 'border-accent-500' : 'border-pos-line')}>
            <button type="button" disabled={item.soldOut} onClick={onOpen} className={cx(TAP, 'flex-1 min-w-0 min-h-[64px] flex items-center gap-3 text-left rounded-xl')}>
                <Photo item={item} colors={colors} />
                <span className="min-w-0">
                    <span className="block text-lg font-extrabold leading-tight">{item.name}</span>
                    {item.soldOut
                        ? <span className="block text-base font-extrabold pos-tone-text-danger">Sold out today</span>
                        : <span className="block text-base font-semibold text-pos-muted">{varies ? 'from ' : ''}{money(price)}{item._price_label ? ` · ${item._price_label}` : ''}</span>}
                </span>
            </button>
            {!item.soldOut && (choose ? (
                <span className="flex items-center gap-2 flex-shrink-0">
                    {count > 0 && <span className="min-w-[32px] h-8 px-2 rounded-full bg-accent-500 text-white text-base font-extrabold flex items-center justify-center" aria-label={`${count} in the order`}>{count}</span>}
                    <button type="button" onClick={onOpen} aria-label={`Choose ${item.name}`} className={cx(TAP, 'h-12 px-4 rounded-xl border-2 border-accent-500 text-accent-500 text-base font-extrabold')}>Choose</button>
                </span>
            ) : (
                <span className="flex items-center flex-shrink-0">
                    {count > 0 && <>
                        <button type="button" onClick={onLess} aria-label={`One less ${item.name}`} className={cx(TAP, 'h-12 w-12 rounded-xl bg-pos-ground flex items-center justify-center')}><Minus className="h-6 w-6" aria-hidden="true" /></button>
                        <span className="w-9 text-center text-xl font-extrabold" aria-label={`${count} in the order`}>{count}</span>
                    </>}
                    <button type="button" onClick={onAdd} aria-label={`Add ${item.name}`} className={cx(TAP, 'h-12 w-12 rounded-xl bg-accent-500 text-white flex items-center justify-center')}><Plus className="h-6 w-6" aria-hidden="true" /></button>
                </span>
            ))}
        </div>
    );
}

export default function WaiterMenu({ view, sub, restaurant, categories, basket, place, setPlace, sheet, onSheet, onCloseSheet, onBack, onOpen, onAdd, onLess, onReview, loading, failed, onRetry }) {
    const { money } = useMoney();
    const box = useRef(null);
    const top = useRef(null);
    const [searching, setSearching] = useState(!!place.query);
    const names = categories.map((c) => c.name);
    const colors = { categoryColors: restaurant?.category_colors, categories: names };
    const current = names.includes(place.category) ? place.category : names[0];
    const query = place.query.trim().toLowerCase();
    const items = query
        ? categories.flatMap((c) => c.items).filter((i) => i.name.toLowerCase().includes(query) || String(i.menu_item_no || '').toLowerCase() === query)
        : categories.find((c) => c.name === current)?.items || [];
    const countOf = (id) => basket.lines.filter((l) => l.item_id === id).reduce((n, l) => n + l.quantity, 0);

    // The chosen category is always in sight, and its food starts at the top.
    useEffect(() => {
        const chips = box.current;
        const chip = chips?.querySelector('[aria-pressed="true"]');
        if (chip) chips.scrollLeft = Math.max(0, chip.offsetLeft - 76);
        top.current?.scrollIntoView?.({ block: 'end' });
    }, [current]);
    const choose = (name) => { setSearching(false); setPlace({ category: name, query: '' }); };

    return (
        <WaiterScreen title={view.title} sub={sub} onBack={onBack}
            right={<SquareButton label={searching ? 'Close search' : 'Search the menu'} icon={searching ? X : Search} onClick={() => { setSearching(!searching); setPlace({ ...place, query: '' }); }} />}
            footer={basket.count > 0 && (
                <MainButton onClick={onReview} className="justify-start px-4">
                    <span className="h-10 min-w-[40px] px-2 rounded-full bg-white flex items-center justify-center" data-keep-white="" style={{ color: '#1b1a18' }}>{basket.count}</span>
                    <span className="flex-1 text-left">See the order</span>
                    <span>{money(basket.total)}</span>
                </MainButton>
            )}>
            <div className="sticky top-0 z-10 -mx-4 px-4 pb-3 bg-pos-ground">
                {searching ? (
                    <input type="search" autoFocus value={place.query} onChange={(e) => setPlace({ ...place, query: e.target.value })} placeholder="Type a dish" aria-label="Search the menu"
                        className="w-full h-14 rounded-2xl border-2 border-pos-line bg-pos-surface px-4 text-lg font-semibold text-pos-text placeholder:text-pos-muted focus:outline-none focus:border-accent-500" />
                ) : (
                    <div ref={box} className="relative flex gap-2 overflow-x-auto -mx-4 px-4 py-1" role="group" aria-label="Kinds of food">
                        {names.length > 4 && <SquareButton label="All kinds of food" icon={LayoutGrid} onClick={onSheet} className="rounded-xl" />}
                        {names.map((name) => (
                            <button key={name} type="button" aria-pressed={name === current} onClick={() => choose(name)}
                                className={cx(TAP, 'h-12 px-4 flex-shrink-0 rounded-xl text-base font-extrabold whitespace-nowrap', name === current ? 'bg-accent-500 text-white' : `pos-tint-${categoryColor(name, colors)} pos-tile-tint pos-tile-ink`)}>{name}</button>
                        ))}
                    </div>
                )}
            </div>
            <div ref={top} />
            {items.length > 0 ? (
                <div className="grid gap-3 md:grid-cols-2">
                    {items.map((item) => <MenuRow key={item.id} item={item} count={countOf(item.id)} colors={colors} onOpen={() => onOpen(item)} onAdd={() => onAdd(item)} onLess={() => onLess(item)} />)}
                </div>
            ) : loading ? (
                <div className="grid gap-3 md:grid-cols-2" aria-label="Loading the menu">{[1, 2, 3, 4].map((i) => <div key={i} className="h-24 rounded-2xl bg-pos-surface border-2 border-pos-line animate-pulse" />)}</div>
            ) : failed ? (
                <PosEmpty icon={UtensilsCrossed} title="The menu did not load" hint="Check the phone has internet, then try again."
                    action={<button type="button" onClick={onRetry} className={cx(TAP, 'h-12 px-5 rounded-xl bg-accent-500 text-white text-base font-extrabold')}>Try again</button>} />
            ) : (
                <PosEmpty icon={UtensilsCrossed} title={query ? `Nothing called “${place.query.trim()}”` : 'Nothing on sale right now'} hint={query ? 'Try fewer letters.' : 'Ask the till: the menu may be switched off at this time.'} />
            )}
            <WaiterSheet open={sheet} title="What would they like?" onClose={onCloseSheet}>
                <div className="grid grid-cols-2 gap-3">
                    {categories.map((c) => (
                        <button key={c.name} type="button" onClick={() => { choose(c.name); onCloseSheet(); }}
                            className={cx(TAP, `pos-tint-${categoryColor(c.name, colors)} pos-tile-tint min-h-[84px] rounded-2xl p-3 text-left flex flex-col justify-between`)}>
                            <span className="text-lg font-extrabold leading-tight pos-tile-ink">{c.name}</span>
                            <span className="text-sm font-semibold">{c.items.length} {c.items.length === 1 ? 'item' : 'items'}</span>
                        </button>
                    ))}
                </div>
            </WaiterSheet>
        </WaiterScreen>
    );
}
