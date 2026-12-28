import React, { useEffect, useMemo } from 'react';
import { Banknote, Bike, Wallet } from 'lucide-react';
import { PosCard, PosEmpty, PosStat } from '@/components/pos/POSUIKit';
import { WaiterScreen } from '@/components/waiter/WaiterKit';
import { useMoney } from '@/lib/MoneyContext';
import { daySummary, earlierDays, orderNumber } from '@/lib/driver-logic';
import { Heading, MoneyLine, UnsentBar, time24 } from './DriverParts';

const dayName = (d) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

/**
 * Only what is known. The old app had three pay figures at once: hours counted from when
 * the customer ordered, every trip as 5 miles, and £5 where the shop charged no delivery fee.
 */
export default function DriverToday({ work, account, tabs }) {
    const { money } = useMoney();
    const { done, readDone, driver } = work;
    useEffect(() => { readDone(); }, [readDone]);
    const today = useMemo(() => daySummary(done, driver), [done, driver]);
    const earlier = useMemo(() => earlierDays(done), [done]);
    return (
        <WaiterScreen title="Today" sub={dayName(new Date())} right={account} footer={tabs}>
            <div className="space-y-4">
                <UnsentBar unsent={work.unsent} stale={false} />
                <div className="grid grid-cols-2 gap-3">
                    <PosStat icon={Bike} label="Delivered" value={today.count} hint={today.count === 1 ? 'order' : 'orders'} />
                    {today.pay > 0 && <PosStat icon={Wallet} tone="success" label="Pay" value={money(today.pay)} hint="by the delivery" />}
                </div>
                <PosCard className="flex items-center gap-4">
                    <span className="h-12 w-12 flex-shrink-0 rounded-xl pos-tone-warning flex items-center justify-center"><Banknote className="h-7 w-7" aria-hidden="true" /></span>
                    <p className="flex-1 leading-tight"><span className="block text-lg font-extrabold">Cash to hand in</span><span className="block text-base font-semibold text-pos-muted">{today.cashCount ? `from ${today.cashCount} order${today.cashCount === 1 ? '' : 's'}` : 'none today'}</span></p>
                    <span className="text-2xl font-extrabold tabular-nums whitespace-nowrap">{money(today.cash)}</span>
                </PosCard>
                {today.orders.length > 0 ? (
                    <section aria-label="Delivered today" className="space-y-3">
                        <Heading>Delivered</Heading>
                        <PosCard padded={false} className="divide-y divide-pos-line">
                            {today.orders.map((o) => (
                                <div key={o.id} className="px-4 py-3 flex items-start gap-3">
                                    <span className="w-14 flex-shrink-0 text-base font-extrabold tabular-nums">{time24(o.actual_delivery_time)}</span>
                                    <span className="min-w-0 flex-1"><span className="block text-base font-bold leading-snug">{o.delivery_address}</span><span className="block text-base font-semibold text-pos-muted">{orderNumber(o)}</span></span>
                                    {o.payment_method === 'cash' ? <span className="text-base font-extrabold tabular-nums">{money(Number(o.total) || 0)}</span> : <MoneyLine order={o} />}
                                </div>
                            ))}
                        </PosCard>
                    </section>
                ) : <PosEmpty icon={Bike} title="Nothing delivered yet today" />}
                {earlier.length > 0 && (
                    <section aria-label="Earlier days" className="space-y-3">
                        <Heading>Last 7 days</Heading>
                        <PosCard padded={false} className="divide-y divide-pos-line">
                            {earlier.map(({ day, count }) => <p key={+day} className="px-4 py-3 flex justify-between gap-3 text-base font-bold"><span>{dayName(day)}</span><span className="tabular-nums">{count} delivered</span></p>)}
                        </PosCard>
                    </section>
                )}
            </div>
        </WaiterScreen>
    );
}
