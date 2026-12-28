import React, { useEffect, useRef } from 'react';
import { ArrowRightLeft, Check, ConciergeBell, DoorOpen, Loader2, Plus, Sparkles, Users, UtensilsCrossed } from 'lucide-react';
import { PosButton, PosEmpty } from '@/components/pos/POSUIKit';
import { useMoney } from '@/lib/MoneyContext';
import { gather, guestsText, minutesText, orderAllergy, tellKitchenText } from '@/lib/waiter-logic';
import { ActionRow, MainButton, TAP, WaiterScreen, WaiterSheet, cx } from './WaiterKit';

function Lines({ lines }) {
    return (
        <ul className="mt-1 space-y-1">
            {gather(lines).map((l) => (
                <li key={l.key} className="text-lg font-bold leading-snug text-pos-text">
                    {l.quantity} {l.name}{l.options && <span className="font-semibold">, {l.options}</span>}
                    {l.note && <span className={cx('block text-base font-bold', l.allergy ? 'pos-tone-text-danger' : 'text-pos-muted')}>{l.note}</span>}
                </li>
            ))}
        </ul>
    );
}

function Block({ title, tint, dashed, strong, children }) {
    return (
        <section className={cx('rounded-2xl border-2 p-4', tint ? `pos-tint-${tint} pos-tile-tint` : 'bg-pos-surface border-pos-line', dashed && 'border-dashed')} style={tint && (strong || dashed) ? { borderColor: 'rgb(var(--tile-ink))' } : undefined}>
            <h2 className={cx('text-lg font-extrabold leading-tight', tint && 'pos-tile-ink')}>{title}</h2>
            {children}
        </section>
    );
}

