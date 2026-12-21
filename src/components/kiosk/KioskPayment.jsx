/**
 * KioskPayment — Hardened payment state machine
 *
 * SECURITY INVARIANT:
 *   A card order is ONLY created with status='confirmed' when paymentState === 'authorized'.
 *   The order creation path checks this server-side via the transaction_id field being present.
 *   There is NO manual "Payment Complete" button.
 *
 * Payment states:
 *   idle              → method selected, not yet started
 *   initiating_payment → calling processCardTerminal backend
 *   awaiting_card     → backend request sent, waiting for terminal response
 *   processing        → terminal is actively processing the card
 *   authorized        → terminal returned success + transaction_id
 *   declined          → terminal declined the card
 *   cancelled         → user cancelled at terminal or pressed Back
 *   timeout           → 90s elapsed without terminal response
 *   failed            → backend/network error
 */

import React, { useState, useEffect, useRef } from 'react';
import { base44 } from '@/api/base44Client';
import {
    ArrowLeft, CreditCard, Banknote, CheckCircle2, Loader2,
    XCircle, AlertTriangle, Clock, RotateCcw, ShieldCheck, UserRound, Printer, QrCode
} from 'lucide-react';
import KioskScanToPay from './KioskScanToPay';
import { defaultKioskMethod, kioskMethodOrder } from '@/lib/kiosk-scan-to-pay';
import { StaffHelpBanner } from './KioskStaffHelp';
import { usePosV2 } from '@/lib/PosDesignContext';
import { KioskButton, KioskFigure, KioskState, KioskTopBar } from './v2/KioskUI';
import { toast } from 'sonner';
import { printWithCentralizedConfig } from '@/lib/printUtils';
import { getKioskPaymentOptions } from '@/lib/kioskTerminalReadiness';
import { functionErrorMessage } from '@/lib/kiosk-payment';
import { useMoney } from '@/lib/MoneyContext';
import { hasCardPayments } from '@/lib/region';

// Hard timeout: if terminal hasn't responded in 90 seconds, treat as timeout
const TERMINAL_TIMEOUT_MS = 90_000;

// Prevent duplicate payment attempts: lock for 3s after any terminal attempt
const RETRY_LOCK_MS = 3_000;

// sessionStorage key — persists across page reload within same tab
const SESSION_KEY = 'kiosk_payment_in_progress';

/** Write a sentinel so that a mid-payment page reload can detect an interrupted session. */
function markPaymentInProgress(transactionRef, amount) {
    try {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify({
            transactionRef,
            amount,
            startedAt: Date.now(),
        }));
    } catch { /* ignore */ }
}

