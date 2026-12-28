import React from 'react';
import { Banknote, CheckCircle2, CloudOff, HelpCircle, Loader2, MessageSquare, Store } from 'lucide-react';
import { useMoney } from '@/lib/MoneyContext';
import { PosBadge } from '@/components/pos/POSUIKit';
import { TAP, cx } from '@/components/waiter/WaiterKit';
import { foodState, orderNumber, toCollect } from '@/lib/driver-logic';

export const time24 = (at) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** The pieces shared by the driver's screens. Read at arm's length, in the rain, in a hurry. */

/** What to do about money, before anything else: the old app never said. */
export function MoneyLine({ order, large = false }) {
    const { money } = useMoney();
    const due = toCollect(order);
    if (due.kind === 'cash') {
        return large ? (
            <div className="rounded-2xl pos-tone-warning px-4 py-4 flex items-center gap-4">
                <Banknote className="h-10 w-10 flex-shrink-0" aria-hidden="true" />
                <p className="leading-tight"><span className="block text-base font-bold">Collect cash</span><span className="block text-3xl font-extrabold tabular-nums tracking-tight">{money(due.amount)}</span></p>
            </div>
        ) : <PosBadge tone="warning"><Banknote className="h-4 w-4" aria-hidden="true" />Collect {money(due.amount)}</PosBadge>;
    }
    if (due.kind === 'paid') {
        return large ? (
            <p className="rounded-2xl pos-tone-success px-4 py-3 flex items-center gap-3 text-lg font-extrabold"><CheckCircle2 className="h-6 w-6 flex-shrink-0" aria-hidden="true" />Paid. Nothing to collect.</p>
        ) : <PosBadge tone="success"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />Paid</PosBadge>;
    }
    return large ? (
        <p className="rounded-2xl pos-tone-danger px-4 py-3 flex items-center gap-3 text-lg font-extrabold leading-snug"><HelpCircle className="h-6 w-6 flex-shrink-0" aria-hidden="true" />Not marked as paid. Ask the shop before you go.</p>
    ) : <PosBadge tone="danger"><HelpCircle className="h-4 w-4" aria-hidden="true" />Ask the shop about payment</PosBadge>;
}

const FOOD = { ready: ['success', 'Food is ready'], cooking: ['info', 'Cooking'], waiting: ['neutral', 'Not started yet'] };
export function FoodBadge({ order }) {
    const [tone, text] = FOOD[foodState(order)];
    return <PosBadge tone={tone}>{text}</PosBadge>;
}

export const itemCount = (order) => (order.items || []).reduce((n, i) => n + (Number(i.quantity) || 1), 0);
export const itemsText = (order) => { const n = itemCount(order); return `${n} item${n === 1 ? '' : 's'}`; };

/** Which shop, only when the driver works for more than one. */
export function OrderTitle({ order, shopName }) {
    return (
        <p className="flex items-center gap-2 min-w-0">
            <span className="text-lg font-extrabold tabular-nums">{orderNumber(order)}</span>
            {shopName && <span className="min-w-0 flex items-center gap-1 text-base font-semibold text-pos-muted"><Store className="h-4 w-4 flex-shrink-0" aria-hidden="true" /><span className="truncate">{shopName}</span></span>}
        </p>
    );
}

/** What this phone still has to send, in plain words. */
export function UnsentBar({ unsent, stale }) {
    const n = unsent.items.length;
    const offline = unsent.stuck || (stale && navigator.onLine === false);
    if (!n && !offline) return null;
    const saved = n ? unsent.items.map((i) => i.label).join(', ') : '';
    return (
        <div role="status" className={cx('rounded-2xl px-4 py-3 flex items-start gap-3 leading-snug', offline ? 'pos-tone-warning' : 'pos-tone-info')}>
            {offline ? <CloudOff className="h-6 w-6 flex-shrink-0" aria-hidden="true" /> : <Loader2 className="h-6 w-6 flex-shrink-0 animate-spin" aria-hidden="true" />}
            <p className="min-w-0 text-base font-bold">
                {offline ? (n ? 'No internet. Saved on this phone, and sent by itself.' : 'No internet. This list may be old.') : 'Sending'}
                {saved && <span className="block font-semibold">{saved}</span>}
            </p>
        </div>
    );
}

/** News from the shop or the customer, on every screen until it is read. */
export function MessageBar({ notes, jobs, onOpen }) {
    if (!notes.length) return null;
    const note = notes[0];
    const order = jobs.find((j) => j.id === note.order_id);
    return (
        <button type="button" onClick={() => onOpen(order, note.from)} className={cx(TAP, 'w-full rounded-2xl pos-tone-info px-4 py-3 flex items-start gap-3 text-left')}>
            <MessageSquare className="h-6 w-6 flex-shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1">
                <span className="block text-base font-extrabold">{note.from === 'shop' ? 'The shop' : 'The customer'} says, about {orderNumber(order)}{notes.length > 1 ? ` (${notes.length} messages)` : ''}</span>
                <span className="block text-lg font-bold leading-snug line-clamp-3">{note.message}</span>
            </span>
        </button>
    );
}

export const Heading = ({ children, right }) => <div className="flex items-end justify-between gap-3 pt-2"><h2 className="text-xl font-extrabold tracking-tight">{children}</h2>{right}</div>;
