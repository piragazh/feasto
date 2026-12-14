/**
 * guestOrders - how a customer who did not sign in sees their own orders.
 *
 * The Order table is closed to anonymous visitors, so guests prove they own a
 * phone number with a texted code and get a short-lived guest session. They
 * then see orders placed with that number, with customer-facing fields only.
 *
 * No login needed (guests). Actions:
 *   request_code    { phone }               text a 6-digit code (only if that number has orders)
 *   verify_code     { phone, code }         -> { token, expires_at, orders }
 *   list            { token }               -> { orders }
 *   get             { token, order_id }     -> { order }  (one order on that number)
 *   checkout_status { key }                 -> { found, order: { id, order_number, status } }
 *                                              key = the checkout's own idempotency key
 *   claim_device    { key, device_token? }  -> { device_token, expires_at }
 *                                              the browser that placed an order (proved by the
 *                                              checkout's secret key, within 2 hours) remembers it
 *   device_orders   { device_token }        -> { orders }  (only the orders this browser placed)
 *   device_get      { device_token, order_id } -> { order }
 *
 * A browser sees the orders it placed itself without a code. The full history of
 * a phone number still needs the texted code (anyone could type someone else's
 * number at checkout); after that the browser is remembered for 30 days.
 *
 * Limits: 3 codes per number per 30 minutes, 60 s between codes, a code lasts
 * 10 minutes and allows 5 tries; a guest session lasts 24 hours. Codes and
 * session tokens are stored only as hashes (GuestAccess, admin-only table).
 * The reply to request_code is the same whether or not the number has orders,
 * so it cannot be used to find out who has ordered.
 */

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

// region-mirror:start
// SYNC RULE: server copy of the phone rules in src/lib/region.js + src/lib/phone.js
// (functions cannot import src/). Every copy must be identical to
// scripts/region-mirror.snippet.js; scripts/check-region.mjs enforces it and
// runs this code against src/lib/phone.js.
const REGION_PHONE = {
    GB: { dialCode: '44', trunkPrefix: '0', mobileNational: /^7\d{9}$/ },
    LK: { dialCode: '94', trunkPrefix: '0', mobileNational: /^7\d{8}$/ },
};
function regionCountry(code) {
    const c = typeof code === 'string' ? code.trim().toUpperCase() : '';
    return REGION_PHONE[c] ? c : 'GB';
}
function regionMobileE164(raw, country) {
    const r = REGION_PHONE[regionCountry(country)];
    const text = String(raw ?? '').trim();
    let digits = text.replace(/\D/g, '');
    if (!digits) return null;
    let international = text.startsWith('+');
    if (digits.startsWith('00')) { digits = digits.slice(2); international = true; }
    let n;
    if (international) n = digits.startsWith(r.dialCode) ? digits.slice(r.dialCode.length) : '';
    else if (digits.startsWith(r.dialCode) && r.mobileNational.test(digits.slice(r.dialCode.length))) n = digits.slice(r.dialCode.length);
    else if (r.trunkPrefix && digits.startsWith(r.trunkPrefix)) n = digits.slice(r.trunkPrefix.length);
    else n = digits;
    return r.mobileNational.test(n) ? `+${r.dialCode}${n}` : null;
}
// A country's own sender setting. GB keeps the original secret names; other
// countries add _<CODE> (HTTPSMS_FROM_LK, TWILIO_PHONE_NUMBER_LK, ...).
function regionEnv(name, country) {
    const c = regionCountry(country);
    return Deno.env.get(c === 'GB' ? name : `${name}_${c}`) || '';
}
// The country of the restaurant a message is for: from the restaurant, else
// from the order's restaurant, else GB. Any lookup problem means GB, which is
// exactly how every message was handled before region support.
async function restaurantCountryFor(base44, restaurantId, orderId) {
    try {
        let id = restaurantId;
        if (!id && orderId) {
            const orders = await base44.asServiceRole.entities.Order.filter({ id: orderId });
            id = orders?.[0]?.restaurant_id;
        }
        if (!id) return 'GB';
        const rows = await base44.asServiceRole.entities.Restaurant.filter({ id });
        return regionCountry(rows?.[0]?.country);
    } catch (_) {
        return 'GB';
    }
}
// region-mirror:end