/** Clear the sentinel when payment resolves (success, decline, cancel, or timeout). */
function clearPaymentInProgress() {
    try { sessionStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
}

/** Returns interrupted payment info if a reload happened mid-payment, else null. */
function getInterruptedPayment() {
    try {
        const raw = sessionStorage.getItem(SESSION_KEY);
        if (!raw) return null;
        return JSON.parse(raw);
    } catch { return null; }
}

export default function KioskPayment({
    cart, cartTotal, orderType, restaurant, restaurantId,
    selectedTable, onBack, onOrderPlaced
}) {
    const { money } = useMoney();
    const v2 = usePosV2();
    // No card provider in the restaurant's country (src/lib/region.js) = counter only.
    const kioskCardAllowed = hasCardPayments(restaurant);
    const kioskConfig = restaurant?.kiosk_config || {};
    const terminalConfig = kioskConfig.card_terminal || null;

    // Derive payment options via shared readiness logic (same logic used in admin UI + tests)
    const paymentOptions = getKioskPaymentOptions(kioskConfig, { cardAllowed: kioskCardAllowed });
    const { showCard: allowCard, showCounter: allowCounter, showQr: allowQr, cardUnavailable, terminalReadiness } = paymentOptions;
    // Pay at the counter first, then Scan to Pay, then the card reader - and the
    // first one shown is selected when the screen opens.
    const [paymentMethod, setPaymentMethod] = useState(() => defaultKioskMethod(paymentOptions));
    const [paymentState, setPaymentState] = useState('idle');
    const [terminalResult, setTerminalResult] = useState(null); // { transaction_id, provider, timestamp, ... }
    const [errorMessage, setErrorMessage] = useState('');
    const [retryLocked, setRetryLocked] = useState(false);
    const [interruptedPayment, setInterruptedPayment] = useState(null); // detected on mount if reload happened

    const timeoutRef = useRef(null);
    const attemptIdRef = useRef(null); // guard stale responses from previous attempts

    const [printerWarning, setPrinterWarning] = useState(false);

    // Double-order protection for pay-at-counter. See placeCashOrder.
    const placingRef = useRef(false);
    const idempotencyKeyRef = useRef(null);
    // A different basket is a different order: it gets a fresh key.
    useEffect(() => { idempotencyKeyRef.current = null; }, [cartTotal, cart?.length]);


    // On mount: detect if a prior payment was interrupted by a reload
    useEffect(() => {
        const interrupted = getInterruptedPayment();
        if (interrupted) {
            // Stale if started >10 min ago (terminal definitely done either way)
            const ageMs = Date.now() - interrupted.startedAt;
            if (ageMs < 10 * 60 * 1000) {
                setInterruptedPayment(interrupted);
                setPaymentState('interrupted');
                setErrorMessage(
                    `A payment of ${money(Number(interrupted.amount))} may have been started ` +
                    `(ref: ${interrupted.transactionRef}) but the page reloaded before it finished. ` +
                    `Check the terminal — if payment went through, speak to staff before retrying.`
                );
            }
            clearPaymentInProgress();
        }
        return () => clearTimeout(timeoutRef.current);
    }, []);

    // ── Pay at Counter flow: hardened via backend function ───────────────────
    // SECURITY: No direct entity write. kioskCreateOrder recomputes all prices
    // from the live menu server-side and enforces kiosk business rules.
    const placeCashOrder = async () => {
        // Ignore a second tap IMMEDIATELY. setPaymentState('processing') hides
        // the button, but only on the next render - two taps in the same frame
        // both got through and created two identical orders.
        if (placingRef.current) return;
        placingRef.current = true;
        setPaymentState('processing');
        try {
            // One key per basket, reused on every retry. It used to be generated
            // here, fresh on every tap - so despite its comment it could never
            // match, and the server's duplicate check never fired.
            if (!idempotencyKeyRef.current) {
                idempotencyKeyRef.current = `kiosk-pac-${restaurantId.slice(-8)}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            }
            const iKey = idempotencyKeyRef.current;

            const response = await base44.functions.invoke('kioskCreateOrder', {
                restaurantId,
                orderType: orderType === 'dine_in' ? 'dine_in' : 'takeaway',
                idempotency_key: iKey,
                selectedTable: selectedTable ? {
                    id: selectedTable.id,
                    table_number: selectedTable.table_number,
                } : null,
                // Send menu_item_id references + customization choices only.
                // Server discards client-supplied price and recomputes from live menu.
                items: cart.map(item => ({
                    menu_item_id: item.menu_item_id || item.id, // Support both field names
                    name: item.name,
                    quantity: item.quantity,
                    customizations: item.customizations || {},
                    itemQuantities: item.itemQuantities || {},
                    // price intentionally omitted — server will recompute
                })),
            });

            const result = response?.data || response;

            if (!result?.success || !result?.order?.id) {
                const errMsg = result?.error || 'Failed to place order. Please try again.';
                // Release the guard so "Try again" works. The key is KEPT: if this
                // attempt actually reached the server, the retry returns that same
                // order instead of creating a second.
                placingRef.current = false;
                setPaymentState('failed');
                setErrorMessage(errMsg);
                return;
            }

            const placedOrder = { ...result.order, payment_method: 'pay_at_counter' };
            let didPrinterFail = false;
            try {
                const printResult = await printWithCentralizedConfig(placedOrder, restaurant, 'kiosk_order');
                didPrinterFail = printResult.printed.length === 0;
            } catch { didPrinterFail = true; }
            if (didPrinterFail) setPrinterWarning(true);
            onOrderPlaced(placedOrder, didPrinterFail);
        } catch (err) {
            // A network error may still have created the order - the key is kept,
            // so a retry is matched to it rather than duplicating it.
            placingRef.current = false;
            setPaymentState('failed');
            // functions.invoke THROWS on any non-2xx, so the server's reason
            // ("closed", "X is unavailable", "counter is very busy") arrives here,
            // not in result.error above. It was being replaced by the generic text.
            setErrorMessage(functionErrorMessage(err, 'Failed to place order. Please try again.'));
        }
    };

    // ── Card flow: must go through terminal ──────────────────────────────────
    const initiateCardPayment = async () => {
        if (retryLocked) return;
        if (paymentState === 'initiating_payment' || paymentState === 'awaiting_card' || paymentState === 'processing') return;

        // Generate a unique attempt ID — used to discard stale responses
        const thisAttemptId = `KP-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const transactionRef = `KIOSK-${restaurantId.slice(-6).toUpperCase()}-${Date.now()}`;
        attemptIdRef.current = thisAttemptId;

        setPaymentState('initiating_payment');
        setErrorMessage('');
        setTerminalResult(null);
        setInterruptedPayment(null);

        // Write reload-recovery sentinel BEFORE calling the terminal
        markPaymentInProgress(transactionRef, cartTotal);

        // Set hard timeout
        clearTimeout(timeoutRef.current);
        timeoutRef.current = setTimeout(() => {
            if (attemptIdRef.current === thisAttemptId) {
                clearPaymentInProgress();
                setPaymentState('timeout');
                setErrorMessage('The terminal did not respond in time. Check the terminal before retrying.');
                lockRetry();
            }
        }, TERMINAL_TIMEOUT_MS);

        try {
            setPaymentState('awaiting_card');

            const response = await base44.functions.invoke('processCardTerminal', {
                restaurantId,
                amount: cartTotal,
                terminalConfig: terminalConfig || {},
                transactionRef,
            });

            // Guard: discard if a newer attempt has started
            if (attemptIdRef.current !== thisAttemptId) return;

            clearTimeout(timeoutRef.current);
            const result = response?.data || response;

            if (result?.success && result?.status === 'approved') {
                clearPaymentInProgress(); // resolved — clear sentinel
                const authResult = {
                    transaction_id: result.transactionRef || transactionRef,
                    provider: terminalConfig?.provider || 'card_terminal',
                    authorization_timestamp: result.timestamp || new Date().toISOString(),
                    terminal_label: result.terminal || terminalConfig?.reader_label || 'terminal',
                };
                setTerminalResult(authResult);
                setPaymentState('authorized');
                await placeAuthorizedCardOrder(authResult);
            } else if (result?.status === 'declined') {
                clearPaymentInProgress();
                setPaymentState('declined');
                setErrorMessage(result.error || 'Card declined. Please try a different card.');
                lockRetry();
            } else {
                clearPaymentInProgress();
                setPaymentState('failed');
                setErrorMessage(result?.error || 'Payment could not be processed. Please try again.');
                lockRetry();
            }
        } catch (err) {
            if (attemptIdRef.current !== thisAttemptId) return;
            clearTimeout(timeoutRef.current);
            clearPaymentInProgress();
            setPaymentState('failed');
            setErrorMessage('Could not reach the payment terminal. Check your connection and try again.');
            lockRetry();
        }
    };

    // ── Create confirmed card order ONLY when authorized ─────────────────────
    // NOTE: Card terminal is currently simulated. When real SDK is wired into
    // processCardTerminal, this path also needs a dedicated backend function
    // (kioskCreateCardOrder) that verifies the transaction_id with the provider
    // before writing the order. For now it routes through the same hardened
    // kioskCreateOrder function with additional terminal auth fields in notes.
    const placeAuthorizedCardOrder = async (authResult) => {
        setPaymentState('processing');
        try {
            const iKey = `kiosk-card-${authResult.transaction_id}`;

            const response = await base44.functions.invoke('kioskCreateOrder', {
                restaurantId,
                orderType: orderType === 'dine_in' ? 'dine_in' : 'takeaway',
                idempotency_key: iKey,
                paymentMethod: 'card',
                paymentIntentId: authResult.transaction_id,
                terminalLabel: authResult.terminal_label,
                terminalProvider: authResult.provider,
                terminalAuthTimestamp: authResult.authorization_timestamp,
                selectedTable: selectedTable ? {
                    id: selectedTable.id,
                    table_number: selectedTable.table_number,
                } : null,
                items: cart.map(item => ({
                    menu_item_id: item.menu_item_id || item.id, // Support both field names
                    name: item.name,
                    quantity: item.quantity,
                    customizations: item.customizations || {},
                    itemQuantities: item.itemQuantities || {},
                })),
            });

            const result = response?.data || response;

            if (!result?.success || !result?.order?.id) {
                // CRITICAL: payment WAS authorized but order creation failed.
                // Do NOT retry payment. Show error with transaction ID for staff recovery.
                setPaymentState('failed');
                setErrorMessage(
                    `Payment was authorized (ref: ${authResult.transaction_id}) but the order could not be saved. ` +
                    `Please speak to a member of staff — do NOT pay again.`
                );
                return;
            }

            const placedOrder = { ...result.order };
            let didPrinterFail = false;
            try {
                const printResult = await printWithCentralizedConfig(placedOrder, restaurant, 'kiosk_order');
                didPrinterFail = printResult.printed.length === 0;
            } catch { didPrinterFail = true; }
            if (didPrinterFail) setPrinterWarning(true);
            onOrderPlaced(placedOrder, didPrinterFail);
        } catch (err) {
            setPaymentState('failed');
            setErrorMessage(
                `Payment was authorized (ref: ${authResult.transaction_id}) but the order could not be saved. ` +
                `Please speak to a member of staff — do NOT pay again.`
            );
        }
    };

    const lockRetry = () => {
        setRetryLocked(true);
        setTimeout(() => setRetryLocked(false), RETRY_LOCK_MS);
    };

    const handleCancel = () => {
        clearTimeout(timeoutRef.current);
        clearPaymentInProgress();
        attemptIdRef.current = null; // discard any in-flight response
        setPaymentState('idle');
        setErrorMessage('');
        setTerminalResult(null);
        setInterruptedPayment(null);
    };

    const handleProceed = () => {
        // Validate cart before proceeding
        if (!cart || cart.length === 0) {
            setErrorMessage('Your cart is empty');
            return;
        }
        const invalidItems = cart.filter(i => !i.id);
        if (invalidItems.length > 0) {
            setErrorMessage('Some items in your cart are invalid. Please go back and refresh your order.');
            return;
        }

        if (paymentMethod === 'cash') {
            placeCashOrder();
        } else if (paymentMethod === 'qr') {
            setErrorMessage('');
            setPaymentState('qr');
        } else {
            initiateCardPayment();
        }
    };

    // ── Scan to Pay: paid on the customer's phone; the server made the order ──
    const finishQrOrder = async (order) => {
        setPaymentState('processing');
        const placedOrder = { ...order };
        let didPrinterFail = false;
        try {
            const printResult = await printWithCentralizedConfig(placedOrder, restaurant, 'kiosk_order');
            didPrinterFail = printResult.printed.length === 0;
        } catch { didPrinterFail = true; }
        if (didPrinterFail) setPrinterWarning(true);
        onOrderPlaced(placedOrder, didPrinterFail);
    };

    if (paymentState === 'qr') {
        return (
            <KioskScanToPay
                cart={cart}
                orderType={orderType}
                selectedTable={selectedTable}
                restaurantId={restaurantId}
                allowCounter={allowCounter}
                onPaid={finishQrOrder}
                onPayAtCounter={() => { setPaymentMethod('cash'); setPaymentState('idle'); placeCashOrder(); }}
                onCancel={() => setPaymentState('idle')}
            />
        );
    }

    // ── New design: the same states, drawn with the kiosk's new look ─────────
    // Every button calls the same handler as the classic screen below.
    if (v2) {
        const retry = () => { setPaymentState('idle'); setErrorMessage(''); };
        const backBtn = <KioskButton size="lg" className="flex-1" onClick={handleCancel}>Back</KioskButton>;
        const againBtn = (label = 'Try again') => <KioskButton variant="primary" size="lg" className="flex-1" icon={RotateCcw} disabled={retryLocked} onClick={retry}>{label}</KioskButton>;
        const amount = <KioskFigure className="mt-10" label="Amount to pay" value={money(cartTotal)} />;

        if (paymentState === 'interrupted') return (
            <KioskState icon={AlertTriangle} tone="warning" title="Payment interrupted" text="The screen restarted while a payment was being taken."
                note={<>Check the card terminal first. If the payment went through, do not pay again: speak to a member of staff{interruptedPayment?.transactionRef ? <> and quote <span className="font-mono">{interruptedPayment.transactionRef}</span></> : ''}.</>}
                actions={<><KioskButton size="lg" className="flex-1" onClick={onBack}>Back to my order</KioskButton>
                    <KioskButton variant="primary" size="lg" className="flex-1" icon={RotateCcw} onClick={() => { retry(); setInterruptedPayment(null); }}>Try again</KioskButton></>} />
        );
        if (paymentState === 'initiating_payment' || paymentState === 'awaiting_card') return (
            <KioskState icon={CreditCard} tone="info" title={paymentState === 'initiating_payment' ? 'Connecting to the card reader' : 'Tap, insert or swipe your card'}
                text={paymentState === 'initiating_payment' ? 'One moment, please.' : 'Follow the steps on the card reader.'}
                footer={<span className="inline-flex items-center gap-2"><Loader2 className="h-5 w-5 animate-spin" />Waiting for the card reader</span>}
                actions={<KioskButton size="lg" onClick={handleCancel}>Cancel</KioskButton>}>{amount}</KioskState>
        );
        if (paymentState === 'processing') return <KioskState busy title="Confirming your order" text="Please wait. There is no need to tap again." />;
        if (paymentState === 'declined') return (
            <KioskState icon={XCircle} tone="danger" title="Your card was declined" text={errorMessage} footer="No money has been taken." actions={<>{backBtn}{againBtn()}</>} />
        );
        if (paymentState === 'timeout') return (
            <KioskState icon={Clock} tone="warning" title="The card reader isn't answering" text="Check the card reader before you try again."
                note="If the card reader shows the payment went through, do not pay again: speak to a member of staff." actions={<>{backBtn}{againBtn()}</>} />
        );
        if (paymentState === 'failed') return (
            <KioskState icon={AlertTriangle} tone="danger" title="Something went wrong" text={errorMessage}
                actions={<>{backBtn}{!errorMessage.includes('authorized') && againBtn()}</>} />
        );

        const tiles = {
            cash: { id: 'cash', label: 'Pay at the counter', hint: 'Take your number to the counter', icon: Banknote, color: 'green' },
            qr: { id: 'qr', label: 'Scan to pay', hint: 'Apple Pay, Google Pay or card on your phone', icon: QrCode, color: 'purple' },
            card: { id: 'card', label: 'Pay by card', hint: 'Tap, insert or swipe here', icon: CreditCard, color: 'blue' },
        };
        const methods = kioskMethodOrder({ showCounter: allowCounter, showQr: allowQr, showCard: allowCard }).map((id) => tiles[id]);
        if (methods.length === 0) return (
            <KioskState icon={UserRound} tone="accent" title="Ordering is paused right now" text="Please ask a member of staff for help."
                actions={<KioskButton size="lg" onClick={onBack}>Go back</KioskButton>} />
        );
        const items = cart.reduce((sum, i) => sum + i.quantity, 0);
        return (
            <div className="h-screen bg-pos-ground text-pos-text flex flex-col overflow-hidden">
                <KioskTopBar onBack={onBack} backLabel="Back to my order" title="How would you like to pay?" subtitle={`${orderType === 'dine_in' ? 'Eat in' : 'Takeaway'} · ${items} ${items === 1 ? 'item' : 'items'}`} />
                <main className="flex-1 min-h-0 overflow-y-auto flex flex-col items-center px-8 pb-8">
                    <div className="w-full max-w-3xl flex flex-col gap-6">
                        <KioskFigure label="Total to pay" value={money(cartTotal)} size="text-7xl" className="text-center" />
                        {((cardUnavailable && allowCounter) || printerWarning) && (
                            <div className="space-y-3">
                                {cardUnavailable && allowCounter && <StaffHelpBanner icon={Banknote} color="yellow" message="Card payment isn't available right now. Please pay at the counter." />}
                                {printerWarning && <StaffHelpBanner icon={Printer} color="yellow" message="No receipt can be printed. Your order will still go through." />}
                            </div>
                        )}
                        <div className={`grid gap-5 ${methods.length > 2 ? 'grid-cols-3' : methods.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`} role="radiogroup" aria-label="Payment method">
                            {methods.map(({ id, label, hint, icon: Icon, color }) => {
                                const on = paymentMethod === id;
                                return (
                                    <button key={id} type="button" role="radio" aria-checked={on} onClick={() => setPaymentMethod(id)}
                                        className={`pos-tint-${color} pos-tile-tint rounded-[28px] min-h-[220px] p-7 flex flex-col items-center justify-center gap-4 text-center transition-transform active:scale-[0.98] ${on ? 'pos-tile-selected' : ''}`}>
                                        <span className={`w-24 h-24 rounded-[24px] flex items-center justify-center ${on ? 'pos-tile-chosen' : 'bg-pos-surface pos-tile-ink'}`} aria-hidden="true"><Icon className="h-12 w-12" /></span>
                                        <span><span className="block text-3xl font-extrabold">{label}</span><span className="block mt-1 text-lg font-semibold pos-tile-ink">{hint}</span></span>
                                    </button>
                                );
                            })}
                        </div>
                        {errorMessage && <p role="alert" className="rounded-2xl pos-tone-danger px-5 py-4 text-lg font-bold">{errorMessage}</p>}
                        <KioskButton variant="primary" size="hero" block onClick={handleProceed}>
                            {paymentMethod === 'card' ? `Pay ${money(cartTotal)} by card`
                                : paymentMethod === 'qr' ? `Pay ${money(cartTotal)} with my phone`
                                : 'Place my order and pay at the counter'}
                        </KioskButton>
                        <p className="text-center text-base font-medium text-pos-muted">
                            {paymentMethod === 'card' ? 'Your order is placed once your card is approved. '
                                : paymentMethod === 'qr' ? 'Your order is placed once your phone payment goes through. ' : ''}Need help? Ask a member of staff.
                        </p>
                    </div>
                </main>
            </div>
        );
    }

    // ── Terminal payment screens ──────────────────────────────────────────────

    // Reload-recovery screen: shown when page reloaded during an in-flight payment
    if (paymentState === 'interrupted') {
        return (
            <div className="min-h-screen bg-gray-950 flex flex-col items-center justify-center px-8 text-center">
                <div className="w-28 h-28 rounded-3xl bg-yellow-500/10 border border-yellow-500/30 flex items-center justify-center mb-8">
                    <AlertTriangle className="h-14 w-14 text-yellow-400" />
                </div>
                <h2 className="text-white text-3xl font-black mb-3">Payment Interrupted</h2>
                <p className="text-gray-300 text-lg mb-3">The page reloaded during a payment attempt</p>
                <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-2xl px-6 py-4 mb-10 max-w-md">
                    <p className="text-yellow-300 text-sm font-medium leading-relaxed">
                        ⚠️ Check the card terminal now. If a payment completed, <strong>do NOT retry</strong> — speak to a member of staff and quote reference:
                    </p>
                    {interruptedPayment?.transactionRef && (
                        <p className="text-yellow-200 font-mono text-xs mt-2 bg-yellow-500/10 rounded-lg px-3 py-1.5">
                            {interruptedPayment.transactionRef}
                        </p>
                    )}
                </div>
                <div className="flex gap-4 w-full max-w-sm">
                    <button
                        onClick={onBack}
                        className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-semibold py-4 rounded-2xl transition-colors"
                    >
                        ← Back to Cart
                    </button>
                    <button
                        onClick={() => { setPaymentState('idle'); setErrorMessage(''); setInterruptedPayment(null); }}
                        className="flex-1 bg-orange-500 hover:bg-orange-600 text-white font-bold py-4 rounded-2xl transition-colors flex items-center justify-center gap-2"
                    >
                        <RotateCcw className="h-4 w-4" />
                        Try Again
                    </button>
                </div>
            </div>
        );
    }

    if (paymentState === 'initiating_payment' || paymentState === 'awaiting_card') {
        return (
            <div className="min-h-screen bg-gray-950 flex flex-col items-center justify-center px-8 text-center">
                <div className="w-32 h-32 rounded-3xl bg-blue-500/10 border border-blue-500/30 flex items-center justify-center mb-8 animate-pulse">
                    <CreditCard className="h-16 w-16 text-blue-400" />
                </div>
                <h2 className="text-white text-3xl font-black mb-3">
                    {paymentState === 'initiating_payment' ? 'Connecting to terminal...' : 'Please tap, insert or swipe your card'}
                </h2>
                <p className="text-gray-400 text-xl mb-10">
                    {paymentState === 'initiating_payment'
                        ? 'Please wait a moment'
                        : 'Follow the instructions on the card terminal'}
                </p>
                <div className="bg-gray-900 border border-white/[0.06] rounded-2xl px-8 py-5 mb-10">
                    <p className="text-gray-400 text-sm mb-1">Amount to pay</p>
                    <p className="text-orange-400 font-black text-4xl">{money(cartTotal)}</p>
                </div>
                <div className="flex items-center gap-3 text-gray-500 mb-10">
                    <Loader2 className="h-5 w-5 animate-spin" />
                    <span className="text-sm">Waiting for terminal response...</span>
                </div>
                {/* Only cancel allowed — no "complete" button */}
                <button
                    onClick={handleCancel}
                    className="bg-gray-800 hover:bg-gray-700 text-white font-semibold py-4 px-10 rounded-2xl transition-colors"
                >
                    Cancel
                </button>
            </div>
        );
    }

    if (paymentState === 'processing') {
        return (
            <div className="min-h-screen bg-gray-950 flex flex-col items-center justify-center px-8 text-center">
                <div className="w-24 h-24 rounded-full border-4 border-orange-500/30 border-t-orange-500 animate-spin mb-8" />
                <h2 className="text-white text-2xl font-bold">Confirming your order...</h2>
                <p className="text-gray-400 mt-2">Please wait — do not tap again</p>
            </div>
        );
    }

    if (paymentState === 'declined') {
        return (
            <div className="min-h-screen bg-gray-950 flex flex-col items-center justify-center px-8 text-center">
                <div className="w-28 h-28 rounded-3xl bg-red-500/10 border border-red-500/30 flex items-center justify-center mb-8">
                    <XCircle className="h-14 w-14 text-red-400" />
                </div>
                <h2 className="text-white text-3xl font-black mb-3">Card Declined</h2>
                <p className="text-gray-400 text-lg mb-4">{errorMessage}</p>
                <p className="text-gray-600 text-sm mb-10">No payment has been taken</p>
                <div className="flex gap-4 w-full max-w-sm">
                    <button
                        onClick={handleCancel}
                        className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-semibold py-4 rounded-2xl transition-colors"
                    >
                        ← Back
                    </button>
                    <button
                        onClick={() => { setPaymentState('idle'); setErrorMessage(''); }}
                        disabled={retryLocked}
                        className="flex-1 bg-orange-500 hover:bg-orange-600 disabled:opacity-40 text-white font-bold py-4 rounded-2xl transition-colors flex items-center justify-center gap-2"
                    >
                        <RotateCcw className="h-4 w-4" />
                        Try Again
                    </button>
                </div>
            </div>
        );
    }

    if (paymentState === 'timeout') {
        return (
            <div className="min-h-screen bg-gray-950 flex flex-col items-center justify-center px-8 text-center">
                <div className="w-28 h-28 rounded-3xl bg-yellow-500/10 border border-yellow-500/30 flex items-center justify-center mb-8">
                    <Clock className="h-14 w-14 text-yellow-400" />
                </div>
                <h2 className="text-white text-3xl font-black mb-3">Terminal Not Responding</h2>
                <p className="text-gray-300 text-lg mb-3">Check the terminal before retrying</p>
                <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-2xl px-6 py-4 mb-10 max-w-md">
                    <p className="text-yellow-300 text-sm font-medium">
                        ⚠️ If the terminal shows a completed transaction, do NOT pay again — speak to a member of staff.
                    </p>
                </div>
                <div className="flex gap-4 w-full max-w-sm">
                    <button
                        onClick={handleCancel}
                        className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-semibold py-4 rounded-2xl transition-colors"
                    >
                        ← Back
                    </button>
                    <button
                        onClick={() => { setPaymentState('idle'); setErrorMessage(''); }}
                        disabled={retryLocked}
                        className="flex-1 bg-orange-500 hover:bg-orange-600 disabled:opacity-40 text-white font-bold py-4 rounded-2xl transition-colors flex items-center justify-center gap-2"
                    >
                        <RotateCcw className="h-4 w-4" />
                        Retry
                    </button>
                </div>
            </div>
        );
    }

    if (paymentState === 'failed') {
        return (
            <div className="min-h-screen bg-gray-950 flex flex-col items-center justify-center px-8 text-center">
                <div className="w-28 h-28 rounded-3xl bg-red-500/10 border border-red-500/30 flex items-center justify-center mb-8">
                    <AlertTriangle className="h-14 w-14 text-red-400" />
                </div>
                <h2 className="text-white text-3xl font-black mb-3">Something went wrong</h2>
                <p className="text-gray-400 text-base mb-10 max-w-md">{errorMessage}</p>
                <div className="flex gap-4 w-full max-w-sm">
                    <button
                        onClick={handleCancel}
                        className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-semibold py-4 rounded-2xl transition-colors"
                    >
                        ← Back
                    </button>
                    {/* Only show retry if this is not a post-authorization failure */}
                    {!errorMessage.includes('authorized') && (
                        <button
                            onClick={() => { setPaymentState('idle'); setErrorMessage(''); }}
                            disabled={retryLocked}
                            className="flex-1 bg-orange-500 hover:bg-orange-600 disabled:opacity-40 text-white font-bold py-4 rounded-2xl transition-colors flex items-center justify-center gap-2"
                        >
                            <RotateCcw className="h-4 w-4" />
                            Try Again
                        </button>
                    )}
                </div>
            </div>
        );
    }

    // ── Payment method selection (idle) ───────────────────────────────────────
    const classicMethods = {
        cash: { id: 'cash', label: 'Pay at Counter', icon: Banknote, description: 'Take your order number to the counter to pay' },
        qr: { id: 'qr', label: 'Scan to Pay', icon: QrCode, description: 'Pay on your phone with Apple Pay, Google Pay or a card' },
        card: { id: 'card', label: 'Pay by Card', icon: CreditCard, description: 'Tap, insert or swipe your card' },
    };
    const paymentMethods = kioskMethodOrder({ showCounter: allowCounter, showQr: allowQr, showCard: allowCard }).map((id) => classicMethods[id]);

    // No payment methods available at all — block ordering
    if (paymentMethods.length === 0) {
        return (
            <div className="min-h-screen bg-gray-950 flex flex-col items-center justify-center px-8 text-center">
                <div className="w-28 h-28 rounded-3xl bg-orange-500/10 border border-orange-500/30 flex items-center justify-center mb-8">
                    <UserRound className="h-14 w-14 text-orange-400" />
                </div>
                <h2 className="text-white text-3xl font-black mb-4">Ordering is temporarily unavailable</h2>
                <p className="text-gray-300 text-xl mb-10">Please ask staff for help.</p>
                <button onClick={onBack} className="bg-gray-800 hover:bg-gray-700 text-white font-semibold px-8 py-4 rounded-2xl transition-colors">
                    ← Go Back
                </button>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-gray-950 flex flex-col">
            {/* Header */}
            <div className="bg-gray-900 border-b border-white/[0.06] px-6 py-4 flex items-center gap-4">
                <button
                    onClick={onBack}
                    className="w-12 h-12 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center transition-colors"
                >
                    <ArrowLeft className="h-5 w-5 text-white" />
                </button>
                <div>
                    <h1 className="text-white font-bold text-2xl">Payment</h1>
                    <p className="text-gray-400 text-sm">
                        {orderType === 'dine_in' ? 'Eat In' : 'Takeaway'} · {restaurant.name}
                    </p>
                </div>
                {/* Terminal status badge */}
                {allowCard && (
                    <div className="ml-auto flex items-center gap-2">
                        <ShieldCheck className="h-4 w-4 text-green-400" />
                        <span className="text-green-400 text-xs font-medium">
                            {terminalConfig?.reader_label || terminalReadiness.provider || 'Terminal ready'}
                        </span>
                    </div>
                )}
            </div>

            <div className="flex-1 flex flex-col items-center justify-center px-6 py-10 max-w-xl mx-auto w-full">
                {/* Order total */}
                <div className="w-full bg-gray-900 border border-white/[0.06] rounded-3xl p-8 mb-8 text-center">
                    <p className="text-gray-400 text-sm mb-2 uppercase tracking-wider font-medium">Total to Pay</p>
                    <p className="text-orange-400 font-black text-5xl">{money(cartTotal)}</p>
                    <p className="text-gray-600 text-sm mt-2">
                        {cart.reduce((s, i) => s + i.quantity, 0)} item{cart.reduce((s, i) => s + i.quantity, 0) !== 1 ? 's' : ''}
                    </p>
                </div>

                {/* Operational notices — customer-facing only, no technical details */}
                <div className="w-full space-y-3 mb-4">
                    {/* Only when card was meant to be offered. It used to show whenever
                        there was no reader - so a kiosk that never offered card told
                        every customer "card is not available" as though it were a fault. */}
                    {(cardUnavailable && allowCounter) && (
                        <StaffHelpBanner
                            icon={Banknote}
                            color="yellow"
                            message="Card payment is not available right now. Please pay at the counter."
                        />
                    )}
                    {printerWarning && (
                        <StaffHelpBanner
                            icon={Printer}
                            color="yellow"
                            message="Receipt printer is unavailable. Your order is confirmed — no receipt will print."
                        />
                    )}
                </div>

                {/* Payment method selection */}
                {paymentMethods.length > 1 && (
                    <h2 className="text-white font-bold text-xl mb-4 self-start">Choose Payment Method</h2>
                )}
                <div className="w-full space-y-3 mb-8">
                    {paymentMethods.map(method => {
                        const Icon = method.icon;
                        const selected = paymentMethod === method.id;
                        return (
                            <button
                                key={method.id}
                                onClick={() => setPaymentMethod(method.id)}
                                className={`w-full flex items-center gap-5 p-6 rounded-2xl border transition-all ${
                                    selected
                                        ? 'bg-orange-500 border-orange-500 shadow-lg shadow-orange-500/30'
                                        : 'bg-gray-900 border-gray-700 hover:border-gray-500'
                                }`}
                            >
                                <div className={`w-14 h-14 rounded-2xl flex items-center justify-center flex-shrink-0 ${selected ? 'bg-white/20' : 'bg-gray-800'}`}>
                                    <Icon className={`h-7 w-7 ${selected ? 'text-white' : 'text-orange-400'}`} />
                                </div>
                                <div className="text-left flex-1">
                                    <p className="font-bold text-lg text-white">{method.label}</p>
                                    <p className={`text-sm ${selected ? 'text-white/70' : 'text-gray-500'}`}>{method.description}</p>
                                </div>
                                <div className={`w-6 h-6 rounded-full border-2 flex items-center justify-center ${selected ? 'border-white bg-white' : 'border-gray-600'}`}>
                                    {selected && <div className="w-3 h-3 rounded-full bg-orange-500" />}
                                </div>
                            </button>
                        );
                    })}
                </div>

                <button
                    onClick={handleProceed}
                    className="w-full bg-orange-500 hover:bg-orange-600 text-white font-bold py-5 rounded-2xl text-xl transition-all active:scale-[0.98] shadow-lg shadow-orange-500/30"
                >
                    {paymentMethod === 'card' ? `Pay ${money(cartTotal)} by Card`
                        : paymentMethod === 'qr' ? `Pay ${money(cartTotal)} with my Phone`
                        : `Confirm Order — Pay at Counter`}
                </button>

                {paymentMethod === 'card' && (
                    <p className="text-gray-600 text-xs mt-4 text-center">
                        Payment will be requested from the terminal. Your order is only confirmed after authorization.
                    </p>
                )}

                <div className="flex items-center gap-2 mt-6 text-gray-600 text-xs">
                    <UserRound className="h-4 w-4 flex-shrink-0" />
                    <span>Having trouble? Ask a member of staff for help.</span>
                </div>
            </div>
        </div>
    );
}