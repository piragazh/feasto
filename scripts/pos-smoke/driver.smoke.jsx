// The driver's phone, end to end, against the REAL driverAction function on a database in
// memory. Every case here is something the old driver app got wrong (28 Dec 2026).
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { problems, installConsole, mount, flush, act, cleanup } from './harness.jsx';

const live = { Order: new Set() };
vi.mock('@/api/base44Client', async () => {
  const { fx } = await import('./mockbase44.js');
  const net = () => { if (fx.down) throw new TypeError('Failed to fetch'); };
  const functions = { invoke: async (name, args) => { net(); fx.calls.push(['invoke', name, structuredClone(args)]); const r = await fx.server(name, args); if (fx.loseReply) { fx.loseReply = false; throw new TypeError('Failed to fetch'); } if (r.status >= 400) { const e = new Error(`Request failed with status code ${r.status}`); e.status = r.status; e.data = r.body; throw e; } return { data: r.body }; } };
  const entities = new Proxy({}, { get: (_, n) => ({
    filter: async (...a) => { net(); fx.calls.push(['read', n, a[0]]); const rows = fx.visible(n, await fx.table(n).filter(...a)); return fx.stale ? fx.stale(n, rows, a[0]) : rows; }, get: async (id) => { net(); return fx.visible(n, await fx.table(n).filter({ id }))[0] || null; },
    subscribe: (fn) => { live[n] ||= new Set(); live[n].add(fn); return () => live[n].delete(fn); }, }) });
  const auth = { me: async () => { net(); if (!fx.user) { const e = new Error('Unauthorized'); e.status = 401; throw e; } return structuredClone(fx.user); }, redirectToLogin: (to) => fx.calls.push(['login', to]), logout: () => fx.calls.push(['logout']) };
  const integrations = { Core: { UploadFile: async ({ file }) => { net(); fx.calls.push(['upload', file.name, file.size]); return { file_url: 'https://files.test/door.jpg' }; } } };
  const base44 = { functions, entities, auth, integrations }; return { base44, default: base44 };
});
const toasts = []; vi.mock('sonner', () => { const t = (kind) => (text) => { toasts.push(`${kind}: ${text}`); }; const toast = Object.assign(t('plain'), Object.fromEntries(['success', 'error', 'info', 'warning', 'dismiss'].map(k => [k, t(k)]))); return { toast, Toaster: () => null }; });
let buzzes = 0; vi.mock('@/lib/useReadyAlerts', () => ({ buzz: () => { buzzes++; }, default: () => {} }));
vi.mock('@/lib/prepareImage', () => ({ prepareImage: async (f, o) => { fx.calls.push(['shrink', o]); return { file: new File(['small'], 'x.jpg', { type: 'image/jpeg' }) }; } }));