const CODE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;   // the browser is remembered for 30 days
const DEVICE_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const CLAIM_WINDOW_MS = 2 * 60 * 60 * 1000;
const MAX_DEVICE_ORDERS = 50;
const SEND_WINDOW_MS = 30 * 60 * 1000;
const MAX_SENDS = 3;
const MIN_GAP_MS = 60 * 1000;
const MAX_TRIES = 5;
const MAX_ORDERS = 50;

// What a customer sees of their own order. Everything else (payment ids, staff,
// commission, internal review and sync fields, CRM links) stays on the server.
const GUEST_FIELDS = ['id', 'created_date', 'updated_date', 'order_number', 'order_source', 'restaurant_id', 'restaurant_name',
    'customer_phone', 'phone', 'customer_email', 'guest_name', 'guest_email', 'items', 'subtotal', 'delivery_fee',
    'small_order_surcharge', 'discount', 'coupon_code', 'coupon_codes', 'total', 'tip_amount', 'payment_method',
    'payment_status', 'status', 'order_status', 'order_type', 'table_number', 'delivery_address', 'delivery_coordinates',
    'notes', 'estimated_delivery', 'actual_delivery_time', 'scheduled_for', 'is_scheduled', 'cancellation_reason',
    'rejection_reason', 'refund_request_date', 'refund_request_reason', 'refund_request_type', 'refund_requested_amount',
    'refund_rejection_reason', 'refund_rejected_date', 'refund_approved_date', 'refund_amount', 'driver_id',
    'loyalty_points_earned', 'is_group_order'];

const json = (body, status = 200) => Response.json(body, { status });

async function sha256Hex(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}
function randomHex(bytes) {
    const a = new Uint8Array(bytes);
    crypto.getRandomValues(a);
    return Array.from(a).map(b => b.toString(16).padStart(2, '0')).join('');
}
function randomCode() {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return String(a[0] % 1000000).padStart(6, '0');
}
function sameText(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
}
const pepper = () => Deno.env.get('AI_CORE_API_KEY') || 'mealdrop-guest-orders';
const codeHash = (key, code) => sha256Hex(`code:${key}:${code}:${pepper()}`);
const tokenHash = (token) => sha256Hex(`session:${token}:${pepper()}`);

/** The number in E.164 (+447…, +947…), or null. UK first, then Sri Lanka. */
function phoneKey(raw) {
    for (const c of ['GB', 'LK']) {
        const e = regionMobileE164(raw, c);
        if (e) return e;
    }
    return null;
}
/** The ways that number may have been typed on an order: 07…, 7…, +447…, 447… */
function phoneVariants(key) {
    const out = new Set([key, key.slice(1)]);
    for (const r of Object.values(REGION_PHONE)) {
        if (key.startsWith(`+${r.dialCode}`)) {
            const national = key.slice(1 + r.dialCode.length);
            out.add(national);
            if (r.trunkPrefix) out.add(r.trunkPrefix + national);
        }
    }
    return [...out];
}
function guestView(o) {
    const out = {};
    for (const k of GUEST_FIELDS) if (o[k] !== undefined) out[k] = o[k];
    if (o.status === 'out_for_delivery' && o.driver_location) out.driver_location = o.driver_location;
    return out;
}
async function ordersFor(db, key) {
    const variants = phoneVariants(key);
    const [a, b] = await Promise.all([
        db.Order.filter({ customer_phone: { $in: variants } }, '-created_date', MAX_ORDERS).catch(() => []),
        db.Order.filter({ phone: { $in: variants } }, '-created_date', MAX_ORDERS).catch(() => []),
    ]);
    const seen = new Set();
    return [...(a || []), ...(b || [])]
        .filter(o => o?.id && !seen.has(o.id) && seen.add(o.id))
        .sort((x, y) => new Date(y.created_date || 0).getTime() - new Date(x.created_date || 0).getTime())
        .slice(0, MAX_ORDERS);
}
function orderOnNumber(o, key) {
    const v = new Set(phoneVariants(key));
    return v.has(String(o?.customer_phone || '').replace(/\s/g, '')) || v.has(String(o?.phone || '').replace(/\s/g, ''));
}
async function deviceFor(db, token) {
    if (typeof token !== 'string' || token.length !== 64) return null;
    const rows = await db.GuestAccess.filter({ kind: 'device', token_hash: await tokenHash(token) });
    const d = rows?.[0];
    if (!d || !d.token_expires_at || new Date(d.token_expires_at).getTime() < Date.now()) return null;
    return d;
}
// A checkout key with a secure random part (old cash keys were only a timestamp).
const strongKey = (k) => typeof k === 'string' && k.length >= 24 && k.length <= 200 && /_[0-9a-f]{16,}$/.test(k);

