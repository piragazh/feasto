#!/usr/bin/env node
/**
 * check-restaurant-data.mjs - runs the real restaurantData function against an
 * in-memory database and checks who may read and change what.
 *
 * restaurantData is the only way the browser writes menu items, coupons, staff
 * and pay rates (those tables are admin-write only), so it IS the access
 * control: a manager of one restaurant must never reach another, a stranger
 * must reach nothing, and a PIN must only ever be stored as a hash that
 * posVerifyStaffPin can check.
 *
 * The function is bundled as-is; only the SDK import is swapped for a fake client.
 */
import { build } from 'esbuild';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.Deno ||= { env: { get: () => undefined } };

async function load(fn) {
    const out = path.join(os.tmpdir(), `rd-${fn}-${process.pid}.mjs`);
    await build({
        entryPoints: [path.join(root, `base44/functions/${fn}/entry.ts`)],
        bundle: true, format: 'esm', platform: 'node', logLevel: 'error', outfile: out,
        plugins: [{ name: 'fake-sdk', setup(b) {
            b.onResolve({ filter: /^npm:@base44\/sdk/ }, () => ({ path: 'fake-sdk', namespace: 'fake' }));
            b.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: 'export const createClientFromRequest = () => globalThis.__client;' }));
        } }],
    });
    let handler;
    globalThis.Deno.serve = (h) => { handler = h; };
    await import(pathToFileURL(out).href);
    return handler;
}

let tables = {};
let n = 0;
const clone = (x) => JSON.parse(JSON.stringify(x));
const T = (name) => {
    const rows = (tables[name] ||= []);
    return {
        filter: async (q = {}) => clone(rows.filter(x => Object.entries(q).every(([k, v]) => (Array.isArray(v?.$in) ? v.$in.includes(x[k]) : x[k] === v)))),
        create: async (d) => { const row = { id: `${name}${++n}`, ...clone(d) }; rows.push(row); return clone(row); },
        bulkCreate: async (arr) => Promise.all(arr.map(d => T(name).create(d))),
        update: async (id, p) => { const r = rows.find(x => x.id === id); Object.assign(r, clone(p)); return clone(r); },
        delete: async (id) => { const i = rows.findIndex(x => x.id === id); if (i >= 0) rows.splice(i, 1); },
    };
};
const entities = new Proxy({}, { get: (_, k) => T(k) });
const as = (user) => { globalThis.__client = { auth: { me: async () => user }, asServiceRole: { entities }, entities }; };

function seed() {
    tables = {
        RestaurantManager: [{ id: 'rm1', user_email: 'mgr@r1.test', restaurant_ids: ['r1'], is_active: true },
                            { id: 'rm2', user_email: 'old@r1.test', restaurant_ids: ['r1'], is_active: false }],
        MenuItem: [{ id: 'mi1', restaurant_id: 'r1', name: 'Burger', price: 5 }, { id: 'mi2', restaurant_id: 'r2', name: 'Pizza', price: 9 }],
        StaffMember: [{ id: 's1', restaurant_id: 'r1', full_name: 'Alice', role: 'cashier', email: 'alice@r1.test', is_active: true, pin_hash: 'x'.repeat(64), pin_salt: 'aa', pin: null },
                      { id: 's2', restaurant_id: 'r2', full_name: 'Bob', role: 'manager', is_active: true, pin_hash: 'y'.repeat(64), pin_salt: 'bb' }],
        Coupon: [{ id: 'c1', restaurant_id: 'r1', code: 'R1TEN' }, { id: 'c2', restaurant_id: null, code: 'EVERYWHERE' }],
        StaffPayRate: [{ id: 'p1', restaurant_id: 'r1', staff_id: 's1', hourly_rate: 11.44 }],
    };
}