// ── The server ───────────────────────────────────────────────────────────────
const handlers = {};
beforeAll(async () => {
  installConsole();
  for (const fn of ['driverAction', 'manageDrivers', 'assignOrderDriver', 'updateOrderStatus', 'auditLog']) {
    const src = fs.readFileSync(`base44/functions/${fn}/entry.ts`, 'utf8').replace(/^import .*npm:@base44\/sdk.*$/m, 'const createClientFromRequest = (req) => globalThis.__client(req);');
    const ts = path.join(os.tmpdir(), `drv-${fn}-${process.pid}.ts`), js = ts.replace(/ts$/, 'mjs');
    fs.writeFileSync(ts, src); execFileSync('node_modules/.bin/esbuild', [ts, '--format=iife', `--outfile=${js}`, '--log-level=error']);
    globalThis.Deno = { env: { get: () => undefined }, serve: (h) => { handlers[fn] = h; } };
    new Function(fs.readFileSync(js, 'utf8'))(); fs.rmSync(ts); fs.rmSync(js);
  }
  const entities = new Proxy({}, { get: (_, n) => fx.table(n) });
  globalThis.__client = (req) => { const functions = { invoke: async () => ({ data: {} }) }; return { auth: { me: async () => (req.__user ? structuredClone(req.__user) : null) }, entities, asServiceRole: { entities, functions } }; };
});
const fits = (v, q) => (q && typeof q === 'object' && !Array.isArray(q) ? Object.entries(q).every(([op, x]) => (op === '$in' ? x.includes(v) : op === '$nin' ? !x.includes(v) : op === '$ne' ? (v ?? null) !== x : op === '$gte' ? v != null && v >= x : true)) : (v ?? null) === (q ?? null));
fx.table = (n) => ({
  filter: async (q = {}, sort, limit) => { let r = (fx.data[n] ||= []).filter(o => Object.entries(q).every(([k, v]) => fits(o[k], v))); if (sort) { const d = sort[0] === '-' ? -1 : 1, k = sort.replace('-', ''); r = [...r].sort((a, b) => String(a[k]).localeCompare(String(b[k])) * d); } return structuredClone(r.slice(0, limit || 5000)); },
  list: async () => structuredClone(fx.data[n] || []),
  create: async (d) => { const r = { id: `${n}${(fx.data[n] ||= []).length + 1}`, created_date: new Date().toISOString(), ...structuredClone(d) }; fx.data[n].push(r); return structuredClone(r); },
  update: async (id, d) => { const r = fx.data[n].find(x => x.id === id); if (!r) throw new Error('not found'); Object.assign(r, structuredClone(d)); return structuredClone(r); },
  updateMany: async (q, { $set }) => { const r = (fx.data[n] || []).filter(o => Object.entries(q).every(([k, v]) => fits(o[k], v))); r.forEach(o => Object.assign(o, structuredClone($set))); return { updated: r.length }; },
});
fx.server = async (fn, body, user = fx.user) => { const req = new Request('http://x', { method: 'POST', body: JSON.stringify(body) }); req.__user = user; const r = await handlers[fn](req); return { status: r.status, body: await r.json() }; };
// What the order access rule lets a driver's account read.
fx.visible = (n, rows) => { const u = fx.user || {}; if (n !== 'Order' && n !== 'DriverMessage') return rows; const mine = (o) => o.driver_id && o.driver_id === u.driver_record_id; return n === 'DriverMessage' ? rows.filter(mine) : rows.filter(o => mine(o) || ((u.driver_restaurant_ids || []).includes(o.restaurant_id) && o.status === 'preparing' && !o.driver_id)); };

