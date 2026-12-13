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
