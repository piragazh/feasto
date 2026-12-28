/**
 * Buzz and ring once when food becomes ready - for my tables, and for tables that
 * are nobody's yet. What was already ready when the app opened is on the screen,
 * and does not ring.
 */
import { useEffect, useRef } from 'react';
import { playAlert, primeAudioOnFirstGesture } from '@/lib/posSound';
import { isMine } from '@/lib/waiter-logic';

export function buzz() {
    try { navigator.vibrate?.([350, 150, 350]); } catch { /* an iPhone can't: it still rings */ }
    playAlert();
}

export default function useReadyAlerts(parties, staff, loaded) {
    const heard = useRef(null);
    useEffect(() => primeAudioOnFirstGesture(), []);
    useEffect(() => {
        if (!loaded) return;
        const keys = parties.filter((v) => isMine(v, staff) || !v.server).flatMap((v) => v.readyKey.split('|').filter(Boolean));
        const fresh = heard.current && keys.some((k) => !heard.current.has(k));
        heard.current = new Set([...(heard.current || []), ...keys]);
        if (fresh) buzz();
    }, [parties, staff, loaded]);
}
