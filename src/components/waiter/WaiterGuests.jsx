import React, { useState } from 'react';
import { percentText } from '@/lib/service-charge';
import { PosButton } from '@/components/pos/POSUIKit';
import { TAP, WaiterScreen, cx } from './WaiterKit';

const FEW = [1, 2, 3, 4, 5, 6, 7, 8];
const MANY = Array.from({ length: 16 }, (_, i) => i + 9);

/** One tap on the number, and the menu opens. */
export default function WaiterGuests({ view, onChoose, onBack, changing = false }) {
    const [more, setMore] = useState(Number(view.guests) > 8);
    const key = cx(TAP, 'h-24 rounded-2xl border-2 font-extrabold');
    return (
        <WaiterScreen title={view.title} onBack={onBack}
            footer={!changing && <PosButton size="hero" block className="rounded-2xl border-2 border-pos-text" onClick={() => onChoose(null)}>Skip, I don&apos;t know yet</PosButton>}>
            <div className="mx-auto max-w-xl">
                {view.servicePercent > 0 && !changing && (
                    <p role="note" className="mt-1 rounded-2xl px-4 py-3 text-lg font-extrabold pos-tone-info">This table has a {percentText(view.servicePercent)} service charge. Tell the guests before they order.</p>
                )}
                <h2 className="mt-3 text-3xl font-extrabold tracking-tight">How many guests?</h2>
                <p className="mt-1 mb-5 text-lg font-semibold text-pos-muted">{changing ? 'Tap the new number.' : 'Tap a number and the menu opens.'}</p>
                <div className={cx('grid gap-3', more ? 'grid-cols-4' : 'grid-cols-3')}>
                    {(more ? MANY : FEW).map((n) => (
                        <button key={n} type="button" aria-label={`${n} ${n === 1 ? 'guest' : 'guests'}`} onClick={() => onChoose(n)}
                            className={cx(key, more ? 'text-2xl' : 'text-4xl', n === Number(view.guests) ? 'bg-accent-500 border-transparent text-white' : 'bg-pos-surface border-pos-line')}>{n}</button>
                    ))}
                    <button type="button" onClick={() => setMore(!more)} className={cx(key, 'text-xl bg-pos-surface border-pos-line', more && 'col-span-4 h-16')}>{more ? 'Fewer' : 'More'}</button>
                </div>
            </div>
        </WaiterScreen>
    );
}