// ── The phone ────────────────────────────────────────────────────────────────
const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
const all = (re) => [...document.querySelectorAll('button, a')].filter(b => re.test(label(b)));
const button = (re) => all(re).filter(b => !b.disabled).pop();
const tap = async (re, ms = 60) => { const b = button(re); expect(b, `button ${re} in: ${shown().slice(0, 900)}`).toBeTruthy(); fireEvent.click(b); await flush(ms, 3); };
const invoked = (action) => fx.calls.filter(c => c[0] === 'invoke' && c[1] === 'driverAction' && c[2].action === action).map(c => c[2]);
const O = (id) => fx.data.Order.find(o => o.id === id);
const D = () => fx.data.Driver[0];
const news = async (n = 'Order', data) => { await act(async () => { live[n].forEach(f => f({ type: 'update', data })); }); await flush(420, 2); };
const online = async (yes) => { fx.down = !yes; Object.defineProperty(navigator, 'onLine', { value: yes, configurable: true }); await act(async () => { window.dispatchEvent(new Event(yes ? 'online' : 'offline')); }); await flush(120, 3); };
let geo;
const place = (lat, lng) => geo.ok?.({ coords: { latitude: lat, longitude: lng } });
const ago = (m) => new Date(Date.now() - m * 60000).toISOString();
const order = (id, o = {}) => ({ id, order_number: `C-${id}`, restaurant_id: 'r1', restaurant_name: 'Tilbury Chicken', status: 'preparing', order_type: 'delivery', driver_id: null, items: [{ name: 'Wings', quantity: 2, price: 5 }], total: 20, payment_method: 'card', payment_status: 'payment_confirmed', delivery_address: `${id} High Street, RM18 8AB`, guest_name: `Customer ${id}`, phone: `07700900${id}`, created_date: ago(12), status_history: [], ...o });
const mine = (id, km, o = {}) => order(id, { status: 'out_for_delivery', driver_id: 'd1', delivery_coordinates: { lat: 51.46 + km / 111, lng: 0.36 }, ...o });
const setup = async ({ orders = [], driver = {}, shop = {}, shops, user = {}, location = true } = {}) => {
  cleanup(); fx.down = false; fx.loseReply = false; fx.stale = null; fx.calls.length = 0; toasts.length = 0; buzzes = 0; live.Order.clear();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  localStorage.clear(); window.history.replaceState({}, '', '/DriverApp');
  fx.user = user && { id: 'u1', email: 'sam@x.com', role: 'user', ...user };
  fx.data = {
    User: [structuredClone(fx.user || {})], Restaurant: shops || [{ id: 'r1', name: 'Tilbury Chicken', country: 'GB', latitude: 51.46, longitude: 0.36, address: '1 Dock Road', phone: '01375 000000', ...shop }],
    Driver: driver ? [{ id: 'd1', email: 'Sam@x.com', full_name: 'Sam Driver', phone: '07', restaurant_ids: ['r1'], vehicle_type: 'car', is_available: true, on_shift: true, total_deliveries: 4, payment_config: { r1: { per_delivery_fee: 3 } }, ...driver }] : [],
    Order: orders, DriverMessage: [], Message: [], RestaurantManager: [{ user_email: 'm@x', is_active: true, restaurant_ids: ['r1'] }], DashboardActivity: [],
  };
  geo = {}; Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { watchPosition: (ok, bad) => { geo.ok = ok; geo.bad = bad; if (!location) setTimeout(() => bad({ code: 1 }), 1); return 1; }, clearWatch: () => { geo.ok = null; }, getCurrentPosition() {} } });
};
// The account's access is set on the server; the phone's own copy of the user follows it.
const syncUser = () => { if (fx.user) Object.assign(fx.user, fx.data.User[0]); };
const open = async () => {
  const outbox = await import('@/lib/driverOutbox.js'); outbox.forgetInMemory();
  const update = fx.table('User').update; void update;
  const { default: App } = await import('@/pages/DriverApp.jsx');
  mount(<App />); await flush(60, 2); syncUser(); await flush(120, 4);
};
const start = async (o) => { await setup(o); const real = fx.server; fx.server = async (fn, body, u) => { const r = await real(fn, body, u); syncUser(); return r; }; try { await open(); } finally { fx.server = real; } };
const reopen = async () => { cleanup(); live.Order.clear(); await open(); };
const wipe = async () => { const { deleteDeviceNote } = await import('@/components/pos/POSOfflineDB.jsx'); await deleteDeviceNote('driver_start'); await deleteDeviceNote('driver_outbox'); };
beforeEach(wipe);
// The connection is one for the whole run: leave it up for the next file.
afterEach(async () => { fx.down = false; Object.defineProperty(navigator, 'onLine', { value: true, configurable: true }); await act(async () => { window.dispatchEvent(new Event('online')); }); cleanup(); const bad = problems.splice(0).filter(p => !/^\[/.test(p.msg)); expect(bad, JSON.stringify(bad)).toEqual([]); });
const finish = async (how = /Handed over/) => { await tap(/^Delivered$/); await tap(how); if (button(/I have the cash/)) await tap(/I have the cash/); await tap(/^Finish$/, 150); };

describe('opening it', () => {
  it('offers to sign in, instead of loading for ever', async () => {
    await start({ user: null }); expect(shown()).toContain('Sign in'); await tap(/^Sign in$/);
    expect(fx.calls.some(c => c[0] === 'login')).toBe(true);
  });
  it('says so when the account is not a driver, or has no shop', async () => {
    await start({ driver: null }); expect(shown()).toContain('Not a driver yet'); expect(shown()).toContain('sam@x.com');
    await wipe(); await start({ driver: { restaurant_ids: [] } }); expect(shown()).toContain('No restaurant');
  });
  it('gives a new driver access to the orders before reading them', async () => {
    await start({ orders: [order('1')] });
    expect(fx.data.User[0]).toMatchObject({ driver_record_id: 'd1', driver_restaurant_ids: ['r1'] });
    expect(shown()).toContain('1 High Street');
  });
  it('without internet: asks once for it, then opens from the phone', async () => {
    await setup({ orders: [mine('1', 1)] }); fx.down = true; await open(); expect(shown()).toContain('No internet');
    fx.down = false; await start({ orders: [mine('1', 1)] }); expect(shown()).toContain('1 High Street');
    fx.down = true; await reopen(); expect(shown()).toContain('Orders'); expect(shown()).not.toContain('needs the internet once');
  });
});

describe('taking an order', () => {
  it('offers deliveries only: no table orders, no collections, nothing another driver has', async () => {
    await start({ orders: [order('1'), order('2', { order_type: 'dine_in', delivery_address: 'TABLE' }), order('3', { order_type: 'collection', delivery_address: 'COLLECT' }), order('4', { driver_id: 'other', delivery_address: 'THEIRS' })] });
    expect(shown()).toContain('1 High Street'); expect(shown()).not.toMatch(/TABLE|COLLECT[^ ]|THEIRS/); expect(all(/^Take C-/).length).toBe(1);
    expect(shown()).not.toContain('Customer 1');
  });
  it('tells the customer nothing until the food is in the bag', async () => {
    await start({ orders: [order('1', { kitchen: { stage: 'started', cycle: '' } })] });
    expect(shown()).toContain('Being made'); await tap(/^Take C-1$/, 120); expect(shown()).not.toContain('Take another one?');
    expect(O('1')).toMatchObject({ status: 'preparing', driver_id: 'd1', driver_name: 'Sam' }); expect(D().is_available).toBe(false);
    expect(shown()).toContain('Collect from Tilbury Chicken'); await tap(/^I have the food, go$/, 150);
    expect(O('1').status).toBe('out_for_delivery'); expect(O('1').estimated_delivery).toMatch(/^\d+-\d+ min$/); expect(O('1').status_history.at(-1).note).toBe('Sam has collected your order');
  });
  it('is told when another driver was quicker', async () => {
    await start({ orders: [order('1')] }); O('1').driver_id = 'other'; await tap(/^Take C-1$/, 120);
    expect(toasts.join()).toContain('Another driver has already taken this order'); expect(O('1').driver_id).toBe('other'); expect(D().is_available).toBe(true);
  });
  it('never says "not started" of an order the shop is preparing: many shops have no kitchen screen', async () => {
    await start({ orders: [order('1'), order('2', { kitchen: { stage: 'ready', cycle: '' } })] }); expect(shown()).toContain('Being made'); expect(shown()).toContain('Food is ready'); expect(shown()).not.toMatch(/not started/i);
  });
  it('does not offer an order it already has, while the two lists are read', async () => {
    await start({ orders: [order('1'), order('2')] }); const mineToo = { ...O('1') }; await tap(/^Take C-1$/, 120);
    fx.stale = (n, rows, q) => (n === 'Order' && q.driver_id === null ? [...rows, mineToo] : rows); await news(); expect(shown()).toContain('Collect from'); expect(all(/^Take C-1$/).length).toBe(0); expect(all(/^Take C-2$/).length).toBe(1);
  });
  it('collects in the order of the drops, so the customers are told the right times', async () => {
    await start({ orders: [order('1', { delivery_coordinates: { lat: 51.46 + 5 / 111, lng: 0.36 } }), order('2', { delivery_coordinates: { lat: 51.46 + 1 / 111, lng: 0.36 } })] });
    await tap(/^Take C-1$/, 120); await tap(/^Take C-2$/, 120); await tap(/^I have 2 orders, go$/, 150); expect(invoked('pickUp')[0].orderIds).toEqual(['2', '1']);
  });
  it('can take two, leave with one, and give one back', async () => {
    await start({ orders: [order('1'), order('2'), order('3')] });
    for (const n of [1, 2, 3]) await tap(new RegExp(`^Take C-${n}$`), 120);
    await tap(/^I have C-2$/); await tap(/^I can’t take this one$/, 120);           // the last one on the screen: C-3
    expect(O('3').driver_id).toBe(null); await tap(/^I have the food, go$/, 150);
    expect([O('1').status, O('2').status]).toEqual(['out_for_delivery', 'preparing']);
  });
  it('buzzes for a new order, not for one just taken', async () => {
    await start({ orders: [order('1')] }); expect(buzzes).toBe(0); await tap(/^Take C-1$/, 120); expect(buzzes).toBe(0);
    fx.data.Order.push(order('2')); await news(); expect(buzzes).toBe(1);
  });
});

describe('delivering', () => {
  it('goes through every stop, nearest first, without location', async () => {
    await start({ location: false, orders: [mine('3', 3), mine('1', 1), mine('2', 2)] });
    expect(shown()).toContain('Location is off'); const seen = [];
    for (let i = 0; i < 3; i++) { await tap(i < 2 ? /^Next stop$/ : /^Open this delivery$/); seen.push(/(\d) High Street/.exec(shown())[1]); if (i < 2) expect(shown()).toContain(`Stop 1 of ${3 - i}`); await finish(); }
    expect(seen).toEqual(['1', '2', '3']); expect(fx.data.Order.every(o => o.status === 'delivered')).toBe(true);
    expect(D()).toMatchObject({ is_available: true, current_order_id: null, total_deliveries: 7 }); expect(shown()).toContain('No orders right now');
  });
  it('says how much cash to collect, and will not finish without it', async () => {
    await start({ orders: [mine('1', 1, { payment_method: 'cash', payment_status: 'pending_payment', total: 22.5 })] });
    expect(shown()).toContain('Collect £22.50'); await tap(/^Open this delivery$/); expect(shown()).toContain('Collect cash£22.50'); await tap(/^Delivered$/);
    expect(all(/Left there/)[0].disabled).toBe(true); expect(button(/^Finish$/)).toBeFalsy(); expect(shown()).toContain('Tick when you have the cash');
    await tap(/I have the cash/); await tap(/^Finish$/, 150);
    expect(O('1')).toMatchObject({ status: 'delivered', payment_status: 'payment_confirmed', payment_confirmed_by: 'Driver: Sam Driver', delivered_how: 'handed' });
  });
  it('says when it is paid, and when to ask', async () => {
    await start({ orders: [mine('1', 1), mine('2', 2, { payment_status: 'pending_payment' })] }); expect(shown()).toContain('Paid'); expect(shown()).toContain('Ask the shop about payment');
  });
  it('wants a photo of food left at the door, made small', async () => {
    await start({ orders: [mine('1', 1)] }); await tap(/^Open this delivery$/); await tap(/^Delivered$/); await tap(/Left there/); expect(shown()).toContain('Take a photo first');
    fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [new File([new Uint8Array(6e6)], 'p.jpg', { type: 'image/jpeg' })] } }); await flush(80, 3);
    await tap(/^In the porch$/); await tap(/^Finish$/, 200);
    expect(O('1')).toMatchObject({ status: 'delivered', delivered_how: 'left', delivery_note: 'In the porch', proof_of_delivery: 'https://files.test/door.jpg' });
    expect(fx.calls.find(c => c[0] === 'shrink')[1].maxWidth).toBe(1280); expect(fx.calls.find(c => c[0] === 'upload')[2]).toBeLessThan(1000);
  });
  it('no signal at the door: kept through a restart, sent once, at the time it happened', async () => {
    await start({ orders: [mine('1', 1), mine('2', 2)] }); await online(false); await tap(/^Next stop$/); await finish(); const at = Date.now();
    expect(O('1').status).toBe('out_for_delivery'); expect(shown()).toContain('Saved on this phone'); expect(shown()).toContain('C-1 delivered'); expect(shown()).toContain('2 High Street'); expect(shown()).not.toContain('1 High Street');
    await reopen(); expect(shown()).toContain('Saved on this phone'); await new Promise(r => setTimeout(r, 1200)); await online(true); await flush(200, 4);
    expect(O('1').status).toBe('delivered'); expect(at - new Date(O('1').actual_delivery_time)).toBeLessThan(1000); expect(D().total_deliveries).toBe(5); expect(invoked('completeDelivery').length).toBe(1); expect(shown()).not.toContain('Saved on this phone');
  });
  it('a lost reply does not count a delivery twice', async () => {
    await start({ orders: [mine('1', 1)] }); await tap(/^Open this delivery$/); await tap(/^Delivered$/); await tap(/Handed over/); fx.loseReply = true; await tap(/^Finish$/, 150);
    await online(true); await flush(150, 3); expect(invoked('completeDelivery').length).toBe(2); expect(D().total_deliveries).toBe(5); expect(O('1').status_history.length).toBe(1);
  });
  it('says so when the shop cancels an order on the road', async () => {
    await start({ orders: [mine('1', 1), mine('2', 2)] }); O('1').status = 'cancelled'; await news();
    expect(toasts.join()).toContain('C-1 was cancelled. Don’t deliver it'); expect(shown()).not.toContain('1 High Street'); expect(buzzes).toBe(1);
  });
  it('says why when the server will not take it', async () => {
    await start({ orders: [mine('1', 1)] }); await tap(/^Open this delivery$/); await tap(/^Delivered$/); await tap(/Handed over/); O('1').status = 'cancelled'; await tap(/^Finish$/, 200);
    expect(toasts.join()).toContain('This order was cancelled by the shop'); expect(O('1').status).toBe('cancelled');
  });
  it('brings the food back, and tells the shop why', async () => {
    await start({ orders: [mine('1', 1)] }); await tap(/^Open this delivery$/); await tap(/^Can’t deliver$/); await tap(/^Nobody answers$/); await tap(/^Tell the shop, bring it back$/, 200);
    expect(O('1')).toMatchObject({ status: 'out_for_delivery', driver_id: null, delivery_problem: { reason: 'Nobody answers', driver_name: 'Sam Driver' } });
    expect(fx.data.DriverMessage[0].message).toContain('Nobody answers'); expect(D().is_available).toBe(true); expect(toasts.join()).toContain('back to Tilbury Chicken');
    const again = await fx.server('assignOrderDriver', { orderId: '1', driverId: 'd1', restaurantId: 'r1' }, { email: 'm@x', role: 'user' }); expect(again.status).toBe(200); expect(O('1').delivery_problem).toBe(null);
  });
  it('a driver who stops work stays off after the last delivery', async () => {
    await start({ orders: [mine('1', 1)] }); await tap(/^Stop work after these$/, 120); await tap(/^Open this delivery$/); await finish(); await flush(100, 2);
    expect(D()).toMatchObject({ on_shift: false, is_available: false }); expect(shown()).toContain('You are not at work'); await tap(/^Start work$/, 120); expect(D()).toMatchObject({ on_shift: true, is_available: true });
  });
  it('opens the map by the address, in the order of the stops', async () => {
    await start({ orders: [mine('2', 2), mine('1', 1)] }); const url = new URL(button(/^All on the map$/).href);
    expect(url.searchParams.get('waypoints')).toBe('1 High Street, RM18 8AB'); expect(url.searchParams.get('destination')).toBe('2 High Street, RM18 8AB');
  });
});

