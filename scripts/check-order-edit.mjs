#!/usr/bin/env node
/**
 * check-order-edit.mjs - changing and voiding an order, through the REAL server
 * functions against an in-memory database.
 *
 * Every edit from the till's Edit window was refused with "status code 400": it
 * sent the unchanged discount, and any discount needed a reason (27 Dec 2026).
 */
import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { webcrypto, createHmac } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.crypto ||= webcrypto;
const SECRET = 'test-secret';
const handlers = {};
let loading;
globalThis.Deno = { env: { get: (k) => (k === 'STAFF_SESSION_SECRET' ? SECRET : undefined) }, serve: (h) => { handlers[loading] = h; } };
for (const fn of ['posUpdateOrder', 'posVoidOrder']) {
    loading = fn;
    const out = path.join(os.tmpdir(), `${fn}-${process.pid}.mjs`);
    await build({
        entryPoints: [path.join(root, `base44/functions/${fn}/entry.ts`)], bundle: true, format: 'esm', platform: 'node', logLevel: 'error', outfile: out,
        plugins: [{ name: 'fake', setup(b) {
            b.onResolve({ filter: /^npm:/ }, () => ({ path: 'sdk', namespace: 'fake' }));
            b.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: 'export const createClientFromRequest = () => globalThis.__client; export default class {}' }));
        } }],
    });
    await import(pathToFileURL(out).href);
    fs.rmSync(out, { force: true });
}
const results = [];
const ck = (name, ok, extra = '') => { results.push(!!ok); if (!ok || process.argv.includes('-v')) console.log(`  ${ok ? '✓' : '✗ WRONG'}  ${name}${ok ? '' : `  ${extra}`}`); };

let db, user;
const fits = (v, q) => (q && typeof q === 'object' && !Array.isArray(q)
    ? Object.entries(q).every(([op, x]) => (op === '$in' ? x.includes(v) : op === '$nin' ? !x.includes(v) : op === '$ne' ? (v ?? null) !== x : op === '$all' ? x.every(e => (v || []).includes(e)) : op === '$gte' ? v >= x : true))
    : (v ?? null) === (q ?? null));
const table = (name) => ({
    filter: async (q = {}, sort, limit) => structuredClone((db[name] ||= []).filter((r) => Object.entries(q).every(([k, v]) => fits(r[k], v))).slice(0, limit || 5000)),
    create: async (d) => { const r = JSON.parse(JSON.stringify({ id: `n${(db[name] ||= []).length + 1}`, created_date: new Date().toISOString(), ...d })); db[name].push(r); return structuredClone(r); },
    update: async (id, d) => { const r = db[name].find((x) => x.id === id); Object.assign(r, structuredClone(d)); return structuredClone(r); },
});
const token = (over = {}) => {
    const body = Buffer.from(JSON.stringify({ staff_id: 's1', staff_name: 'Mo', role: 'manager', restaurant_id: 'lk', exp: new Date(Date.now() + 3600e3).toISOString(), ...over })).toString('base64');
    return `${body}.${createHmac('sha256', SECRET).update(body).digest('hex')}`;
};
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const reset = (order = {}) => {
    user = { email: 'till@x', role: 'user' };
    db = {
        Restaurant: [{ id: 'lk', name: 'Krishna Bhavan', country: 'LK' }], RestaurantManager: [{ user_email: 'till@x', is_active: true, restaurant_ids: ['lk'] }],
        MenuItem: [{ id: 'd', restaurant_id: 'lk', name: 'Masala Dosai', price: 300 }, { id: 'n', restaurant_id: 'lk', name: 'Nestomalt', price: 150 }, { id: 's', restaurant_id: 'lk', name: 'Soda', price: 150 }],
        StaffMember: [{ id: 's2', restaurant_id: 'lk', full_name: 'Rishan', role: 'manager' }, { id: 'sx', restaurant_id: 'elsewhere', full_name: 'Stranger', role: 'manager' }],
        Order: [{ id: 'o', restaurant_id: 'lk', status: 'preparing', order_type: 'dine_in', payment_method: 'cash', payment_status: 'pending_payment', items: [{ menu_item_id: 'n', name: 'Nestomalt', price: 150, quantity: 1 }], subtotal: 150, discount: 0, total: 150, ...order }],
        PosAuditLog: [], DashboardActivity: [],
    };
    const entities = new Proxy({}, { get: (_, n) => table(n) });
    globalThis.__client = { auth: { me: async () => user }, entities, asServiceRole: { entities } };
};
const run = async (fn, body) => { const r = await handlers[fn](new Request('http://x', { method: 'POST', body: JSON.stringify(body) })); return { http: r.status, ...(await r.json()) }; };
const edit = (updates, extra = {}) => run('posUpdateOrder', { order_id: 'o', updates, ...extra });
const o = () => db.Order[0];
const nesto = { menu_item_id: 'n', name: 'Nestomalt', price: 150, quantity: 1 }, dosai = { menu_item_id: 'd', name: 'Masala Dosai', price: 300, quantity: 1 };
const quiet = [console.log, console.warn, console.error]; if (!process.argv.includes('-v')) console.warn = console.error = () => {};
const say = console.log; console.log = (...a) => { if (!/AUDIT/.test(String(a[0]))) say(...a); };

