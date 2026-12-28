/**
 * Moving between the waiter's screens with the phone's own Back button.
 *
 * Every screen (and every sheet that slides up) is a step in the browser's
 * history, so Back goes one step back. In the old app it left the app, and the
 * order with it. The step is kept for the tab as well: after a refresh the waiter is
 * where they were (loading the app empties the page's own history state - app-params.js).
 */
import { useCallback, useEffect, useRef, useState } from 'react';

const HOME = { name: 'tables' };
const KEEP = ['tables', 'table', 'menu', 'review', 'guests'];
const kept = () => window.history.state?.waiter;
const NOTE = 'waiter_step';
const note = () => { try { sessionStorage.setItem(NOTE, JSON.stringify({ step: kept() || HOME, depth: window.history.state?.waiterDepth || 0 })); } catch { /* back to the tables after a refresh */ } };
/** Where this tab was before the page was loaded again, put back into its history. */
function wake() {
    if (!kept()) {
        try {
            const { step, depth } = JSON.parse(sessionStorage.getItem(NOTE) || 'null') || {};
            if (step) window.history.replaceState({ ...window.history.state, waiter: step, waiterDepth: depth }, '');
        } catch { /* nothing kept */ }
    }
    return KEEP.includes(kept()?.name) ? { ...kept(), sheet: undefined } : HOME;
}

export default function useWaiterNav() {
    const [screen, setScreen] = useState(wake);
    const waiting = useRef(null);
    const depth = () => window.history.state?.waiterDepth || 0;
    const write = (how, next, at) => { window.history[how]({ ...window.history.state, waiter: next, waiterDepth: at }, ''); note(); };

    useEffect(() => {
        const moved = () => {
            const next = waiting.current;
            waiting.current = null;
            if (next) { write('pushState', next, depth() + 1); setScreen(next); return; }
            note();
            setScreen(kept() || HOME);
        };
        window.addEventListener('popstate', moved);
        return () => window.removeEventListener('popstate', moved);
    }, []);

    const go = useCallback((next) => { write('pushState', next, depth() + 1); setScreen(next); }, []);
    const swap = useCallback((next) => { write('replaceState', next, depth()); setScreen(next); }, []);
    const back = useCallback(() => { if (depth() > 0) window.history.back(); else swap(HOME); }, [swap]);
    /** Back to the tables, and on to `next`: Back from there is the tables, not the order just sent. */
    const restart = useCallback((next) => {
        setScreen(next || HOME);
        if (depth() > 0) { waiting.current = next || null; window.history.go(-depth()); } else if (next) go(next);
    }, [go]);
    return { screen, go, swap, back, restart };
}