const handler = await load('restaurantData');
const call = async (body) => {
    const res = await handler(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
};

const checks = [];
const ck = (name, ok, detail = '') => { checks.push(!!ok); console.log(`  ${ok ? '✓' : '✗'}  ${name}${detail ? ' ' + detail : ''}`); };
const ADMIN = { email: 'owner@mealdrop.test', role: 'admin' };
const MGR = { email: 'mgr@r1.test', role: 'user' };
const STRANGER = { email: 'someone@x.test', role: 'user' };
const EX_MGR = { email: 'old@r1.test', role: 'user' };
const PIN_FIELDS = ['pin', 'pin_hash', 'pin_salt'];

// ── nobody signed in / strangers / former managers ──────────────────────────
seed(); as(null);
ck('not signed in -> 401', (await call({ action: 'list_staff', restaurant_id: 'r1' })).status === 401);
as(STRANGER);
ck('stranger cannot list staff', (await call({ action: 'list_staff', restaurant_id: 'r1' })).status === 403);
ck('stranger cannot change a menu price', (await call({ action: 'write', entity: 'MenuItem', op: 'update', id: 'mi1', data: { price: 0 } })).status === 403
    && tables.MenuItem[0].price === 5);
ck('stranger cannot create a coupon', (await call({ action: 'write', entity: 'Coupon', op: 'create', data: { restaurant_id: 'r1', code: 'FREE', discount_value: 100 } })).status === 403);
as(EX_MGR);
ck('a deactivated manager has no access', (await call({ action: 'write', entity: 'MenuItem', op: 'update', id: 'mi1', data: { price: 1 } })).status === 403);

// ── a manager of r1 ─────────────────────────────────────────────────────────
seed(); as(MGR);
{ const r = await call({ action: 'list_staff', restaurant_id: 'r1' });
  const s = r.body.staff || [];
  ck('manager lists their own staff', r.status === 200 && s.length === 1 && s[0].id === 's1');
  ck('staff list carries no PIN data', s.every(x => PIN_FIELDS.every(f => !(f in x))) && s[0].has_pin === true); }
ck('manager cannot list another restaurant\'s staff', (await call({ action: 'list_staff', restaurant_id: 'r2' })).status === 403);
ck('manager updates their own menu item',
    (await call({ action: 'write', entity: 'MenuItem', op: 'update', id: 'mi1', data: { price: 6, id: 'hack', created_by: 'x' } })).status === 200
    && tables.MenuItem[0].price === 6 && tables.MenuItem[0].id === 'mi1' && !tables.MenuItem[0].created_by);
ck('manager cannot touch another restaurant\'s item', (await call({ action: 'write', entity: 'MenuItem', op: 'update', id: 'mi2', data: { price: 0 } })).status === 403
    && tables.MenuItem[1].price === 9);
ck('manager cannot move an item to another restaurant', (await call({ action: 'write', entity: 'MenuItem', op: 'update', id: 'mi1', data: { restaurant_id: 'r2' } })).status === 403
    && tables.MenuItem[0].restaurant_id === 'r1');
ck('manager cannot delete another restaurant\'s item', (await call({ action: 'write', entity: 'MenuItem', op: 'delete', id: 'mi2' })).status === 403 && tables.MenuItem.length === 2);
ck('bulk import refused whole if one item is for another restaurant',
    (await call({ action: 'write', entity: 'MenuItem', op: 'bulkCreate', items: [{ restaurant_id: 'r1', name: 'A' }, { restaurant_id: 'r2', name: 'B' }] })).status === 403
    && tables.MenuItem.length === 2);
ck('bulk import into their own restaurant', (await call({ action: 'write', entity: 'MenuItem', op: 'bulkCreate', items: [{ restaurant_id: 'r1', name: 'A' }, { restaurant_id: 'r1', name: 'B' }] })).body.count === 2);
ck('manager cannot create a coupon for every restaurant', (await call({ action: 'write', entity: 'Coupon', op: 'create', data: { code: 'ALL50' } })).status === 403);
ck('manager cannot edit a global coupon', (await call({ action: 'write', entity: 'Coupon', op: 'update', id: 'c2', data: { discount_value: 99 } })).status === 403);
ck('manager edits their own coupon', (await call({ action: 'write', entity: 'Coupon', op: 'update', id: 'c1', data: { discount_value: 15 } })).status === 200);
ck('other tables are not reachable through this function',
    (await call({ action: 'write', entity: 'RestaurantManager', op: 'create', data: { user_email: 'mgr@r1.test', restaurant_ids: ['r2'] } })).status === 400
    && tables.RestaurantManager.length === 2);
{
    const had = tables.Restaurant;
    tables.Restaurant = [{ id: 'r1', commission_rate: 5, onboarding_token: 'secret' }, { id: 'r2', commission_rate: 9 }];
    const mine = await call({ action: 'commission_terms', restaurant_id: 'r1' });
    ck('commission terms: own restaurant only, and nothing else from the record',
        JSON.stringify(mine.body.terms) === JSON.stringify({ commission_rate: 5, commission_type: 'percentage', fixed_commission_amount: null })
        && (await call({ action: 'commission_terms', restaurant_id: 'r2' })).status === 403);
    if (had) tables.Restaurant = had; else delete tables.Restaurant;
}
ck('pay rates: own restaurant only', (await call({ action: 'list_pay_rates', restaurant_id: 'r1' })).body.rates?.length === 1
    && (await call({ action: 'list_pay_rates', restaurant_id: 'r2' })).status === 403);

// ── PINs ────────────────────────────────────────────────────────────────────
{ const r = await call({ action: 'write', entity: 'StaffMember', op: 'create', data: { restaurant_id: 'r1', full_name: 'Cat', role: 'waiter', pin: '4821', pin_hash: 'forged' } });
  const row = tables.StaffMember.find(x => x.full_name === 'Cat');
  const expect = crypto.pbkdf2Sync('4821', row?.pin_salt || '', 100000, 32, 'sha256').toString('hex');
  ck('new PIN stored only as a salted hash', !!row && row.pin == null && row.pin_hash === expect && row.pin_hash !== 'forged' && /^[0-9a-f]{32}$/.test(row.pin_salt));
  ck('and the reply carries no PIN data', r.status === 200 && PIN_FIELDS.every(f => !(f in r.body.record)) && r.body.record.has_pin === true); }
ck('bad PIN refused', (await call({ action: 'write', entity: 'StaffMember', op: 'update', id: 's1', data: { pin: '12a4' } })).status === 400);
// ── Staff numbers are what people sign in with ───────────────────────────────
{ const staff = (op, data, id) => call({ action: 'write', entity: 'StaffMember', op, ...(id ? { id } : {}), data: { ...(op === 'create' ? { restaurant_id: 'r1', role: 'cashier' } : {}), ...data } });
  const saved = structuredClone(tables.StaffMember); const n = () => tables.StaffMember.length;
  let r = await staff('create', { full_name: 'Dee', staff_number: ' 101 ' }); const dee = tables.StaffMember.at(-1); ck('a staff number is saved without stray spaces', r.status === 200 && dee.staff_number === '101');
  const before = n(); r = await staff('create', { full_name: 'Eve', staff_number: '101' });
  ck('REGRESSION GUARD: two people cannot have the same number (the second signed in as the first)', r.status === 409 && n() === before && /101/.test(r.body.error) && /Dee/.test(r.body.error) && /102/.test(r.body.error), JSON.stringify(r.body));
  r = await staff('update', { staff_number: '101' }, 's1'); ck('nor by changing one', r.status === 409 && tables.StaffMember[0].staff_number !== '101');
  r = await staff('update', { full_name: 'Dee D', staff_number: '101' }, dee.id); ck('keeping your own number is fine', r.status === 200 && dee.id && tables.StaffMember.find(x => x.id === dee.id).full_name === 'Dee D');
  r = await staff('create', { full_name: 'Fay', staff_number: 'S001' }); ck('letters are refused: the sign-in pad has none', r.status === 400 && /digits/.test(r.body.error));
  r = await staff('update', { is_active: false }, dee.id); r = await staff('create', { full_name: 'Gus', staff_number: '101' }); ck('a number belongs to someone who has left until it is changed', r.status === 409);
  r = await staff('create', { full_name: 'Una', staff_number: '' }); ck('no number is still allowed: pick from the list', r.status === 200);
  // Managers approve voids and refunds, so one anybody can sign in as approves nothing.
  r = await staff('create', { full_name: 'Moe', role: 'manager', staff_number: '110' }); ck('REGRESSION GUARD: a manager cannot be added without a PIN', r.status === 400 && /PIN/.test(r.body.error), JSON.stringify(r.body));
  r = await staff('create', { full_name: 'Moe', role: 'manager', staff_number: '110', pin: '4821' }); ck('with one they can', r.status === 200 && r.body.record.has_pin);
  const una = tables.StaffMember.find(x => x.full_name === 'Una').id; r = await staff('update', { role: 'manager' }, una); ck('nor made a manager without one', r.status === 400 && tables.StaffMember.find(x => x.id === una).role === 'cashier');
  r = await staff('update', { role: 'manager' }, 's1'); ck('somebody who has a PIN can be', r.status === 200);
  tables.StaffMember.push({ id: 'old', restaurant_id: 'r1', full_name: 'Old', role: 'manager', is_active: true }); r = await staff('update', { is_active: false }, 'old'); ck('an old manager without a PIN can still be switched off', r.status === 200 && tables.StaffMember.find(x => x.id === 'old').is_active === false);
  tables.StaffMember.splice(0, tables.StaffMember.length, ...saved); }
{ await call({ action: 'write', entity: 'StaffMember', op: 'update', id: 's1', data: { full_name: 'Alice B', pin: '' } });
  ck('blank PIN on edit keeps the current one', tables.StaffMember[0].pin_hash === 'x'.repeat(64) && tables.StaffMember[0].full_name === 'Alice B'); }
{ await call({ action: 'write', entity: 'StaffMember', op: 'update', id: 's1', data: { pin_hash: 'z'.repeat(64), pin_locked_until: null } });
  ck('a PIN hash sent from the browser is ignored', tables.StaffMember[0].pin_hash === 'x'.repeat(64)); }
ck('manager cannot give themselves staff in another restaurant',
    (await call({ action: 'write', entity: 'StaffMember', op: 'create', data: { restaurant_id: 'r2', full_name: 'Mole', role: 'manager', pin: '0000' } })).status === 403);
{ const src = fs.readFileSync(path.join(root, 'base44/functions/posVerifyStaffPin/entry.ts'), 'utf8');
  ck('same PBKDF2 settings as posVerifyStaffPin (sign-in can verify it)', /PBKDF2_ITERATIONS = 100000/.test(src) && /hash: 'SHA-256'/.test(src) && /key, 256/.test(src)); }

// ── my_staff and admin ──────────────────────────────────────────────────────
seed(); as({ email: 'alice@r1.test', role: 'user' });
{ const r = await call({ action: 'my_staff' });
  ck('my_staff: only the caller\'s own record, without PIN data', r.body.staff?.length === 1 && r.body.staff[0].id === 's1' && !('pin_hash' in r.body.staff[0])); }
as(ADMIN);
ck('admin reaches any restaurant', (await call({ action: 'list_staff', restaurant_id: 'r2' })).body.staff?.length === 1
    && (await call({ action: 'write', entity: 'Coupon', op: 'create', data: { code: 'PLATFORM' } })).status === 200);

// ── stage 3: orders, tables, customers, coupon reads ─────────────────────────────────
seed();
tables.Order = [{ id: 'o1', restaurant_id: 'r1', status: 'pending', total: 10, payment_status: 'pending' },
                { id: 'o2', restaurant_id: 'r2', status: 'pending', total: 20, payment_status: 'pending' }];
tables.RestaurantTable = [{ id: 't1', restaurant_id: 'r1', table_number: '1', status: 'available' },
                          { id: 't2', restaurant_id: 'r2', table_number: '1', status: 'available' }];
tables.Customer = [{ id: 'cu1', restaurant_id: 'r1', phone_number: '07700900000', name: 'Jo' },
                   { id: 'cu2', restaurant_id: 'r2', phone_number: '07700900000', name: 'Other' }];
as(MGR);
ck('manager updates their own order (KDS bump)', (await call({ action: 'write', entity: 'Order', op: 'update', id: 'o1', data: { status: 'preparing' } })).status === 200
    && tables.Order[0].status === 'preparing');
ck('manager cannot mark another restaurant\'s order paid', (await call({ action: 'write', entity: 'Order', op: 'update', id: 'o2', data: { payment_status: 'payment_confirmed' } })).status === 403
    && tables.Order[1].payment_status === 'pending');
ck('orders cannot be created or deleted from the browser', (await call({ action: 'write', entity: 'Order', op: 'create', data: { restaurant_id: 'r1', total: 0 } })).status === 400
    && (await call({ action: 'write', entity: 'Order', op: 'delete', id: 'o1' })).status === 400 && tables.Order.length === 2);
ck('manager moves their own table, not another restaurant\'s', (await call({ action: 'write', entity: 'RestaurantTable', op: 'update', id: 't1', data: { status: 'occupied' } })).status === 200
    && (await call({ action: 'write', entity: 'RestaurantTable', op: 'update', id: 't2', data: { status: 'occupied' } })).status === 403
    && tables.RestaurantTable[1].status === 'available');
ck('manager adds a table to their own restaurant only', (await call({ action: 'write', entity: 'RestaurantTable', op: 'create', data: { restaurant_id: 'r1', table_number: '9' } })).status === 200
    && (await call({ action: 'write', entity: 'RestaurantTable', op: 'create', data: { restaurant_id: 'r2', table_number: '9' } })).status === 403);
{ const r = await call({ action: 'find_customers', restaurant_id: 'r1', phone: '07700900000' });
  ck('phone lookup finds only this restaurant\'s customer', r.body.customers?.length === 1 && r.body.customers[0].id === 'cu1'); }
{ const was = tables.Order; const o = (id, phone, over = {}) => ({ id, restaurant_id: 'r1', phone, status: 'collected', ...over });
  tables.Order = [o('p1', '07700900000'), o('p2', '+447700900000'), o('p3', '447700900000'), o('p4', '07700900000', { status: 'cancelled' }), o('p5', '07700900000', { restaurant_id: 'r2' }), o('p6', '07700900111')];
  const r = await call({ action: 'find_customers', restaurant_id: 'r1', phone: '07700900000' }); ck('... with how many orders they have had, however the number was written; not cancelled ones or another shop\'s', r.body.customers?.[0]?.order_count === 3, JSON.stringify(r.body));
  tables.Customer.push({ id: 'cuLK', restaurant_id: 'r1', phone_number: '0771234567' }); tables.Order = [o('l1', '+94771234567'), o('l2', '0771234567')];
  ck('... a Sri Lankan number too', (await call({ action: 'find_customers', restaurant_id: 'r1', phone: '0771234567' })).body.customers?.[0]?.order_count === 2);
  ck('... and a whole list is not counted one by one', !('order_count' in (await call({ action: 'find_customers', restaurant_id: 'r1' })).body.customers[0])); tables.Order = was; }
{ const was = tables.Order; const cash = { id: 'h1', restaurant_id: 'r1', order_source: 'online', order_type: 'collection', payment_method: 'cash', payment_status: 'pending_payment', status: 'ready_for_collection', total: 9 }; tables.Order = [cash, { ...cash, id: 'h2', payment_status: 'payment_confirmed' }];
  await call({ action: 'write', entity: 'Order', op: 'update', id: 'h1', data: { status: 'collected', payment_status: 'payment_confirmed', payment_confirmed_at: '2020-01-01T00:00:00.000Z' } }); const at = tables.Order[0].payment_confirmed_at;
  ck('a cash order handed over is stamped with when, by the server\'s clock', Math.abs(Date.now() - new Date(at)) < 5000, String(at));
  await call({ action: 'write', entity: 'Order', op: 'update', id: 'h2', data: { status: 'delivered', payment_status: 'payment_confirmed' } }); ck('... once: one already paid is left alone', !tables.Order[1].payment_confirmed_at); tables.Order = was; }
{ const was = tables.Order; const put = (id, data) => call({ action: 'write', entity: 'Order', op: 'update', id, data }); const base = { restaurant_id: 'r1', order_source: 'pos', payment_method: 'cash', payment_status: 'payment_confirmed', total: 9 }; const given = { refunds: [{ id: 'r', cash: 2, amount: 2 }], refund_amount: 2, till_refunded: true };
  tables.Order = [{ ...base, id: 'k1', status: 'confirmed' }, { ...base, ...given, id: 'k2', status: 'collected' }, { ...base, ...given, id: 'k3', status: 'refunded' }];
  await put('k1', { status: 'preparing', refunds: [{ id: 'x', cash: 9 }], till_refunded: true, last_refund_at: 'x', pay_on: 'collection' }); ck('a refund cannot be written onto an order from a browser, only by posRefund', tables.Order[0].status === 'preparing' && !tables.Order[0].refunds && !tables.Order[0].till_refunded && !tables.Order[0].pay_on, JSON.stringify(tables.Order[0]));
  const again = await put('k2', { status: 'refunded', refund_amount: 9 }); ck('an order partly refunded at the till is not refunded all over again from the Dashboard', again.status === 409 && /till/.test(again.body.error) && tables.Order[1].status === 'collected' && tables.Order[1].refund_amount === 2, JSON.stringify(again.body));
  const undo = await put('k3', { status: 'collected', refund_amount: null }); ck('nor is a refund given at the till undone there: the money has gone', undo.status === 409 && tables.Order[2].status === 'refunded' && tables.Order[2].refund_amount === 2, JSON.stringify(undo.body));
  ck('the rest of the order can still be updated', (await put('k2', { notes: 'x' })).status === 200 && tables.Order[1].notes === 'x'); tables.Order = was; }
ck('customer lookup in another restaurant refused', (await call({ action: 'find_customers', restaurant_id: 'r2' })).status === 403);
ck('manager adds a customer to their own restaurant only', (await call({ action: 'write', entity: 'Customer', op: 'create', data: { restaurant_id: 'r1', name: 'New' } })).status === 200
    && (await call({ action: 'write', entity: 'Customer', op: 'update', id: 'cu2', data: { name: 'x' } })).status === 403);
{ const r = await call({ action: 'list_coupons', restaurant_id: 'r1', include_global: true });
  ck('coupon list: own + platform coupons', r.body.coupons?.map(c => c.code).sort().join(',') === 'EVERYWHERE,R1TEN'); }
ck('coupon list for another restaurant refused', (await call({ action: 'list_coupons', restaurant_id: 'r2' })).status === 403);
as(null);
tables.Coupon[0].usage_log = ['someone@x.test']; tables.Coupon[0].created_by = 'owner@r1.test';
{ const r = await call({ action: 'lookup_coupon', code: ' r1ten ' });
  ck('guest checkout: coupon found by exact code without an account', r.status === 200 && r.body.coupons?.length === 1 && r.body.coupons[0].code === 'R1TEN');
  const c = r.body.coupons?.[0] || {};
  ck('public lookup returns only checkout fields', !('usage_log' in c) && !('created_by' in c) && Object.keys(c).length > 0); }
ck('public lookup never lists: no code, no ids -> nothing', (await call({ action: 'lookup_coupon' })).body.coupons?.length === 0
    && (await call({ action: 'lookup_coupon', code: '' })).body.coupons?.length === 0);
ck('screen advert: coupons by id', (await call({ action: 'lookup_coupon', ids: ['c1', 'c2', 'nope'] })).body.coupons?.length === 2);
ck('anything else without an account -> 401', (await call({ action: 'list_coupons', restaurant_id: 'r1' })).status === 401
    && (await call({ action: 'write', entity: 'Order', op: 'update', id: 'o1', data: { status: 'cancelled' } })).status === 401);
ck('warm-up call does nothing else', (await call({ warmup: true, action: 'write', entity: 'Order', op: 'update', id: 'o1', data: { status: 'x' } })).status === 200
    && tables.Order[0].status === 'preparing');

// ── money tables: promotions, meal deals, delivery zones ───────────────────
seed(); as(MGR);
tables.Promotion = [{ id: 'pr1', restaurant_id: 'r1', name: '10% off' }, { id: 'pr2', restaurant_id: 'r2', name: 'BOGOF' }];
tables.MealDeal = [{ id: 'md2', restaurant_id: 'r2', deal_price: 9.99 }];
tables.DeliveryZone = [{ id: 'dz2', restaurant_id: 'r2', delivery_fee: 2.5 }];
ck('manager creates a promotion for their own restaurant only',
    (await call({ action: 'write', entity: 'Promotion', op: 'create', data: { restaurant_id: 'r1', name: 'Lunch' } })).status === 200
    && (await call({ action: 'write', entity: 'Promotion', op: 'create', data: { restaurant_id: 'r2', name: '100% off' } })).status === 403);
ck('manager cannot switch off another restaurant\'s promotion', (await call({ action: 'write', entity: 'Promotion', op: 'update', id: 'pr2', data: { is_active: false } })).status === 403);
ck('manager cannot reprice another restaurant\'s meal deal', (await call({ action: 'write', entity: 'MealDeal', op: 'update', id: 'md2', data: { deal_price: 0 } })).status === 403
    && tables.MealDeal[0].deal_price === 9.99);
ck('manager cannot change another restaurant\'s delivery fee', (await call({ action: 'write', entity: 'DeliveryZone', op: 'update', id: 'dz2', data: { delivery_fee: 0 } })).status === 403
    && tables.DeliveryZone[0].delivery_fee === 2.5);
ck('manager adds a delivery zone to their own restaurant', (await call({ action: 'write', entity: 'DeliveryZone', op: 'create', data: { restaurant_id: 'r1', name: 'RM18', delivery_fee: 2 } })).status === 200);

// ── templates, restaurant messages, reviews, shared files ──────────────────
seed(); as(MGR);
tables.NotificationTemplate = [{ id: 'nt2', restaurant_id: 'r2', template_text: 'Hi' }];
tables.RestaurantMessage = [{ id: 'rmsg1', restaurant_id: 'r1', is_read: false }, { id: 'rmsg2', restaurant_id: 'r2', is_read: false }];
tables.Review = [{ id: 'rv1', restaurant_id: 'r1', rating: 2 }, { id: 'rv2', restaurant_id: 'r2', rating: 1 }];
tables.SharedFile = [{ id: 'sf1', title: 'Menu template', download_count: 3 }];
ck('manager edits their own message templates only', (await call({ action: 'write', entity: 'NotificationTemplate', op: 'create', data: { restaurant_id: 'r1', template_text: 'Ready!' } })).status === 200
    && (await call({ action: 'write', entity: 'NotificationTemplate', op: 'update', id: 'nt2', data: { template_text: 'x' } })).status === 403);
ck('manager marks their own platform message read, not another restaurant\'s', (await call({ action: 'write', entity: 'RestaurantMessage', op: 'update', id: 'rmsg1', data: { is_read: true } })).status === 200
    && (await call({ action: 'write', entity: 'RestaurantMessage', op: 'delete', id: 'rmsg2' })).status === 403);
ck('restaurants cannot send platform messages', (await call({ action: 'write', entity: 'RestaurantMessage', op: 'create', data: { restaurant_id: 'r1' } })).status === 400);
// Replies moved to the reviews function, which checks the restaurant itself.
ck('review replies are not taken here (the reviews function does them)', (await call({ action: 'write', entity: 'Review', op: 'update', id: 'rv1', data: { restaurant_reply: 'Sorry' } })).status === 400
    && (await call({ action: 'write', entity: 'Review', op: 'update', id: 'rv2', data: { moderation_status: 'hidden' } })).status === 400);
ck('restaurants cannot delete or write reviews through the server route', (await call({ action: 'write', entity: 'Review', op: 'delete', id: 'rv1' })).status === 400
    && (await call({ action: 'write', entity: 'Review', op: 'create', data: { restaurant_id: 'r1', rating: 5 } })).status === 400);
ck('shared-file download counted', (await call({ action: 'count_shared_file_download', id: 'sf1' })).status === 200 && tables.SharedFile[0].download_count === 4);

// ── Screen Studio: screens, media, ads, playlists, templates, widgets ──────
seed(); as(MGR);
tables.Screen = [{ id: 'sc1', restaurant_id: 'r1', screen_name: 'Main Screen' }, { id: 'sc2', restaurant_id: 'r2', screen_name: 'Main Screen' }];
tables.LayoutTemplate = [{ id: 'lt0', restaurant_id: null, name: 'Platform split' }, { id: 'lt1', restaurant_id: 'r1', name: 'My layout' }];
ck('manager adds an ad to their own screen', (await call({ action: 'write', entity: 'PromotionalContent', op: 'create', data: { restaurant_id: 'r1', screen_name: 'Main Screen', title: 'Wings' } })).status === 200);
ck('manager cannot add an ad to another restaurant', (await call({ action: 'write', entity: 'PromotionalContent', op: 'create', data: { restaurant_id: 'r2', screen_name: 'Main Screen' } })).status === 403);
ck('manager renames their own screen, not another', (await call({ action: 'write', entity: 'Screen', op: 'update', id: 'sc1', data: { orientation: 'portrait' } })).status === 200
    && (await call({ action: 'write', entity: 'Screen', op: 'update', id: 'sc2', data: { pending_command: 'reload' } })).status === 403);
ck('manager provisions a media wall (bulk screens) for their own restaurant only', (await call({ action: 'write', entity: 'Screen', op: 'bulkCreate', items: [{ restaurant_id: 'r1', screen_name: 'Wall 1' }, { restaurant_id: 'r1', screen_name: 'Wall 2' }] })).status === 200
    && (await call({ action: 'write', entity: 'Screen', op: 'bulkCreate', items: [{ restaurant_id: 'r1', screen_name: 'W3' }, { restaurant_id: 'r2', screen_name: 'W4' }] })).status === 403);
ck('manager edits their own layout, not a platform template', (await call({ action: 'write', entity: 'LayoutTemplate', op: 'update', id: 'lt1', data: { name: 'Mine' } })).status === 200
    && (await call({ action: 'write', entity: 'LayoutTemplate', op: 'delete', id: 'lt0' })).status === 403
    && (await call({ action: 'write', entity: 'LayoutTemplate', op: 'create', data: { name: 'Sneaky global' } })).status === 403);
for (const e of ['MediaFile', 'MediaWallContent', 'MediaWallPlaylist', 'WidgetConfiguration', 'WidgetLayout']) {
    const r = await call({ action: 'write', entity: e, op: 'create', data: { restaurant_id: 'r1' } });
    const x = await call({ action: 'write', entity: e, op: 'create', data: { restaurant_id: 'r2' } });
    ck(`${e}: own restaurant yes, other restaurant no`, r.status === 200 && x.status === 403);
}
ck('the command log is not writable through this route', (await call({ action: 'write', entity: 'ScreenCommandLog', op: 'create', data: { restaurant_id: 'r1' } })).status === 400);
as(STRANGER);
ck('a stranger cannot add screen content', (await call({ action: 'write', entity: 'PromotionalContent', op: 'create', data: { restaurant_id: 'r1' } })).status === 403);

// ── QR table lookup and the account access list ───────────────────────────
seed(); as(null);
tables.RestaurantTable = [{ id: 't1', restaurant_id: 'r1', table_number: '7', status: 'occupied', guest_name: 'Mrs Smith', party_size: 4, notes: 'birthday', is_active: true },
                          { id: 't2', restaurant_id: 'r1', table_number: '8', is_active: false }];
const ti = await call({ action: 'table_info', restaurant_id: 'r1', table_id: 't1' });
ck('QR page gets a table number without an account', ti.status === 200 && ti.body.table?.table_number === '7');
ck('...and nothing about who is sitting there', !('guest_name' in ti.body.table) && !('party_size' in ti.body.table) && !('notes' in ti.body.table));
ck('a table from another restaurant or a switched-off table is not found', (await call({ action: 'table_info', restaurant_id: 'r2', table_id: 't1' })).body.table === null
    && (await call({ action: 'table_info', restaurant_id: 'r1', table_id: 't2' })).body.table === null);
ck('sync needs an account', (await call({ action: 'sync_my_access' })).status === 401);

seed();
tables.User = [{ id: 'u-mgr', email: 'mgr@r1.test', role: 'user' }, { id: 'u-old', email: 'old@r1.test', role: 'user', restaurant_ids: ['r1'] },
               { id: 'u-drv', email: 'drv@x.test', role: 'user' }, { id: 'u-cust', email: 'someone@x.test', role: 'user' }];
tables.RestaurantManager.push({ id: 'rm3', user_email: 'mgr@r1.test', restaurant_ids: ['r3'], is_active: true });
tables.Driver = [{ id: 'd1', email: 'Drv@X.test', restaurant_ids: ['r1', 'r2'] }];
as({ ...tables.User[0] });
const sm = await call({ action: 'sync_my_access' });
ck('a manager\'s account gets all their active restaurants', sm.status === 200 && JSON.stringify(tables.User[0].restaurant_ids) === JSON.stringify(['r1', 'r3']));
as({ ...tables.User[1] });
await call({ action: 'sync_my_access' });
ck('a deactivated manager loses their restaurants', JSON.stringify(tables.User[1].restaurant_ids) === '[]');
as({ ...tables.User[2] });
await call({ action: 'sync_my_access' });
ck('a driver\'s account gets their driver record and restaurants (email case ignored)', tables.User[2].driver_record_id === 'd1' && JSON.stringify(tables.User[2].driver_restaurant_ids) === JSON.stringify(['r1', 'r2']) && JSON.stringify(tables.User[2].restaurant_ids) === '[]');
as({ ...tables.User[3] });
await call({ action: 'sync_my_access' });
ck('a customer gets nothing', JSON.stringify(tables.User[3].restaurant_ids || []) === '[]' && !tables.User[3].driver_record_id);
ck('only an admin can sync someone else', (await call({ action: 'sync_access', email: 'mgr@r1.test' })).status === 403);
tables.User[0].restaurant_ids = ['r9'];
as(ADMIN);
ck('admin re-syncs a person after changing their access', (await call({ action: 'sync_access', email: 'mgr@r1.test' })).status === 200 && JSON.stringify(tables.User[0].restaurant_ids) === JSON.stringify(['r1', 'r3']));

// ── screenDevice: legacy URL-mode screens check in through the server ─────
const sd = await load('screenDevice');
const sdCall = async (body) => { const res = await sd(new Request('http://x', { method: 'POST', body: JSON.stringify(body) })); return { status: res.status, body: await res.json() }; };
seed(); as(null);
tables.Screen = [{ id: 'sc1', restaurant_id: 'r1', screen_name: 'Main Screen', pending_command: 'reload', command_timestamp: '2026-12-13T10:00:00Z', heartbeat_interval: 60 },
                 { id: 'sc2', restaurant_id: 'r1', screen_name: 'Paired One' }];
tables.ScreenDeviceSession = [{ id: 'ds1', screen_id: 'sc2', status: 'paired' }];
tables.ScreenCommandLog = [{ id: 'cl1', screen_id: 'sc1', command: 'reload', status: 'pending', created_date: '2026-12-13T10:00:00Z' }];
const hb = await sdCall({ action: 'legacy_heartbeat', screen_id: 'sc1', device_info: { user_agent: 'TV', resolution: '1920x1080', drawing: '1920x1080' } });
const sc1 = tables.Screen[0];
ck('URL-mode screen checks in without signing in (5-minute interval recorded)', hb.status === 200 && !!sc1.last_heartbeat && sc1.heartbeat_interval === 300 && sc1.screen_info?.mode === 'url');
ck('the check-in cannot touch the command slot or other fields', sc1.pending_command === 'reload' && sc1.restaurant_id === 'r1');
ck('a paired screen cannot be checked in through the URL-mode route', (await sdCall({ action: 'legacy_heartbeat', screen_id: 'sc2' })).status === 409 && !tables.Screen[1].last_heartbeat);
ck('unknown screen refused', (await sdCall({ action: 'legacy_heartbeat', screen_id: 'nope' })).status === 404);
ck('wrong command is not cleared', (await sdCall({ action: 'legacy_ack', screen_id: 'sc1', command: 'clear_cache' })).body.status === 'nothing_pending' && sc1.pending_command === 'reload');
const ack = await sdCall({ action: 'legacy_ack', screen_id: 'sc1', command: 'reload' });
ck('the pending command is cleared once and its log marked executed', ack.body.status === 'ok' && sc1.pending_command === null && tables.ScreenCommandLog[0].status === 'executed');
ck('a second ack finds nothing to run', (await sdCall({ action: 'legacy_ack', screen_id: 'sc1', command: 'reload' })).body.status === 'nothing_pending');

// ── item numbers (typed at the till) ────────────────────────────────────────
{
  const lib = fs.readFileSync(path.join(root, 'src/lib/item-number.js'), 'utf8'), fn = fs.readFileSync(path.join(root, 'base44/functions/restaurantData/entry.ts'), 'utf8');
  const rule = (t) => /const numberKey = (.*)/.exec(t)?.[1];
  ck('item numbers: the till and the server read a number the same way', !!rule(lib) && rule(lib) === rule(fn));
  seed(); tables.MenuItem = [{ id: 'a', restaurant_id: 'r1', name: 'Tea', menu_item_no: '15' }, { id: 'b', restaurant_id: 'r1', name: 'Vadai' }, { id: 'c', restaurant_id: 'r1', name: 'Rolls' }, { id: 'x', restaurant_id: 'r2', name: 'Pizza', menu_item_no: '15' }];
  as({ email: 'mgr@r1.test', role: 'user' }); const no = (id) => tables.MenuItem.find(i => i.id === id).menu_item_no;
  const set = (id, data) => call({ action: 'write', entity: 'MenuItem', op: 'update', id, data });
  let r = await set('b', { menu_item_no: '015' }); ck('a number another item has is refused, by name', r.status === 409 && /Tea already has the number 15/.test(r.body?.error || r.data?.error || JSON.stringify(r)) && !no('b'));
  ck('its own number is fine, and so is saving without touching it', (await set('a', { menu_item_no: '15', price: 2 })).status === 200 && (await set('a', { price: 3 })).status === 200);
  ck('a free number is saved; another shop may use the same one', (await set('b', { menu_item_no: '16' })).status === 200 && no('b') === '16' && no('x') === '15');
  ck('a new item can not take one either', (await call({ action: 'write', entity: 'MenuItem', op: 'create', data: { restaurant_id: 'r1', name: 'Copy', menu_item_no: '16' } })).status === 409);
  const many = (numbers, restaurant_id = 'r1') => call({ action: 'number_menu', restaurant_id, numbers });
  ck('numbering the menu: all at once', (await many([{ id: 'b', menu_item_no: ' 2 ' }, { id: 'c', menu_item_no: '3' }])).status === 200 && no('b') === '2' && no('c') === '3' && no('a') === '15');
  ck('two items swap numbers', (await many([{ id: 'b', menu_item_no: '3' }, { id: 'c', menu_item_no: '2' }])).status === 200 && no('b') === '3' && no('c') === '2');
  ck('a repeat changes nothing at all', (await many([{ id: 'b', menu_item_no: '9' }, { id: 'c', menu_item_no: '15' }])).status === 409 && no('b') === '3' && no('c') === '2');
  ck('a number can be taken away', (await many([{ id: 'c', menu_item_no: '' }])).status === 200 && !no('c'));
  ck('another shop\'s items are out of reach', (await many([{ id: 'x', menu_item_no: '1' }])).status === 409 && (await many([{ id: 'x', menu_item_no: '1' }], 'r2')).status === 403 && no('x') === '15');
  as({ email: 'nobody@x', role: 'user' }); ck('a stranger can not number a menu', (await many([{ id: 'b', menu_item_no: '8' }])).status === 403 && no('b') === '3');
}

const good = checks.filter(Boolean).length;
console.log(`\n  ${good}/${checks.length} correct`);
if (good !== checks.length) process.exit(1);
