import React, { useEffect, useState } from 'react';
import { Check, ChevronRight, Coffee, MapPin, MapPinOff, Navigation, PackageCheck, Phone, Undo2 } from 'lucide-react';
import { PosBadge, PosCard, PosEmpty } from '@/components/pos/POSUIKit';
import { MainButton, TAP, WaiterScreen, cx } from '@/components/waiter/WaiterKit';
import { agoText, directionsUrl, distanceText, kmBetween, orderNumber, shopPoint, telUrl } from '@/lib/driver-logic';
import { FoodBadge, Heading, MoneyLine, OrderTitle, MessageBar, UnsentBar, itemsText } from './DriverParts';

const away = (order, shop) => distanceText(kmBetween(shopPoint(shop), order.delivery_coordinates), shop?.country);

/** An order waiting at the shop: enough to decide, not the customer's name or number. */
function WaitingCard({ order, shop, manyShops, busy, onTake }) {
    const far = away(order, shop);
    return (
        <PosCard as="article" className="space-y-3">
            <div className="flex items-start justify-between gap-3">
                <OrderTitle order={order} shopName={manyShops && shop?.name} />
                {far && <span className="text-base font-bold text-pos-muted whitespace-nowrap">{far}</span>}
            </div>
            <p className="text-xl font-extrabold leading-snug">{order.delivery_address || 'No address on this order'}</p>
            <div className="flex flex-wrap gap-2"><FoodBadge order={order} /><MoneyLine order={order} /></div>
            <p className="text-base font-semibold text-pos-muted">{itemsText(order)}, ordered {agoText(order.created_date)}</p>
            <MainButton size="xl" disabled={!!busy} onClick={() => onTake(order)} aria-label={`Take ${orderNumber(order)}`}>{busy === order.id ? 'Taking it…' : 'Take this order'}</MainButton>
        </PosCard>
    );
}

/** An order the driver has, still at the shop. A tick says it is going in the bag now. */
function CollectCard({ order, shop, manyShops, ticked, onTick, busy, onGiveBack }) {
    return (
        <PosCard as="article" padded={false} className={cx('overflow-hidden', ticked && 'ring-2 ring-accent-500')}>
            <button type="button" role="checkbox" aria-checked={ticked} aria-label={`I have ${orderNumber(order)}`} onClick={onTick} className={cx(TAP, 'w-full p-4 flex items-start gap-4 text-left')}>
                <span aria-hidden="true" className={cx('mt-0.5 h-8 w-8 flex-shrink-0 rounded-xl border-2 flex items-center justify-center', ticked ? 'bg-accent-500 border-transparent text-white' : 'border-pos-line')}>{ticked && <Check className="h-6 w-6" strokeWidth={3} />}</span>
                <span className="min-w-0 flex-1 space-y-2">
                    <OrderTitle order={order} shopName={manyShops && shop?.name} />
                    <span className="block text-lg font-bold leading-snug">{order.delivery_address}</span>
                    <span className="flex flex-wrap gap-2"><FoodBadge order={order} /><MoneyLine order={order} /></span>
                </span>
            </button>
            <div className="border-t border-pos-line px-4 py-3">
                <ul className="text-base font-semibold leading-relaxed">{(order.items || []).map((i, n) => <li key={n}><span className="font-extrabold tabular-nums">{i.quantity || 1} ×</span> {i.name}</li>)}</ul>
                <button type="button" disabled={!!busy} onClick={onGiveBack} className={cx(TAP, 'mt-2 -ml-2 h-12 px-2 rounded-xl flex items-center gap-2 text-base font-bold text-pos-muted disabled:opacity-40')}><Undo2 className="h-5 w-5" aria-hidden="true" />I can’t take this one</button>
            </div>
        </PosCard>
    );
}

function StopCard({ order, n, total, shop, manyShops, onOpen }) {
    return (
        <button type="button" onClick={() => onOpen(order)} className={cx(TAP, 'w-full rounded-2xl bg-pos-surface border-2 p-4 flex items-center gap-4 text-left shadow-sm', n === 1 ? 'border-accent-500' : 'border-pos-line')}>
            {total > 1 && <span aria-hidden="true" className={cx('h-11 w-11 flex-shrink-0 rounded-full flex items-center justify-center text-xl font-extrabold', n === 1 ? 'bg-accent-500 text-white' : 'bg-pos-ground')}>{n}</span>}
            <span className="min-w-0 flex-1 space-y-2">
                <span className="block text-xl font-extrabold leading-snug">{order.delivery_address || 'No address on this order'}</span>
                <span className="flex flex-wrap items-center gap-2"><MoneyLine order={order} /><span className="text-base font-bold text-pos-muted">{[order.guest_name, orderNumber(order), manyShops && shop?.name].filter(Boolean).join(', ')}</span></span>
            </span>
            <ChevronRight className="h-7 w-7 flex-shrink-0 text-pos-muted" aria-hidden="true" />
        </button>
    );
}

