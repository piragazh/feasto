#!/usr/bin/env node
/**
 * check-till-discount.mjs - discounts decided on the till, and what the cloud makes of them.
 *   1. Every server copy of the rule is identical to scripts/till-discount.snippet.js.
 *   2. The rule gives the same answer as the till's (src/lib/till-discount.js).
 *   3. The REAL functions record who gave and approved a discount, keep a paid sale as it
 *      was paid, and mark what nobody stood behind. Tills not refreshed yet work as before.
 */
import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { webcrypto, createHmac } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { approvalBy, cashierPercent, discountAmount, discountNow, whoDecides, withinCashierLimit } from '../src/lib/till-discount.js';
import { DEFAULT_ROLE_PERMISSIONS } from '../src/lib/posPermissions.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const ck = (name, ok, extra = '') => { results.push(!!ok); if (!ok || process.argv.includes('-v')) console.log(`  ${ok ? '✓' : '✗ WRONG'}  ${name}${ok ? '' : `  ${typeof extra === 'string' ? extra : JSON.stringify(extra)}`}`); };
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const block = (src, name) => src.match(new RegExp(`// ${name}:start[\\s\\S]*?// ${name}:end`))?.[0];

// ── 1. The copies ────────────────────────────────────────────────────────────
const snippet = block(read('scripts/till-discount.snippet.js'), 'till-discount');
const FUNCTIONS = ['posCreateOrder', 'syncOfflineOrder', 'posSettleTable', 'posUpdateOrder'];
for (const fn of FUNCTIONS) ck(`${fn} carries the rule unchanged`, block(read(`base44/functions/${fn}/entry.ts`), 'till-discount') === snippet);

// ── 2. The same answer as the till ───────────────────────────────────────────
const rule = new Function(`${block(read('scripts/region-limits.snippet.js'), 'region-limits')}\n${block(read('scripts/region-whole.snippet.js'), 'region-whole')}\n${snippet}\nreturn { cashierPercent, withinCashierLimit, mayDiscount };`)();
let same = 0, tried = 0;
for (const country of [null, 'GB', 'LK']) for (const set of [undefined, null, '', 'x', 0, 5, 10, 12.4, 25, 100, 400, -3]) for (const subtotal of [0, 1.5, 12.99, 33.35, 180, 1253, 64990]) for (const pct of [1, 5, 10, 10.1, 12.5, 20, 25, 50, 100]) {
    const shop = { id: 'r', country, cashier_discount_percent: set }; const amount = discountAmount({ type: 'percentage', value: pct }, subtotal, shop); tried++;
    if (rule.cashierPercent(shop) === cashierPercent(shop) && rule.withinCashierLimit(amount, subtotal, shop) === withinCashierLimit(amount, subtotal, shop)) same++;
}
ck(`the server and the till agree on every limit (${tried})`, same === tried, `${tried - same} differ`);
ck('and on what each role may do', Object.entries(DEFAULT_ROLE_PERMISSIONS).every(([role, has]) => ['discount.apply', 'discount.over_limit'].every((p) => rule.mayDiscount({}, role, p) === has.includes(p)) && rule.mayDiscount({ role_permissions: { [role]: [] } }, role, 'discount.apply') === false));

const cashier = { id: 's1', role: 'cashier', full_name: 'Kala' }, boss = { id: 's3', role: 'manager', full_name: 'Mo' }, waiter = { id: 's4', role: 'waiter' };
const uk = { id: 'uk' }, lk = { id: 'lk', country: 'LK' };
ck('10% is the cashier\'s own, 11% is not', whoDecides(discountAmount({ type: 'percentage', value: 10 }, 12.99, uk), 12.99, uk, cashier) === 'limit' && whoDecides(1.43, 12.99, uk, cashier) === 'manager');
ck('never more than £20 or Rs 5,000 alone, however big the bill', whoDecides(30, 300, uk, cashier) === 'manager' && whoDecides(20, 300, uk, cashier) === 'limit' && whoDecides(6000, 60000, lk, cashier) === 'manager');
ck('a manager gives any discount', whoDecides(300, 300, uk, boss) === 'own');
ck('someone who may not give one always asks', whoDecides(0.1, 300, uk, waiter) === 'manager');
ck('0 = a manager is always asked', whoDecides(0.1, 300, { ...uk, cashier_discount_percent: 0 }, cashier) === 'manager');
ck('10% of Rs 1,253 is Rs 125', discountAmount({ type: 'percentage', value: 10 }, 1253, lk) === 125);
ck('never more than the bill', discountAmount({ type: 'fixed', value: 50 }, 12, uk) === 12);
const ten = { type: 'percentage', value: 10, amount: 2, reason_code: 'x', approval: approvalBy('limit', cashier) };
ck('an item added after a 10% discount is discounted too', discountNow(ten, 40, uk).amount === 4 && discountNow(ten, 20, uk) === ten);
ck('£2 off by the cashier on £20 does not stay when the bill shrinks to £5', discountNow({ ...ten, type: 'fixed', value: 2 }, 5, uk) === null && discountNow({ ...ten, type: 'fixed', value: 2, approval: approvalBy('manager', boss) }, 5, uk).amount === 2);

