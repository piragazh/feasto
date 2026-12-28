/**
 * The orders being taken on this phone, one for each table.
 *
 * Kept on the phone as they are typed. A browser throws a page away when the
 * phone is short of memory or the waiter opens another app, and the order the
 * guests had just given was lost with it. Each table keeps its own: food picked
 * for Table 1 used to follow the waiter to Table 2.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

const KEEP_MS = 12 * 60 * 60 * 1000;
const noteName = (restaurantId) => `waiter_baskets:${restaurantId || 'unknown'}`;

export function readBaskets(restaurantId, now = Date.now()) {
    try {
        const all = JSON.parse(localStorage.getItem(noteName(restaurantId)) || '{}');
        return Object.fromEntries(Object.entries(all).filter(([, b]) => now - b.at < KEEP_MS && (b.lines?.length || b.allergy)));
    } catch { return {}; }
}

function writeBaskets(restaurantId, baskets) {
    try { localStorage.setItem(noteName(restaurantId), JSON.stringify(baskets)); } catch { /* the order still works, it just won't survive a refresh */ }
}

const EMPTY = { lines: [], allergy: null };

/** { baskets, basketOf(id), change(id, fn), clear(id), move(from, to) } */
export default function useWaiterBaskets(restaurantId) {
    const [baskets, setBaskets] = useState({});
    const latest = useRef(baskets);
    const put = useCallback((next) => { latest.current = next; setBaskets(next); writeBaskets(restaurantId, next); }, [restaurantId]);
    useEffect(() => { if (restaurantId) { const kept = readBaskets(restaurantId); latest.current = kept; setBaskets(kept); } }, [restaurantId]);

    const change = useCallback((id, fn) => {
        const before = latest.current[id] || EMPTY;
        put({ ...latest.current, [id]: { ...before, ...fn(before), at: Date.now() } });
    }, [put]);
    const clear = useCallback((id) => { const { [id]: _gone, ...rest } = latest.current; put(rest); }, [put]);
    const move = useCallback((from, to) => {
        const { [from]: moved, ...rest } = latest.current;
        if (moved) put({ ...rest, [to]: moved });
    }, [put]);
    return { baskets, basketOf: (id) => baskets[id] || EMPTY, change, clear, move };
}
