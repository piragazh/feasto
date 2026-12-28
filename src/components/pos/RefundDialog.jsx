import React, { useMemo, useRef, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { toast } from 'sonner';
import { Banknote, CreditCard, Loader2, Minus, Plus, Printer, Undo2, WifiOff } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import NumericKeypad, { keypadValue } from './NumericKeypad';
import { newOfflineId } from './POSOfflineDB';
import { useOfflineSyncState } from './POSOfflineSyncBanner';
import { useMoney } from '@/lib/MoneyContext';
import { usePosV2 } from '@/lib/PosDesignContext';
import { usePosStaff } from '@/lib/PosStaffContext';
import { getRegion } from '@/lib/region';
import { getStaffSessionToken } from '@/lib/posStaffSession';
import { staffErrorMessage } from '@/lib/function-errors';
import { isNetworkError } from '@/lib/networkStatus';
import { SAVE_TIMEOUT_MS, withTimeout } from '@/lib/tillOffline';
import { optionsText } from '@/lib/item-options-text';
import { printWithCentralizedConfig, hasPrinterForChannel, openCashDrawer } from '@/lib/printUtils';
import { playSuccess, playError } from '@/lib/posSound';
import { REFUND_REASONS, planRefund, refundHow, refundLines, refundProblem, refundable, refundedSoFar } from '@/lib/pos-refund-logic';

const IN_KITCHEN = ['confirmed', 'preparing'];

/**
 * Give money back for an order paid at the till: some of its items, all of it, or
 * an amount. The till shows what it comes to (pos-refund-logic.js); posRefund works
 * it out again, checks who is asking, and records it. Nothing is handed over until
 * it has: then the drawer opens, or it says what to refund on the card machine.
 */
export default function RefundDialog({ order, open, onClose, onRefunded, restaurant, terminal = 1, overrideToken, isDark = true }) {
    const { money, country } = useMoney();
    const { wholeMoney } = getRegion(country);
    const v2 = usePosV2();
    const { activeStaffMember } = usePosStaff();
    const { isOnline } = useOfflineSyncState();
    const [mode, setMode] = useState('items');          // 'items' | 'all' | 'amount'
    const [picked, setPicked] = useState({});           // line -> how many
    const [raw, setRaw] = useState('');
    const [prefer, setPrefer] = useState(null);         // paid both ways: 'cash' | 'card'
    const [reason, setReason] = useState('');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState('');
    const [given, setGiven] = useState(null);           // the refund, once it is recorded
    // The same refund tried again keeps its id, so a lost reply can't give it twice.
    const idRef = useRef({ ask: null, id: null });
    const reasonRef = useRef(null);

    const have = refundable(order);
    const lines = useMemo(() => refundLines(order, wholeMoney), [order, wholeMoney]);
    const before = refundedSoFar(order);
    const tipPaid = Number(order?.tip_amount) || 0;
    const servicePaid = Number(order?.service_charge) || 0;
    const typed = keypadValue(raw, wholeMoney);
    const items = Object.entries(picked).filter(([, n]) => n > 0).map(([line, quantity]) => ({ line: Number(line), quantity }));
    const ask = { ...(mode === 'all' ? { full: true } : mode === 'items' ? { items } : { amount: typed }), ...(prefer ? { prefer } : {}) };
    const plan = planRefund(order, ask, wholeMoney);
    const back = plan.error ? 0 : Math.round((plan.cash + plan.card) * 100) / 100;
    const bothWays = have.ok && have.cash > 0 && have.card > 0;
    const online = isOnline && navigator.onLine;
    const ready = !plan.error && !!reason && (reason !== 'other' || !!note.trim()) && online && !busy;

    const refund = async () => {
        if (!ready) return;
        const body = { order_id: order.id, ...ask, reason, note: note.trim() || undefined, terminal, expected: back };
        const key = JSON.stringify(body);
        if (idRef.current.ask !== key) idRef.current = { ask: key, id: newOfflineId() };
        setBusy(true);
        setProblem('');
        try {
            const res = await withTimeout(base44.functions.invoke('posRefund', {
                ...body, refund_id: idRef.current.id,
                staff_session: getStaffSessionToken(order.restaurant_id),
                override: overrideToken || undefined,
            }), SAVE_TIMEOUT_MS);
            const data = res?.data ?? res;
            if (!data?.success) throw new Error(data?.error || 'The refund was not saved. Please try again.');
            playSuccess();
            setGiven({ ...data.refund, order: data.order });
            if (data.refund.cash > 0) openCashDrawer(restaurant).catch((e) => console.warn('[POS] Cash drawer open failed:', e?.message || e));
            onRefunded?.(data.order);
        } catch (e) {
            playError();
            setProblem(isNetworkError(e)
                ? 'No answer came back, so it is not certain this was saved. Press Refund again: the same refund is never given twice.'
                // A manager's approval lasts two minutes (posAuthorizeAction).
                : overrideToken && /not permitted/i.test(staffErrorMessage(e, '')) ? "The manager's approval has run out. Close this, press Refund and ask them again."
                : staffErrorMessage(e, 'The refund was not saved. Please try again.'));
        } finally {
            setBusy(false);
        }
    };

    const printSlip = async () => {
        const name = REFUND_REASONS[given.reason] || 'Refund';
        const total = Math.round((given.cash + given.card) * 100) / 100;
        try {
            const r = await printWithCentralizedConfig({
                id: order.id, order_number: order.order_number, order_source: order.order_source,
                // Its big heading and payment line: this must never pass for a sales receipt.
                order_type: 'refund', payment_method: `refunded_${given.cash > 0 && given.card > 0 ? 'in_cash_and_on_card' : given.cash > 0 ? 'in_cash' : 'on_card'}`,
                created_date: given.at, guest_name: order.guest_name,
                notes: `REFUND - ${refundHow(given, money)} given back to the customer. ${name}. By ${given.staff_name}.`,
                items: given.items?.length ? given.items.map((i) => ({ name: i.name, quantity: i.quantity, price: i.amount / i.quantity })) : [{ name: 'Refund', quantity: 1, price: given.amount }],
                subtotal: total, total,
            }, restaurant, 'pos_order', undefined, { role: 'receipt' });
            if (r.printed.length > 0) toast.success('Refund slip printed');
            else toast.error(r.failed[0]?.error || 'The slip did not print. Check the printer.');
        } catch (e) {
            toast.error(`The slip did not print: ${e?.message || 'unknown error'}`);
        }
    };

    const c = v2 ? {
        sheet: 'pos-sheet bg-pos-surface border-pos-line text-pos-text', text: 'text-pos-text', sub: 'text-pos-muted', line: 'border-pos-line', box: 'bg-pos-ground',
        btn: 'bg-pos-surface border-pos-line text-pos-text hover:bg-pos-ground', on: 'border-accent-500 bg-accent-500/15 text-pos-text', give: 'pos-tone-warning', bad: 'pos-tone-danger',
    } : isDark ? {
        sheet: 'bg-[#151720] border-white/[0.08] text-white', text: 'text-white', sub: 'text-gray-400', line: 'border-white/10', box: 'bg-white/5',
        btn: 'bg-white/5 border-white/10 text-white hover:bg-white/10', on: 'border-accent-500 bg-accent-500/20 text-white', give: 'bg-amber-500/15 text-amber-300 border border-amber-500/40', bad: 'bg-red-500/15 text-red-300 border border-red-500/40',
    } : {
        sheet: 'bg-white border-gray-200 text-gray-900', text: 'text-gray-900', sub: 'text-gray-600', line: 'border-gray-200', box: 'bg-gray-100',
        btn: 'bg-white border-gray-300 text-gray-900 hover:bg-gray-100', on: 'border-accent-500 bg-accent-50 text-gray-900', give: 'bg-amber-50 text-amber-900 border border-amber-300', bad: 'bg-red-50 text-red-800 border border-red-300',
    };
    const choice = (on) => `min-h-[48px] px-3 py-2 rounded-xl border-2 text-sm font-bold transition-colors ${on ? c.on : c.btn}`;
    const number = `#${order?.order_number || order?.id?.slice(-6)}`;
    const giveText = (r) => [r.cash > 0 && `Give ${money(r.cash)} back in cash`, r.card > 0 && `Refund ${money(r.card)} on the card machine`].filter(Boolean);
    const kitchen = given && IN_KITCHEN.includes(order?.status) && given.items?.length > 0;

    return (
        <Dialog open={open} onOpenChange={(v) => { if (!v && !busy) onClose(); }}>
            <DialogContent className={`${c.sheet} border p-0 gap-0 max-w-2xl w-[calc(100vw-24px)] max-h-[94vh] flex flex-col overflow-hidden rounded-2xl`}>
                <div className={`px-5 pt-5 pb-3 border-b ${c.line}`}>
                    <DialogTitle className={`${c.text} text-xl font-extrabold flex items-center gap-2`}><Undo2 className="h-6 w-6 text-accent-500" aria-hidden="true" />{given ? 'Refund recorded' : `Refund order ${number}`}</DialogTitle>
                    <DialogDescription className={`${c.sub} text-sm font-semibold mt-1`}>
                        {given ? `Order ${number}` : `${money((Number(order?.total) || 0) + tipPaid + servicePaid)} paid${tipPaid > 0 ? `, with a ${money(tipPaid)} tip` : ''}${before.amount > 0 ? ` · ${money(before.amount + before.tip + before.service)} already refunded` : ''}${order?.guest_name ? ` · ${order.guest_name}` : ''}`}
                    </DialogDescription>
                </div>

                {given ? (<>
                    <div className="p-5 space-y-3 overflow-y-auto">
                        {giveText(given).map((words) => (
                            <p key={words} className={`${c.give} rounded-2xl px-5 py-5 text-2xl font-extrabold flex items-center gap-3`}>
                                {/cash/.test(words) ? <Banknote className="h-8 w-8 flex-shrink-0" aria-hidden="true" /> : <CreditCard className="h-8 w-8 flex-shrink-0" aria-hidden="true" />}{words}
                            </p>
                        ))}
                        {given.service > 0 && <p className={`${c.sub} text-sm font-semibold`}>That includes {money(given.service)} of the service charge.</p>}
                        {given.tip > 0 && <p className={`${c.sub} text-sm font-semibold`}>That includes the {money(given.tip)} tip.</p>}
                        {kitchen && <p className={`${c.bad} rounded-xl px-4 py-3 text-base font-bold`}>Tell the kitchen not to make: {given.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}</p>}
                    </div>
                    <div className={`p-4 border-t ${c.line} flex gap-3`}>
                        {hasPrinterForChannel(restaurant, 'pos_order') && (
                            <button type="button" onClick={printSlip} className={`h-14 px-5 rounded-xl border text-base font-bold flex items-center justify-center gap-2 ${c.btn}`}><Printer className="h-5 w-5" aria-hidden="true" />Print refund slip</button>
                        )}
                        <button type="button" onClick={onClose} className="h-14 flex-1 rounded-xl bg-accent-700 hover:bg-accent-800 text-white text-lg font-extrabold">Done</button>
                    </div>
                </>) : (<>
                    <div className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0">
                        <div role="radiogroup" aria-label="What to refund" className="grid grid-cols-3 gap-2">
                            {[['items', 'Choose items'], ['all', 'Whole order'], ['amount', 'Other amount']].map(([key, words]) => (
                                <button key={key} type="button" role="radio" aria-checked={mode === key} onClick={() => setMode(key)} className={choice(mode === key)}>{words}</button>
                            ))}
                        </div>

                        {mode === 'items' && (
                            <ul className={`rounded-2xl border ${c.line} divide-y ${v2 ? 'divide-pos-line' : isDark ? 'divide-white/10' : 'divide-gray-200'}`}>
                                {lines.map((l) => {
                                    const n = picked[l.line] || 0;
                                    const options = optionsText(order.items[l.line]?.customizations);
                                    const set = (to) => setPicked((p) => ({ ...p, [l.line]: Math.max(0, Math.min(l.left, to)) }));
                                    return (
                                        <li key={l.line} className="flex items-center gap-3 px-4 py-3">
                                            <div className="flex-1 min-w-0">
                                                <p className={`${c.text} text-base font-bold break-words`}>{l.name}</p>
                                                {options && <p className={`${c.sub} text-sm`}>{options}</p>}
                                                <p className={`${c.sub} text-sm font-semibold`}>{l.left === 0 ? 'Refunded' : `${l.left} bought${l.left < l.quantity ? ' and not refunded' : ''} · ${money(l.amountFor(1))} each`}</p>
                                            </div>
                                            {l.left > 0 && (<>
                                                <button type="button" aria-label={`One less ${l.name}`} disabled={n === 0} onClick={() => set(n - 1)} className={`h-12 w-12 rounded-xl border flex items-center justify-center disabled:opacity-40 ${c.btn}`}><Minus className="h-5 w-5" /></button>
                                                <span aria-live="polite" aria-label={`${n} ${l.name} to refund`} className={`${c.text} w-8 text-center text-xl font-extrabold tabular-nums`}>{n}</span>
                                                <button type="button" aria-label={`One more ${l.name}`} disabled={n >= l.left} onClick={() => set(n + 1)} className={`h-12 w-12 rounded-xl border flex items-center justify-center disabled:opacity-40 ${c.btn}`}><Plus className="h-5 w-5" /></button>
                                            </>)}
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                        {mode === 'amount' && (
                            // On a short screen (1024x600) the whole keypad has to fit above the buttons.
                            <div className="[@media(max-height:700px)]:[&_.pos-key]:!h-[46px] [@media(max-height:700px)]:[&_.pos-key-display]:!flex [@media(max-height:700px)]:[&_.pos-key-display]:!items-center [@media(max-height:700px)]:[&_.pos-key-display]:!justify-between [@media(max-height:700px)]:[&_.pos-key-display]:!py-1 [@media(max-height:700px)]:[&_.pos-key-display_.text-3xl]:!text-3xl">
                                {/* "Done" typing: on to the reason, which a short screen shows further down. */}
                                <NumericKeypad rawValue={raw} onRawChange={setRaw} isDark={isDark} onComplete={() => { reasonRef.current?.scrollIntoView?.({ block: 'start' }); reasonRef.current?.querySelector('button')?.focus({ preventScroll: true }); }} />
                            </div>
                        )}
                        {plan.error === 'too_much' && <p role="alert" className={`${c.bad} rounded-xl px-4 py-3 text-sm font-bold`}>{refundProblem(plan, money)}</p>}

                        {bothWays && mode !== 'all' && (
                            <div role="radiogroup" aria-label="Give it back" className="grid grid-cols-2 gap-2">
                                {[['card', 'On the card machine', have.card], ['cash', 'In cash', have.cash]].map(([key, words, most]) => {
                                    const on = (prefer || 'card') === key;
                                    return <button key={key} type="button" role="radio" aria-checked={on} onClick={() => setPrefer(key)} className={choice(on)}>{words}<span className={`block text-xs font-semibold ${c.sub}`}>{money(most)} was paid this way</span></button>;
                                })}
                            </div>
                        )}

                        <div role="radiogroup" aria-label="Reason" ref={reasonRef}>
                            <p className={`${c.sub} text-sm font-bold mb-2`}>Why?</p>
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                                {Object.entries(REFUND_REASONS).map(([key, words]) => (
                                    <button key={key} type="button" role="radio" aria-checked={reason === key} onClick={() => setReason(key)} className={`${choice(reason === key)} text-left`}>{words}</button>
                                ))}
                            </div>
                        </div>
                        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} aria-label="Note" maxLength={300}
                            placeholder={reason === 'other' ? 'What is the refund for?' : 'Note (optional)'} className={`text-base rounded-xl ${v2 ? 'bg-pos-ground border-pos-line text-pos-text' : isDark ? 'bg-[#1a1d27] border-white/10 text-white' : 'bg-white border-gray-300 text-gray-900'}`} />
                    </div>

                    <div className={`p-4 border-t ${c.line} space-y-3`}>
                        {!online && <p role="alert" className={`${c.give} rounded-xl px-4 py-3 text-sm font-bold flex items-center gap-2`}><WifiOff className="h-5 w-5 flex-shrink-0" aria-hidden="true" />Refunds need the internet. Try again when the connection is back.</p>}
                        {problem && <p role="alert" className={`${c.bad} rounded-xl px-4 py-3 text-sm font-bold`}>{problem}</p>}
                        {!plan.error && <p className={`${c.text} text-base font-bold`}>{giveText(plan).map((t, i) => (i ? t.replace(/^R/, 'r') : t)).join(', and ')}{plan.service > 0 ? `, including ${money(plan.service)} service charge` : ''}{plan.tip > 0 ? `, including the ${money(plan.tip)} tip` : ''}.</p>}
                        <div className="flex gap-3">
                            <button type="button" onClick={onClose} disabled={busy} className={`h-14 px-6 rounded-xl border text-base font-bold disabled:opacity-50 ${c.btn}`}>Cancel</button>
                            <button type="button" onClick={refund} disabled={!ready} className="h-14 flex-1 rounded-xl bg-red-700 hover:bg-red-800 text-white text-lg font-extrabold flex items-center justify-center gap-2 disabled:opacity-40">
                                {busy && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}{plan.error ? 'Choose what to refund' : !reason ? 'Choose a reason' : reason === 'other' && !note.trim() ? 'Write what it is for' : `Refund ${money(back)}`}
                            </button>
                        </div>
                        {activeStaffMember && <p className={`${c.sub} text-xs font-semibold text-center`}>Recorded with your name, {activeStaffMember.full_name}.</p>}
                    </div>
                </>)}
            </DialogContent>
        </Dialog>
    );
}
