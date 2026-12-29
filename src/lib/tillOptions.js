import { useEffect, useState } from 'react';

/**
 * How the sales screen behaves on THIS till. Kept on the device, like light /
 * dark and tile size: where the screen stands and who works at it differ from
 * till to till in the same shop. Off until someone turns one on.
 */
const KEYS = {
    /** Order panel on the left, categories on the right (and the payment screen to match). */
    flipLayout: 'mealdrop.pos.flipLayout',
    /** Category Focused layout: return to the categories after each item. */
    backToCategories: 'mealdrop.pos.backToCategories',
    /** Typing on the Sales screen enters an item's number (15, Enter); 1-9 no longer pick a category. */
    itemNumbers: 'mealdrop.pos.itemNumbers',
};
export const TILL_OPTION_EVENT = 'mealdrop:till-option-changed';

export function readTillOption(name, storage = globalThis.localStorage) {
    try { return storage?.getItem(KEYS[name]) === '1'; } catch { return false; }
}

/** Returns what was actually kept, so a switch never shows a setting that did not save. */
export function writeTillOption(name, on, storage = globalThis.localStorage, target = globalThis.window) {
    try {
        if (on) storage?.setItem(KEYS[name], '1');
        else storage?.removeItem(KEYS[name]);
    } catch { /* storage blocked or full: stays as it was */ }
    try { target?.dispatchEvent?.(new CustomEvent(TILL_OPTION_EVENT)); } catch { /* no DOM */ }
    return readTillOption(name, storage);
}

/** [on, setOn], kept in step across every open part of the POS. */
export function useTillOption(name) {
    const [on, setOn] = useState(() => readTillOption(name));
    useEffect(() => {
        const sync = () => setOn(readTillOption(name));
        window.addEventListener(TILL_OPTION_EVENT, sync);
        window.addEventListener('storage', sync);
        return () => { window.removeEventListener(TILL_OPTION_EVENT, sync); window.removeEventListener('storage', sync); };
    }, [name]);
    return [on, (next) => setOn(writeTillOption(name, next))];
}
