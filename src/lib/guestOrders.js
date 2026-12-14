import { base44 } from '@/api/base44Client';

// Guests (no account) see their orders through the guestOrders server function:
// a code texted to their phone opens a 24-hour guest session on this browser.
const TOKEN_KEY = 'md_guest_orders_session';

async function call(payload) {
    try {
        const res = await base44.functions.invoke('guestOrders', payload);
        return res?.data ?? res;
    } catch (e) {
        const data = e?.response?.data || e?.data || {};
        const err = new Error(data.error || 'Something went wrong. Please try again.');
        err.status = e?.response?.status || e?.status;
        err.expired = !!data.expired;
        throw err;
    }
}

export const guestSession = {
    get() {
        try {
            const s = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null');
            if (!s?.token || !s?.expires_at || new Date(s.expires_at).getTime() < Date.now()) return null;
            return s;
        } catch { return null; }
    },
    set(token, expires_at) { try { localStorage.setItem(TOKEN_KEY, JSON.stringify({ token, expires_at })); } catch { /* private mode */ } },
    clear() { try { localStorage.removeItem(TOKEN_KEY); } catch { /* private mode */ } },
};

// The browser that placed an order remembers it: orders placed here show without a code.
const DEVICE_KEY = 'md_guest_device';
const PENDING_KEY = 'md_guest_pending_claims';
const readJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

export const deviceToken = {
    get() {
        const d = readJson(DEVICE_KEY, null);
        return d?.token && d?.expires_at && new Date(d.expires_at).getTime() > Date.now() ? d.token : null;
    },
    set(token, expires_at) { writeJson(DEVICE_KEY, { token, expires_at }); },
    clear() { try { localStorage.removeItem(DEVICE_KEY); } catch { /* private mode */ } },
};
export const hasPendingClaims = () => readJson(PENDING_KEY, []).length > 0;

/** Remember an order this browser just placed (its checkout key proves it). Never throws. */
export async function rememberOrderOnThisBrowser(checkoutKey) {
    if (checkoutKey) writeJson(PENDING_KEY, [...new Set([...readJson(PENDING_KEY, []), checkoutKey])].slice(-10));
    return claimPendingOrders();
}
/** Finish any remembers that didn't complete (e.g. the page moved on too quickly). */
export async function claimPendingOrders() {
    const pending = readJson(PENDING_KEY, []);
    if (!pending.length) return;
    const left = [];
    for (const key of pending) {
        try {
            const r = await call({ action: 'claim_device', key, device_token: deviceToken.get() || undefined });
            if (r?.device_token) deviceToken.set(r.device_token, r.expires_at);
        } catch (e) {
            // Keep only retryable failures; a refused or too-old key is dropped.
            if (!e.status || e.status >= 500) left.push(key);
        }
    }
    writeJson(PENDING_KEY, left);
}
export async function listDeviceOrders() {
    const token = deviceToken.get();
    if (!token) return [];
    try {
        return (await call({ action: 'device_orders', device_token: token }))?.orders || [];
    } catch (e) {
        if (e.expired || e.status === 401) deviceToken.clear();
        return [];
    }
}
export async function getDeviceOrder(orderId) {
    const token = deviceToken.get();
    if (!token) return null;
    try { return (await call({ action: 'device_get', device_token: token, order_id: orderId }))?.order || null; } catch { return null; }
}

export const requestGuestCode = (phone) => call({ action: 'request_code', phone });

export async function verifyGuestCode(phone, code) {
    const data = await call({ action: 'verify_code', phone, code });
    if (data?.token) guestSession.set(data.token, data.expires_at);
    return data?.orders || [];
}

async function withSession(payload) {
    const s = guestSession.get();
    if (!s) { const e = new Error('Please verify your number again.'); e.expired = true; throw e; }
    try {
        return await call({ ...payload, token: s.token });
    } catch (e) {
        if (e.expired || e.status === 401) guestSession.clear();
        throw e;
    }
}

export const listGuestOrders = async () => (await withSession({ action: 'list' }))?.orders || [];
export const getGuestOrder = async (orderId) => (await withSession({ action: 'get', order_id: orderId }))?.order || null;

/** After a dropped connection at checkout: did the order go through? (No account needed.) */
export async function checkoutStatus(key) {
    try { return await call({ action: 'checkout_status', key }); } catch { return { found: false }; }
}
