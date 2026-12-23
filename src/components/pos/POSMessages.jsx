import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare, Phone, Send } from 'lucide-react';
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import { useMoney } from '@/lib/MoneyContext';
import { getRestaurantTimeZone } from '@/lib/region';
import { conversations, isSystemNote, isUnread, messageTime, orderLabel } from '@/lib/order-messages';
import { unreadMessagesKey } from '@/hooks/useUnreadOrderMessages';
import { PosBadge, PosButton, PosEmpty, PosScreenHeader } from './POSUIKit';

const QUICK_REPLIES = [
    'Thanks for your message. We are checking now.',
    'Your order is being prepared.',
    'Your order is on its way.',
    'Sorry for the delay. It will be with you as soon as possible.',
];
const MAX_LENGTH = 1000;
const words = (s) => String(s || '').replace(/_/g, ' ');

/**
 * Messages from customers about their orders, on the till: read, reply, done.
 * Same conversations as the restaurant dashboard and the customer's order page.
 */
export default function POSMessages({ restaurant, isDark, openOrderId, onOpenOrder }) {
    const restaurantId = restaurant.id;
    const { money } = useMoney();
    const queryClient = useQueryClient();
    const [drafts, setDrafts] = useState({});   // per order, so switching never sends one customer another's reply
    const endRef = useRef(null);
    const markedRef = useRef(new Set());
    const listKey = ['pos-messages', restaurantId];

    const { data: messages = [], isLoading, isError } = useQuery({
        queryKey: listKey,
        queryFn: () => base44.entities.Message.filter({ restaurant_id: restaurantId }, '-created_date', 300),
        refetchInterval: 8000,
    });
    const list = useMemo(() => conversations(messages), [messages]);
    const ids = list.map((c) => c.orderId);
    const { data: orders = [] } = useQuery({
        queryKey: ['pos-message-orders', restaurantId, [...ids].sort().join()],
        queryFn: () => base44.entities.Order.filter({ restaurant_id: restaurantId, id: { $in: ids } }, '-created_date', 300),
        enabled: ids.length > 0,
        staleTime: 30000,
    });
    const orderOf = (id) => orders.find((o) => o.id === id);
    const open = list.find((c) => c.orderId === openOrderId);
    const order = open && orderOf(open.orderId);
    const draft = drafts[openOrderId] || '';
    const setDraft = (text) => setDrafts((d) => ({ ...d, [openOrderId]: text }));

    // Reading a conversation marks it read everywhere, which stops the alert.
    useEffect(() => {
        const fresh = (open?.messages || []).filter((m) => isUnread(m) && !markedRef.current.has(m.id));
        if (!fresh.length) return;
        fresh.forEach((m) => markedRef.current.add(m.id));
        Promise.all(fresh.map((m) => base44.entities.Message.update(m.id, { is_read: true })
            .catch(() => markedRef.current.delete(m.id))))
            .then(() => {
                queryClient.invalidateQueries({ queryKey: listKey });
                queryClient.invalidateQueries({ queryKey: unreadMessagesKey(restaurantId) });
            });
    }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [openOrderId, open?.messages.length]);

    const reply = useMutation({
        mutationFn: ({ orderId, text }) => base44.entities.Message.create({
            order_id: orderId, restaurant_id: restaurantId, sender_type: 'restaurant', message: text, is_read: false,
        }),
        onSuccess: (_, { orderId, text }) => {
            setDrafts((d) => (String(d[orderId] || '').trim() === text ? { ...d, [orderId]: '' } : d));
            queryClient.invalidateQueries({ queryKey: listKey });
        },
        onError: () => toast.error('Reply not sent. Check the connection and try again.', { duration: 8000 }),
    });
    const send = () => {
        const text = draft.trim();
        if (text && open && !reply.isPending) reply.mutate({ orderId: open.orderId, text });
    };

    const timeZone = getRestaurantTimeZone(restaurant);
    const when = (ms) => {
        const day = (d) => new Intl.DateTimeFormat('en-GB', { timeZone, dateStyle: 'short' }).format(d);
        const today = day(ms) === day(Date.now());
        return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', ...(today ? {} : { day: 'numeric', month: 'short' }) }).format(ms);
    };

    return (
        <div data-pos-v2={isDark ? 'dark' : 'light'} className="h-full min-h-0 flex flex-col gap-4 text-pos-text">
            <PosScreenHeader icon={MessageSquare} title="Messages" subtitle="Customers asking about their orders" />
            <div className="flex-1 min-h-0 grid grid-cols-[minmax(240px,340px)_1fr] gap-4">
                <div className="min-h-0 overflow-y-auto rounded-2xl bg-pos-surface border border-pos-line" aria-label="Conversations">
                    {list.length === 0 && (
                        <PosEmpty icon={MessageSquare} title={isLoading ? 'Loading messages' : isError ? 'Messages could not be loaded' : 'No messages yet'}
                            hint={isError ? 'Trying again. Check the connection.' : 'When a customer writes about an order, it appears here.'} />
                    )}
                    {list.map((c) => {
                        const o = orderOf(c.orderId);
                        return (
                            <button key={c.orderId} type="button" onClick={() => onOpenOrder(c.orderId)} aria-current={c.orderId === openOrderId ? 'true' : undefined}
                                className={`w-full min-h-[72px] px-4 py-3 text-left border-b border-pos-line ${c.orderId === openOrderId ? 'bg-pos-ground' : 'hover:bg-pos-raised'}`}>
                                <span className="flex items-center justify-between gap-2">
                                    <span className="text-base font-extrabold truncate">{o?.guest_name || 'Customer'} · {orderLabel(o, c.orderId)}</span>
                                    <span className="text-xs font-semibold text-pos-muted whitespace-nowrap">{when(c.lastAt)}</span>
                                </span>
                                <span className="mt-1 flex items-center justify-between gap-2">
                                    <span className={`text-sm truncate ${c.unread ? 'font-bold' : 'text-pos-muted'}`}>{c.needsReply ? '' : 'You: '}{c.last.message}</span>
                                    {c.unread > 0 ? <PosBadge tone="danger">{c.unread} new</PosBadge> : c.needsReply && <PosBadge tone="warning">No reply</PosBadge>}
                                </span>
                            </button>
                        );
                    })}
                </div>

                <div className="min-h-0 flex flex-col rounded-2xl bg-pos-surface border border-pos-line">
                    {!open ? <PosEmpty icon={MessageSquare} title="Choose a conversation" className="flex-1" /> : (<>
                        <div className="px-4 py-3 border-b border-pos-line">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                <span className="text-lg font-extrabold">{order?.guest_name || 'Customer'} · {orderLabel(order, open.orderId)}</span>
                                {order && <PosBadge tone="info">{words(order.status)}</PosBadge>}
                                {order?.phone && <span className="ml-auto flex items-center gap-1.5 text-base font-bold tabular-nums"><Phone className="h-4 w-4" aria-hidden="true" />{order.phone}</span>}
                            </div>
                            {order && <p className="text-sm text-pos-muted">{words(order.order_type)} · {money(Number(order.total || 0))}{order.delivery_address ? ` · ${order.delivery_address}` : ''}</p>}
                        </div>
                        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3" aria-live="polite">
                            {open.messages.map((m) => {
                                if (isSystemNote(m)) return <p key={m.id} className="text-center text-xs text-pos-muted">{m.message} · {when(messageTime(m))}</p>;
                                const theirs = m.sender_type === 'customer';
                                return (
                                    <div key={m.id} className={`flex ${theirs ? 'justify-start' : 'justify-end'}`}>
                                        <div className={`max-w-[80%] rounded-2xl px-4 py-2 ${theirs ? 'bg-pos-ground' : 'bg-blue-700 text-white'}`}>
                                            <p className="text-base whitespace-pre-wrap break-words">{m.message}</p>
                                            <p className={`text-xs mt-1 ${theirs ? 'text-pos-muted' : 'text-blue-100'}`}>{theirs ? 'Customer' : m.sent_by_driver_id ? 'Driver' : 'Restaurant'} · {when(messageTime(m))}</p>
                                        </div>
                                    </div>
                                );
                            })}
                            <div ref={endRef} />
                        </div>
                        <div className="p-3 border-t border-pos-line space-y-3">
                            <div className="flex gap-2 overflow-x-auto" aria-label="Quick replies">
                                {QUICK_REPLIES.map((q) => (
                                    <button key={q} type="button" onClick={() => setDraft(q)}
                                        className="h-11 px-4 rounded-xl border border-pos-line bg-pos-ground text-sm font-semibold whitespace-nowrap shrink-0">{q}</button>
                                ))}
                            </div>
                            <div className="flex gap-2 items-end">
                                <textarea value={draft} maxLength={MAX_LENGTH} rows={2} aria-label="Reply to the customer" placeholder="Type a reply"
                                    onChange={(e) => setDraft(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
                                    className="flex-1 min-h-[56px] rounded-xl border border-pos-line bg-pos-ground text-pos-text px-4 py-3 text-base resize-none" />
                                <PosButton variant="primary" size="xl" icon={Send} onClick={send} disabled={!draft.trim() || reply.isPending}>
                                    {reply.isPending ? 'Sending' : 'Send'}
                                </PosButton>
                            </div>
                        </div>
                    </>)}
                </div>
            </div>
        </div>
    );
}