// ── 3. The real functions ────────────────────────────────────────────────────
globalThis.crypto ||= webcrypto;
const SECRET = 'test-secret'; const handlers = {}; let loading;
globalThis.Deno = { env: { get: (k) => (k === 'STAFF_SESSION_SECRET' ? SECRET : undefined) }, serve: (h) => { handlers[loading] = h; } };
for (const fn of FUNCTIONS) {
    loading = fn; const out = path.join(os.tmpdir(), `td-${fn}-${process.pid}.mjs`);
    await build({ entryPoints: [path.join(root, `base44/functions/${fn}/entry.ts`)], bundle: true, format: 'esm', platform: 'node', logLevel: 'error', outfile: out,
        plugins: [{ name: 'fake', setup(b) { b.onResolve({ filter: /^npm:@base44\/sdk/ }, () => ({ path: 'sdk', namespace: 'fake' })); b.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: 'export const createClientFromRequest = () => globalThis.__client;' })); } }] });
    await import(pathToFileURL(out).href); fs.rmSync(out, { force: true });
}
let db, user;
const fits = (v, q) => (q && typeof q === 'object' && !Array.isArray(q) ? Object.entries(q).every(([op, x]) => (op === '$in' ? x.includes(v) : op === '$nin' ? !x.includes(v) : op === '$ne' ? (v ?? null) !== x : true)) : (v ?? null) === (q ?? null));
const table = (name) => ({
    filter: async (q = {}, _s, limit) => structuredClone((db[name] ||= []).filter((r) => Object.entries(q).every(([k, v]) => fits(r[k], v))).slice(0, limit || 5000)),
    create: async (d) => { const r = JSON.parse(JSON.stringify({ id: `n${(db[name] ||= []).length + 1}`, created_date: new Date().toISOString(), ...d })); db[name].push(r); return structuredClone(r); },
    update: async (id, d) => { const r = db[name].find((x) => x.id === id); Object.assign(r, JSON.parse(JSON.stringify(d))); return structuredClone(r); },
});
const entities = new Proxy({}, { get: (_, n) => table(n) });
globalThis.__client = { auth: { me: async () => user }, entities, asServiceRole: { entities }, functions: { invoke: async () => ({ data: {} }) } };
const token = (over = {}) => { const body = Buffer.from(JSON.stringify({ staff_id: 's1', staff_name: 'Kala', role: 'cashier', restaurant_id: 'uk', exp: new Date(Date.now() + 3600e3).toISOString(), ...over })).toString('base64'); return `${body}.${createHmac('sha256', SECRET).update(body).digest('hex')}`; };
const reset = (shop = {}) => {
    user = { email: 'till@x', role: 'user' };
    db = { Restaurant: [{ id: 'uk', name: 'Shop', country: null, ...shop }, { id: 'lk', name: 'Bhavan', country: 'LK' }], RestaurantManager: [{ user_email: 'till@x', is_active: true, restaurant_ids: ['uk', 'lk'] }],
        MenuItem: [{ id: 'p', restaurant_id: 'uk', name: 'Pizza', price: 10, is_available: true }, { id: 'd', restaurant_id: 'lk', name: 'Dosai', price: 300, is_available: true }],
        StaffMember: [{ id: 's1', restaurant_id: 'uk', full_name: 'Kala', role: 'cashier', is_active: true }, { id: 's3', restaurant_id: 'uk', full_name: 'Mo', role: 'manager', is_active: true }, { id: 's8', restaurant_id: 'uk', full_name: 'Gone', role: 'manager', is_active: false }, { id: 's9', restaurant_id: 'else', full_name: 'Stranger', role: 'manager', is_active: true }],
        Order: [], PosAuditLog: [], DashboardActivity: [], Coupon: [], RestaurantTable: [] };
};
const run = async (fn, body) => { const was = [console.log, console.warn, console.error]; console.log = console.warn = console.error = () => {}; try { const r = await handlers[fn](new Request('http://x', { method: 'POST', body: JSON.stringify(body) })); return { http: r.status, ...(await r.json()) }; } finally { [console.log, console.warn, console.error] = was; } };
const sale = (off, over = {}) => ({ restaurant_id: 'uk', offline_id: `offline_${Math.random()}`, items: [{ menu_item_id: 'p', name: 'Pizza', price: 10, quantity: 2, customizations: {} }], subtotal: 20, discount: off, discount_reason_code: 'staff_meal', total: 20 - off, payment_method: 'cash', card_amount: 0, order_type: 'takeaway', terminal: 1, staff_session: token(), ...over });
const log = () => db.PosAuditLog.find((e) => e.action === 'discount.apply');

