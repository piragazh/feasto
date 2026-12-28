import React, { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Button } from "@/components/ui/button";
import { Delete, Space } from 'lucide-react';

const LETTERS = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
    ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
    ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
    ['Z', 'X', 'C', 'V', 'B', 'N', 'M']
];

/**
 * The till's own keyboard, along the bottom of the screen.
 *
 * It must never cover what it is typing into. It used to sit inside the pop-up
 * that opened it, over the box, Cancel and Add. Now it hangs on the page itself
 * and says how tall it is (--osk-h, data-osk on <html>): pop-ups move above it
 * (index.css), and anything marked data-osk-lift is shortened to end above it.
 *
 * numbers: a number pad for a price. decimal = false leaves out the point.
 */
export default function OnScreenKeyboard({ onKeyPress, onBackspace, onSpace, onClose, isDark = true, numbers = false, decimal = true }) {
    const box = useRef(null);

    useLayoutEffect(() => {
        const root = document.documentElement;
        const lifted = [...document.querySelectorAll('[data-osk-lift]')];
        const fit = () => {
            const height = box.current?.offsetHeight || 0;
            root.dataset.osk = '';
            root.style.setProperty('--osk-h', `${height}px`);
            for (const el of lifted) {
                el.style.height = '';
                const { bottom, height: tall } = el.getBoundingClientRect();
                const under = bottom - (window.innerHeight - height);
                if (under > 0) el.style.height = `${Math.max(0, tall - under)}px`;
            }
        };
        fit();
        // The box being typed into, in view once the room has changed.
        const later = requestAnimationFrame(() => document.activeElement?.scrollIntoView?.({ block: 'center' }));
        window.addEventListener('resize', fit);
        return () => {
            cancelAnimationFrame(later);
            window.removeEventListener('resize', fit);
            delete root.dataset.osk;
            root.style.removeProperty('--osk-h');
            for (const el of lifted) el.style.height = '';
        };
    }, [numbers]);

    const keyCls = `h-12 [@media(max-height:700px)]:h-11 font-bold text-lg border ${isDark
        ? 'bg-gray-700 hover:bg-gray-600 text-white border-gray-600'
        : 'bg-gray-100 hover:bg-gray-200 text-gray-900 border-gray-300'}`;
    const backspace = (cls) => (
        <Button onClick={onBackspace} aria-label="Delete the last character" className={`${cls} bg-red-600 hover:bg-red-700 text-white font-bold border border-red-500`}>
            <Delete className="h-5 w-5" />
        </Button>
    );
    // The box lets go of the cursor, so that tapping it brings the keyboard back.
    const finish = () => { document.activeElement?.blur?.(); onClose(); };
    const done = (cls) => <Button onClick={finish} className={`${cls} bg-green-600 hover:bg-green-700 text-white font-bold border border-green-500`}>Done</Button>;
    const size = 'h-12 [@media(max-height:700px)]:h-11';

    // A pop-up turns off taps outside it, so taps are turned back on here; and a
    // press must not take the cursor out of the box being typed into.
    return createPortal(
        <div ref={box} data-osk-keys="" onMouseDown={e => e.preventDefault()} style={{ pointerEvents: 'auto' }}
            className={`fixed bottom-0 left-0 right-0 p-2 z-[9999] shadow-2xl border-t-2 ${isDark ? 'bg-gray-900 border-gray-700' : 'bg-white border-gray-300'}`}>
            {numbers ? (
                <div className="max-w-md mx-auto grid grid-cols-4 gap-1">
                    {['1', '2', '3'].map(k => <Button key={k} onClick={() => onKeyPress(k)} className={keyCls}>{k}</Button>)}
                    {backspace(size)}
                    {['4', '5', '6'].map(k => <Button key={k} onClick={() => onKeyPress(k)} className={keyCls}>{k}</Button>)}
                    {done('h-full row-span-3')}
                    {['7', '8', '9'].map(k => <Button key={k} onClick={() => onKeyPress(k)} className={keyCls}>{k}</Button>)}
                    {decimal && <Button onClick={() => onKeyPress('.')} className={keyCls}>.</Button>}
                    <Button onClick={() => onKeyPress('0')} className={`${keyCls} ${decimal ? 'col-span-2' : 'col-span-3'}`}>0</Button>
                </div>
            ) : (
                <div className="max-w-4xl mx-auto space-y-1">
                    {LETTERS.map((row, rowIndex) => (
                        <div key={rowIndex} className="flex gap-1 justify-center">
                            {row.map(key => (
                                <Button key={key} onClick={() => onKeyPress(key)} className={`${keyCls} min-w-[2.5rem] flex-1 max-w-[4rem]`}>{key}</Button>
                            ))}
                        </div>
                    ))}
                    <div className="flex gap-1 justify-center">
                        {backspace(`${size} flex-1 max-w-[8rem]`)}
                        <Button onClick={onSpace} aria-label="Space" className={`${keyCls} flex-[3]`}><Space className="h-5 w-5" /></Button>
                        {done(`${size} flex-1 max-w-[8rem]`)}
                    </div>
                </div>
            )}
        </div>,
        document.body,
    );
}
