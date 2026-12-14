#!/usr/bin/env node
/**
 * check-guest-orders.mjs - runs the real guestOrders function against an in-memory
 * database: a guest only sees orders on a phone number they proved with a texted code.
 */
import { build } from 'esbuild';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.Deno ||= { env: { get: (k) => (k === 'AI_CORE_API_KEY' ? 'test-core-key' : undefined) } };

const out = path.join(os.tmpdir(), `go-${process.pid}.mjs`);
await build({
    entryPoints: [path.join(root, 'base44/functions/guestOrders/entry.ts')],
    bundle: true, format: 'esm', platform: 'node', logLevel: 'error', outfile: out,
    plugins: [{ name: 'fake-sdk', setup(b) {
        b.onResolve({ filter: /^npm:@base44\/sdk/ }, () => ({ path: 'fake-sdk', namespace: 'fake' }));
        b.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: 'export const createClientFromRequest = () => globalThis.__client;' }));
    } }],
});
let handler;
globalThis.Deno.serve = (h) => { handler = h; };
await import(pathToFileURL(out).href);

let tables = {}; let n = 0; const sms = [];
const clone = (x) => JSON.parse(JSON.stringify(x));
const match = (row, q) => Object.entries(q).every(([k, v]) => (v && typeof v === 'object' && '$in' in v) ? v.$in.includes(row[k]) : row[k] === v);
const T = (name) => {
    const rows = (tables[name] ||= []);
    return {
        filter: async (q = {}) => clone(rows.filter(r => match(r, q))),
        create: async (d) => { const r = { id: `${name}${++n}`, ...clone(d) }; rows.push(r); return clone(r); },
        update: async (id, p) => { const r = rows.find(x => x.id === id); Object.assign(r, clone(p)); return clone(r); },
        delete: async (id) => { const i = rows.findIndex(x => x.id === id); if (i >= 0) rows.splice(i, 1); },
    };
};
const entities = new Proxy({}, { get: (_, k) => T(k) });
let smsOk = true;
globalThis.__client = {
    auth: { me: async () => null },
    asServiceRole: { entities, functions: { invoke: async (name, body) => { sms.push({ name, body }); return { data: { success: smsOk } }; } } },
};
const call = async (body) => { const r = await handler(new Request('http://x', { method: 'POST', body: JSON.stringify(body) })); return { status: r.status, body: await r.json() }; };

const checks = [];
const ck = (name, ok, detail = '') => { checks.push(!!ok); console.log(`  ${ok ? '✓' : '✗'}  ${name}${detail ? ' ' + detail : ''}`); };
const codeFromSms = () => (sms.at(-1)?.body?.message.match(/\b(\d{6})\b/) || [])[1];

tables = {
    Order: [
        { id: 'o1', restaurant_id: 'r1', restaurant_name: 'Tilbury Chicken', customer_phone: '07700900123', phone: '07700900123', status: 'preparing', total: 12.5, items: [{ name: 'Wings' }], created_date: '2026-12-13T10:00:00Z',
          payment_intent_id: 'pi_secret', idempotency_key: 'ps_1765_abcdef0123456789', staff_name: 'Alice', platform_commission_amount: 1.2, crm_contact_id: 'c9' },
        { id: 'o2', restaurant_id: 'r1', restaurant_name: 'Tilbury Chicken', customer_phone: '7700900123', status: 'delivered', created_date: '2026-12-12T10:00:00Z' },
        { id: 'o3', restaurant_id: 'r2', restaurant_name: 'Elsewhere', customer_phone: '07700900999', status: 'preparing', created_date: '2026-12-13T11:00:00Z' },
    ],
};

