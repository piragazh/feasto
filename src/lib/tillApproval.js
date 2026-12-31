/**
 * A manager's number and PIN, checked on this till.
 *
 * Signing in keeps a fingerprint of the PIN on the till, so staff can sign in during an
 * outage (POSStaffLogin). The same fingerprint lets a manager approve a discount with no
 * wait and no internet. With a connection the cloud still hears of it straight after,
 * and one it refuses - the PIN was changed, the person is locked out - is taken back
 * (ManagerOverrideDialog).
 *
 * A person who has never signed in on this till is unknown here: only the cloud can check them.
 */
import { cacheStaffPin, getCachedStaffPin } from '@/components/pos/POSOfflineDB';
import { roleHasPermission } from '@/lib/posPermissions';

/** Like the cloud: five wrong PINs, then fifteen minutes. */
const WRONG_MAX = 5;
const LOCK_MS = 15 * 60 * 1000;
const KEY = 'mealdrop_till_wrong_pins';

/** As posVerifyStaffPin makes it (offlineHash). */
export async function pinHash(staffId, pin, restaurantId) {
    const data = new TextEncoder().encode(`${staffId}:${pin}:${restaurantId}`);
    const hash = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const readWrong = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const writeWrong = (all) => { try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* private window */ } };
const lockedNow = (id) => { const w = readWrong()[id]; return !!w && w.n >= WRONG_MAX && Date.now() - w.at < LOCK_MS; };
function countWrong(id) {
    const all = readWrong(); const w = all[id];
    all[id] = { n: w && Date.now() - w.at < LOCK_MS ? w.n + 1 : 1, at: Date.now() };
    writeWrong(all);
}
const clearWrong = (id) => { const all = readWrong(); if (all[id]) { delete all[id]; writeWrong(all); } };

/**
 * { answer, person }: 'yes'; 'not_allowed' (right PIN, but their role may not approve this);
 * 'wrong'; 'locked'; 'unknown' (this till can not tell).
 */
export async function askTill({ restaurant, staffList, staffNumber, pin, permission }) {
    const number = String(staffNumber).trim();
    const people = (staffList || []).filter((s) => s.is_active !== false && String(s.staff_number || '').trim() === number);
    const known = [];
    for (const person of people) {
        const kept = await getCachedStaffPin(person.id).catch(() => null);
        if (kept?.pin_hash && kept.restaurant_id === restaurant?.id) known.push({ person, hash: kept.pin_hash });
    }
    if (!known.length) return { answer: 'unknown' };
    if (known.some((k) => lockedNow(k.person.id))) return { answer: 'locked' };
    for (const { person, hash } of known) {
        if (await pinHash(person.id, pin, restaurant.id) !== hash) continue;
        clearWrong(person.id);
        return { answer: roleHasPermission(restaurant.role_permissions, person.role, permission) ? 'yes' : 'not_allowed', person };
    }
    known.forEach((k) => countWrong(k.person.id));
    return { answer: known.some((k) => lockedNow(k.person.id)) ? 'locked' : 'wrong' };
}

/** The cloud has just accepted this PIN: next time the till can check it. */
export async function rememberPin({ restaurant, staffList, staffId, pin }) {
    const person = (staffList || []).find((s) => s.id === staffId);
    if (!person || !restaurant?.id) return;
    clearWrong(staffId);
    try { await cacheStaffPin(person.id, restaurant.id, await pinHash(person.id, pin, restaurant.id), person); } catch { /* keeps nothing: the cloud is asked again */ }
}
