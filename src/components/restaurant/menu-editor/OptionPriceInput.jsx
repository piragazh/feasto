import React, { useEffect, useState } from 'react';
import MoneyInput from './MoneyInput';

/**
 * A price inside an option group, stored as a number.
 *   Online price: empty means 0 (no extra charge).
 *   In-store price (`allowSame`): empty means "same as online" and is stored as
 *   undefined, so 0 there really is free.
 */
export default function OptionPriceInput({ value, onChange, allowSame = false, ...rest }) {
    const toText = (v) => (allowSame ? String(v ?? '') : v ? String(v) : '');
    const toValue = (text) => (allowSame && text === '' ? undefined : parseFloat(text) || 0);
    const [text, setText] = useState(() => toText(value));

    // Pasting a group or loading a template changes the value from outside.
    useEffect(() => {
        setText(current => ((toValue(current) ?? null) === (value ?? (allowSame ? null : 0)) ? current : toText(value)));
    }, [value]);

    return <MoneyInput value={text} onChange={(t) => { setText(t); onChange(toValue(t)); }} placeholder={allowSame ? 'Same' : '0.00'} {...rest} />;
}
