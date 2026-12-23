import React, { useEffect, useState } from 'react';
import { MessageSquare, X } from 'lucide-react';
import { playMessage } from '@/lib/posSound';
import { orderLabel, toAlert } from '@/lib/order-messages';

const REPEAT_MS = 20000;

/**
 * Rings and shows a banner when a customer sends a message, whichever screen the till is
 * on. Blue, below the red new-order banner, with its own chime, so staff can tell the two
 * apart by ear. It rings until someone opens the message (on any till, tablet or
 * dashboard) or closes the banner; the Messages badge stays until it is read.
 */
export default function POSMessageAlert({ unread, onOpen, belowTabs = false }) {
    const [dismissed, setDismissed] = useState(() => new Set());
    const waiting = toAlert(unread, dismissed);
    const newest = waiting[0];

    useEffect(() => {
        if (!newest?.id) return undefined;
        playMessage();
        const timer = setInterval(playMessage, REPEAT_MS);
        return () => clearInterval(timer);
    }, [newest?.id]);

    if (!newest) return null;
    const more = waiting.length - 1;

    return (
        <div role="alert" className={`fixed inset-x-0 ${belowTabs ? 'top-32' : 'top-20'} z-[290] flex justify-center px-4 pointer-events-none`}>
            <div className="pointer-events-auto w-full max-w-2xl rounded-2xl border-2 border-blue-400 bg-blue-700 text-white shadow-2xl flex items-center gap-3 px-4 py-3">
                <MessageSquare className="h-6 w-6 shrink-0" aria-hidden="true" />
                <div className="flex-1 min-w-0">
                    <p className="font-bold text-base leading-tight">
                        Customer message · {orderLabel(null, newest.order_id)}{more > 0 ? ` (+${more} more)` : ''}
                    </p>
                    <p className="text-sm truncate">{newest.message}</p>
                </div>
                <button type="button" onClick={() => onOpen(newest.order_id)}
                    className="h-11 px-4 rounded-xl bg-white text-blue-800 font-bold text-sm shrink-0 hover:bg-blue-50">
                    Read and reply
                </button>
                <button type="button" aria-label="Close message alert" title="Silence until the next message"
                    onClick={() => setDismissed((d) => new Set([...d, ...waiting.map((m) => m.id)]))}
                    className="h-11 w-11 rounded-xl flex items-center justify-center shrink-0 hover:bg-white/10">
                    <X className="h-5 w-5" aria-hidden="true" />
                </button>
            </div>
        </div>
    );
}
