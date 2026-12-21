/**
 * KioskScanToPay — the "Scan to Pay" screen.
 *
 * Shows a QR code. The customer scans it with their phone camera, a Stripe page
 * opens, and they pay with Apple Pay, Google Pay or a card. This screen only
 * WATCHES: the order is made on the server once Stripe confirms the money
 * (kioskQrPayment + stripeWebhook), so nothing here can mark an order paid.
 *
 * Phases:
 *   starting      asking the server for a payment page
 *   showing       QR on screen, counting down (5 minutes)
 *   paid          Stripe has the money, the order is being made
 *   expired       the QR timed out unpaid
 *   refunded      paid, but the order could not be made (money sent back)
 *   failed        could not start / could not cancel
 *
 * Leaving this screen (Back, Pay at the counter instead, time out) always asks
 * the server to cancel first. If the customer paid in that same moment, the
 * server says 'paid' and we stay to finish the order - never a counter order too.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { base44 } from '@/api/base44Client';
import { AlertTriangle, Banknote, CheckCircle2, Clock, Loader2, RotateCcw, Smartphone, XCircle } from 'lucide-react';
import { usePosV2 } from '@/lib/PosDesignContext';
import { useMoney } from '@/lib/MoneyContext';
import { functionErrorMessage } from '@/lib/kiosk-payment';
import { KioskButton, KioskState } from './v2/KioskUI';
import { scanToPayPollPlan, secondsLeft, formatCountdown } from '@/lib/kiosk-scan-to-pay';

const POLL_MS = 2500;
const SLOW_AFTER_MS = 45_000;   // paid but no order yet: tell the customer not to pay again

export default function KioskScanToPay({ cart, orderType, selectedTable, restaurantId, allowCounter, onPaid, onPayAtCounter, onCancel }) {
    const v2 = usePosV2();
    const { money } = useMoney();
    const [phase, setPhase] = useState('starting');
    const [payment, setPayment] = useState(null);      // { ref, url, amount, qr_expires_at }
    const [qrImage, setQrImage] = useState(null);
    const [now, setNow] = useState(Date.now());
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);
    const [paidAt, setPaidAt] = useState(null);

    const refRef = useRef(null);
    const doneRef = useRef(false);        // order handed on, or customer sent elsewhere
    const pollCount = useRef(0);
    const polling = useRef(false);
    const started = useRef(false);

    const call = (action, extra = {}) => base44.functions.invoke('kioskQrPayment', { action, restaurantId, ...extra })
        .then((r) => r?.data || r);

    // ── start ────────────────────────────────────────────────────────────────
    const start = useCallback(async () => {
        setPhase('starting'); setMessage(''); setQrImage(null); setPayment(null); setPaidAt(null);
        doneRef.current = false; refRef.current = null; pollCount.current = 0;
        try {
            const res = await call('start', {
                orderType: orderType === 'dine_in' ? 'dine_in' : 'takeaway',
                selectedTable: selectedTable ? { id: selectedTable.id, table_number: selectedTable.table_number } : null,
                items: cart.map((item) => ({
                    menu_item_id: item.menu_item_id || item.id,
                    name: item.name,
                    quantity: item.quantity,
                    customizations: item.customizations || {},
                    itemQuantities: item.itemQuantities || {},
                })),
            });
            if (!res?.success || !res?.url || !res?.ref) throw Object.assign(new Error('start failed'), { data: res });
            refRef.current = res.ref;
            setPayment(res);
            setQrImage(await QRCode.toDataURL(res.url, { width: 560, margin: 1, errorCorrectionLevel: 'M' }));
            setPhase('showing');
        } catch (err) {
            setMessage(functionErrorMessage(err, 'Phone payment is not available right now. Please pay at the counter.'));
            setPhase('failed');
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cart, orderType, selectedTable, restaurantId]);

    useEffect(() => {
        if (started.current) return;
        started.current = true;
        start();
    }, [start]);

    // ── what a status answer means for the screen ───────────────────────────
    const apply = useCallback((res) => {
        if (!res || doneRef.current) return;
        if (res.status === 'order_created' && res.order) {
            doneRef.current = true;
            onPaid(res.order);
        } else if (res.status === 'paid' || res.status === 'creating_order') {
            setPhase('paid');
            setPaidAt((t) => t || Date.now());
        } else if (res.status === 'refunded' || res.status === 'needs_review') {
            doneRef.current = true;
            setMessage(res.message || 'Your payment could not be used for this order. Please ask a member of staff.');
            setPhase('refunded');
        } else if (res.status === 'expired' || res.status === 'cancelled') {
            setPhase((p) => (p === 'paid' ? p : 'expired'));
        }
    }, [onPaid]);

    // ── poll while the QR is up or the order is being made ──────────────────
    useEffect(() => {
        if (phase !== 'showing' && phase !== 'paid') return undefined;
        const tick = async () => {
            setNow(Date.now());
            if (polling.current || !refRef.current || doneRef.current) return;
            const plan = scanToPayPollPlan(pollCount.current++, POLL_MS);
            if (!plan.poll) return;
            polling.current = true;
            try {
                apply(await call('status', { ref: refRef.current, check: plan.checkStripe }));
            } catch { /* a missed poll is fine; the next one tries again */ }
            finally { polling.current = false; }
        };
        const id = setInterval(tick, 1000);
        return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [phase, apply]);

    // ── leaving: always cancel first, and believe the answer ────────────────
    const cancelThen = useCallback(async (reason, next) => {
        if (busy) return;
        const ref = refRef.current;
        if (!ref) { doneRef.current = true; next(); return; }
        setBusy(true);
        try {
            const res = await call('cancel', { ref, reason });
            if (res?.status === 'paid' || res?.status === 'order_created' || res?.status === 'creating_order') {
                apply(res);           // they paid in that moment: finish this order instead
                return;
            }
            if (res?.status === 'refunded' || res?.status === 'needs_review') { apply(res); return; }
            doneRef.current = true;
            next(res);
        } catch (err) {
            // Not sure the phone page is dead, so do NOT send them to pay again.
            setMessage(functionErrorMessage(err, 'Could not cancel the phone payment. Please try again.'));
            setPhase('failed');
        } finally {
            setBusy(false);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [busy, apply]);

    // Countdown reached zero: cancel the page, then show "time ran out".
    const left = payment ? secondsLeft(payment.qr_expires_at, now) : null;
    useEffect(() => {
        if (phase === 'showing' && left === 0 && !busy) {
            cancelThen('timeout', () => { doneRef.current = false; setPhase('expired'); });
        }
    }, [phase, left, busy, cancelThen]);

    // Leaving the kiosk screen some other way (staff exit, reload): best effort.
    useEffect(() => () => {
        if (!doneRef.current && refRef.current) {
            base44.functions.invoke('kioskQrPayment', { action: 'cancel', restaurantId, ref: refRef.current, reason: 'left' }).catch(() => {});
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const toCounter = () => cancelThen('switch', () => onPayAtCounter());
    const back = () => cancelThen('back', () => onCancel());
    const slow = phase === 'paid' && paidAt && Date.now() - paidAt > SLOW_AFTER_MS;
    const refLabel = payment?.ref ? payment.ref.slice(-8).toUpperCase() : '';

    // ── screens ──────────────────────────────────────────────────────────────
    const counterBtn = allowCounter && (
        <Btn v2={v2} icon={Banknote} disabled={busy} onClick={toCounter}>Pay at the counter instead</Btn>
    );

    if (phase === 'starting') {
        return <Screen v2={v2} busy title="Getting your payment code ready" text="One moment, please." />;
    }

    if (phase === 'paid') {
        return (
            <Screen v2={v2} icon={CheckCircle2} tone="success" title="Payment received" text="Placing your order now. There is no need to pay again."
                footer={<span className="inline-flex items-center gap-2"><Loader2 className="h-5 w-5 animate-spin" />Placing your order</span>}
                note={slow ? <>This is taking longer than usual. Your payment is safe - please do not pay again. If nothing happens, speak to a member of staff and quote <span className="font-mono">{refLabel}</span>.</> : null} />
        );
    }

    if (phase === 'refunded') {
        return (
            <Screen v2={v2} icon={AlertTriangle} tone="warning" title="Your order could not be placed" text={message}
                note={refLabel ? <>Reference for staff: <span className="font-mono">{refLabel}</span></> : null}
                actions={<Btn v2={v2} onClick={() => onCancel()}>Back to my order</Btn>} />
        );
    }

    if (phase === 'expired') {
        return (
            <Screen v2={v2} icon={Clock} tone="warning" title="The payment code timed out" text="No money has been taken."
                actions={<>
                    <Btn v2={v2} onClick={() => onCancel()}>Back</Btn>
                    {allowCounter && <Btn v2={v2} icon={Banknote} onClick={() => onPayAtCounter()}>Pay at the counter</Btn>}
                    <Btn v2={v2} primary icon={RotateCcw} onClick={start}>Show a new code</Btn>
                </>} />
        );
    }

    if (phase === 'failed') {
        // After a failed cancel the old page may still be payable: keep watching it.
        const stillLive = !!refRef.current && !doneRef.current;
        return (
            <Screen v2={v2} icon={XCircle} tone="danger" title={stillLive ? 'Something went wrong' : 'Phone payment is not available'} text={message}
                actions={<>
                    {stillLive
                        ? <Btn v2={v2} primary icon={RotateCcw} disabled={busy} onClick={back}>Try again</Btn>
                        : <Btn v2={v2} onClick={() => onCancel()}>Back</Btn>}
                    {!stillLive && allowCounter && <Btn v2={v2} primary icon={Banknote} onClick={() => onPayAtCounter()}>Pay at the counter</Btn>}
                </>} />
        );
    }

    // showing
    return (
        <Shell v2={v2}>
            <h1 className="text-4xl md:text-5xl font-extrabold tracking-tight text-center">Scan to pay with your phone</h1>
            <p className={`mt-3 text-xl md:text-2xl font-medium text-center max-w-2xl ${v2 ? 'text-pos-muted' : 'text-gray-400'}`}>
                Open your phone camera and point it at the code. Pay with Apple Pay, Google Pay or a card.
            </p>
            <div className="mt-8 rounded-[28px] bg-white p-5 shadow-xl">
                {qrImage
                    ? <img src={qrImage} alt="QR code to pay on your phone" width={360} height={360} className="w-[360px] h-[360px]" />
                    : <div className="w-[360px] h-[360px] flex items-center justify-center"><Loader2 className="h-10 w-10 animate-spin text-gray-400" /></div>}
            </div>
            <div className="mt-6 flex items-center gap-6">
                <p className="text-5xl font-extrabold tabular-nums">{money(payment?.amount ?? 0)}</p>
                <p className={`inline-flex items-center gap-2 text-xl font-bold tabular-nums ${left !== null && left <= 60 ? 'text-orange-500' : v2 ? 'text-pos-muted' : 'text-gray-400'}`} aria-live="polite">
                    <Clock className="h-6 w-6" aria-hidden="true" />{formatCountdown(left ?? 0)}
                </p>
            </div>
            <p className={`mt-3 inline-flex items-center gap-2 text-base font-medium ${v2 ? 'text-pos-muted' : 'text-gray-500'}`}>
                <Smartphone className="h-5 w-5" aria-hidden="true" />Keep this screen open until your order number appears.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-4 w-full max-w-xl">
                <Btn v2={v2} disabled={busy} onClick={back}>Back</Btn>
                {counterBtn}
            </div>
        </Shell>
    );
}

// ── small layout helpers: new kiosk design, or the classic dark one ─────────
function Shell({ v2, children }) {
    return (
        <div className={v2
            ? 'min-h-screen bg-pos-ground text-pos-text flex flex-col items-center justify-center px-8 py-10'
            : 'min-h-screen bg-gray-950 text-white flex flex-col items-center justify-center px-8 py-10'}>
            {children}
        </div>
    );
}

function Screen({ v2, ...props }) {
    if (v2) return <KioskState {...props} />;
    const { icon: Icon, title, text, note, actions, footer, busy } = props;
    return (
        <Shell v2={false}>
            {busy
                ? <div className="w-24 h-24 rounded-full border-4 border-orange-500/30 border-t-orange-500 animate-spin mb-8" role="status" aria-label="Please wait" />
                : Icon && <div className="w-28 h-28 rounded-3xl bg-white/5 border border-white/10 flex items-center justify-center mb-8"><Icon className="h-14 w-14 text-orange-400" /></div>}
            <h2 className="text-3xl font-black mb-3 text-center">{title}</h2>
            {text && <p className="text-gray-400 text-lg max-w-md text-center">{text}</p>}
            {note && <div className="mt-6 max-w-md rounded-2xl bg-yellow-500/10 border border-yellow-500/30 px-6 py-4 text-yellow-300 text-sm font-medium">{note}</div>}
            {actions && <div className="mt-10 flex flex-wrap justify-center gap-4 w-full max-w-xl">{actions}</div>}
            {footer && <p className="mt-6 text-gray-500 text-sm">{footer}</p>}
        </Shell>
    );
}

function Btn({ v2, primary, icon, className, children, ...rest }) {
    if (v2) return <KioskButton variant={primary ? 'primary' : 'secondary'} size="lg" className={`flex-1 ${className || ''}`} icon={icon} {...rest}>{children}</KioskButton>;
    const Icon = icon;
    return (
        <button type="button" className={`flex-1 min-w-[180px] inline-flex items-center justify-center gap-2 font-bold py-4 px-6 rounded-2xl transition-colors disabled:opacity-40 ${primary ? 'bg-orange-500 hover:bg-orange-600 text-white' : 'bg-gray-800 hover:bg-gray-700 text-white'} ${className || ''}`} {...rest}>
            {Icon && <Icon className="h-5 w-5" aria-hidden="true" />}{children}
        </button>
    );
}