describe('talking', () => {
  it('writes to the customer of the stop that is open, and to the shop when it says shop', async () => {
    await start({ orders: [mine('1', 1), mine('2', 2)] }); fireEvent.click(all(/2 High Street/)[0]); await flush(60, 2);
    await tap(/^Message$/); await tap(/^I am outside$/, 120); expect(fx.data.Message[0]).toMatchObject({ order_id: '2', message: 'I am outside', sent_by_driver_id: 'd1' });
    await tap(/^Shop$/); expect(button(/^I am outside the shop$/)).toBeTruthy(); await tap(/^The customer is not answering$/, 120); expect(fx.data.DriverMessage[0]).toMatchObject({ order_id: '2', sender_type: 'driver' }); expect(fx.data.Message.length).toBe(1);
  });
  it('shows what the shop writes at once, and marks it read', async () => {
    await start({ orders: [mine('1', 1)] }); fx.data.DriverMessage.push({ id: 'm1', order_id: '1', driver_id: 'd1', sender_type: 'restaurant', message: 'Flat 3 rang', is_read: false, created_date: ago(0) });
    await flush(15500, 1); expect(shown()).toContain('Flat 3 rang'); expect(buzzes).toBe(1); await tap(/The shop says/, 200); expect(fx.data.DriverMessage[0].is_read).toBe(true);
  }, 40000);
  it('shows what the customer answers, until it was on the screen', async () => {
    await start({ orders: [mine('1', 1, { picked_up_at: ago(5) })] }); fx.data.Message.push({ id: 'old', order_id: '1', sender_type: 'customer', message: 'Extra sauce please', created_date: ago(20) }, { id: 'c1', order_id: '1', sender_type: 'customer', message: 'The gate code is 1234', created_date: ago(0) });
    await flush(15500, 1); expect(shown()).toContain('The customer says, about C-1The gate code is 1234'); expect(shown()).not.toContain('Extra sauce'); expect(buzzes).toBe(1);
    await tap(/The customer says/, 150); expect(shown()).toContain('Extra sauce please'); window.history.back(); await flush(150, 3); expect(shown()).not.toContain('The customer says');
  }, 40000);
  it('is quiet about what was already there when it was opened', async () => {
    await start({ orders: [order('2'), order('1', { driver_id: 'd1' })] }); expect(shown()).toContain('Collect from'); expect(buzzes).toBe(0);
  });
});