export default function DriverOrders({ work, shops, location, account, tabs, onOpenStop, onChat }) {
    const { atWork, collecting, stops, waiting, busy, shopOf } = work;
    const manyShops = shops.length > 1;
    // Everything taken is ticked until the driver says otherwise: the shop hands over the lot.
    const [leaving, setLeaving] = useState(() => new Set());
    useEffect(() => { setLeaving((s) => (s.size ? new Set([...s].filter((id) => collecting.some((o) => o.id === id))) : s)); }, [collecting]);
    const bag = collecting.filter((o) => !leaving.has(o.id));
    const flip = (id) => setLeaving((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; });
    const allStops = stops.length > 1 && directionsUrl(stops);
    const shop = shopOf(collecting[0] || waiting[0]);
    const toShop = collecting.length > 0 && shop?.address && directionsUrl([{ delivery_address: `${shop.name}, ${shop.address}` }]);
    const callShop = telUrl(shop?.phone);

    let footer = null;
    if (collecting.length) footer = <MainButton icon={PackageCheck} disabled={!bag.length} onClick={() => work.collect(bag)}>{bag.length > 1 ? `I have ${bag.length} orders, go` : 'I have the food, go'}</MainButton>;
    else if (stops.length) footer = <MainButton icon={MapPin} onClick={() => onOpenStop(stops[0])}>{stops.length > 1 ? 'Next stop' : 'Open this delivery'}</MainButton>;
    else if (!atWork) footer = <MainButton disabled={busy === 'work'} onClick={() => work.setAtWork(true)}>{busy === 'work' ? 'One moment…' : 'Start work'}</MainButton>;

    const sub = stops.length ? `${stops.length} to deliver` : collecting.length ? `${collecting.length} to collect` : atWork ? 'At work' : 'Not at work';
    return (
        <WaiterScreen title="Orders" sub={manyShops || work.jobs.length ? sub : [shops[0]?.name, sub].filter(Boolean).join(', ')} right={account} footer={<>{footer}{tabs}</>}>
            <div className="space-y-4">
                <UnsentBar unsent={work.unsent} stale={work.stale} />
                <MessageBar notes={work.notes} jobs={work.jobs} onOpen={onChat} />
                {(atWork || stops.length > 0) && location.state === 'blocked' && (
                    <p className="rounded-2xl pos-tone-warning px-4 py-3 flex items-start gap-3 text-base font-bold leading-snug"><MapPinOff className="h-6 w-6 flex-shrink-0" aria-hidden="true" />Location is off, so customers can’t see you coming. Allow it for this page in the phone’s settings.</p>
                )}

                {stops.length > 0 && (
                    <section aria-label="To deliver" className="space-y-3">
                        <Heading right={allStops && <a href={allStops} target="_blank" rel="noreferrer" className={cx(TAP, 'h-12 px-4 rounded-2xl bg-pos-surface border border-pos-line inline-flex items-center gap-2 text-base font-extrabold')}><Navigation className="h-5 w-5" aria-hidden="true" />All on the map</a>}>To deliver</Heading>
                        {stops.map((o, i) => <StopCard key={o.id} order={o} n={i + 1} total={stops.length} shop={shopOf(o)} manyShops={manyShops} onOpen={onOpenStop} />)}
                    </section>
                )}

                {collecting.length > 0 && (
                    <section aria-label="To collect" className="space-y-3">
                        <Heading>Collect from {shop?.name || 'the shop'}</Heading>
                        {(toShop || callShop) && (
                            <div className="flex gap-3">
                                {toShop && <a href={toShop} target="_blank" rel="noreferrer" className={cx(TAP, 'flex-1 h-14 rounded-2xl bg-pos-surface border border-pos-line flex items-center justify-center gap-2 text-lg font-extrabold')}><Navigation className="h-6 w-6" aria-hidden="true" />Go to shop</a>}
                                {callShop && <a href={callShop} className={cx(TAP, 'flex-1 h-14 rounded-2xl bg-pos-surface border border-pos-line flex items-center justify-center gap-2 text-lg font-extrabold')}><Phone className="h-6 w-6" aria-hidden="true" />Call shop</a>}
                            </div>
                        )}
                        <p className="text-base font-semibold text-pos-muted">Check the food against the list. The customer is told you are on your way when you press the button below.</p>
                        {collecting.map((o) => <CollectCard key={o.id} order={o} shop={shopOf(o)} manyShops={manyShops} ticked={!leaving.has(o.id)} onTick={() => flip(o.id)} busy={busy} onGiveBack={() => work.giveBack(o)} />)}
                    </section>
                )}

                {atWork && !stops.length && (
                    <section aria-label="Waiting for a driver" className="space-y-3">
                        {(waiting.length > 0 || collecting.length > 0) && <Heading right={waiting.length > 0 && <PosBadge tone="accent">{waiting.length}</PosBadge>}>{collecting.length ? 'Take another one?' : 'Waiting for a driver'}</Heading>}
                        {waiting.map((o) => <WaitingCard key={o.id} order={o} shop={shopOf(o)} manyShops={manyShops} busy={busy} onTake={work.take} />)}
                        {!waiting.length && (collecting.length
                            ? <p className="text-base font-semibold text-pos-muted">Nothing else is waiting right now.</p>
                            : <PosEmpty icon={Coffee} title={work.loading ? 'Looking for orders…' : 'No orders right now'} hint="New ones appear here by themselves. The phone buzzes if this page is open." />)}
                    </section>
                )}
                {!atWork && !stops.length && !collecting.length && (
                    <PosEmpty icon={Coffee} title="You are not at work" hint="Press Start work to see the orders waiting for a driver. The shop can only give you orders while you are at work." />
                )}
                {atWork && (
                    <button type="button" disabled={!!busy} onClick={() => work.setAtWork(false)} className={cx(TAP, 'w-full h-14 rounded-2xl border-2 border-pos-line text-lg font-extrabold disabled:opacity-40')}>
                        {work.jobs.length ? 'No more orders after these' : 'Stop work'}
                    </button>
                )}
                {!atWork && work.jobs.length > 0 && <p className="text-center text-base font-semibold text-pos-muted">You get no more orders after these. <button type="button" onClick={() => work.setAtWork(true)} className={cx(TAP, 'h-12 px-2 rounded-xl font-extrabold text-pos-text underline')}>Undo</button></p>}
            </div>
        </WaiterScreen>
    );
}
