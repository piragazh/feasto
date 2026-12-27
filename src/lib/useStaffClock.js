import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import { readStaffSession } from '@/lib/posStaffSession';
import { staffErrorMessage } from '@/lib/function-errors';
import { withTimeout } from '@/lib/tillOffline';
import { clockedInText, clockedOutText, notClockedInText, signInNotice } from '@/lib/staffClock';

const keyOf = (restaurantId, staffId) => ['time-clock', restaurantId, staffId];
const DONE = { break_start: 'Break started', break_end: 'Break ended' };

/**
 * The signed-in person's shift and what they can do with it. One copy for the top
 * bar, the staff sheet and the Staff screen: they share the query.
 *
 * The server acts on whoever the signed PIN session names, so a session left by
 * someone else (signing in offline issues none) is never used here.
 */
export default function useStaffClock(restaurantId, staff) {
    const qc = useQueryClient();
    const key = keyOf(restaurantId, staff?.id);

    const call = async (action, member, extra = {}) => {
        const session = readStaffSession(restaurantId);
        if (!session || session.staff_id !== member?.id) throw new Error('Sign in again with your PIN when the connection is back, then clock in.');
        const res = await withTimeout(base44.functions.invoke('posTimeClock', { action, restaurant_id: restaurantId, staff_session: session.session, ...extra }), 15000);
        const data = res?.data ?? res;
        if (data?.error) throw new Error(data.error);
        return data;
    };
    // A status request already on its way must not overwrite the newer answer.
    const keep = async (member, entry) => {
        const memberKey = keyOf(restaurantId, member.id);
        await qc.cancelQueries({ queryKey: memberKey });
        qc.setQueryData(memberKey, { entry: entry || null });
    };

    const { data, isLoading } = useQuery({
        queryKey: key,
        queryFn: () => call('status', staff),
        enabled: !!restaurantId && !!staff,
        staleTime: 60000,
    });

    /** Clock in / out or a break, for whoever is signed in. Returns whether it worked. */
    const act = async (action, member = staff) => {
        try {
            const { entry } = await call(action, member);
            await keep(member, action === 'clock_out' ? null : entry);
            toast.success(action === 'clock_in' ? clockedInText(entry, member.full_name)
                : action === 'clock_out' ? clockedOutText(entry, member.full_name) : DONE[action]);
            return true;
        } catch (e) {
            toast.error(staffErrorMessage(e, 'The time clock could not be reached. Try again.'));
            return false;
        }
    };

    /** Signing in to the till starts the shift. It never holds up or blocks the sign-in. */
    const signIn = async (member, { hasPin }) => {
        const offer = { action: { label: 'Clock in', onClick: () => act('clock_in', member) }, duration: 12000 };
        // Without a PIN anyone can tap the name, so it is asked rather than assumed.
        if (!hasPin) { toast.info(notClockedInText('no_pin', member.full_name), offer); return; }
        try {
            const result = await call('clock_in', member, { auto: true });
            await keep(member, result.entry);
            const notice = signInNotice(result, member.full_name);
            if (notice) toast[notice.tone](notice.text, notice.offerClockIn ? offer : { duration: notice.tone === 'warning' ? 12000 : 4000 });
        } catch {
            toast.warning(notClockedInText('unreachable', member.full_name), { duration: 8000 });
        }
    };

    return { entry: data?.entry, isLoading, act, signIn };
}