ck('an invalid number is refused', (await call({ action: 'request_code', phone: '12345' })).status === 400);
const none = await call({ action: 'request_code', phone: '07700 900555' });
ck('a number with no orders gets the same answer and no text', none.status === 200 && none.body.sent === true && sms.length === 0);
const r1 = await call({ action: 'request_code', phone: '+44 7700 900123' });
ck('a number with orders is texted a 6-digit code', r1.status === 200 && sms.length === 1 && /^\d{6}$/.test(codeFromSms() || ''));
ck('the text goes through sendSMS with the internal key', sms[0].name === 'sendSMS' && sms[0].body.aiCoreKey === 'test-core-key' && sms[0].body.restaurantId === 'r1');
ck('the code is stored only as a hash', !JSON.stringify(tables.GuestAccess).includes(codeFromSms()));
ck('asking again within a minute is refused', (await call({ action: 'request_code', phone: '07700900123' })).status === 429 && sms.length === 1);
const code = codeFromSms();
const wrong = code === '000000' ? '111111' : '000000';
ck('a wrong code is refused', (await call({ action: 'verify_code', phone: '07700900123', code: wrong })).status === 400);
const ok = await call({ action: 'verify_code', phone: '07700900123', code });
ck('the right code opens a guest session with that number\'s orders', ok.status === 200 && ok.body.token?.length === 64 && ok.body.orders.map(o => o.id).join() === 'o1,o2');
ck('orders found however the number was typed (07…, 7…, +44…)', ok.body.orders.length === 2);
const o1 = ok.body.orders[0];
ck('customer fields only - no payment ids, staff, commission, CRM or checkout key', o1.total === 12.5 && !('payment_intent_id' in o1) && !('staff_name' in o1) && !('platform_commission_amount' in o1) && !('crm_contact_id' in o1) && !('idempotency_key' in o1));
ck('the session token is stored only as a hash', !JSON.stringify(tables.GuestAccess).includes(ok.body.token));
ck('a code works once', (await call({ action: 'verify_code', phone: '07700900123', code })).status === 400);
const token = ok.body.token;
ck('list with the session', (await call({ action: 'list', token })).body.orders?.length === 2);
ck('one order on the number', (await call({ action: 'get', token, order_id: 'o1' })).body.order?.id === 'o1');
ck('another number\'s order is not found', (await call({ action: 'get', token, order_id: 'o3' })).status === 404);
ck('a made-up token is refused', (await call({ action: 'list', token: 'f'.repeat(64) })).status === 401);
const sess = tables.GuestAccess.find(g => g.kind === 'session');
sess.token_expires_at = new Date(Date.now() - 1000).toISOString();
const exp = await call({ action: 'list', token });
ck('an expired session is refused and says so', exp.status === 401 && exp.body.expired === true);

// limits: 5 tries per code, 3 codes per 30 minutes
const rec = tables.GuestAccess.find(g => g.kind === 'code');
rec.last_sent_at = new Date(Date.now() - 2 * 60 * 1000).toISOString();
await call({ action: 'request_code', phone: '07700900123' });
for (let i = 0; i < 5; i++) await call({ action: 'verify_code', phone: '07700900123', code: wrong });
ck('after 5 wrong tries even the right code is refused', (await call({ action: 'verify_code', phone: '07700900123', code: codeFromSms() })).status === 429);
rec.last_sent_at = new Date(Date.now() - 2 * 60 * 1000).toISOString();
const third = await call({ action: 'request_code', phone: '07700900123' });
rec.last_sent_at = new Date(Date.now() - 2 * 60 * 1000).toISOString();
const fourth = await call({ action: 'request_code', phone: '07700900123' });
ck('no more than 3 codes per number in 30 minutes', third.status === 200 && fourth.status === 429);
rec.window_start = new Date(Date.now() - 31 * 60 * 1000).toISOString();
rec.last_sent_at = new Date(Date.now() - 2 * 60 * 1000).toISOString();
smsOk = false;
ck('a failed text is reported, not hidden', (await call({ action: 'request_code', phone: '07700900123' })).status === 502);
smsOk = true;

