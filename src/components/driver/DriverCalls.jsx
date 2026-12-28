import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MessageSquare, Send, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import { playMessage } from '@/lib/posSound';
import { messageTime } from '@/lib/order-messages';
import { staffErrorMessage } from '@/lib/function-errors';

const RECENT_MS = 3 * 3600e3;      // yesterday's question needs no answer
const REPEAT_MS = 20000;
const ANSWERS = ['OK', 'Leave it at the door', 'Call them again', 'Bring it back'];
const time = (m) => new Date(messageTime(m)).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** What drivers wrote to this shop and nobody has read. Plain reads: no server function runs. */
export function useDriverCalls(restaurantId) {
    const { data, refetch } = useQuery({
        queryKey: ['driver-calls', restaurantId],
        queryFn: () => base44.entities.DriverMessage.filter({ restaurant_id: restaurantId, sender_type: 'driver', is_read: false }, '-created_date', 20),
        enabled: !!restaurantId, refetchInterval: 60000, refetchIntervalInBackground: true, refetchOnWindowFocus: 'always', staleTime: 0, retry: 1,
    });
    useEffect(() => {
        if (!restaurantId) return undefined;
        let timer;
        const stop = base44.entities.DriverMessage.subscribe((event) => {
            if (event?.data && event.data.restaurant_id !== restaurantId) return;
            clearTimeout(timer); timer = setTimeout(refetch, 200);
        });
        return () => { clearTimeout(timer); stop?.(); };
    }, [restaurantId, refetch]);
    const calls = useMemo(() => (Array.isArray(data) ? data : []).filter((m) => Date.now() - messageTime(m) < RECENT_MS), [data]);
    return { calls, refetch };
}

/**
 * A driver asked something, or is bringing food back. Shown on whichever screen the till or
 * the dashboard is on, and rings until somebody answers or presses Seen: the driver is
 * standing at a door. Seen on one screen is seen on all of them.
 */
export default function DriverCalls({ restaurantId, onOpenOrder }) {
    const { calls: unread, refetch } = useDriverCalls(restaurantId);
    const [handled, setHandled] = useState(() => new Set());
    const [answering, setAnswering] = useState(null);      // the order being answered
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const calls = unread.filter((m) => !handled.has(m.id));
    const call = calls.find((m) => m.order_id === answering) || calls[0];

    useEffect(() => {
        if (!call?.id || answering) return undefined;
        playMessage();
        const timer = setInterval(playMessage, REPEAT_MS);
        return () => clearInterval(timer);
    }, [call?.id, answering]);
    if (!call) return null;

    const who = call.driver_name || 'The driver';
    const about = call.order_label || `#${String(call.order_id).slice(-6).toUpperCase()}`;
    const back = call.kind === 'not_delivered';
    const send = async (body, done) => {
        setBusy(true);
        try {
            const r = await base44.functions.invoke('manageDrivers', { restaurantId, orderId: call.order_id, ...body });
            if ((r?.data ?? r)?.success === false) throw new Error((r?.data ?? r).error);
            setHandled((s) => new Set([...s, ...calls.filter((m) => m.order_id === call.order_id).map((m) => m.id)]));
            setAnswering(null); setText('');
            if (done) toast.success(done);
            refetch();
        } catch (e) { toast.error(staffErrorMessage(e, 'That did not work. Please try again.')); }
        finally { setBusy(false); }
    };
    const seen = () => send({ action: 'readMessages' });
    const answer = (message) => { if (message.trim()) send({ action: 'sendMessage', driverId: call.driver_id, message: message.trim() }, `Sent to ${who}`); };
    const Icon = back ? Undo2 : MessageSquare;
    const small = 'h-12 px-4 rounded-xl text-base font-bold flex-shrink-0 disabled:opacity-50';

    return (
        <div role="alert" className="flex-shrink-0 px-4 pt-3">
            <div className={`rounded-2xl text-white px-4 py-2 space-y-2 ${back ? 'bg-rose-800' : 'bg-teal-800'}`}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <Icon className="h-6 w-6 flex-shrink-0" aria-hidden="true" />
                    <div className="flex-1 min-w-[200px]">
                        <p className="text-sm font-semibold leading-snug">{back ? `${who} is bringing ${about} back` : `${who} asks about ${about}`}, {time(call)}{calls.length > 1 ? ` (+${calls.length - 1} more)` : ''}</p>
                        <p className="text-lg font-extrabold leading-snug break-words">{call.message}</p>
                    </div>
                    {back
                        ? onOpenOrder && <button type="button" disabled={busy} onClick={() => { onOpenOrder(call.order_id); seen(); }} className={`${small} bg-white text-rose-900 hover:bg-rose-50`}>See the order</button>
                        : !answering && <button type="button" disabled={busy} onClick={() => setAnswering(call.order_id)} className={`${small} bg-white text-teal-900 hover:bg-teal-50`}>Answer</button>}
                    <button type="button" disabled={busy} onClick={seen} className={`${small} border-2 border-white/60 hover:bg-white/10`}>Seen</button>
                </div>
                {answering && !back && (
                    <form onSubmit={(e) => { e.preventDefault(); answer(text); }} className="flex flex-wrap items-center gap-2 pb-1">
                        {ANSWERS.map((a) => <button key={a} type="button" disabled={busy} onClick={() => answer(a)} className={`${small} bg-white/15 hover:bg-white/25`}>{a}</button>)}
                        <input aria-label={`Answer to ${who}`} placeholder="Or write your own" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} className="h-12 min-w-[180px] flex-1 rounded-xl bg-white px-4 text-base font-semibold text-gray-900 placeholder:text-gray-500" />
                        <button type="submit" aria-label="Send" disabled={busy || !text.trim()} className={`${small} bg-white text-teal-900`}><Send className="h-5 w-5" aria-hidden="true" /></button>
                    </form>
                )}
            </div>
        </div>
    );
}
