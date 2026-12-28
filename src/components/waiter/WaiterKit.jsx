import React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowLeft, Minus, Plus, Trash2, X } from 'lucide-react';
import { POS_FOCUS } from '@/lib/posDesign';
import { PosButton } from '@/components/pos/POSUIKit';

/**
 * The parts every waiter screen is made of. Used one-handed, standing up, by
 * people who have had no training: one main button on each screen, at the bottom
 * under the thumb, and nothing smaller than 48px to tap.
 */
export const cx = (...c) => c.filter(Boolean).join(' ');
export const TAP = `${POS_FOCUS} touch-manipulation select-none transition-transform active:scale-[0.98]`;   // quick taps on + must not zoom an iPhone

/** Title on top, one scrolling part, and the main button always in sight. */
export function WaiterScreen({ title, sub, onBack, right, footer, children, plain = false }) {
    return (
        <div className={cx('h-full min-h-0 flex flex-col text-pos-text', plain ? 'bg-pos-surface' : 'bg-pos-ground')}>
            <header className={cx('flex items-center gap-3 px-4 pb-3 pt-[max(1rem,env(safe-area-inset-top))]', plain && 'border-b border-pos-line')}>
                {onBack && <SquareButton label="Back" icon={ArrowLeft} onClick={onBack} />}
                <div className="min-w-0 flex-1">
                    <h1 className={cx('font-extrabold tracking-tight leading-tight', plain ? 'text-2xl line-clamp-2' : onBack ? 'text-xl truncate' : 'text-3xl truncate')}>{title}</h1>
                    {sub && <p className="text-base font-semibold text-pos-muted leading-snug truncate">{sub}</p>}
                </div>
                {right}
            </header>
            <main className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-6"><div className="mx-auto w-full max-w-5xl">{children}</div></main>
            {footer && (
                <footer className="border-t border-pos-line bg-pos-surface px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
                    <div className="mx-auto w-full max-w-xl">{footer}</div>
                </footer>
            )}
        </div>
    );
}

export function SquareButton({ label, icon: Icon, className, ...rest }) {
    return (
        <button type="button" aria-label={label} {...rest}
            className={cx(TAP, 'h-12 w-12 flex-shrink-0 rounded-2xl bg-pos-surface border border-pos-line flex items-center justify-center', className)}>
            <Icon className="h-6 w-6" aria-hidden="true" />
        </button>
    );
}

/** − 2 +. At one, minus is a bin: it takes the food off. */
export function Stepper({ name, quantity, onChange, bin = true, large = false }) {
    const size = large ? 'h-14 w-12' : 'h-12 w-12';
    const last = quantity <= 1;
    return (
        <div className="flex items-center flex-shrink-0">
            <button type="button" aria-label={last && bin ? `Take off ${name}` : `One less ${name}`} disabled={last && !bin} onClick={() => onChange(quantity - 1)}
                className={cx(TAP, size, 'rounded-xl flex items-center justify-center disabled:opacity-40', last && bin ? 'pos-tone-danger' : 'bg-pos-ground')}>
                {last && bin ? <Trash2 className="h-5 w-5" aria-hidden="true" /> : <Minus className="h-6 w-6" aria-hidden="true" />}
            </button>
            <span className="w-10 text-center text-xl font-extrabold" aria-live="polite">{quantity}</span>
            <button type="button" aria-label={`One more ${name}`} onClick={() => onChange(quantity + 1)}
                className={cx(TAP, size, 'rounded-xl flex items-center justify-center bg-pos-ground')}>
                <Plus className="h-6 w-6" aria-hidden="true" />
            </button>
        </div>
    );
}

/** A panel that slides up from the bottom. Back on the phone closes it. */
export function WaiterSheet({ open, title, hint, onClose, children, footer }) {
    return (
        <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
                <Dialog.Content aria-describedby={undefined} onOpenAutoFocus={(e) => e.preventDefault()}
                    className="fixed z-50 inset-x-0 bottom-0 mx-auto w-full max-w-xl max-h-[88dvh] flex flex-col rounded-t-2xl bg-pos-surface text-pos-text shadow-xl focus:outline-none">
                    <div className="flex items-start gap-3 px-4 pt-4 pb-3">
                        <div className="flex-1 min-w-0">
                            <Dialog.Title className="text-2xl font-extrabold leading-tight">{title}</Dialog.Title>
                            {hint && <p className="mt-1 text-base font-semibold text-pos-muted">{hint}</p>}
                        </div>
                        <SquareButton label="Close" icon={X} onClick={onClose} className="bg-pos-ground border-transparent" />
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-5">{children}</div>
                    {footer && <div className="border-t border-pos-line px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div>}
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
}

/** One thing that can be done, as a full-width row. why: shown instead when it can't be. */
export function ActionRow({ icon: Icon, title, hint, why, onClick, danger = false }) {
    return (
        <button type="button" onClick={onClick} disabled={!!why}
            className={cx(TAP, 'w-full min-h-[68px] rounded-2xl border border-pos-line bg-pos-surface px-4 py-3 flex items-center gap-4 text-left disabled:opacity-60')}>
            <span className={cx('h-11 w-11 flex-shrink-0 rounded-xl flex items-center justify-center', danger ? 'pos-tone-danger' : 'bg-pos-ground')}><Icon className="h-6 w-6" aria-hidden="true" /></span>
            <span className="min-w-0">
                <span className="block text-lg font-extrabold leading-tight">{title}</span>
                {(why || hint) && <span className="block text-base font-semibold text-pos-muted leading-snug">{why || hint}</span>}
            </span>
        </button>
    );
}

/** A choice that can be on or off: notes, allergens, filters. */
export function Chip({ on, danger = false, className, children, ...rest }) {
    return (
        <button type="button" aria-pressed={on} {...rest}
            className={cx(TAP, 'min-h-[48px] px-4 rounded-full border-2 text-base font-bold whitespace-nowrap',
                on ? (danger ? 'bg-red-700 border-red-700 text-white' : 'bg-accent-500 border-transparent text-white')
                    : danger ? 'bg-pos-surface border-red-700 pos-tone-text-danger' : 'bg-pos-surface border-pos-line', className)}>
            {children}
        </button>
    );
}

export const MainButton = ({ className, ...rest }) => <PosButton variant="primary" size="hero" block className={cx('rounded-2xl', className)} {...rest} />;