ck('checkout recovery finds its own order by its key', (await call({ action: 'checkout_status', key: 'ps_1765_abcdef0123456789' })).body.order?.id === 'o1');
const cs = await call({ action: 'checkout_status', key: 'ps_1765_abcdef0123456789' });
ck('...with order number and status only', Object.keys(cs.body.order).sort().join() === 'id,order_number,status');
ck('a short or unknown key finds nothing', (await call({ action: 'checkout_status', key: 'ps_1' })).body.found === false && (await call({ action: 'checkout_status', key: 'ps_0000000000000000000' })).body.found === false);

// ── orders placed on this browser (no code) ─────────────────────────────────
const recent = new Date(Date.now() - 5 * 60 * 1000).toISOString();
tables.Order.push(
    { id: 'o4', restaurant_id: 'r1', restaurant_name: 'PK STORE', customer_phone: '07700900123', status: 'pending', created_date: recent, idempotency_key: 'ps_cash_1797206715772_0123456789abcdef' },
    { id: 'o5', restaurant_id: 'r1', restaurant_name: 'PK STORE', customer_phone: '07700900123', status: 'pending', created_date: recent, idempotency_key: 'ps_1797206715999_fedcba9876543210' },
    { id: 'o6', restaurant_id: 'r1', restaurant_name: 'PK STORE', customer_phone: '07700900123', status: 'pending', created_date: recent, idempotency_key: 'ps_cash_1797206716000' },
    { id: 'o7', restaurant_id: 'r1', restaurant_name: 'PK STORE', customer_phone: '07700900123', status: 'delivered', created_date: '2026-12-01T10:00:00Z', idempotency_key: 'ps_cash_1764583200000_00112233445566aa' });
const c1 = await call({ action: 'claim_device', key: 'ps_cash_1797206715772_0123456789abcdef' });
ck('the browser that placed an order can remember it (secret checkout key)', c1.status === 200 && c1.body.device_token?.length === 64);
const dev = c1.body.device_token;
const dl = await call({ action: 'device_orders', device_token: dev });
ck('...and sees that order without a code', dl.body.orders?.map(o => o.id).join() === 'o4');
ck('...but NOT the other orders on the same number', !dl.body.orders.some(o => ['o1', 'o2', 'o5'].includes(o.id)));
const c2 = await call({ action: 'claim_device', key: 'ps_1797206715999_fedcba9876543210', device_token: dev });
ck('a second order from the same browser is added to it', c2.body.device_token === dev && (await call({ action: 'device_orders', device_token: dev })).body.orders.map(o => o.id).sort().join() === 'o4,o5');
ck('an old-style time-only key cannot be used to remember an order', (await call({ action: 'claim_device', key: 'ps_cash_1797206716000' })).status === 400);
ck('an order older than 2 hours cannot be claimed', (await call({ action: 'claim_device', key: 'ps_cash_1764583200000_00112233445566aa' })).status === 404);
ck('a made-up key finds nothing', (await call({ action: 'claim_device', key: 'ps_cash_1797206715772_ffffffffffffffff' })).status === 404);
ck('tracking works for a remembered order', (await call({ action: 'device_get', device_token: dev, order_id: 'o4' })).body.order?.id === 'o4');
ck('...but not for any other order', (await call({ action: 'device_get', device_token: dev, order_id: 'o1' })).status === 404);
ck('a made-up browser token is refused', (await call({ action: 'device_orders', device_token: 'e'.repeat(64) })).status === 401);
ck('device tokens are stored only as hashes', !JSON.stringify(tables.GuestAccess).includes(dev));
rec.window_start = new Date(Date.now() - 31 * 60 * 1000).toISOString(); rec.last_sent_at = new Date(Date.now() - 2 * 60 * 1000).toISOString();
await call({ action: 'request_code', phone: '07700900123' });
const v30 = await call({ action: 'verify_code', phone: '07700900123', code: codeFromSms() });
const days = (new Date(v30.body.expires_at).getTime() - Date.now()) / 86400000;
ck('after the texted code, the browser is remembered for 30 days', v30.status === 200 && days > 29.9 && days <= 30.01);

const good = checks.filter(Boolean).length;
console.log(`\n  ${good}/${checks.length} correct`);
process.exit(good === checks.length ? 0 : 1);
