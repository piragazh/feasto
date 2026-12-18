import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { POS_FOCUS } from '@/lib/posDesign';

/**
 * Building blocks of the kiosk's new design. Same tokens as the new POS
 * (bg-pos-*, text-pos-*, pos-tone-*, pos-tint-*), sized for a customer
 * standing at a screen: 56px minimum targets, 80px for the action that
 * moves the order on.
 */
const cx = (...c) => c.filter(Boolean).join(' ');

const BUTTON = {
    primary: 'bg-accent-700 hover:bg-accent-800 text-white',
    secondary: 'bg-pos-surface hover:bg-pos-ground text-pos-text border border-pos-line',
    soft: 'bg-pos-ground hover:bg-pos-line text-pos-text',
};
const SIZE = { md: 'h-14 px-6 text-lg', lg: 'h-16 px-8 text-xl', hero: 'h-20 px-8 text-2xl' };

export function KioskButton({ variant = 'secondary', size = 'lg', block, icon: Icon, className, children, ...rest }) {
    return (
        <button type="button" className={cx(POS_FOCUS, 'inline-flex items-center justify-center gap-3 rounded-2xl font-extrabold tabular-nums transition-transform duration-100 active:scale-[0.98] disabled:opacity-40', BUTTON[variant], SIZE[size], block && 'w-full', className)} {...rest}>
            {Icon && <Icon className="h-6 w-6 flex-shrink-0" aria-hidden="true" />}
            {children}
        </button>
    );
}

/** Top bar: back, title with one line under it, anything else on the right. */
export function KioskTopBar({ onBack, backLabel = 'Back', title, subtitle, children }) {
    return (
        <header className="flex-shrink-0 flex items-center gap-4 px-6 py-4">
            {onBack && (
                <button type="button" onClick={onBack} aria-label={backLabel} className={`${POS_FOCUS} w-14 h-14 flex-shrink-0 rounded-2xl bg-pos-surface border border-pos-line hover:bg-pos-ground flex items-center justify-center`}>
                    <ArrowLeft className="h-7 w-7" aria-hidden="true" />
                </button>
            )}
            <div className="min-w-0 flex-1">
                <h1 className="text-3xl font-extrabold tracking-tight leading-tight truncate">{title}</h1>
                {subtitle && <p className="text-lg font-semibold text-pos-muted truncate">{subtitle}</p>}
            </div>
            {children}
        </header>
    );
}

/**
 * A whole-screen message: what happened, what to do. tone picks the icon's
 * colour (accent, success, warning, danger, info, neutral).
 */
export function KioskState({ icon: Icon, tone = 'neutral', title, text, note, actions, footer, busy, children }) {
    return (
        <div className="min-h-screen bg-pos-ground text-pos-text flex flex-col items-center justify-center px-8 py-10 text-center">
            {busy
                ? <div className="w-24 h-24 rounded-full border-[6px] border-pos-line border-t-accent-700 animate-spin mb-8" role="status" aria-label="Please wait" />
                : Icon && <div className={`w-28 h-28 rounded-[28px] flex items-center justify-center mb-8 pos-tone-${tone}`} aria-hidden="true"><Icon className="h-14 w-14" /></div>}
            <h1 className="text-4xl md:text-5xl font-extrabold tracking-tight mb-3 max-w-2xl">{title}</h1>
            {text && <p className="text-xl md:text-2xl font-medium text-pos-muted max-w-xl">{text}</p>}
            {children}
            {note && <div className="mt-8 max-w-xl w-full rounded-2xl pos-tone-warning px-6 py-4 text-lg font-semibold text-left">{note}</div>}
            {actions && <div className="mt-10 flex flex-wrap justify-center gap-4 w-full max-w-xl">{actions}</div>}
            {footer && <p className="mt-6 text-base font-medium text-pos-muted">{footer}</p>}
        </div>
    );
}

/** A big figure with its label: the total to pay, the order number. */
export function KioskFigure({ label, value, tone, className, size = 'text-6xl' }) {
    return (
        <div className={cx('rounded-[28px] bg-pos-surface border border-pos-line px-10 py-7', className)}>
            <p className="text-lg font-bold text-pos-muted">{label}</p>
            <p className={cx(size, 'font-extrabold tabular-nums tracking-tight leading-none mt-2', tone)}>{value}</p>
        </div>
    );
}
