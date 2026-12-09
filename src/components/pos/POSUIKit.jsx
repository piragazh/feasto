import React from 'react';

/**
 * POS UI kit - the building blocks of the new POS design (Square / Toast
 * standard). Every screen and dialog that is reworked for the new design is
 * assembled from these, so headings, cards, buttons, filters, figures and
 * status chips look and behave the same on every screen of the till.
 *
 * Colours come from the POS tokens (bg-pos-*, text-pos-*), which follow the
 * till's light / dark mode by themselves, and from the restaurant's accent.
 * Status tones (pos-tone-*) are defined per mode in index.css.
 *
 * Sizes follow posDesign.js: 44px minimum touch target (48 for frequent
 * actions, 56-64 for the action that ends a flow), rounded-xl controls,
 * rounded-2xl panels, nothing below 12px.
 */

const cx = (...c) => c.filter(Boolean).join(' ');

/** Screen title row: icon tile, title, one line of context, actions on the right. */
export function PosScreenHeader({ icon: Icon, title, subtitle, actions, className }) {
    return (
        <div className={cx('flex items-center gap-4 min-h-[56px]', className)}>
            {Icon && (
                <div className="w-12 h-12 rounded-2xl bg-accent-500/15 text-accent-500 flex items-center justify-center flex-shrink-0" aria-hidden="true">
                    <Icon className="h-6 w-6" />
                </div>
            )}
            <div className="min-w-0">
                <h1 className="text-2xl font-extrabold tracking-tight text-pos-text leading-tight truncate">{title}</h1>
                {subtitle && <p className="text-sm font-medium text-pos-muted truncate">{subtitle}</p>}
            </div>
            {actions && <div className="ml-auto flex items-center gap-2 flex-shrink-0">{actions}</div>}
        </div>
    );
}

/** A panel. `as` lets a card be a section or an article for structure. */
export function PosCard({ as: Tag = 'div', className, padded = true, children, ...rest }) {
    return (
        <Tag className={cx('rounded-2xl bg-pos-surface border border-pos-line shadow-sm', padded && 'p-4', className)} {...rest}>
            {children}
        </Tag>
    );
}

/** Small uppercase label that heads a group inside a card. */
export function PosSectionLabel({ children, className, right }) {
    return (
        <div className={cx('flex items-center justify-between gap-2 mb-2', className)}>
            <span className="text-xs font-extrabold uppercase tracking-wider text-pos-muted">{children}</span>
            {right}
        </div>
    );
}

const BTN_VARIANT = {
    primary:   'bg-accent-500 hover:bg-accent-600 active:bg-accent-700 text-white shadow-sm',
    secondary: 'bg-pos-surface hover:bg-pos-ground text-pos-text border border-pos-line',
    soft:      'bg-pos-ground hover:bg-pos-line text-pos-text',
    ghost:     'bg-transparent hover:bg-pos-ground text-pos-text',
    danger:    'bg-red-700 hover:bg-red-800 text-white shadow-sm',
    success:   'bg-green-700 hover:bg-green-800 text-white shadow-sm',
};
const BTN_SIZE = {
    md: 'h-11 px-4 text-sm',
    lg: 'h-12 px-5 text-base',
    xl: 'h-14 px-6 text-lg',
    hero: 'h-16 px-6 text-xl',
};

/** Button with the till's sizes: md 44, lg 48, xl 56, hero 64 (the action that ends a flow). */
export const PosButton = React.forwardRef(function PosButton(
    { variant = 'secondary', size = 'lg', block = false, icon: Icon, className, children, type = 'button', ...rest }, ref,
) {
    return (
        <button
            ref={ref}
            type={type}
            className={cx(
                'inline-flex items-center justify-center gap-2 rounded-xl font-extrabold whitespace-nowrap transition-colors active:scale-[0.99]',
                'disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100',
                BTN_VARIANT[variant] || BTN_VARIANT.secondary, BTN_SIZE[size] || BTN_SIZE.lg,
                block && 'w-full', className,
            )}
            {...rest}
        >
            {Icon && <Icon className={size === 'hero' || size === 'xl' ? 'h-6 w-6' : 'h-5 w-5'} aria-hidden="true" />}
            {children}
        </button>
    );
});

