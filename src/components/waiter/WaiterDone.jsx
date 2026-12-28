import React from 'react';
import { Check, Printer, WifiOff } from 'lucide-react';
import { splitByTiming, tellKitchenText } from '@/lib/waiter-logic';
import { MainButton, TAP, cx } from './WaiterKit';

const total = (items) => items.reduce((n, i) => n + (Number(i.quantity) || 1), 0);

/** The whole screen says whether the kitchen has it: green, or not. */
export default function WaiterDone({ kind, order, title, printProblem, onTables, onStay }) {
    const { now, later } = splitByTiming(order?.items);
    if (kind === 'saved') {
        return (
            <div className="h-full flex flex-col bg-pos-ground text-pos-text px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]" data-done="saved">
                <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
                    <div className="m-auto w-full max-w-xl text-center py-6">
                        <div className="mx-auto h-28 w-28 rounded-full pos-tone-warning flex items-center justify-center"><WifiOff className="h-14 w-14" aria-hidden="true" /></div>
                        <h1 className="mt-6 text-3xl font-extrabold tracking-tight" role="status">Saved on this phone</h1>
                        <p className="mt-2 text-lg font-semibold text-pos-muted">The internet is not working, so the kitchen can&apos;t see it yet. It goes by itself as soon as it can.</p>
                        <div className="mt-6 rounded-2xl pos-tone-danger p-5 text-left">
                            <h2 className="text-xl font-extrabold">Tell the kitchen yourself now</h2>
                            <p className="mt-1 text-lg font-bold leading-snug text-pos-text">{tellKitchenText(title, order?.items)}{order?.notes ? `. ${order.notes}` : ''}</p>
                        </div>
                    </div>
                </div>
                <div className="mx-auto w-full max-w-xl pt-3"><MainButton onClick={onTables}>Back to tables</MainButton></div>
            </div>
        );
    }
    const buzz = typeof navigator !== 'undefined' && !!navigator.vibrate;
    return (
        <div className="h-full flex flex-col bg-green-700 text-white px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]" data-done="sent">
            <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
                <div className="m-auto w-full max-w-xl text-center py-6">
                    <div className="mx-auto h-28 w-28 rounded-full bg-white text-green-700 flex items-center justify-center" data-keep-white=""><Check className="h-16 w-16" strokeWidth={3} aria-hidden="true" /></div>
                    <h1 className="mt-6 text-3xl font-extrabold tracking-tight" role="status">Sent to the kitchen</h1>
                    <p className="mt-1 text-xl font-bold">{title}{order?.order_number ? `, order ${order.order_number}` : ''}</p>
                    <div className="mt-6 rounded-2xl bg-pos-surface text-pos-text p-5 text-left space-y-2">
                        {now.length > 0 && <p className="text-lg font-extrabold">Cooking now: {total(now)} {total(now) === 1 ? 'item' : 'items'}</p>}
                        {later.length > 0 && <p className="text-lg font-extrabold pos-tone-text-warning">Waiting for you: {later.map((i) => `${i.quantity} ${i.name}`).join(', ')}</p>}
                        <p className="text-base font-semibold text-pos-muted">Keep this app open: your phone {buzz ? 'buzzes' : 'makes a sound'} when the food is ready.</p>
                    </div>
                    {printProblem && (
                        <p role="alert" className="mt-3 rounded-2xl bg-pos-surface pos-tone-text-danger p-4 text-left text-lg font-extrabold flex gap-3"><Printer className="h-6 w-6 flex-shrink-0" aria-hidden="true" />The kitchen&apos;s paper ticket did not print. Tell the kitchen.</p>
                    )}
                </div>
            </div>
            <div className="mx-auto w-full max-w-xl pt-3 space-y-3">
                <button type="button" onClick={onTables} data-keep-white="" className={cx(TAP, 'w-full h-16 rounded-2xl bg-white text-green-800 text-xl font-extrabold')}>Back to tables</button>
                <button type="button" onClick={onStay} className={cx(TAP, 'w-full h-14 rounded-2xl border-2 border-white text-lg font-extrabold')}>Stay on {title}</button>
            </div>
        </div>
    );
}