for (const fn of ['posCreateOrder', 'syncOfflineOrder']) {
    const live = fn === 'posCreateOrder'; const send = (off, over) => run(fn, { ...sale(off, over), ...(live ? {} : { created_at: new Date().toISOString() }) }); const word = live ? 'sent at once' : 'sent later';
    reset(); let r = await send(2, { discount_approval: approvalBy('limit', cashier) });
    ck(`${word}: the cashier's own 10%`, r.order?.discount === 2 && r.order.total === 18 && !r.order.needs_review && log()?.outcome === 'allowed' && log().staff_name === 'Kala' && log().amount === 2 && log().reason === 'staff_meal', [r, log()]);
    ck(`${word}: nothing of the approval is left on the order`, r.order && !('discount_approval' in r.order));
    reset(); r = await send(10, { discount_approval: approvalBy('manager', boss) });
    ck(`${word}: 50% approved by a manager, both named`, r.order?.total === 10 && !r.order.needs_review && log()?.outcome === 'overridden' && log().staff_name === 'Kala' && log().authorised_by_name === 'Mo' && log().authorised_by_staff_id === 's3', [r, log()]);
    reset(); r = await send(20, { staff_session: token({ staff_id: 's3', staff_name: 'Mo', role: 'manager' }), discount_approval: approvalBy('own', boss) });
    ck(`${word}: a manager's own free meal`, r.order?.total === 0 && !r.order.needs_review && log()?.outcome === 'allowed' && log().staff_name === 'Mo', [r, log()]);
    for (const [who, id] of [['nobody', null], ['the cashier', 's1'], ['a manager who has left', 's8'], ["another shop's manager", 's9']]) {
        reset(); r = await send(10, { discount_approval: approvalBy('manager', { id, full_name: 'x' }) });
        ck(`${word}: 50% approved by ${who} is kept as paid, and marked`, r.order?.total === 10 && r.order.discount === 10 && r.order.needs_review === true && /£10\.00 \(50% of the bill\) without a manager's approval/.test(r.order.sync_validation_notes) && /without a manager/i.test(log()?.detail), [r, log()]);
    }
    reset({ cashier_discount_percent: 0 }); r = await send(1, { discount_approval: approvalBy('limit', cashier) });
    ck(`${word}: a shop that always asks`, r.order?.total === 19 && r.order.needs_review === true, r);
    reset({ cashier_discount_percent: 30 }); r = await send(6, { discount_approval: approvalBy('limit', cashier) });
    ck(`${word}: a shop that allows 30%`, r.order?.total === 14 && !r.order.needs_review, r);
    reset(); r = await send(50, { total: 0, discount_approval: approvalBy('manager', boss) }); ck(`${word}: never more than the bill`, r.order?.discount === 20 && r.order.total === 0, r);
}
// A till signed in while offline has no signed session. A small discount needs none.
reset(); let r = await run('posCreateOrder', sale(2, { staff_session: undefined, discount_approval: approvalBy('limit', cashier) })); ck('no signed session: a small discount is not marked', r.order && !r.order.needs_review, r);
// Tills not refreshed yet send no approval.
reset(); r = await run('posCreateOrder', sale(4)); ck('an old till: 20% as before', r.order?.total === 16 && !r.order.needs_review, r);
r = await run('posCreateOrder', sale(5)); ck('an old till: above 20% is still refused', r.http === 403 && !r.order, r);
reset(); r = await run('syncOfflineOrder', { ...sale(10), created_at: new Date().toISOString() }); ck('a synced sale is never cut down any more: the drawer has what was paid', r.order?.total === 10 && r.order.needs_review === true, r);
r = await run('syncOfflineOrder', { ...sale(1, { discount_reason_code: undefined }), created_at: new Date().toISOString() }); ck('nor for a missing reason: kept and marked', r.order?.total === 19 && r.order.needs_review === true && /without a reason/.test(r.order.sync_validation_notes), r);

// ── A table's bill ───────────────────────────────────────────────────────────
const bill = (off, over = {}) => ({ restaurant_id: 'uk', table_id: 't1', order_ids: ['a', 'b'], bill_total: 40, discount: off, discount_reason_code: 'staff_meal', card_amount: 0, settlement_id: `offline_${Math.random().toString(36).slice(2)}`, staff_session: token(), ...over });
const seat = (shop) => { reset(shop); db.Order = ['a', 'b'].map((id) => ({ id, restaurant_id: 'uk', table_id: 't1', table_number: 'Table 1', order_type: 'dine_in', order_source: 'pos', status: 'preparing', payment_status: 'pending_payment', total: 20, subtotal: 20, items: [{ menu_item_id: 'p', name: 'Pizza', price: 10, quantity: 2, customizations: {} }] })); };
seat(); r = await run('posSettleTable', bill(4, { discount_approval: approvalBy('limit', cashier) })); ck('table bill: the cashier\'s own 10%', r.success && r.paid === 36 && log()?.outcome === 'allowed' && !db.Order.some((o) => o.needs_review), [r, log()]);
seat(); r = await run('posSettleTable', bill(20, { discount_approval: approvalBy('manager', boss) })); ck('table bill: 50% approved, both named', r.success && r.paid === 20 && log()?.outcome === 'overridden' && log().authorised_by_name === 'Mo', [r, log()]);
seat(); r = await run('posSettleTable', bill(20, { discount_approval: approvalBy('manager', null) })); ck('table bill: 50% nobody approved is saved as paid, and marked once', r.success && r.paid === 20 && db.Order.filter((o) => o.needs_review && /without a manager/.test(o.sync_validation_notes)).length === 1, [r, db.Order]);
seat(); r = await run('posSettleTable', bill(40, { discount_approval: approvalBy('manager', boss) })); ck('table bill: all of it taken off, and it is paid', r.success && r.paid === 0 && db.Order.every((o) => o.total === 0 && o.payment_status === 'payment_confirmed' && o.status === 'delivered'), [r, db.Order]);
seat(); r = await run('posSettleTable', bill(20)); ck('table bill, an old till: above 20% still refused', r.http === 403 && db.Order.every((o) => o.payment_status === 'pending_payment'), r);

// ── Edit, on an order not paid yet ───────────────────────────────────────────
const edit = (off, over = {}) => ({ order_id: 'a', updates: { discount: off, discount_reason_code: 'staff_meal' }, staff_session: token(), ...over });
seat(); r = await run('posUpdateOrder', edit(2, { discount_approval: approvalBy('limit', cashier) })); ck('Edit: the cashier\'s own 10%', r.order?.total === 18, r);
r = await run('posUpdateOrder', edit(10, { discount_approval: approvalBy('manager', null) })); ck('Edit: 50% nobody approved is refused, nothing has been paid', r.http === 403 && r.requires_override === true && db.Order[0].total === 18, r);
r = await run('posUpdateOrder', edit(10, { discount_approval: approvalBy('manager', boss) })); const e = db.PosAuditLog.at(-1); ck('Edit: approved by a manager, both named', r.order?.total === 10 && e?.outcome === 'overridden' && e.authorised_by_name === 'Mo', [r, e]);
r = await run('posUpdateOrder', edit(5, { discount_approval: approvalBy('manager', null) })); ck('Edit: taking less off needs nobody', r.order?.total === 15, r);
r = await run('posUpdateOrder', edit(5.5)); ck('Edit, an old till: as before', r.http === 403, r);

const good = results.filter(Boolean).length;
console.log(`${good}/${results.length} till discount checks correct`);
process.exit(good === results.length ? 0 : 1);
