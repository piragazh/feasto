import React, { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import { PosSegmented } from '@/components/pos/POSUIKit';
import { TAP, WaiterSheet, cx } from '@/components/waiter/WaiterKit';
import { SAVE_TIMEOUT_MS, withTimeout } from '@/lib/tillOffline';
import { staffErrorMessage } from '@/lib/function-errors';
import { orderNumber } from '@/lib/driver-logic';
import { time24 } from './DriverParts';

// Who reads it decides what it says: "I'm outside the restaurant" used to go to the customer.
const QUICK = {
    customer: ['I am on my way', 'I am outside', 'I can’t find you. Can you come out?', 'I am running about 10 minutes late'],
    shop: ['I am outside the shop', 'Something is missing from the order', 'The customer is not answering', 'I am running late'],
};

/** One chat for one order, with a clear switch between the shop and the customer. */
export default function DriverChat({ open, order, who, driverId, shopName, onWho, onClose, onRead, onSeen }) {
    const [text, setText] = useState('');
    const [sending, setSending] = useState(false);
    const end = useRef(null);
    useEffect(() => { setText(''); }, [who, order?.id]);
    const { data: messages = [], refetch, isError } = useQuery({
        networkMode: 'always', queryKey: ['driver-chat', who, order?.id], enabled: open && !!order, refetchInterval: 6000,
        queryFn: () => (who === 'shop'
            ? base44.entities.DriverMessage.filter({ order_id: order.id, driver_id: driverId }, 'created_date', 100)
            : base44.entities.Message.filter({ order_id: order.id }, 'created_date', 100)),
    });
    const unread = who === 'shop' && messages.some((m) => m.sender_type === 'restaurant' && !m.is_read);
    useEffect(() => {
        if (!open || !unread) return;
        base44.functions.invoke('driverAction', { action: 'restaurantMessages', orderId: order.id, read: true }).then(() => { refetch(); onRead?.(); }).catch(() => { /* marked next time */ });
    }, [open, unread, order?.id, refetch, onRead]);
    // The customer's messages are the shop's to mark as read, so this phone remembers what was on its screen.
    const lastSeen = who === 'customer' ? messages[messages.length - 1]?.id : null;
    useEffect(() => { if (open && lastSeen) onSeen?.(order.id, messages); }, [open, lastSeen, order?.id, onSeen]);  // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { if (open) end.current?.scrollIntoView({ block: 'end' }); }, [open, messages.length]);
    if (!order) return null;
    const mine = (m) => (who === 'shop' ? m.sender_type === 'driver' : m.sent_by_driver_id === driverId);

    const send = async (words) => {
        const message = words.trim();
        if (!message || sending) return;
        setSending(true);
        try {
            await withTimeout(base44.functions.invoke('driverAction', { action: who === 'shop' ? 'messageRestaurant' : 'messageCustomer', orderId: order.id, message }), SAVE_TIMEOUT_MS);
            setText('');
            await refetch();
        } catch (e) { toast.error(staffErrorMessage(e, 'Not sent. Check the internet, or call instead.')); }
        setSending(false);
    };
    return (
        <WaiterSheet open={open} title={who === 'shop' ? shopName || 'The shop' : order.guest_name || 'The customer'} hint={`About ${orderNumber(order)}`} onClose={onClose}
            footer={(
                <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="flex gap-3">
                    <input aria-label="Your message" value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message" maxLength={1000} className="min-w-0 flex-1 h-14 rounded-2xl border border-pos-line bg-pos-surface px-4 text-lg font-semibold" />
                    <button type="submit" aria-label="Send" disabled={!text.trim() || sending} className={cx(TAP, 'h-14 w-14 flex-shrink-0 rounded-2xl bg-accent-500 text-white flex items-center justify-center disabled:opacity-40')}><Send className="h-6 w-6" aria-hidden="true" /></button>
                </form>
            )}>
            <PosSegmented className="w-full mb-4" ariaLabel="Who are you writing to?" value={who} onChange={onWho} size="xl" options={[{ value: 'customer', label: 'Customer', grow: true }, { value: 'shop', label: 'Shop', grow: true }]} />
            <div className="space-y-2">
                {messages.map((m) => (
                    <div key={m.id} className={cx('max-w-[85%] w-fit rounded-2xl px-4 py-2', mine(m) ? 'ml-auto pos-tone-accent' : 'bg-pos-ground')}>
                        {who === 'customer' && m.sender_type === 'restaurant' && !mine(m) && <p className="text-sm font-extrabold text-pos-muted">Shop</p>}
                        <p className="text-lg font-semibold leading-snug whitespace-pre-wrap break-words">{m.message}</p>
                        <p className="text-sm font-semibold opacity-80">{time24(m.created_date)}</p>
                    </div>
                ))}
                {!messages.length && <p className="py-3 text-center text-base font-semibold text-pos-muted">{isError ? 'The messages could not be loaded.' : 'No messages yet. Tap one below, or write your own.'}</p>}
                <div ref={end} />
            </div>
            <div className="mt-4 flex flex-wrap gap-2">{QUICK[who].map((q) => <button key={q} type="button" disabled={sending} onClick={() => send(q)} className={cx(TAP, 'min-h-[48px] px-4 py-2 rounded-2xl border border-pos-line bg-pos-surface text-base font-bold text-left disabled:opacity-40')}>{q}</button>)}</div>
        </WaiterSheet>
    );
}
