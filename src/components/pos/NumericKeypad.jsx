import React from 'react';
import { Button } from '@/components/ui/button';
import { Delete } from 'lucide-react';
import { useMoney } from '@/lib/MoneyContext';
import { usePosV2 } from '@/lib/PosDesignContext';
import { getRegion } from '@/lib/region';

/**
 * String-based numeric keypad — avoids the "typing 0 resets to 0" bug.
 * `rawValue` is a string like "1050" meaning £10.50 (last two digits = pence).
 *
 * Where cash has no small coins (region.js wholeMoney, Sri Lanka) it is the
 * amount itself: "2000" is Rs 2,000. Typing 2000 used to give Rs 20.00.
 */
export const keypadValue = (raw, whole = false) => (raw === '' ? 0 : whole ? Number(raw) || 0 : parseInt(raw, 10) / 100);
export const keypadRaw = (amount, whole = false) => String(whole ? Math.round(amount * 100) / 100 : Math.round(amount * 100));

export default function NumericKeypad({ rawValue = '', onRawChange, onComplete, isDark = true }) {
    const { money, country } = useMoney();
    const whole = getRegion(country).wholeMoney;
    const v2 = usePosV2();
    const numericValue = keypadValue(rawValue, whole);

    const append = (digit) => {
        // An exact amount with cents was filled in for them: a new digit starts afresh.
        const typed = rawValue.includes('.') ? '' : rawValue;
        if (typed === '' && /^0+$/.test(digit)) return; // don't allow leading zeros
        const next = typed + digit;
        if (next.length > 7) return; // max £99999.99
        onRawChange(next);
    };

    const backspace = () => {
        onRawChange(rawValue.slice(0, -1));
    };

    const clear = () => onRawChange('');

    // New POS design: keys on the till's own tokens, OK as the accent action.
    // Sizes come from the pos-key / pos-keypad hooks in index.css (64px keys).
    const displayCls = v2 ? 'bg-pos-ground border border-pos-line' : isDark ? 'bg-gray-700' : 'bg-gray-100';
    const labelCls = v2 ? 'text-pos-muted font-extrabold uppercase tracking-wider' : isDark ? 'text-gray-400' : 'text-gray-500';
    const valueCls = v2 ? 'text-pos-text font-extrabold tabular-nums' : isDark ? 'text-white' : 'text-gray-900';
    const keyCls = v2
        ? 'bg-pos-surface hover:bg-pos-ground active:bg-pos-line text-pos-text border-pos-line shadow-sm'
        : isDark
            ? 'bg-gray-700 hover:bg-gray-600 text-white border-gray-600'
            : 'bg-gray-100 hover:bg-gray-200 text-gray-900 border-gray-300';
    const backspaceCls = v2
        ? 'bg-pos-ground hover:bg-pos-line text-pos-text border-pos-line'
        : isDark
            ? 'bg-gray-600 hover:bg-gray-500 text-white border-gray-600'
            : 'bg-gray-200 hover:bg-gray-300 text-gray-900 border-gray-300';
    const clearCls = v2 ? 'pos-tone-danger border border-red-600/30' : 'bg-red-800 hover:bg-red-700 text-white border border-gray-600';
    const okCls = v2 ? 'bg-accent-500 hover:bg-accent-600 text-white text-xl font-extrabold' : 'bg-green-600 hover:bg-green-700 text-white text-base font-bold';

    return (
        <div className="space-y-2">
            {/* Display */}
            <div className={`pos-key-display ${displayCls} rounded-xl px-4 py-3 text-right`}>
                <div className={`${labelCls} text-xs mb-0.5`}>Amount</div>
                <div className={`text-3xl font-bold ${valueCls}`}>{money(numericValue)}</div>
            </div>

            {/* Grid */}
            <div className="pos-keypad grid grid-cols-4 gap-1.5">
                {[1, 2, 3].map(k => (
                    <Button key={k} onClick={() => append(String(k))}
                        className={`pos-key h-12 text-xl font-bold border ${keyCls}`}>
                        {k}
                    </Button>
                ))}
                <Button onClick={backspace}
                    className={`pos-key h-12 text-xl font-bold border ${backspaceCls}`} aria-label="Delete last digit">
                    <Delete className="h-5 w-5" />
                </Button>

                {[4, 5, 6].map(k => (
                    <Button key={k} onClick={() => append(String(k))}
                        className={`pos-key h-12 text-xl font-bold border ${keyCls}`}>
                        {k}
                    </Button>
                ))}
                <Button onClick={clear}
                    className={`pos-key h-12 text-sm font-bold ${clearCls}`}>
                    {v2 ? 'Clear' : 'CLR'}
                </Button>

                {[7, 8, 9].map(k => (
                    <Button key={k} onClick={() => append(String(k))}
                        className={`pos-key h-12 text-xl font-bold border ${keyCls}`}>
                        {k}
                    </Button>
                ))}
                <Button onClick={onComplete}
                    className={`row-span-2 !h-auto self-stretch rounded-xl ${okCls}`}>
                    {v2 ? 'Done' : 'OK'}
                </Button>

                <Button onClick={() => append('0')}
                    className={`pos-key col-span-2 h-12 text-xl font-bold border ${keyCls}`}>
                    0
                </Button>
                <Button onClick={() => append('00')}
                    className={`pos-key h-12 text-xl font-bold border ${keyCls}`}>
                    00
                </Button>
            </div>
        </div>
    );
}