describe('the rest', () => {
  it('adds up the day from what really happened', async () => {
    const done = (id, o) => order(id, { status: 'delivered', driver_id: 'd1', actual_delivery_time: ago(1), ...o });
    await start({ orders: [done('1', { payment_method: 'cash', total: 12.5 }), done('2', { payment_method: 'cash', total: 7.5 }), done('3'), done('4', { actual_delivery_time: ago(60 * 24 * 2) })] });
    await tap(/^Today$/, 120); expect(shown()).toMatch(/Delivered3orders/); expect(shown()).toContain('Pay£9.00by the delivery'); expect(shown()).toMatch(/Cash to hand infrom 2 orders£20.00/); expect(shown()).toContain('1 delivered');
  });
  it('rupees and kilometres for a shop in Sri Lanka', async () => {
    await start({ shop: { country: 'LK', name: 'Krishna Bhavan' }, orders: [order('1', { total: 1250, payment_method: 'cash', payment_status: 'pending_payment', delivery_coordinates: { lat: 51.48, lng: 0.36 } })] });
    expect(shown()).toContain('Collect Rs 1,250.00'); expect(shown()).toContain('2.2 km');
  });
  it('sends the location only when it changed', async () => {
    await start({ orders: [mine('1', 1)] }); await act(async () => { for (let i = 0; i < 30; i++) place(51.46, 0.36); }); expect(invoked('updateLocation').length).toBe(1); await flush(30, 1); expect(D().location_at).toBeTruthy(); expect(O('1').driver_location).toEqual({ lat: 51.46, lng: 0.36 });
  });
  it('asks before signing out with something not sent', async () => {
    await start({ orders: [mine('1', 1)] }); await online(false); await tap(/^Open this delivery$/); await finish(); await tap(/Sam, your settings/); await tap(/^Sign out$/); expect(shown()).toContain('not reached the shop yet'); expect(fx.calls.some(c => c[0] === 'logout')).toBe(false);
  });
  it('the shop can give a taken order to someone else', async () => {
    await start({ orders: [order('1')] }); await tap(/^Take C-1$/, 120); const r = await fx.server('manageDrivers', { action: 'takeOffDriver', restaurantId: 'r1', orderId: '1' }, { email: 'm@x', role: 'user' }); expect(r.status).toBe(200);
    await news(); expect(toasts.join()).toContain('C-1 is not yours any more'); expect(D().is_available).toBe(true);
  });
});
