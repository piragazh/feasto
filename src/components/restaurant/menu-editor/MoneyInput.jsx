import React from 'react';

/** A price box with the currency shown inside it. Works on text, so "0." can be typed. */
export default function MoneyInput({ symbol, prefixLabel, value, onChange, ...rest }) {
    return (
        <div className="flex items-center h-11 rounded-lg border border-pos-line bg-white overflow-hidden focus-within:outline focus-within:outline-2 focus-within:outline-orange-700">
            <span className="pl-3 pr-1.5 text-sm text-pos-muted whitespace-nowrap" aria-hidden="true">
                {prefixLabel && <span className="sm:hidden">{prefixLabel} </span>}{symbol}
            </span>
            <input
                type="number"
                step="0.01"
                inputMode="decimal"
                value={value}
                onChange={(e) => onChange(e.target.value)}
                // Scrolling the form with the wheel over a price must not change the price.
                onWheel={(e) => e.currentTarget.blur()}
                className="flex-1 min-w-0 h-full bg-transparent pr-2 text-base md:text-sm text-pos-text tabular-nums placeholder:text-pos-muted !outline-none"
                {...rest}
            />
        </div>
    );
}
