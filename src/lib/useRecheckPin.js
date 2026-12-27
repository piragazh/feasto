/**
 * Signing in with no connection is checked against the copy on this till, so it
 * comes with no signed session - and without one the server records a sale, a
 * void or a discount against nobody (P-007, Krishna Bhavan, 27 Dec 2026).
 *
 * The PIN is held in memory only, for the person signed in, and sent to the
 * server once when the connection is back. It is never written to the device,
 * and it is forgotten as soon as it has been answered or someone else takes over.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import { saveStaffSession } from '@/lib/posStaffSession';
import { SAVE_TIMEOUT_MS, isConnectionProblem, withTimeout } from '@/lib/tillOffline';

const RETRY_MS = 15000;

export default function useRecheckPin({ restaurantId, staff, isOnline, onChecked }) {
    const due = useRef(null);
    const checked = useRef(onChecked);
    checked.current = onChecked;
    const [turn, setTurn] = useState(0);

    const remember = useCallback((member, pin) => { due.current = { id: member.id, pin }; setTurn((n) => n + 1); }, []);
    const forget = useCallback(() => { due.current = null; }, []);

    useEffect(() => {
        const mine = due.current;
        if (!mine || !isOnline || !restaurantId || staff?.id !== mine.id) return undefined;
        let retry;
        due.current = null;
        withTimeout(base44.functions.invoke('posVerifyStaffPin', { staff_id: mine.id, pin: mine.pin }), SAVE_TIMEOUT_MS)
            .then((res) => {
                const data = res?.data ?? res;
                if (!data?.valid) throw new Error(data?.error || 'refused');
                saveStaffSession(restaurantId, data.session, data.session_expires, data.staff);
                checked.current?.(data.staff);
            })
            .catch((e) => {
                if (isConnectionProblem(e)) {   // still not there: once more in a moment
                    due.current = mine;
                    retry = setTimeout(() => setTurn((n) => n + 1), RETRY_MS);
                    return;
                }
                toast.warning(`${staff.full_name}: tap your name and sign in again, so your sales carry your name.`, { duration: 15000 });
            });
        return () => clearTimeout(retry);
    }, [turn, isOnline, restaurantId, staff]);

    return { remember, forget };
}