/** Everything about one table, in the order it matters: ready, cooking, not started, already served. */
export default function WaiterTable({ view, notSent, notice, busy, sheet, may, tables, onSheet, onCloseSheet, onBack, onServe, onServeAll, onStart, onAddFood, onReview, onBill, onGuests, onMove, onClean, onEmpty }) {
    const { money } = useMoney();
    const allergy = orderAllergy(view.orders);
    const nothing = !view.lines.length;
    const wait = (key) => busy === key && <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />;
    // The till marks the bill paid a few seconds before it frees the table.
    const ordered = useRef(null);
    useEffect(() => { if (!nothing) ordered.current = view.id; }, [nothing, view.id]);
    const closed = nothing && ordered.current === view.id;
    const owes = view.due > 0;
    const free = tables.filter((v) => v.state === 'free');
    // Paid at the till while the waiter was looking at it.
    if (view.state === 'clean' && !notSent) {
        return (
            <WaiterScreen title={view.title} onBack={onBack} footer={<MainButton icon={Sparkles} onClick={onEmpty}>It is clean now</MainButton>}>
                <PosEmpty icon={Check} title="The guests have paid" hint="Clean the table for the next ones, then tap the button." />
            </WaiterScreen>
        );
    }
    return (
        <WaiterScreen title={view.title} sub={[guestsText(view.guests), minutesText(view.minutes)].filter(Boolean).join(', ')} onBack={onBack}
            right={<PosButton size="lg" className="rounded-2xl" onClick={() => onSheet('more')}>More</PosButton>}
            footer={(
                <>
                    {!nothing && (
                        <div className="flex items-baseline justify-between gap-3 mb-3">
                            <span className="text-lg font-bold text-pos-muted leading-tight">
                                {view.paid ? 'Paid' : 'Bill so far'}
                                {!view.paid && view.service > 0 && <span className="block text-base font-semibold">with {money(view.service)} service charge</span>}
                            </span>
                            <span className="flex-shrink-0 whitespace-nowrap text-3xl font-extrabold tracking-tight">{money(view.paid ? view.orders.reduce((n, o) => n + (Number(o.total) || 0) + (Number(o.service_charge) || 0), 0) : view.due)}</span>
                        </div>
                    )}
                    <div className="flex gap-3">
                        {owes && (
                            <button type="button" onClick={onBill} disabled={!!busy} aria-pressed={!!view.billAskedAt}
                                className={cx(TAP, 'flex-1 h-16 px-2 rounded-2xl border-2 text-lg font-extrabold leading-tight inline-flex items-center justify-center gap-2 disabled:opacity-60', view.billAskedAt ? 'border-transparent pos-tone-success' : 'border-accent-500 text-accent-500')}>
                                {view.billAskedAt ? <><Check className="h-6 w-6 flex-shrink-0" aria-hidden="true" />The till knows</> : 'Wants the bill'}
                            </button>
                        )}
                        <MainButton className="flex-1 text-lg" onClick={onAddFood} disabled={!!busy} icon={nothing ? Plus : undefined}>Add food</MainButton>
                    </div>
                </>
            )}>
            <div className="mx-auto max-w-xl space-y-4">
                {notice}
                {notSent > 0 && (
                    <Block title="Not sent to the kitchen yet" tint="red" strong>
                        <p className="mt-1 text-lg font-bold">{notSent} {notSent === 1 ? 'item is' : 'items are'} waiting on this phone.</p>
                        <PosButton variant="danger" size="xl" block className="mt-3 rounded-2xl" onClick={onReview}>See the order</PosButton>
                    </Block>
                )}
                {view.unsent.length > 0 && (
                    <Block title="No internet: the kitchen has not seen this" tint="red" strong>
                        <Lines lines={view.unsent} />
                        <p className="mt-2 text-base font-bold">Tell the kitchen yourself. It goes by itself when the internet is back.</p>
                        <span className="sr-only">{tellKitchenText(view.title, view.unsent.map((l) => l.item))}</span>
                    </Block>
                )}
                {allergy && <p role="note" className="rounded-2xl bg-red-700 text-white px-4 py-3 text-lg font-extrabold">{allergy}</p>}
                {view.ready.length > 0 && (
                    <Block title="Ready, take it to the table" tint="green" strong>
                        <Lines lines={view.ready} />
                        <PosButton variant="success" size="hero" block className="mt-3 rounded-2xl" onClick={onServe} disabled={!!busy}>{wait('serve')}I served it</PosButton>
                    </Block>
                )}
                {view.cooking.length > 0 && (
                    <Block title={`Cooking, ${minutesText(view.cookingMinutes)}`} tint="blue">
                        <Lines lines={view.cooking} />
                        {/* For a kitchen that works from paper, and never marks anything as ready. */}
                        <button type="button" onClick={onServeAll} disabled={!!busy} className={cx(TAP, 'mt-3 h-12 px-4 rounded-xl bg-pos-surface border border-pos-line text-base font-extrabold inline-flex items-center gap-2 disabled:opacity-60')}>{wait('serve-all') || <ConciergeBell className="h-5 w-5" aria-hidden="true" />}I served it already</button>
                    </Block>
                )}
                {view.later.map((g) => (
                    <Block key={g.course} title={view.later.length > 1 ? `Not cooking yet: ${g.label.toLowerCase()}` : 'Not cooking yet'} tint="amber" dashed>
                        <Lines lines={g.lines} />
                        <button type="button" onClick={() => onStart(g)} disabled={!!busy}
                            className={cx(TAP, 'mt-3 w-full h-14 rounded-2xl bg-amber-900 text-white text-lg font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-60')}>{wait(`start:${g.course}`)}Tell the kitchen to start</button>
                    </Block>
                ))}
                {view.served.length > 0 && <Block title="Already on the table"><Lines lines={view.served} /></Block>}
                {nothing && !notSent && (closed
                    ? <PosEmpty icon={Check} title="The till has closed this bill" hint="There is nothing left to pay here." />
                    : <PosEmpty icon={UtensilsCrossed} title="Nothing ordered yet" hint="Tap Add food to take the order." />)}
            </div>

            <WaiterSheet open={sheet === 'more'} title={view.title} onClose={onCloseSheet}>
                <div className="space-y-3">
                    <ActionRow icon={Users} title={view.guests ? 'Change the number of guests' : 'Say how many guests'} hint={guestsText(view.guests)} onClick={onGuests} />
                    <ActionRow icon={ArrowRightLeft} title="Move to another table" hint="The food and the bill go with them." onClick={() => onSheet('move')}
                        why={view.tables.length > 1 ? 'These tables are joined. Separate them at the till first.' : !may.move ? 'Ask a manager to do this at the till.' : view.unsent.length ? 'Wait until the order has been sent.' : ''} />
                    <ActionRow icon={Sparkles} title="The guests have left, it needs cleaning" onClick={onClean} why={owes ? 'The bill is not paid yet. Pay it at the till first.' : view.unsent.length ? 'Wait until the order has been sent.' : ''} />
                    <ActionRow icon={DoorOpen} title="Nobody is sitting here" hint="Makes the table free again." onClick={onEmpty} why={!nothing ? 'Food has been ordered on this table.' : ''} />
                </div>
            </WaiterSheet>
            <WaiterSheet open={sheet === 'move'} title="Move to which table?" hint={`Everything on ${view.title} goes with them.`} onClose={onCloseSheet}>
                {free.length ? (
                    <div className="grid grid-cols-3 gap-3">
                        {free.map((v) => (
                            <button key={v.id} type="button" disabled={!!busy} onClick={() => onMove(v)} aria-label={`Move to ${v.title}`}
                                className={cx(TAP, 'min-h-[92px] rounded-2xl border-2 border-pos-line bg-pos-surface p-2 flex flex-col items-center justify-center disabled:opacity-60')}>
                                <span className={cx('font-extrabold leading-tight', v.name.length <= 3 ? 'text-3xl' : 'text-lg')}>{v.name}</span>
                                <span className="text-sm font-semibold text-pos-muted">{v.detail}</span>
                            </button>
                        ))}
                    </div>
                ) : <PosEmpty icon={ArrowRightLeft} title="No table is free" hint="Clean one first, or join tables at the till." />}
            </WaiterSheet>
        </WaiterScreen>
    );
}
