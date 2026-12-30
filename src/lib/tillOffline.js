/**
 * Opening the till with no connection.
 *
 * Once open, the till already coped with an outage. It could not be OPENED in
 * one: the page itself was never kept on the device, and starting it needs the
 * sign-in, the restaurant and the staff list from the server. A tablet that
 * restarted during a power cut could not sell until the internet came back.
 *
 * Every successful start now leaves a copy here. With no connection the till
 * opens from that copy: staff still sign in with their PIN (checked against the
 * hash kept on this till), sales queue as they do in any outage, and everything
 * is read from the server again as soon as it answers.
 *
 * Only for an account that was signed in on this device: signing out removes
 * the copy, a refusal from the server removes it, and it stops working after
 * seven days without a connection.
 */
import { saveDeviceNote, readDeviceNote, deleteDeviceNote } from '@/components/pos/POSOfflineDB';
import { isNetworkError } from '@/lib/networkStatus';

const NOTE = 'till_start';
export const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** How long to wait for the server when there is a copy to open from. */
export const START_TIMEOUT_MS = 12000;
/**
 * How long a paid sale may take to save. A connection that is up but going
 * nowhere held the till for minutes; after this the sale is kept on the till and
 * synced under the same key, so one that did get through is not counted twice.
 */
export const SAVE_TIMEOUT_MS = 20000;

/** After a good start: what the till needs to open next time without the server. */
export async function rememberTill({ user, restaurant, staff }) {
    if (!user?.email || !restaurant?.id) return;
    try {
        const note = (await readDeviceNote(NOTE)) || { tills: {} };
        // One account per device: another account's restaurants don't stay behind.
        const tills = note.email === user.email ? note.tills : {};
        tills[restaurant.id] = { restaurant, staff: staff || [], saved_at: Date.now() };
        await saveDeviceNote(NOTE, {
            email: user.email, last: restaurant.id, tills,
            user: { id: user.id, email: user.email, role: user.role, full_name: user.full_name },
        });
    } catch { /* no storage on this device: it just can't open offline */ }
}

/** The copy for this restaurant (or the last one opened), or null. */
export async function recallTill(restaurantId) {
    try {
        const note = await readDeviceNote(NOTE);
        const till = note?.tills?.[restaurantId || note.last];
        if (!till || Date.now() - till.saved_at > MAX_AGE_MS) return null;
        return { user: note.user, restaurant: till.restaurant, staff: till.staff, saved_at: till.saved_at };
    } catch { return null; }
}

export async function forgetTill() {
    try { await deleteDeviceNote(NOTE); } catch { /* nothing kept */ }
}

/** Was this the connection, rather than the server saying no? Our helpers wrap the real error in `cause`. */
export const isConnectionProblem = (e) => isNetworkError(e) || isNetworkError(e?.cause);

const TIMED_OUT = 'Connection timed out';
/** No answer in time, which is not "it did not arrive": the server may still be working on it. */
export const isTimedOut = (e) => (e?.cause || e)?.message === TIMED_OUT;

export function withTimeout(promise, ms) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(TIMED_OUT)), ms); }),
    ]).finally(() => clearTimeout(timer));
}

/** Ask the service worker to keep the till's page and code on this device (public/sw.js KEEP_TILL). */
export function keepTillPageOnDevice() {
    try {
        if (!('serviceWorker' in navigator)) return;
        const here = window.location.origin;
        const files = performance.getEntriesByType('resource').map((r) => r.name)
            .filter((u) => u.startsWith(`${here}/assets/`));
        navigator.serviceWorker.ready
            .then((reg) => reg.active?.postMessage({ type: 'KEEP_TILL', urls: [...new Set(files)] }))
            .catch(() => {});
    } catch { /* the till still works, it just can't open offline */ }
}
