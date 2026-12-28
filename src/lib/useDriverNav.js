/** Moving between the driver's screens with the phone's own Back button: each screen, and each sheet that slides up, is one step back. */
import { useCallback, useEffect, useState } from 'react';

const HOME = { name: 'orders' };
const read = () => window.history.state?.driver || HOME;
const depth = () => window.history.state?.driverDepth || 0;
const write = (how, step, at) => window.history[how]({ ...window.history.state, driver: step, driverDepth: at }, '');

export default function useDriverNav() {
    const [step, setStep] = useState(HOME);
    useEffect(() => {
        const moved = () => setStep(read());
        window.addEventListener('popstate', moved);
        return () => window.removeEventListener('popstate', moved);
    }, []);
    const go = useCallback((next) => { write('pushState', next, depth() + 1); setStep(next); }, []);
    const swap = useCallback((next) => { write('replaceState', next, depth()); setStep(next); }, []);
    const back = useCallback(() => { if (depth() > 0) window.history.back(); else swap(HOME); }, [swap]);
    /** All the way back to the orders. */
    const home = useCallback(() => { setStep(HOME); if (depth() > 0) window.history.go(-depth()); else swap(HOME); }, [swap]);
    return { step, go, swap, back, home };
}