/**
 * Segmented control - one recessed track, one raised active segment. For
 * filters and modes (Today / Week / Month, Cash / Card). Each option may carry
 * a count, shown as a pill.
 */
export function PosSegmented({ options, value, onChange, size = 'lg', className, ariaLabel }) {
    return (
        <div role="group" aria-label={ariaLabel} className={cx('inline-flex flex-wrap gap-1 p-1 rounded-2xl bg-pos-ground border border-pos-line', className)}>
            {options.map(o => {
                const on = o.value === value;
                const Icon = o.icon;
                return (
                    <button
                        key={o.value}
                        type="button"
                        aria-pressed={on}
                        onClick={() => onChange(o.value)}
                        className={cx(
                            'inline-flex items-center justify-center gap-2 rounded-xl font-bold whitespace-nowrap transition-colors',
                            size === 'xl' ? 'h-14 px-5 text-base' : 'h-11 px-4 text-sm',
                            o.grow && 'flex-1',
                            on ? 'bg-pos-surface text-pos-text shadow-sm' : 'text-pos-muted hover:text-pos-text',
                        )}
                    >
                        {Icon && <Icon className="h-5 w-5" aria-hidden="true" />}
                        {o.label}
                        {o.count !== undefined && o.count !== null && (
                            <span className={cx('min-w-[24px] h-6 px-1.5 rounded-full text-xs font-extrabold inline-flex items-center justify-center',
                                on ? 'bg-accent-500 text-white' : 'bg-pos-line text-pos-text')}>
                                {o.count}
                            </span>
                        )}
                    </button>
                );
            })}
        </div>
    );
}

/** A figure tile for reports and summaries: label over a large tabular number. */
export function PosStat({ label, value, hint, icon: Icon, tone, className }) {
    return (
        <div className={cx('rounded-2xl bg-pos-surface border border-pos-line p-4 min-w-0', className)}>
            <div className="flex items-center gap-2 mb-2">
                {Icon && (
                    <span className={cx('w-8 h-8 rounded-xl flex items-center justify-center', tone ? `pos-tone-${tone}` : 'bg-pos-ground text-pos-muted')} aria-hidden="true">
                        <Icon className="h-4 w-4" />
                    </span>
                )}
                <span className="text-xs font-extrabold uppercase tracking-wider text-pos-muted truncate">{label}</span>
            </div>
            <div className="text-3xl font-extrabold tabular-nums tracking-tight text-pos-text leading-none truncate">{value}</div>
            {hint && <div className="mt-1.5 text-sm font-medium text-pos-muted truncate">{hint}</div>}
        </div>
    );
}

/** Status chip. tone: neutral | accent | success | warning | danger | info. */
export function PosBadge({ tone = 'neutral', className, children }) {
    return (
        <span className={cx('badge inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-xs font-extrabold whitespace-nowrap', `pos-tone-${tone}`, className)}>
            {children}
        </span>
    );
}

/** Empty state: what is missing and, when useful, what to do about it. */
export function PosEmpty({ icon: Icon, title, hint, action, className }) {
    return (
        <div className={cx('flex flex-col items-center justify-center text-center py-12 px-6', className)}>
            {Icon && (
                <div className="w-16 h-16 rounded-2xl bg-pos-ground text-pos-muted flex items-center justify-center mb-4" aria-hidden="true">
                    <Icon className="h-8 w-8" />
                </div>
            )}
            <p className="text-lg font-extrabold text-pos-text">{title}</p>
            {hint && <p className="mt-1 text-sm font-medium text-pos-muted max-w-sm">{hint}</p>}
            {action && <div className="mt-5">{action}</div>}
        </div>
    );
}

/** One label / value line of a totals block. */
export function PosTotalRow({ label, value, strong = false, tone, className }) {
    return (
        <div className={cx('flex items-baseline justify-between gap-3', className)}>
            <span className={cx(strong ? 'text-base font-extrabold text-pos-text' : 'text-sm font-semibold text-pos-muted', tone && `pos-tone-text-${tone}`)}>{label}</span>
            <span className={cx('tabular-nums', strong ? 'text-3xl font-extrabold tracking-tight text-pos-text' : 'text-base font-bold text-pos-text', tone && `pos-tone-text-${tone}`)}>{value}</span>
        </div>
    );
}
