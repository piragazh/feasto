import React, { useState } from 'react';
import { Clock, Flame, Loader2, SendHorizontal, TriangleAlert } from 'lucide-react';
import { PosButton } from '@/components/pos/POSUIKit';
import { useMoney } from '@/lib/MoneyContext';
import { ALLERGY_WORDS, allergyClash, allergyText } from '@/lib/waiter-logic';
import AllergyPicker from './AllergyPicker';
import { MainButton, Stepper, TAP, WaiterScreen, WaiterSheet, cx } from './WaiterKit';

function Line({ line, avoid, onQuantity, onOpen, onLater }) {
    const { money } = useMoney();
    const clash = allergyClash(line.item, avoid);
    const Later = line.later ? Flame : Clock;
    return (
        <li className="py-3 border-t border-pos-line first:border-t-0" data-line={line.name}>
            <div className="flex items-center gap-3">
                <button type="button" onClick={onOpen} className={cx(TAP, 'flex-1 min-w-0 min-h-[52px] text-left rounded-xl')} aria-label={`Change ${line.name}`}>
                    <span className="block text-lg font-extrabold leading-tight">{line.name}{line.options && <span className="font-bold">, {line.options}</span>}</span>
                    {line.note && <span className={cx('block text-base font-bold leading-snug', /ALLERGY/.test(line.note) ? 'pos-tone-text-danger' : 'pos-tone-text-warning')}>{line.note}</span>}
                    <span className="block text-base font-semibold text-pos-muted">{money(line.total)}</span>
                </button>
                <Stepper name={line.name} quantity={line.quantity} onChange={onQuantity} />
            </div>
            {line.problem && <p role="alert" className="mt-2 rounded-xl pos-tone-danger px-3 py-2 text-base font-bold">{line.problem === 'choose' ? 'Something must be chosen for this. Tap its name.' : 'Sold out now. Take it off, and tell the guest.'}</p>}
            {clash.length > 0 && <p role="alert" className="mt-2 rounded-xl bg-red-700 text-white px-3 py-2 text-base font-bold">This has {clash.map((a) => ALLERGY_WORDS[a]).join(' and ')} in it.</p>}
            <button type="button" onClick={onLater} aria-label={`${line.later ? 'Cook now' : 'Cook later'}: ${line.name}`}
                className={cx(TAP, 'mt-2 h-12 px-4 rounded-xl border-2 inline-flex items-center gap-2 text-base font-extrabold', line.later ? 'border-green-700 pos-tone-text-success' : 'border-pos-line text-pos-muted')}>
                <Later className="h-5 w-5" aria-hidden="true" />{line.later ? 'Cook now' : 'Cook later'}
            </button>
        </li>
    );
}

/** The last look before the kitchen gets it. */
export default function WaiterReview({ view, sub, basket, allergy, sheet, onSheet, onCloseSheet, onAllergy, onQuantity, onOpenLine, onLater, onBack, onAddMore, onSend, sending, problem }) {
    const { money } = useMoney();
    const [draft, setDraft] = useState(allergy);
    const text = allergyText(allergy.allergens, allergy.other);
    const group = (title, tone, lines) => lines.length > 0 && (
        <section className="rounded-2xl border border-pos-line bg-pos-surface px-4 pt-4 pb-1">
            <h2 className={cx('text-lg font-extrabold', tone)}>{title}</h2>
            <ul>{lines.map((l) => <Line key={l.key} line={l} avoid={allergy.allergens} onQuantity={(n) => onQuantity(l, n)} onOpen={() => onOpenLine(l)} onLater={() => onLater(l)} />)}</ul>
        </section>
    );
    return (
        <WaiterScreen title="Check the order" sub={[view.title, sub].filter(Boolean).join(', ')} onBack={sending ? undefined : onBack}
            right={<PosButton size="lg" onClick={onAddMore} disabled={sending} className="text-accent-500 rounded-2xl">Add more</PosButton>}
            footer={(
                <>
                    {problem && <p role="alert" className="mb-3 rounded-2xl pos-tone-danger px-4 py-3 text-base font-bold leading-snug">{problem}</p>}
                    <div className="flex items-baseline justify-between mb-3">
                        <span className="text-lg font-bold text-pos-muted">{basket.count} {basket.count === 1 ? 'item' : 'items'}</span>
                        <span className="text-3xl font-extrabold tracking-tight">{money(basket.total)}</span>
                    </div>
                    <MainButton onClick={onSend} disabled={sending || !basket.count || basket.gone.length > 0} icon={sending ? undefined : SendHorizontal}>
                        {sending ? <><Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />Sending</> : 'Send to kitchen'}
                    </MainButton>
                </>
            )}>
            <div className="mx-auto max-w-xl space-y-4">
                {/* First, so it is asked before a long order is sent. */}
                <button type="button" onClick={() => { setDraft(allergy); onSheet(); }} disabled={sending}
                    className={cx(TAP, 'w-full min-h-[64px] rounded-2xl border-2 border-red-700 px-4 py-3 flex items-center gap-3 text-left text-lg font-extrabold leading-tight', text ? 'bg-red-700 text-white' : 'bg-pos-surface pos-tone-text-danger')}>
                    <TriangleAlert className="h-6 w-6 flex-shrink-0" aria-hidden="true" />
                    <span className="flex-1">{text ? <>{text}<span className="block text-base font-semibold">The kitchen is told. Tap to change.</span></> : 'Does anyone have an allergy?'}</span>
                </button>
                {group('Cook now', 'pos-tone-text-success', basket.now)}
                {group('Cook later, when I say', 'pos-tone-text-warning', basket.later)}
            </div>
            <WaiterSheet open={sheet} title="What can’t they have?" hint="The kitchen sees this in red, on this order." onClose={onCloseSheet}
                footer={<MainButton onClick={() => { onAllergy(draft); onCloseSheet(); }}>{allergyText(draft.allergens, draft.other) ? 'Tell the kitchen' : 'No allergies'}</MainButton>}>
                <AllergyPicker value={draft} onChange={setDraft} />
            </WaiterSheet>
        </WaiterScreen>
    );
}
