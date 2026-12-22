/**
 * Sending an order, and knowing what happened to it (22 Dec 2026).
 *
 * When the reply was lost - signal dropped, server slow - checkout said "Failed to
 * place order, please try again", although the order had often been saved and the card
 * charged. Trying again made a second order. So a lost reply is now a question, not a
 * failure: ask whether the order exists, and send the SAME request again (same key, so
 * the server can only ever save it once).
 *
 * Returns one of:
 *   { ok: true, data }                               saved (now or by an earlier try)
 *   { ok: false, refused: true, code, message, refunded }  the server said no
 *   { ok: false, uncertain: true }                   still unknown
 */
const RETRY_CODES = ['ORDER_IN_PROGRESS', 'STRIPE_RETRIEVE_FAILED', 'ORDER_CREATE_FAILED', 'PAYMENT_NOT_SUCCEEDED'];
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const bodyOf = (err) => err?.data ?? err?.originalError?.response?.data ?? err?.response?.data ?? null;

/** Did the server really decide, or did something fail on the way? */
export function isDecision(err) {
    const body = bodyOf(err);
    const status = Number(err?.status ?? err?.response?.status ?? err?.originalError?.response?.status ?? 0);
    if (!body?.code || RETRY_CODES.includes(body.code)) return false;
    return body.refunded === true || (status >= 400 && status < 500);
}

export async function placeOrder({ send, find, tries = 4, wait = pause }) {
    for (let i = 0; i < tries; i++) {
        try {
            const res = await send();
            if (res?.data?.success && res.data.order_id) return { ok: true, data: res.data };
            if (res?.data?.code && !RETRY_CODES.includes(res.data.code)) {
                return { ok: false, refused: true, code: res.data.code, message: res.data.error || '', refunded: res.data.refunded === true };
            }
        } catch (err) {
            if (isDecision(err)) {
                const b = bodyOf(err);
                return { ok: false, refused: true, code: b.code, message: typeof b.error === 'string' ? b.error : '', refunded: b.refunded === true };
            }
        }
        await wait(1500 * (i + 1));
        const found = await Promise.resolve().then(find).catch(() => null);
        if (found?.found && found.order?.id) {
            return { ok: true, data: { success: true, order_id: found.order.id, order_number: found.order.order_number, duplicate: true } };
        }
    }
    return { ok: false, uncertain: true };
}

// ── A cash order's key ───────────────────────────────────────────────────────
// Every tap used to make a new key, so the server could not tell a retry from a new
// order. The key now belongs to the basket: the same basket, sent again within 15
// minutes (even after a refresh), is the same order. Cleared once it is saved.
const STORE = 'cash_order_key_v1';
const KEEP_MS = 15 * 60 * 1000;

export function randomOrderKey(prefix) {
    let rand = '';
    try {
        rand = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
        rand = Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
    }
    return `${prefix}_${Date.now()}_${rand}`;
}

export function cashOrderKey(basket, storage = globalThis.sessionStorage, now = Date.now()) {
    const about = JSON.stringify(basket);
    try {
        const kept = JSON.parse(storage.getItem(STORE) || 'null');
        if (kept?.about === about && now - kept.at < KEEP_MS) return kept.key;
    } catch { /* storage off: fall through to a fresh key */ }
    const key = randomOrderKey('ps_cash');
    try { storage.setItem(STORE, JSON.stringify({ key, about, at: now })); } catch { /* still works for this tap */ }
    return key;
}

export function clearCashOrderKey(storage = globalThis.sessionStorage) {
    try { storage.removeItem(STORE); } catch { /* nothing kept */ }
}