// ── Editing ──────────────────────────────────────────────────────────────────
reset(); let r = await edit({ items: [nesto, dosai], discount: 0 });
ck('REGRESSION GUARD: adding an item works on a till that still sends the unchanged discount', r.order?.total === 450 && o().items.length === 2, JSON.stringify(r));
reset(); r = await edit({ items: [nesto, dosai] });
ck('and on one that does not send it', r.order?.total === 450 && o().subtotal === 450);
reset({ discount: 50, total: 100 }); r = await edit({ items: [nesto, dosai], discount: 50 });
ck('a discount already given stays, with no new reason and no new log entry', r.order?.total === 400 && o().discount === 50 && !db.DashboardActivity.length, JSON.stringify(r));
reset(); r = await edit({ items: [nesto], discount: 20 });
ck('a new discount still needs a reason', r.http === 400 && /reason/.test(r.error) && o().total === 150);
reset({ discount: 50, total: 100 }); r = await edit({ discount: 0 });
ck('and so does taking one off', r.http === 400 && o().discount === 50);
reset(); r = await edit({ discount: 20, discount_reason_code: 'other' });
ck('with a reason it is given and logged', r.order?.total === 130 && db.DashboardActivity.length === 1);
reset(); r = await edit({ discount: 60, discount_reason_code: 'other' });
ck("over the manager's limit is still refused", r.http === 403 && o().total === 150);
reset(); r = await edit({ items: [{ ...dosai, price: 1 }, { menu_item_id: 's', name: 'Soda', price: 380, quantity: 1, customizations: { Size: '1500ml' } }] });
ck('prices come from the menu; a size keeps its own price', r.order?.total === 680, JSON.stringify(o().items));
reset(); await edit({ items: [nesto, dosai], discount: 0 }, { staff_session: token() });
ck('the edit is logged against who made it', db.PosAuditLog[0]?.staff_name === 'Mo' && db.PosAuditLog[0].amount === 300);

// ── Voiding ──────────────────────────────────────────────────────────────────
const kept = { offline_created: true, offline_created_at: ago(3) };
reset(kept); r = await run('posVoidOrder', { order_id: 'o', reason_code: 'operator_error', offline_staff_id: 's2', voided_at: ago(2) });
ck('voided on a till with no internet: the staff member is named, and when', r.success && db.PosAuditLog[0].staff_name === 'Rishan' && /no internet/.test(db.PosAuditLog[0].detail) && Math.abs(new Date(o().status_history[0].timestamp) - new Date(ago(2))) < 5000, JSON.stringify(db.PosAuditLog));
reset(); await run('posVoidOrder', { order_id: 'o', reason_code: 'operator_error', offline_staff_id: 's2', voided_at: ago(2) });
ck('a name cannot be typed in for an ordinary order', !db.PosAuditLog[0].staff_name);
reset(kept); await run('posVoidOrder', { order_id: 'o', reason_code: 'operator_error', offline_staff_id: 'sx', voided_at: ago(2) });
ck("another restaurant's staff id names nobody", !db.PosAuditLog[0].staff_name);
reset(kept); await run('posVoidOrder', { order_id: 'o', reason_code: 'operator_error', staff_session: token(), offline_staff_id: 's2', voided_at: ago(2) });
ck('the signed session comes first', db.PosAuditLog[0].staff_name === 'Mo');
reset(); r = await run('posVoidOrder', { order_id: 'o', reason_code: 'operator_error', staff_session: token({ role: 'waiter' }) });
ck('a waiter still cannot void without a manager', r.http === 403 && o().status === 'preparing');

[console.log, console.warn, console.error] = quiet;
const good = results.filter(Boolean).length;
console.log(`${good}/${results.length} order edit and void checks correct`);
process.exit(good === results.length ? 0 : 1);