async function sessionFor(db, token) {
    if (typeof token !== 'string' || token.length !== 64) return null;
    const rows = await db.GuestAccess.filter({ kind: 'session', token_hash: await tokenHash(token) });
    const s = rows?.[0];
    if (!s || !s.token_expires_at || new Date(s.token_expires_at).getTime() < Date.now()) return null;
    return s;
}

Deno.serve(async (req) => {
    if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
    try {
        const base44 = createClientFromRequest(req);
        const db = base44.asServiceRole.entities;
        const body = await req.json().catch(() => ({}));
        const action = body?.action;
        const now = Date.now();

        // The checkout's own random key proves it placed that order (recovery after a dropped connection).
        if (action === 'checkout_status') {
            const key = typeof body.key === 'string' ? body.key.trim() : '';
            if (key.length < 16 || key.length > 200) return json({ found: false });
            const o = (await db.Order.filter({ idempotency_key: key }))?.[0];
            return json(o ? { found: true, order: { id: o.id, order_number: o.order_number || null, status: o.status } } : { found: false });
        }

        // The browser that just placed an order remembers it (no code needed for its own orders).
        if (action === 'claim_device') {
            const key = typeof body.key === 'string' ? body.key.trim() : '';
            if (!strongKey(key)) return json({ error: 'This order cannot be remembered on this browser.' }, 400);
            const o = (await db.Order.filter({ idempotency_key: key }))?.[0];
            if (!o || now - new Date(o.created_date || 0).getTime() > CLAIM_WINDOW_MS) return json({ error: 'Order not found' }, 404);
            const expires = new Date(now + DEVICE_TTL_MS).toISOString();
            const existing = await deviceFor(db, body.device_token);
            if (existing) {
                const ids = [o.id, ...(existing.order_ids || []).filter(x => x !== o.id)].slice(0, MAX_DEVICE_ORDERS);
                await db.GuestAccess.update(existing.id, { order_ids: ids, token_expires_at: expires });
                return json({ device_token: body.device_token, expires_at: expires });
            }
            const token = randomHex(32);
            await db.GuestAccess.create({ kind: 'device', token_hash: await tokenHash(token), token_expires_at: expires, order_ids: [o.id] });
            return json({ device_token: token, expires_at: expires });
        }

        if (action === 'device_orders' || action === 'device_get') {
            const d = await deviceFor(db, body.device_token);
            if (!d) return json({ error: 'Not found', expired: true }, 401);
            const ids = d.order_ids || [];
            if (action === 'device_get') {
                const id = typeof body.order_id === 'string' ? body.order_id : '';
                if (!ids.includes(id)) return json({ error: 'Order not found' }, 404);
                const o = (await db.Order.filter({ id }))?.[0];
                return o ? json({ order: guestView(o) }) : json({ error: 'Order not found' }, 404);
            }
            const rows = (await Promise.all(ids.map(id => db.Order.filter({ id }).then(r => r?.[0]).catch(() => null)))).filter(Boolean);
            rows.sort((x, y) => new Date(y.created_date || 0).getTime() - new Date(x.created_date || 0).getTime());
            return json({ orders: rows.map(guestView) });
        }

        if (action === 'request_code') {
            const key = phoneKey(body.phone);
            if (!key) return json({ error: 'Please enter a valid mobile number.' }, 400);
            const orders = await ordersFor(db, key);
            // Same answer either way, and no text (or cost) for a number with no orders.
            if (!orders.length) return json({ sent: true });

            const rec = (await db.GuestAccess.filter({ kind: 'code', phone_key: key }))?.[0];
            const windowStart = rec?.window_start ? new Date(rec.window_start).getTime() : 0;
            const inWindow = windowStart && now - windowStart < SEND_WINDOW_MS;
            const sends = inWindow ? Number(rec.send_count) || 0 : 0;
            if (rec?.last_sent_at && now - new Date(rec.last_sent_at).getTime() < MIN_GAP_MS) {
                return json({ error: 'Please wait a minute before asking for another code.' }, 429);
            }
            if (sends >= MAX_SENDS) return json({ error: 'Too many codes asked for. Please try again in 30 minutes.' }, 429);

            const code = randomCode();
            const fields = {
                kind: 'code', phone_key: key, code_hash: await codeHash(key, code),
                code_expires_at: new Date(now + CODE_TTL_MS).toISOString(), code_attempts: 0,
                window_start: inWindow ? rec.window_start : new Date(now).toISOString(), send_count: sends + 1,
                last_sent_at: new Date(now).toISOString(),
            };
            if (rec) await db.GuestAccess.update(rec.id, fields); else await db.GuestAccess.create(fields);

            const latest = orders[0];
            const name = latest.restaurant_name || 'MealDrop';
            const res = await base44.asServiceRole.functions.invoke('sendSMS', {
                to: latest.customer_phone || latest.phone || key,
                message: `${name}: your code to see your orders is ${code}. It expires in 10 minutes. Never share this code.`,
                restaurantId: latest.restaurant_id, restaurantName: name, smsType: 'guest_order_code',
                dedupeKey: `guest_code_${key}_${now}`, aiCoreKey: Deno.env.get('AI_CORE_API_KEY'),
            }).catch((e) => { console.error('[guestOrders] sms failed', e?.message || e); return null; });
            const ok = (res?.data ?? res)?.success;
            if (!ok) return json({ error: 'We could not send the code. Please try again shortly.' }, 502);
            return json({ sent: true });
        }

        if (action === 'verify_code') {
            const key = phoneKey(body.phone);
            const code = typeof body.code === 'string' ? body.code.replace(/\D/g, '') : '';
            if (!key || code.length !== 6) return json({ error: 'Enter the 6-digit code from the text.' }, 400);
            const rec = (await db.GuestAccess.filter({ kind: 'code', phone_key: key }))?.[0];
            if (!rec?.code_hash || !rec.code_expires_at || new Date(rec.code_expires_at).getTime() < now) {
                return json({ error: 'That code has expired. Please ask for a new one.' }, 400);
            }
            if ((Number(rec.code_attempts) || 0) >= MAX_TRIES) {
                return json({ error: 'Too many tries. Please ask for a new code.' }, 429);
            }
            if (!sameText(await codeHash(key, code), rec.code_hash)) {
                await db.GuestAccess.update(rec.id, { code_attempts: (Number(rec.code_attempts) || 0) + 1 });
                return json({ error: 'That code is not right. Please check the text and try again.' }, 400);
            }
            // One use only.
            await db.GuestAccess.update(rec.id, { code_hash: null, code_expires_at: null, code_attempts: 0 });

            // Tidy this number's old sessions, then open a new one.
            const old = await db.GuestAccess.filter({ kind: 'session', phone_key: key }).catch(() => []);
            await Promise.all((old || []).filter(s => !s.token_expires_at || new Date(s.token_expires_at).getTime() < now)
                .map(s => db.GuestAccess.delete(s.id).catch(() => {})));
            const token = randomHex(32);
            const expires = new Date(now + SESSION_TTL_MS).toISOString();
            await db.GuestAccess.create({ kind: 'session', phone_key: key, token_hash: await tokenHash(token), token_expires_at: expires });
            const orders = await ordersFor(db, key);
            return json({ token, expires_at: expires, orders: orders.map(guestView) });
        }

        if (action === 'list' || action === 'get') {
            const s = await sessionFor(db, body.token);
            if (!s) return json({ error: 'Your guest session has ended. Please verify your number again.', expired: true }, 401);
            if (action === 'list') return json({ orders: (await ordersFor(db, s.phone_key)).map(guestView) });
            const id = typeof body.order_id === 'string' ? body.order_id.slice(0, 64) : '';
            const o = id ? (await db.Order.filter({ id }))?.[0] : null;
            if (!o || !orderOnNumber(o, s.phone_key)) return json({ error: 'Order not found' }, 404);
            return json({ order: guestView(o) });
        }

        return json({ error: 'Unknown action' }, 400);
    } catch (error) {
        console.error('[guestOrders] error:', error?.message || error);
        return json({ error: 'Something went wrong. Please try again.' }, 500);
    }
});
