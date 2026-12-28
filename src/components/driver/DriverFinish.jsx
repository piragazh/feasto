import React, { useEffect, useRef, useState } from 'react';
import { Banknote, Camera, Check, DoorOpen, Loader2, Phone, RotateCcw, UserRound } from 'lucide-react';
import { useMoney } from '@/lib/MoneyContext';
import { Chip, MainButton, TAP, WaiterSheet, cx } from '@/components/waiter/WaiterKit';
import { PROBLEMS, finishBlock, telUrl, toCollect } from '@/lib/driver-logic';
import { prepareImage } from '@/lib/prepareImage';

const readAsText = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(file); });
const SAY = { how: 'Choose how you delivered it', cash: 'Tick when you have the cash', photo: 'Take a photo first', 'cash-needs-person': 'Someone has to pay you: hand it over' };
const PLACES = ['By the front door', 'In the porch', 'With a neighbour', 'At reception'];

function Choice({ on, icon: Icon, title, hint, ...rest }) {
    return (
        <button type="button" role="radio" aria-checked={on} {...rest} className={cx(TAP, 'flex-1 min-h-[112px] rounded-2xl border-2 p-3 flex flex-col items-center justify-center gap-1 text-center disabled:opacity-40', on ? 'border-accent-500 pos-tone-accent' : 'border-pos-line bg-pos-surface')}>
            <Icon className="h-8 w-8" aria-hidden="true" /><span className="text-lg font-extrabold leading-tight">{title}</span><span className="text-sm font-semibold leading-snug">{hint}</span>
        </button>
    );
}

/** Handed over, or left at the door with a photo. Cash first, if there is any. */
export function DeliverSheet({ open, order, onClose, onDone }) {
    const { money } = useMoney();
    const [how, setHow] = useState('');
    const [cashTaken, setCashTaken] = useState(false);
    const [photo, setPhoto] = useState(null);
    const [note, setNote] = useState('');
    const [making, setMaking] = useState(false);
    const [error, setError] = useState('');
    const input = useRef(null);
    // With cash to collect there is only one way: it is chosen already.
    const cashOnly = toCollect(order).kind === 'cash';
    useEffect(() => { if (open) { setHow(cashOnly ? 'handed' : ''); setCashTaken(false); setPhoto(null); setNote(''); setError(''); } }, [open, order?.id, cashOnly]);
    if (!order) return null;
    const due = toCollect(order);
    const block = finishBlock({ how, photo, money: due, cashTaken });

    const took = async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        setMaking(true); setError('');
        // About 150 KB instead of 5 MB: it has to go out on one bar of signal.
        try { setPhoto(await readAsText((await prepareImage(file, { maxWidth: 1280, minWidth: 0, quality: 0.7 })).file)); }
        catch (err) { setError(err?.message || 'That photo did not work. Take it again.'); }
        setMaking(false);
    };
    return (
        <WaiterSheet open={open} title="How did you deliver it?" onClose={onClose}
            footer={<MainButton icon={Check} disabled={!!block || making} onClick={() => onDone({ how, note: how === 'left' ? note : '', photo: how === 'left' ? photo : null })}>{block ? SAY[block] : 'Finish'}</MainButton>}>
            <div className="space-y-4">
                <div role="radiogroup" aria-label="How did you deliver it?" className="flex gap-3">
                    <Choice on={how === 'handed'} icon={UserRound} title="Handed over" hint="To the customer" onClick={() => setHow('handed')} />
                    <Choice on={how === 'left'} icon={DoorOpen} title="Left there" hint={due.kind === 'cash' ? 'Not with cash to collect' : 'With a photo'} disabled={due.kind === 'cash'} onClick={() => setHow('left')} />
                </div>
                {due.kind === 'cash' && (
                    <button type="button" role="checkbox" aria-checked={cashTaken} onClick={() => setCashTaken(!cashTaken)} className={cx(TAP, 'w-full rounded-2xl border-2 p-4 flex items-center gap-4 text-left', cashTaken ? 'border-transparent pos-tone-success' : 'border-transparent pos-tone-warning')}>
                        <Banknote className="h-9 w-9 flex-shrink-0" aria-hidden="true" />
                        <span className="flex-1"><span className="block text-base font-bold">I have the cash</span><span className="block text-3xl font-extrabold tabular-nums">{money(due.amount)}</span></span>
                        <span aria-hidden="true" className="h-9 w-9 rounded-xl border-2 border-current flex items-center justify-center">{cashTaken && <Check className="h-7 w-7" strokeWidth={3} />}</span>
                    </button>
                )}
                {how === 'left' && (
                    <>
                        <input ref={input} type="file" accept="image/*" capture="environment" aria-label="Photo of where you left it" onChange={took} className="sr-only" tabIndex={-1} />
                        {photo ? (
                            <div className="relative rounded-2xl overflow-hidden border border-pos-line">
                                <img src={photo} alt="Where you left it" className="w-full max-h-[280px] object-cover" />
                                <button type="button" onClick={() => input.current?.click()} className={cx(TAP, 'absolute bottom-3 right-3 h-12 px-4 rounded-2xl bg-pos-surface text-pos-text flex items-center gap-2 text-base font-extrabold shadow')}><RotateCcw className="h-5 w-5" aria-hidden="true" />Again</button>
                            </div>
                        ) : (
                            <button type="button" disabled={making} onClick={() => input.current?.click()} className={cx(TAP, 'w-full h-32 rounded-2xl border-2 border-dashed border-pos-line flex flex-col items-center justify-center gap-2 text-lg font-extrabold')}>
                                {making ? <Loader2 className="h-9 w-9 animate-spin" aria-hidden="true" /> : <Camera className="h-9 w-9" aria-hidden="true" />}{making ? 'One moment…' : 'Take a photo'}
                            </button>
                        )}
                        <div className="flex flex-wrap gap-2">{PLACES.map((p) => <Chip key={p} on={note === p} onClick={() => setNote(note === p ? '' : p)}>{p}</Chip>)}</div>
                    </>
                )}
                {error && <p role="alert" className="rounded-2xl pos-tone-danger px-4 py-3 text-base font-bold">{error}</p>}
            </div>
        </WaiterSheet>
    );
}

/** It could not be delivered: why, and the food goes back. The shop decides the rest. */
export function ProblemSheet({ open, order, onClose, onDone }) {
    const [reason, setReason] = useState('');
    const [note, setNote] = useState('');
    useEffect(() => { if (open) { setReason(''); setNote(''); } }, [open, order?.id]);
    if (!order) return null;
    const call = telUrl(order.phone);
    return (
        <WaiterSheet open={open} title="What went wrong?" hint="The shop is told straight away. Take the food back to them." onClose={onClose}
            footer={<MainButton disabled={!reason || (reason === 'Something else' && !note.trim())} onClick={() => onDone({ reason, note: note.trim() })}>Tell the shop, bring it back</MainButton>}>
            <div className="space-y-4">
                {call && <a href={call} className={cx(TAP, 'h-16 rounded-2xl border border-pos-line bg-pos-surface flex items-center justify-center gap-2 text-lg font-extrabold')}><Phone className="h-6 w-6" aria-hidden="true" />Call the customer first</a>}
                <div className="flex flex-wrap gap-2">{PROBLEMS.map((p) => <Chip key={p} on={reason === p} onClick={() => setReason(p)}>{p}</Chip>)}</div>
                <textarea aria-label="Anything to add" placeholder="Anything to add?" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className="w-full rounded-2xl border border-pos-line bg-pos-surface px-4 py-3 text-lg font-semibold" />
            </div>
        </WaiterSheet>
    );
}
