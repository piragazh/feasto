/**
 * Where the driver is, for the customer's map.
 *
 * On only while at work or carrying food. Sent every 20 seconds on the road, and only
 * when they moved: a phone standing outside a flat used to send the same place again and
 * again, and each send costs. With nothing in the bag it is sent every 5 minutes at most.
 * A web page can't follow a locked phone: the app says so instead of pretending.
 */
import { useEffect, useRef, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { kmBetween, worthSending } from '@/lib/driver-logic';

/** state: 'off' (not needed) | 'waiting' | 'ok' | 'blocked' */
export default function useDriverLocation({ on, carrying }) {
    const [state, setState] = useState('off');
    const [place, setPlace] = useState(null);
    const last = useRef(null);
    const busy = useRef(carrying);
    busy.current = carrying;
    // Food just collected: the customer's map should not wait for the next slow turn.
    useEffect(() => { if (carrying) last.current = null; }, [carrying]);
    useEffect(() => {
        if (!on) { setState('off'); return undefined; }
        if (!navigator.geolocation) { setState('blocked'); return undefined; }
        setState((s) => (s === 'ok' ? s : 'waiting'));
        const id = navigator.geolocation.watchPosition(({ coords }) => {
            const here = { lat: coords.latitude, lng: coords.longitude };
            setState('ok');
            setPlace((p) => (p && kmBetween(p, here) < 0.02 ? p : here));      // no redraw for every step
            if (!worthSending(here, last.current, busy.current)) return;
            const before = last.current;
            last.current = { ...here, at: Date.now() };
            base44.functions.invoke('driverAction', { action: 'updateLocation', ...here }).catch(() => { last.current = before; });
        }, (e) => { if (e?.code === 1) setState('blocked'); }, { enableHighAccuracy: carrying, maximumAge: carrying ? 5000 : 60000, timeout: 30000 });
        return () => navigator.geolocation.clearWatch(id);
    }, [on, carrying]);
    return { state, place };
}
