/**
 * KioskPaid — where the customer's phone lands after paying a kiosk order with
 * Scan to Pay (Stripe success_url / cancel_url).
 *
 * It shows the order number as soon as the server has made the order, so the
 * customer still has it if the kiosk screen was closed or restarted meanwhile.
 * Read-only: it asks kioskQrPayment for the status of one random reference.
 */
import React, { useEffect, useRef, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { CheckCircle2, Clock, AlertTriangle, Loader2 } from 'lucide-react';
import { phoneMessage } from '@/lib/kiosk-scan-to-pay';

const POLL_MS = 3000;
const GIVE_UP_MS = 3 * 60 * 1000;
const FINAL = ['order_created', 'refunded', 'needs_review', 'cancelled', 'expired'];

export default function KioskPaid() {
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('ref') || '';
    const restaurantId = params.get('restaurant_id') || '';
    const cancelledHere = params.get('cancelled') === '1';

    const [status, setStatus] = useState(null);
    const [order, setOrder] = useState(null);
    const [gaveUp, setGaveUp] = useState(false);
    const startedAt = useRef(Date.now());

    useEffect(() => {
        if (!ref || !restaurantId) return undefined;
        let stop = false;
        let timer = null;
        const poll = async () => {
            try {
                const res = await base44.functions.invoke('kioskQrPayment', { action: 'status', restaurantId, ref, check: true });
                const data = res?.data || res;
                if (stop) return;
                setStatus(data?.status || null);
                if (data?.order) setOrder(data.order);
                if (FINAL.includes(data?.status)) return;
            } catch { /* try again */ }
            if (Date.now() - startedAt.current > GIVE_UP_MS) { setGaveUp(true); return; }
            timer = setTimeout(poll, POLL_MS);
        };
        poll();
        return () => { stop = true; clearTimeout(timer); };
    }, [ref, restaurantId]);

    const shown = !status && cancelledHere ? 'cancelled' : status;
    const msg = phoneMessage(shown);
    const Icon = msg.tone === 'success' ? CheckCircle2 : msg.tone === 'warning' ? AlertTriangle : shown ? Clock : Loader2;
    const iconColour = msg.tone === 'success' ? 'text-green-600 bg-green-50' : msg.tone === 'warning' ? 'text-amber-600 bg-amber-50' : 'text-gray-500 bg-gray-100';

    return (
        <main className="min-h-screen bg-gray-50 flex items-center justify-center px-6 py-12">
            <div className="w-full max-w-sm bg-white rounded-3xl shadow-sm border border-gray-100 p-8 text-center">
                <div className={`mx-auto w-16 h-16 rounded-2xl flex items-center justify-center ${iconColour}`}>
                    <Icon className={`h-8 w-8 ${!shown ? 'animate-spin' : ''}`} aria-hidden="true" />
                </div>
                <h1 className="mt-5 text-2xl font-extrabold text-gray-900">{msg.title}</h1>
                {order?.order_number && (
                    <div className="mt-5 rounded-2xl bg-gray-50 border border-gray-100 py-5">
                        <p className="text-sm font-semibold text-gray-500">Your order number</p>
                        <p className="mt-1 text-5xl font-extrabold tracking-tight text-gray-900 tabular-nums">{order.order_number}</p>
                        {order.restaurant_name && <p className="mt-2 text-sm text-gray-500">{order.restaurant_name}</p>}
                    </div>
                )}
                <p className="mt-5 text-base text-gray-600">{msg.text}</p>
                {gaveUp && shown !== 'order_created' && (
                    <p className="mt-4 text-sm text-gray-500">Your number will also show on the kiosk screen. If you can&apos;t see it, please ask a member of staff.</p>
                )}
                {(!ref || !restaurantId) && (
                    <p className="mt-4 text-sm text-gray-500">This page is missing its payment details. Please check the kiosk screen.</p>
                )}
            </div>
        </main>
    );
}
