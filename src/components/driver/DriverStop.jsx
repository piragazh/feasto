import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, MessageSquare, Navigation, Phone, StickyNote } from 'lucide-react';
import { PosCard } from '@/components/pos/POSUIKit';
import { MainButton, TAP, WaiterScreen, cx } from '@/components/waiter/WaiterKit';
import { directionsUrl, orderNumber, telUrl } from '@/lib/driver-logic';
import { formatUKTime } from '@/lib/ukDateUtils';
import { getRestaurantTimeZone } from '@/lib/region';
import { MessageBar, MoneyLine, UnsentBar, itemsText } from './DriverParts';

const big = 'h-16 rounded-2xl border border-pos-line bg-pos-surface flex items-center justify-center gap-2 text-lg font-extrabold';

/** One door: where, what to collect, how to reach them, and one button at the end. */
export default function DriverStop({ order, n, total, shop, manyShops, work, onBack, onDeliver, onProblem, onChat }) {
    const map = directionsUrl([order]);
    const call = telUrl(order.phone);
    const wanted = order.is_scheduled && order.scheduled_for;
    return (
        <WaiterScreen title={total > 1 ? `Stop ${n} of ${total}` : 'Delivery'} sub={[orderNumber(order), manyShops && shop?.name].filter(Boolean).join(', ')} onBack={onBack}
            footer={<MainButton icon={CheckCircle2} onClick={onDeliver}>Delivered</MainButton>}>
            <div className="space-y-4">
                <UnsentBar unsent={work.unsent} stale={work.stale} />
                <MessageBar notes={work.notes.filter((m) => m.order_id === order.id)} jobs={[order]} onOpen={(_order, who) => onChat(who)} />
                <PosCard className="space-y-4">
                    <div>
                        {order.guest_name && <p className="text-lg font-bold text-pos-muted">{order.guest_name}</p>}
                        <p className="text-3xl font-extrabold tracking-tight leading-tight">{order.delivery_address || 'No address on this order'}</p>
                    </div>
                    {map && <a href={map} target="_blank" rel="noreferrer" className={cx(TAP, 'h-16 rounded-2xl bg-pos-text text-pos-surface flex items-center justify-center gap-3 text-xl font-extrabold')}><Navigation className="h-6 w-6" aria-hidden="true" />Show me the way</a>}
                    <div className="flex gap-3">
                        {call && <a href={call} className={cx(TAP, big, 'flex-1')}><Phone className="h-6 w-6" aria-hidden="true" />Call</a>}
                        <button type="button" onClick={() => onChat('customer')} className={cx(TAP, big, 'flex-1')}><MessageSquare className="h-6 w-6" aria-hidden="true" />Message</button>
                    </div>
                </PosCard>
                <MoneyLine order={order} large />
                {wanted && <p className="rounded-2xl pos-tone-info px-4 py-3 flex items-center gap-3 text-lg font-extrabold"><Clock className="h-6 w-6 flex-shrink-0" aria-hidden="true" />Wanted for {formatUKTime(order.scheduled_for, 'time', getRestaurantTimeZone(shop))}</p>}
                {order.notes && (
                    <div className="rounded-2xl bg-pos-surface border-2 border-accent-500 px-4 py-3 flex items-start gap-3">
                        <StickyNote className="h-6 w-6 flex-shrink-0 mt-0.5" aria-hidden="true" />
                        <p className="min-w-0"><span className="block text-base font-bold text-pos-muted">The customer wrote</span><span className="block text-lg font-bold leading-snug whitespace-pre-wrap break-words">{order.notes}</span></p>
                    </div>
                )}
                <PosCard>
                    <p className="text-base font-bold text-pos-muted">{itemsText(order)}</p>
                    <ul className="mt-1 text-lg font-semibold leading-relaxed">{(order.items || []).map((i, k) => <li key={k}><span className="font-extrabold tabular-nums">{i.quantity || 1} ×</span> {i.name}</li>)}</ul>
                </PosCard>
                <div className="flex gap-3">
                    <button type="button" onClick={() => onChat('shop')} className={cx(TAP, big, 'flex-1 h-14')}><MessageSquare className="h-5 w-5" aria-hidden="true" />Ask the shop</button>
                    <button type="button" onClick={onProblem} className={cx(TAP, big, 'flex-1 h-14')}><AlertTriangle className="h-5 w-5" aria-hidden="true" />Can’t deliver</button>
                </div>
            </div>
        </WaiterScreen>
    );
}
