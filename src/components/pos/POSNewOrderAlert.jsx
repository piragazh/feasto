import React, { useEffect, useRef, useState, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { Bell, Clock, X, ArrowRight } from 'lucide-react';
import { playAlert, getSoundSettings, primeAudioOnFirstGesture } from '@/lib/posSound';
import { isAwaitingKioskPayment, needsCashierAttention } from '@/lib/kiosk-payment';
import { alertsFor, orderTime } from '@/lib/old-orders';
import { useMoney } from '@/lib/MoneyContext';

/**
 * Alerts the cashier when a NEW online order arrives.
 *
 * Design notes:
 *  - Runs at the POS root, not inside the Queue tab, because the whole point is
 *    to catch an order while the cashier is on some other screen.
 *  - Only orders that are BOTH pending and not from this till raise the alert
 *    (order_source 'pos' is excluded). Kiosk orders alert ONLY while waiting to
 *    be paid at the counter: a customer is standing at the till with an order
 *    number. A kiosk order already paid by card never alerts.
 *  - The first poll only records what already exists; it does not alert. Without
 *    that, opening the POS mid-service would fire for every historic pending
 *    order at once.
 *  - The tone repeats on an interval rather than playing once, because a single
 *    beep is easily missed in a busy kitchen. It stops as soon as the order is
 *    acknowledged or leaves pending (i.e. someone accepted it anywhere).
 *  - It takes a row of its own under the menu. It used to float over the top of
 *    the screen, where it hid Sales, Orders and the order type until someone
 *    closed it - and could be tapped over a payment that was still saving.
 *  - An order nobody accepted on an earlier day is shown quietly, without the
 *    bell and not as "new" (src/lib/old-orders.js). It used to ring every time a
 *    till opened, for as long as it was left.
 */
const POLL_MS = 10000;
const REPEAT_TONE_MS = 8000;
const isPaid = (o) => ['payment_confirmed', 'paid_card'].includes(o?.payment_status);

/**
 * The restaurant's uploaded notification sound, if one is configured
 * (SystemSettings.notification_sound_url - set via Notification Sound Manager).
 * A real recorded tone cuts through kitchen noise far better than a synthesised
 * beep, so it is preferred; the oscillator in posSound is the fallback for
 * restaurants that never uploaded one, and for when the file fails to load.
 */
async function fetchAlertSoundUrl() {
    try {
        const rows = await base44.entities.SystemSettings.filter({ setting_key: 'notification_sound_url' });
        return rows?.[0]?.setting_value || null;
    } catch {
        return null;
    }
}

export default function POSNewOrderAlert({ restaurantId, onGoToQueue, onCountChange }) {
    const { money } = useMoney();
    const [pendingOrders, setPendingOrders] = useState([]);
    const seenRef = useRef(null);          // null = first poll not done yet
    const dismissedRef = useRef(new Set()); // ids the cashier explicitly dismissed
    const toneTimerRef = useRef(null);
    const audioRef = useRef(null);

    useEffect(() => {
        let cancelled = false;
        fetchAlertSoundUrl().then(url => {
            if (cancelled || !url) return;
            const a = new Audio(url);
            a.preload = 'auto';
            audioRef.current = a;
            // Unlock playback on the first tap so a later timer-driven alert
            // isn't blocked by the browser's autoplay policy.
            primeAudioOnFirstGesture(a);
        });
        const stopPriming = primeAudioOnFirstGesture(null);
        return () => { cancelled = true; stopPriming(); };
    }, []);

    const poll = useCallback(async () => {
        if (!restaurantId) return;
        try {
            const orders = await base44.entities.Order.filter(
                { restaurant_id: restaurantId, status: 'pending' }, '-created_date', 50
            );
            // Inbound online / third-party orders, plus kiosk orders waiting to be
            // paid at the counter. Nothing raised at this till, and no kiosk order
            // already paid by card - neither needs a cashier.
            const inbound = (orders || []).filter(needsCashierAttention);

            if (seenRef.current === null) {
                // First run: prime the baseline, alert for nothing.
                seenRef.current = new Set(inbound.map(o => o.id));
                return;
            }

            const fresh = inbound.filter(
                o => !seenRef.current.has(o.id) && !dismissedRef.current.has(o.id)
            );
            if (fresh.length > 0) {
                fresh.forEach(o => seenRef.current.add(o.id));
            }
            // Anything still pending and not dismissed keeps the alert up.
            setPendingOrders(inbound.filter(o => !dismissedRef.current.has(o.id)));
            // The badge reflects ALL waiting orders, including dismissed ones -
            // dismissing silences the noise, it does not mean the order is dealt with.
            onCountChange?.(inbound.length);
        } catch {
            // Polling failure is non-fatal - offline handling lives elsewhere.
        }
    }, [restaurantId]);

    useEffect(() => {
        poll();
        const id = setInterval(poll, POLL_MS);
        // Poll immediately when the terminal wakes or is brought back to the
        // foreground. Timers are throttled or suspended while a tab is hidden or
        // a device is asleep, so without this the first thing a returning
        // cashier sees is up to POLL_MS of staleness - on the one screen where
        // "an order arrived while you were away" is the entire point.
        const onVisible = () => { if (!document.hidden) poll(); };
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', onVisible);
        return () => {
            clearInterval(id);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('focus', onVisible);
        };
    }, [poll]);

    // Judged on every poll, so an order left overnight stops ringing by itself.
    const { ringing, old } = alertsFor(pendingOrders);

    // Repeating tone while at least one order is waiting.
    useEffect(() => {
        if (ringing.length === 0) {
            if (toneTimerRef.current) { clearInterval(toneTimerRef.current); toneTimerRef.current = null; }
            return undefined;
        }
        const ring = () => {
            const { enabled, volume } = getSoundSettings();
            if (!enabled) return;
            const a = audioRef.current;
            if (a) {
                a.currentTime = 0;
                a.volume = Math.min(1, Math.max(0, volume));
                // Autoplay can be refused until the page has had a user gesture;
                // fall back to the oscillator, which is started from the same
                // (already-interacted) page context.
                a.play().catch(() => playAlert());
            } else {
                playAlert();
            }
        };
        ring();
        toneTimerRef.current = setInterval(ring, REPEAT_TONE_MS);
        return () => {
            if (toneTimerRef.current) { clearInterval(toneTimerRef.current); toneTimerRef.current = null; }
        };
    }, [ringing.length]);

    if (pendingOrders.length === 0) return null;

    const dismissAll = () => {
        pendingOrders.forEach(o => dismissedRef.current.add(o.id));
        setPendingOrders([]);
    };

    if (ringing.length === 0) {
        const last = old.find(isPaid) || old[0];
        const unpaidKiosk = old.every(isAwaitingKioskPayment);
        const what = `${unpaidKiosk ? 'kiosk ' : ''}order${old.length === 1 ? '' : 's'} not ${unpaidKiosk ? 'paid' : 'accepted'}`;
        return (
            <div
                role="status"
                data-old-orders
                className="flex-shrink-0 px-4 pt-3"
            >
                <div className="rounded-2xl border-2 border-amber-400 bg-amber-50 text-amber-950">
                    <div className="flex items-center gap-3 px-4 py-1.5">
                        <Clock className="h-6 w-6 shrink-0 text-amber-700" />
                        <div className="flex-1 min-w-0">
                            <p className="font-bold text-base leading-tight">{old.length === 1 ? `Old ${what}` : `${old.length} old ${what}`}</p>
                            <p className="text-xs truncate">
                                {last.order_number ? `#${last.order_number} · ` : ''}
                                {money(Number(last.total || 0))}
                                {` · from ${new Date(orderTime(last)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`}
                                {/* Someone's money is in this one: it needs sending out or refunding. */}
                                {isPaid(last) ? <strong> · already paid</strong> : ''}
                                {old.length > 1 ? ` (+${old.length - 1} more)` : ''}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => { onGoToQueue?.(); }}
                            className="h-11 px-4 rounded-xl bg-amber-900 text-white font-bold text-sm flex items-center gap-1.5 hover:bg-amber-950 transition-colors shrink-0"
                        >
                            View in Queue <ArrowRight className="h-4 w-4" />
                        </button>
                        <button
                            type="button"
                            onClick={dismissAll}
                            aria-label="Dismiss reminder"
                            title="Hide until the till is next opened"
                            className="h-11 w-11 rounded-xl hover:bg-amber-100 flex items-center justify-center shrink-0"
                        >
                            <X className="h-5 w-5" />
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    const count = ringing.length;
    const newest = ringing[0];

    // Say what the cashier actually has to do. A kiosk customer is standing at
    // the counter waiting to pay; an online order needs accepting.
    const kioskCount = ringing.filter(isAwaitingKioskPayment).length;
    const newestIsKiosk = isAwaitingKioskPayment(newest);
    const title = kioskCount === count
        ? (count === 1 ? 'Kiosk order \u2014 customer paying at counter' : `${count} kiosk orders to take payment for`)
        : kioskCount === 0
            ? (count === 1 ? 'New online order' : `${count} new online orders`)
            : `${count} new orders (${kioskCount} to pay at counter)`;

    return (
        <div
            role="alert"
            className="flex-shrink-0 px-4 pt-3"
        >
            <div className="rounded-2xl border-2 border-red-500 bg-red-600 animate-pulse-alert">
                <div className="flex items-center gap-3 px-4 py-1.5">
                    <Bell className="h-6 w-6 text-white shrink-0" />
                    <div className="flex-1 min-w-0 text-white">
                        <p className="font-bold text-base leading-tight">
                            {title}
                        </p>
                        <p className="text-xs opacity-90 truncate">
                            {newest.order_number ? `#${newest.order_number} · ` : ''}
                            {money(Number(newest.total || 0))}
                            {newestIsKiosk
                                ? ' · pay at counter'
                                : (newest.order_type ? ` · ${String(newest.order_type).replace(/_/g, ' ')}` : '')}
                            {count > 1 ? ` (+${count - 1} more)` : ''}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={() => { onGoToQueue?.(); }}
                        className="h-11 px-4 rounded-xl bg-white text-red-700 font-bold text-sm flex items-center gap-1.5 hover:bg-red-50 transition-colors shrink-0"
                    >
                        {newestIsKiosk ? 'Take payment' : 'View in Queue'} <ArrowRight className="h-4 w-4" />
                    </button>
                    <button
                        type="button"
                        onClick={dismissAll}
                        aria-label="Dismiss alert"
                        title="Silence until the next order"
                        className="h-11 w-11 rounded-xl text-white/80 hover:text-white hover:bg-white/10 flex items-center justify-center shrink-0"
                    >
                        <X className="h-5 w-5" />
                    </button>
                </div>
            </div>
        </div>
    );
}
