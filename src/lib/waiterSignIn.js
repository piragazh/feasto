/**
 * Staying signed in on the waiter's phone.
 *
 * The till asks for the PIN each time it is opened. A phone's browser reloads the
 * page many times a shift, and typing a number and PIN with guests waiting is how
 * phones end up shared. So the waiter stays signed in while the signed session
 * their PIN earned is still good (posStaffSession, 12 hours) and the phone was
 * used in the last three hours. Anyone who signed in with no connection has no
 * signed session, and signs in again.
 */
import { readStaffSession } from '@/lib/posStaffSession';

const IDLE_MS = 3 * 60 * 60 * 1000;
const name = (restaurantId) => `waiter_signed_in:${restaurantId}`;

export function rememberWaiter(restaurantId, staff, now = Date.now()) {
    try { localStorage.setItem(name(restaurantId), JSON.stringify({ id: staff.id, at: now })); } catch { /* asked for the PIN again, that's all */ }
}

export function forgetWaiter(restaurantId) {
    try { localStorage.removeItem(name(restaurantId)); } catch { /* nothing kept */ }
}

/** The waiter to carry on as, or null. staffList: who works here now. */
export function recallWaiter(restaurantId, staffList, now = Date.now()) {
    try {
        const kept = JSON.parse(localStorage.getItem(name(restaurantId)) || 'null');
        if (!kept || now - kept.at > IDLE_MS || readStaffSession(restaurantId)?.staff_id !== kept.id) return null;
        return (staffList || []).find((s) => s.id === kept.id && s.is_active !== false) || null;
    } catch { return null; }
}
