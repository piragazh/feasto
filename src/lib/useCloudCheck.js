/**
 * A question only the cloud can answer - may this coupon be used, is this the PIN of a
 * manager this till does not know? - asked while a customer is waiting.
 *
 * The till used to say "Checking..." for as long as it took, and with no answer there was
 * no way on. Now after a few seconds, or at once with no internet, the cashier may carry
 * on without it.
 *
 * An answer that comes after the cashier has gone on is never used: it would change
 * the price of a sale that is being paid, or already has been.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isConnectionProblem, isTimedOut, withTimeout } from '@/lib/tillOffline';
import { isServerFault } from '@/lib/networkStatus';

/** An ordinary answer takes one or two seconds. After this the cashier gets the choice. */
export const SAY_SLOW_AFTER_MS = 4000;
/** And after this it is not waited for any more. */
export const GIVE_UP_AFTER_MS = 12000;

/**
 * check.state: null, or { what, phase: 'checking' | 'slow' | 'failed', offline }.
 * check.start({ what, ask, got, refused, left, late })
 *   ask: asks the cloud. got(answer) / refused(error): what it said.
 *   left(): the cashier carried on without it. late(answer): it came after that.
 */
export function useCloudCheck() {
    const [state, setState] = useState(null);
    const job = useRef(null);

    const start = useCallback((next) => {
        const mine = { ...next };
        job.current = mine;
        const current = () => job.current === mine;
        if (!navigator.onLine) { setState({ what: mine.what, phase: 'failed', offline: true }); return; }
        setState({ what: mine.what, phase: 'checking' });
        const slow = setTimeout(() => { if (current()) setState({ what: mine.what, phase: 'slow' }); }, SAY_SLOW_AFTER_MS);
        const asking = Promise.resolve().then(mine.ask);
        withTimeout(asking, GIVE_UP_AFTER_MS).then(
            (answer) => {
                clearTimeout(slow);
                if (!current()) { mine.late?.(answer); return; }
                job.current = null;
                setState(null);
                mine.got(answer);
            },
            (e) => {
                clearTimeout(slow);
                if (isTimedOut(e)) asking.then((answer) => mine.late?.(answer), () => {});
                if (!current()) return;
                if (isConnectionProblem(e) || isServerFault(e)) { setState({ what: mine.what, phase: 'failed', offline: !navigator.onLine }); return; }
                job.current = null;
                setState(null);
                mine.refused(e);
            },
        );
    }, []);

    const retry = useCallback(() => { if (job.current) start(job.current); }, [start]);
    const leave = useCallback(() => {
        const was = job.current;
        job.current = null;
        setState(null);
        was?.left?.();
    }, []);
    // The screen is gone: whatever comes now is too late.
    useEffect(() => () => { job.current = null; }, []);

    return useMemo(() => ({ state, start, retry, leave }), [state, start, retry, leave]);
}
