// The waiter's phone, end to end: sit guests down, take the order, bring the food.
// Every case here is something the old waiter app got wrong (28 Dec 2026).
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData, verifyStaffPin } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, act, cleanup } from './harness.jsx';
const live = { Order: new Set(), RestaurantTable: new Set() };
vi.mock('@/api/base44Client', async () => {
  const m = await import('./mockbase44.js');
  const functions = { invoke: async (name, args) => { m.fx.calls.push(['invoke', name, args]); if (m.fx.down) throw new TypeError('Failed to fetch'); const h = m.fx.fn[name]; return { data: h ? await h(args) : { success: true } }; } };
  const entities = new Proxy({}, { get: (_, n) => { const e = m.base44.entities[n]; const up = (f) => async (...a) => { if (m.fx.down) throw new Error('Network Error'); return f(...a); }; return { ...e, filter: up(e.filter), get: up(e.get), subscribe: (fn) => { live[n]?.add(fn); return () => live[n]?.delete(fn); } }; } });
  const auth = { ...m.base44.auth, me: async () => { if (m.fx.down) throw new Error('Network Error'); return m.fx.user; } };
  const base44 = { ...m.base44, functions, entities, auth }; return { base44, default: base44 };
});
const toasts = []; vi.mock('sonner', () => { const t = (kind) => (text, opts) => { toasts.push({ kind, text: String(text), opts }); }; const toast = Object.assign(t('plain'), Object.fromEntries(['success', 'error', 'info', 'warning', 'dismiss'].map(k => [k, t(k)]))); return { toast, Toaster: () => null }; });
vi.mock('@/lib/printUtils', async (orig) => { const real = await orig(); return { ...real, printKitchenTicket: vi.fn(async () => ({ printed: [], failed: [] })) }; });

const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
const button = (re) => [...document.querySelectorAll('button')].filter(b => re.test(label(b)) && !b.disabled).pop();
const tap = async (re, ms = 60) => { const b = button(re); expect(b, `button ${re} in: ${shown().slice(0, 700)}`).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const type = async (name, value) => { const el = document.querySelector(`[aria-label="${name}"]`); expect(el, name).toBeTruthy(); fireEvent.change(el, { target: { value } }); await flush(20, 1); };
const invoked = (name) => fx.calls.filter(c => c[0] === 'invoke' && c[1] === name && !c[2]?.warmup).map(c => c[2]);
const written = (entity) => invoked('restaurantData').filter(a => a.action === 'write' && a.entity === entity);
const said = () => toasts.map(t => t.text).join(' / ');
const table = (id) => fx.data.RestaurantTable.find(t => t.id === id);
const tile = (n) => [...document.querySelectorAll('[data-table-tile]')].find(e => e.dataset.tableTile === String(n));
const online = (yes) => { fx.down = !yes; Object.defineProperty(navigator, 'onLine', { value: yes, configurable: true }); window.dispatchEvent(new Event(yes ? 'online' : 'offline')); };
const db = () => import('@/components/pos/POSOfflineDB.jsx');

const menu = [
  { id: 'd1', restaurant_id: 'r1', name: 'Masala Dosai', price: 300, category: 'Dosai', is_available: true, customization_options: [], allergens: ['milk'], allergens_confirmed: true },
  { id: 'd2', restaurant_id: 'r1', name: 'Panneer Dosai', price: 350, category: 'Dosai', is_available: false, auto_86ed: true, customization_options: [] },
  { id: 'd3', restaurant_id: 'r1', name: 'Web Dosai', price: 350, category: 'Dosai', is_available: true, availability_channel: 'online_only', customization_options: [] },
  { id: 's1', restaurant_id: 'r1', name: 'Soda', price: 100, category: 'Drinks', is_available: true, customization_options: [{ name: 'Size', type: 'single', required: true, options: [{ label: 'Small', price: 0 }, { label: 'Medium', price: 50 }] }] },
  { id: 'i1', restaurant_id: 'r1', name: 'Ice Cream', price: 250, category: 'Desserts', is_available: true, customization_options: [], price_windows: [] },
];
const ago = (m) => new Date(Date.now() - m * 60000).toISOString();
const bill = (over = {}) => ({ id: 'srvA', restaurant_id: 'r1', order_number: 'W-001', order_type: 'dine_in', order_source: 'pos', status: 'preparing', payment_status: 'pending_payment', table_id: 't1', table_number: 'Table 1', items: [{ menu_item_id: 'd1', name: 'Masala Dosai', price: 300, quantity: 2, customizations: {} }], total: 600, subtotal: 600, created_date: ago(6), staff_id: 's2', ...over });

let n;
const setup = ({ orders = [], tables = {}, restaurant = {}, user = { id: 'u1', role: 'user', email: 'shop@x' } } = {}) => {
  n = 0; fx.down = false; fx.calls.length = 0; toasts.length = 0; fx.user = user;
  fx.data = makeData();
  fx.data.Restaurant = [makeRestaurant({ name: 'Krishna Bhavan', country: 'LK', timezone: 'Asia/Colombo', menu_categories: ['Dosai', 'Drinks', 'Desserts'], kds_stations: [], pos_palette: 'teal', ...restaurant })];
  fx.data.RestaurantManager = [{ id: 'rm', user_email: 'shop@x', is_active: true, restaurant_ids: ['r1'] }];
  fx.data.StaffMember = staff; fx.data.MenuItem = structuredClone(menu); fx.data.Order = orders;
  fx.data.RestaurantTable = [1, 2, 3].map(x => ({ id: `t${x}`, restaurant_id: 'r1', table_number: `Table ${x}`, capacity: 4, status: orders.some(o => o.table_id === `t${x}`) ? 'occupied' : 'available', is_active: true, ...tables[`t${x}`] }));
  const rd = restaurantData(fx);
  fx.fn = {
    restaurantData: (a) => {
      if (a.action === 'write' && fx.data[a.entity] && a.op === 'update') fx.data[a.entity] = fx.data[a.entity].map(r => (r.id === a.id ? { ...r, ...a.data } : r));
      return rd(a);
    },
    posCreateOrder: (a) => {
      const twin = fx.data.Order.find(o => o.offline_id === a.offline_id);
      if (twin) return { order: twin, isDuplicate: true };
      const total = a.items.reduce((s, i) => s + i.price * i.quantity, 0);
      const { staff_session: _s, ...rest } = a;
      const o = bill({ ...rest, id: `srv${++n}`, order_number: `W-00${n}`, subtotal: total, total, created_date: new Date().toISOString() });
      fx.data.Order = [...fx.data.Order, o];
      if (fx.loseReply) { fx.loseReply = false; throw new TypeError('Failed to fetch'); }
      return { order: o };
    },
    posCourseUpdate: (a) => { fx.data.Order = fx.data.Order.map(o => (o.id !== a.order_id ? o : { ...o, items: o.items.map(i => (i.course === a.course && !i.fired ? { ...i, fired: true, fired_at: new Date().toISOString() } : i)) })); return { order: {} }; },
    posVerifyStaffPin: verifyStaffPin, posTimeClock: () => ({ entry: { clock_in: new Date().toISOString() }, clocked_in: true }),
  };
};
const open = async () => {
  const { default: App } = await import('@/pages/WaiterApp.jsx');
  mount(<MemoryRouter><App /></MemoryRouter>); await flush(150, 4);
};
const signIn = async (no = '102') => { for (const d of no) await tap(new RegExp(`^${d}$`), 10); await tap(/^Next$/, 20); if (button(/^Enter$/) || document.querySelector('button')) for (const d of '1111') { if (button(/^1$/)) await tap(/^1$/, 10); } await flush(200, 3); };
const start = async (opts, who) => { setup(opts); await open(); await signIn(who); };
const seatTable1 = async () => { fireEvent.click(tile(1)); await flush(60, 2); await tap(/^2 guests$/, 120); };
// A refresh: the page goes, what the phone keeps stays.
// (app-params.js empties the page's history state each time it loads.)
const refresh = async () => { cleanup(); await flush(50, 2); window.history.replaceState({}, ''); await open(); };

beforeAll(() => { installConsole(); window.history.replaceState(null, '', '/WaiterApp?restaurantId=r1'); });
beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear(); problems.length = 0; window.history.replaceState(null, '', '/WaiterApp?restaurantId=r1');
  const d = await db(); for (const o of await d.getAllPendingTableOrders()) await d.discardPendingTableOrder(o.offline_id);
  for (const t of Object.keys(await d.getTableChanges('r1'))) await d.dropTableChange('r1', t);
  await d.deleteDeviceNote('open_orders:r1'); await d.deleteDeviceNote('till_start');
});
afterEach(async () => { online(true); cleanup(); await flush(20, 1); expect(problems, JSON.stringify(problems, null, 1)).toEqual([]); });

describe('taking an order', () => {
  it('sits guests down, sends their food once, and says so', async () => {
    setCase('order'); await start(); await seatTable1();
    expect(table('t1')).toMatchObject({ status: 'occupied', party_size: 2, assigned_server: 'Wes Waiter' });
    await tap(/^Add Masala Dosai$/); await tap(/^Add Masala Dosai$/); await tap(/See the order/);
    expect(shown()).toMatch(/Check the order.*Table 1, 2 guests.*Masala Dosai.*Rs 600\.00/);
    await tap(/^Send to kitchen$/, 200);
    expect(shown()).toMatch(/Sent to the kitchen.*Table 1, order W-001.*Cooking now: 2 items/);
    const [order, ...more] = invoked('posCreateOrder');
    expect(more).toEqual([]);
    expect(order).toMatchObject({ order_type: 'dine_in', table_id: 't1', payment_method: null, status: 'preparing', staff_session: 'tok-s2.sig', items: [{ menu_item_id: 'd1', price: 300, quantity: 2 }] });
    expect(await (await db()).getAllPendingTableOrders()).toEqual([]);
    await tap(/^Back to tables$/, 150);
    expect(tile(1).textContent).toMatch(/Cooking/);
    expect(tile(1).textContent).not.toMatch(/not sent/);
  });

  it('a table with a service charge says so before the order, and on the bill', async () => {
    setCase('service'); await start({ restaurant: { service_charge_percent: 10 }, tables: { t1: { service_charge: true } } });
    expect(tile(1).textContent).toMatch(/\+10% service/); expect(tile(2).textContent).not.toMatch(/service/);
    fireEvent.click(tile(1)); await flush(60, 2); expect(shown()).toMatch(/This table has a 10% service charge\. Tell the guests/); await tap(/^2 guests$/, 120);
    await tap(/^Add Masala Dosai$/); await tap(/See the order/); await tap(/^Send to kitchen$/, 200); await tap(/^Back to tables$/, 150);
    fireEvent.click(tile(1)); await flush(80, 2); expect(shown()).toMatch(/Bill so far ?with Rs 30\.00 service charge ?Rs 330\.00/);
  });

  it('shows what is sold out, and never what is only sold online', async () => {
    setCase('menu'); await start(); await seatTable1();
    expect(shown()).toMatch(/Panneer Dosai ?Sold out today/);
    expect(button(/^Add Panneer Dosai$/)).toBeFalsy();
    expect(shown()).not.toMatch(/Web Dosai/);
    await tap(/^Search the menu$/); await type('Search the menu', 'ice');
    expect(shown()).toMatch(/Ice Cream/); expect(shown()).not.toMatch(/Masala Dosai/);
  });

  it('asks for the size, and tells the kitchen what the guest wants', async () => {
    setCase('options'); await start(); await seatTable1();
    await tap(/^Drinks$/); await tap(/^Choose Soda$/);
    await tap(/^Choose size$/);                                             // nothing chosen yet: it is asked for, not added
    expect(shown()).toMatch(/Soda.*For Table 1/);
    await tap(/^Medium/); await tap(/^No ice$/); await tap(/^Allergy$/); await tap(/^Tree nuts$/); await type('Another allergy', 'kiwi');
    await tap(/^Add, Rs 150\.00$/, 150);
    await tap(/See the order/); await tap(/^Send to kitchen$/, 200);
    expect(invoked('posCreateOrder')[0].items).toEqual([{ menu_item_id: 's1', name: 'Soda', price: 150, quantity: 1, customizations: { Size: 'Medium' }, specialInstructions: 'ALLERGY: tree nuts, kiwi. No ice' }]);
  });

  it('warns about an allergy the whole table told us, now and on the next round', async () => {
    setCase('allergy'); await start(); await seatTable1();
    await tap(/^Desserts$/); await tap(/^Add Ice Cream$/); await tap(/See the order/);
    await tap(/Does anyone have an allergy/); await tap(/^Milk$/); await tap(/^Tell the kitchen$/, 150);
    await tap(/^Send to kitchen$/, 200);
    expect(invoked('posCreateOrder')[0].notes).toBe('ALLERGY: milk');
    await tap(/^Stay on Table 1$/, 150); await tap(/^Add food$/); await tap(/^Dosai$/); await tap(/Masala Dosai ?Rs/, 100);
    expect(shown()).toMatch(/This has milk in it\. Someone at this table can't have that/);
    await tap(/^Add, Rs 300/, 150); await tap(/See the order/); await tap(/^Send to kitchen$/, 200);
    expect(invoked('posCreateOrder')[1].notes).toBe('ALLERGY: milk');
  });

  it('keeps each table\'s food apart, through a refresh, without asking for the PIN again', async () => {
    setCase('baskets'); await start(); await seatTable1(); await tap(/^Add Masala Dosai$/);
    await refresh();
    expect(shown()).toMatch(/See the order/);                               // still on the menu, with the food
    await tap(/^Back$/, 150);
    expect(tile(1).textContent).toMatch(/1 not sent yet/);
    fireEvent.click(tile(2)); await flush(60, 2); await tap(/^4 guests$/, 120);
    expect(button(/See the order/)).toBeFalsy();
    expect(invoked('posVerifyStaffPin')).toHaveLength(1);
  });

  it('gives the food back when the server refuses it, and says why', async () => {
    setCase('refused'); await start(); await seatTable1(); await tap(/^Add Masala Dosai$/); await tap(/See the order/);
    fx.fn.posCreateOrder = () => { throw Object.assign(new Error('Request failed with status code 409'), { data: { error: '"Masala Dosai" isn\'t available at this time.' } }); };
    await tap(/^Send to kitchen$/, 250);
    expect(shown()).toMatch(/Not sent\. "Masala Dosai" isn't available at this time\./);
    expect(shown()).toMatch(/Check the order/);
    expect(await (await db()).getAllPendingTableOrders()).toEqual([]);
  });

  it('stops food that has sold out since it was picked', async () => {
    setCase('sold out'); await start(); await seatTable1(); await tap(/^Add Masala Dosai$/);
    fx.data.MenuItem = fx.data.MenuItem.map(m => (m.id === 'd1' ? { ...m, is_available: false } : m));
    await refresh(); await tap(/See the order/);
    expect(shown()).toMatch(/Sold out now\. Take it off, and tell the guest/);
    expect(button(/^Send to kitchen$/)).toBeFalsy();
    await tap(/^Take off Masala Dosai$/);
    expect(shown()).not.toMatch(/Sold out now/);
  });
});

describe('when the connection lets the waiter down', () => {
  it('keeps the order, says to tell the kitchen, and sends it when the internet is back', async () => {
    setCase('offline'); await start(); await seatTable1(); await tap(/^Add Masala Dosai$/); await tap(/See the order/);
    online(false); await tap(/^Send to kitchen$/, 250);
    expect(shown()).toMatch(/Saved on this phone.*Tell the kitchen yourself now.*Table 1: 1 Masala Dosai/);
    expect(fx.data.Order).toHaveLength(0);
    await tap(/^Back to tables$/, 200);
    expect(tile(1).textContent).toMatch(/Not sent yet/);
    expect(shown()).toMatch(/No internet\. You can still take orders/);
    online(true);
    const { triggerSync } = await import('@/components/pos/POSOfflineSyncBanner.jsx');
    await act(async () => { await triggerSync('r1', { manual: true }); }); await flush(200, 3);
    expect(fx.data.Order).toHaveLength(1);
    expect(tile(1).textContent).toMatch(/Cooking/);
  });

  it('never makes the food twice after a lost reply', async () => {
    setCase('lost reply'); await start(); await seatTable1(); await tap(/^Add Masala Dosai$/); await tap(/See the order/);
    fx.loseReply = true; await tap(/^Send to kitchen$/, 300);
    expect(shown()).toMatch(/Sent to the kitchen.*order W-001/);            // no answer came, but the order is there: the screen says so
    const { triggerSync } = await import('@/components/pos/POSOfflineSyncBanner.jsx');
    await act(async () => { await triggerSync('r1', { manual: true }); }); await flush(200, 3);
    expect(fx.data.Order).toHaveLength(1);
    expect(await (await db()).getAllPendingTableOrders()).toEqual([]);
  });

  it('does not let the sync send an order the phone is sending', async () => {
    setCase('one sender'); setup(); const d = await db();
    await d.savePendingTableOrder({ offline_id: 'x1', restaurant_id: 'r1', items: [], sending_until: Date.now() + 5000 }, 't1', 'Table 1');
    expect(await d.getRetryableTableOrders()).toEqual([]);
    await d.releasePendingTableOrder('x1');
    expect(await d.getRetryableTableOrders()).toHaveLength(1);
    await d.savePendingTableOrder({ offline_id: 'x1', restaurant_id: 'r1', items: [], sending_until: Date.now() - 1 }, 't1', 'Table 1');   // the page was closed halfway
    expect(await d.getRetryableTableOrders()).toHaveLength(1);
  });

  it('opens from the phone with no internet, with the waiter still signed in', async () => {
    setCase('opens offline'); await start(); online(false); await refresh();
    expect(tile(1)).toBeTruthy(); expect(shown()).toMatch(/No internet/);
  });
});

describe('cooking now and later', () => {
  const later = async () => {
    await start(); await seatTable1(); await tap(/^Add Masala Dosai$/); await tap(/^Desserts$/); await tap(/^Add Ice Cream$/); await tap(/See the order/);
    await tap(/^Cook later: Ice Cream$/);
    expect(shown()).toMatch(/Cook now.*Masala Dosai.*Cook later, when I say.*Ice Cream/);
    await tap(/^Send to kitchen$/, 200);
  };
  it('holds the food for later, and the kitchen starts it when told', async () => {
    setCase('later'); await later();
    expect(shown()).toMatch(/Cooking now: 1 item.*Waiting for you: 1 Ice Cream/);
    expect(invoked('posCreateOrder')[0].items.map(i => [i.name, i.course, i.fired])).toEqual([['Masala Dosai', 'mains', true], ['Ice Cream', 'desserts', false]]);
    await tap(/^Stay on Table 1$/, 150);
    expect(shown()).toMatch(/Cooking, just now.*Masala Dosai.*Not cooking yet.*Ice Cream/);
    await tap(/^Tell the kitchen to start$/, 200);
    expect(invoked('posCourseUpdate')[0]).toMatchObject({ action: 'fire', course: 'desserts' });
    // On paper: what waits says so, and starting it is a ticket of its own (the print queue
    // drops a second ticket for the same order while the first has not printed).
    const { printKitchenTicket } = await import('@/lib/printUtils'); const [first, second] = printKitchenTicket.mock.calls.slice(-2).map(c => c[0]);
    expect(first.items.map(i => i.specialInstructions)).toEqual([undefined, 'LATER: wait until told to start']);
    expect(second.items.map(i => [i.name, i.specialInstructions])).toEqual([['Ice Cream', 'START NOW']]);
    expect(second.id).not.toBe(first.id);
    expect(shown()).not.toMatch(/Not cooking yet/);
  });
  it('never says the kitchen was told when it was not', async () => {
    setCase('later fails'); await later(); await tap(/^Stay on Table 1$/, 150);
    fx.fn.posCourseUpdate = () => { throw new TypeError('Failed to fetch'); };
    await tap(/^Tell the kitchen to start$/, 200);
    expect(said()).toMatch(/The kitchen was NOT told/); expect(shown()).toMatch(/Not cooking yet/);
  });
});

describe('bringing the food', () => {
  const ready = (id) => { fx.data.Order = fx.data.Order.map(o => (o.id === id ? { ...o, status: 'ready_for_collection', kitchen: { stage: 'ready', cycle: '', ready_at: ago(2) } } : o)); live.Order.forEach(fn => fn({ type: 'update', id, data: { id, restaurant_id: 'r1' } })); };
  it('buzzes once, says which table, and takes the ticket off the kitchen screen', async () => {
    setCase('ready'); await start({ orders: [bill()] });
    const buzz = vi.spyOn(navigator, 'vibrate');
    await act(async () => ready('srvA')); await flush(250, 3);
    expect(buzz).toHaveBeenCalledTimes(1);
    expect(shown()).toMatch(/Table 1: food is ready ?2 Masala Dosai ?Waiting 2 min in the kitchen/);
    await tap(/^Served$/, 200);
    expect(written('Order').at(-1).data.kitchen).toMatchObject({ stage: 'bumped', bumped_by: 'Wes Waiter' });
    expect(written('Order').at(-1).data.status).toBeUndefined();               // the bill stays open
    expect(tile(1).textContent).toMatch(/Eating/);
    await act(async () => { toasts.find(t => /served/.test(t.text)).opts.action.onClick(); }); await flush(200, 2);
    expect(tile(1).textContent).toMatch(/Food ready/);
    buzz.mockRestore();
  });
  it('does not buzz for a table somebody else looks after', async () => {
    setCase('not mine'); await start({ orders: [bill({ staff_id: 's9' })], tables: { t1: { assigned_server: 'Priya' } } });
    const buzz = vi.spyOn(navigator, 'vibrate'); await act(async () => ready('srvA')); await flush(250, 3);
    expect(buzz).not.toHaveBeenCalled(); expect(shown()).toMatch(/Table 1: food is ready/); buzz.mockRestore();
  });
  it('can be served where the kitchen works from paper', async () => {
    setCase('paper'); await start({ orders: [bill()] }); fireEvent.click(tile(1)); await flush(60, 2);
    await tap(/^I served it already$/, 200);
    expect(shown()).toMatch(/Already on the table.*2 Masala Dosai/);
  });
});

describe('looking after the table', () => {
  it('tells the till the guests want to pay, and takes it back when they order more', async () => {
    setCase('bill'); await start({ orders: [bill({ kitchen: { stage: 'bumped', cycle: '' } })] }); fireEvent.click(tile(1)); await flush(60, 2);
    await tap(/^Wants the bill$/, 200);
    expect(table('t1').bill_requested_at).toBeTruthy(); expect(shown()).toMatch(/The till knows/);
    await tap(/^Add food$/); await tap(/^Add Masala Dosai$/); await tap(/See the order/); await tap(/^Send to kitchen$/, 250);
    expect(table('t1').bill_requested_at).toBeNull();
  });
  it('will not free or clean a table that has not paid', async () => {
    setCase('unpaid'); await start({ orders: [bill()] }); fireEvent.click(tile(1)); await flush(60, 2); await tap(/^More$/, 100);
    expect(shown()).toMatch(/The bill is not paid yet\. Pay it at the till first/);
    expect(button(/The guests have left/)).toBeFalsy(); expect(button(/Nobody is sitting here/)).toBeFalsy();
  });
  it('frees a cleaned table with one tap, and can undo it', async () => {
    setCase('clean'); await start({ tables: { t2: { status: 'needs_cleaning', assigned_server: 'Priya' } } });
    expect(tile(2).textContent).toMatch(/To clean ?Tap when clean/);
    fireEvent.click(tile(2)); await flush(150, 2);
    expect(table('t2')).toMatchObject({ status: 'available', assigned_server: '' });
    await act(async () => { toasts.find(t => /Table 2 is free/.test(t.text)).opts.action.onClick(); }); await flush(150, 2);
    expect(table('t2').status).toBe('needs_cleaning');
  });
  it('says the guests have paid when the till takes the money while it is open', async () => {
    setCase('paid meanwhile'); await start({ orders: [bill()] }); fireEvent.click(tile(1)); await flush(60, 2);
    fx.data.Order = []; fx.data.RestaurantTable = fx.data.RestaurantTable.map(t => (t.id === 't1' ? { ...t, status: 'needs_cleaning' } : t));
    await act(async () => live.Order.forEach(fn => fn({ type: 'update', id: 'srvA', data: { restaurant_id: 'r1' } }))); await flush(250, 3);
    expect(shown()).toMatch(/The guests have paid/); await tap(/^It is clean now$/, 150);
    expect(table('t1').status).toBe('available'); expect(tile(1).textContent).toMatch(/Free/);
  });
  it('does not say nothing was ordered in the seconds between the payment and the table being freed', async () => {
    setCase('just paid'); await start({ orders: [bill()] }); fireEvent.click(tile(1)); await flush(60, 2);
    fx.data.Order = []; await act(async () => live.Order.forEach(fn => fn({ type: 'update', id: 'srvA', data: { restaurant_id: 'r1' } }))); await flush(250, 3);
    expect(shown()).toMatch(/The till has closed this bill/); expect(shown()).not.toMatch(/Nothing ordered yet/);
    await tap(/^Back$/, 120); fireEvent.click(tile(3)); await flush(60, 2);   // and says nothing of the sort anywhere else
    expect(shown()).not.toMatch(/closed this bill/);
  });
  it('moves the guests, their food and what was not sent yet', async () => {
    setCase('move'); await start({ orders: [bill()], tables: { t1: { party_size: 3, seated_at: ago(20), assigned_server: 'Wes Waiter' } } });
    fireEvent.click(tile(1)); await flush(60, 2); await tap(/^Add food$/); await tap(/^Add Masala Dosai$/); await tap(/^Back$/, 120);
    await tap(/^More$/, 100); await tap(/Move to another table/, 100); await tap(/^Move to Table 3$/, 300);
    expect(fx.data.Order[0]).toMatchObject({ table_id: 't3', table_number: 'Table 3' });
    expect(table('t3')).toMatchObject({ status: 'occupied', party_size: 3, assigned_server: 'Wes Waiter' });
    expect(table('t1')).toMatchObject({ status: 'available', party_size: null });
    expect(shown()).toMatch(/Table 3.*Not sent to the kitchen yet/);
  });
  it('shows joined tables as one, with one bill', async () => {
    setCase('joined'); await start({ orders: [bill(), bill({ id: 'srvB', table_id: 't2', table_number: 'Table 2', total: 100 })], tables: { t1: { merged_with: ['t2'] }, t2: { merged_with: ['t1'] } } });
    fireEvent.click(tile('1 + 2')); await flush(60, 2);
    expect(shown()).toMatch(/Table 1 \+ Table 2.*Rs 700\.00/);
  });
  it('asks before seating someone at a booked table', async () => {
    setCase('booked'); await start({ tables: { t2: { status: 'reserved', guest_name: 'Priya' } } });
    fireEvent.click(tile(2)); await flush(80, 2);
    expect(shown()).toMatch(/Table 2 is booked.*For Priya/);
    await tap(/They are here/, 100); expect(shown()).toMatch(/How many guests\?/);
  });
});

describe('who may use it', () => {
  it('turns away someone whose sign-in can\'t take orders', async () => {
    setCase('kitchen role'); await start({}, '103');
    expect(shown()).toMatch(/Hello Kit.*can’t take orders/); await tap(/^Sign out$/, 80); expect(shown()).toMatch(/Who's working today/);
  });
  it('opens without a sign-in where the shop has set up no staff, as the till does', async () => {
    setCase('no staff'); setup(); fx.data.StaffMember = []; await open(); await seatTable1(); await tap(/^Add Masala Dosai$/); await tap(/See the order/); await tap(/^Send to kitchen$/, 200);
    expect(shown()).toMatch(/Sent to the kitchen/); expect(table('t1').assigned_server).toBeUndefined();
  });
  it('says why when the phone has the wrong account or the till is off', async () => {
    setCase('wrong account'); setup({ user: { id: 'u2', role: 'user', email: 'other@x' } }); await open(); expect(shown()).toMatch(/Wrong account/); cleanup();
    setup({ restaurant: { pos_enabled: false } }); await open(); expect(shown()).toMatch(/The till is switched off/);
  });
  it('asks first when signing out would leave food unsent', async () => {
    setCase('sign out'); await start(); await seatTable1(); await tap(/^Add Masala Dosai$/); await tap(/^Back$/, 150);
    await tap(/^Wes, your settings$/, 100); await tap(/^Sign out/, 80);
    expect(shown()).toMatch(/Food for Table 1 has not been sent to the kitchen/);
    await tap(/^Sign out$/, 150); expect(shown()).toMatch(/Who's working today/);
    await refresh(); expect(shown()).toMatch(/Who's working today/);
  });
});

describe('at the till', () => {
  const wants = { orders: [bill()], tables: { t1: { bill_requested_at: new Date().toISOString() } } };
  it.each([[false], [true]])('a table that wants its bill says so on its tile (new design: %s)', async (v2) => {
    setCase('tile'); setup(wants);
    const { default: T } = await import('@/components/pos/POSTablesView.jsx');
    mount(<MemoryRouter><T restaurantId="r1" posTheme="light" restaurant={fx.data.Restaurant[0]} /></MemoryRouter>, { restaurant: fx.data.Restaurant[0], v2, staff: staff[3] }); await flush(150, 3);
    expect(document.querySelector('[data-table="t1"]').textContent).toMatch(/Wants the bill/);
    expect(document.querySelector('[data-table="t2"]').textContent).not.toMatch(/Wants the bill/);
  });
  it('prints a ticket when the food for later is started here, where the kitchen works from paper', async () => {
    setCase('till fires'); setup({ orders: [bill({ items: [{ menu_item_id: 'd1', name: 'Masala Dosai', price: 300, quantity: 1, course: 'mains', fired: true, fired_at: ago(5) }, { menu_item_id: 'i1', name: 'Ice Cream', price: 250, quantity: 2, course: 'desserts', fired: false }] })] });
    const { printKitchenTicket } = await import('@/lib/printUtils'); printKitchenTicket.mockClear();
    const { default: T } = await import('@/components/pos/POSTablesView.jsx');
    mount(<MemoryRouter><T restaurantId="r1" posTheme="light" restaurant={fx.data.Restaurant[0]} /></MemoryRouter>, { restaurant: fx.data.Restaurant[0], v2: true, staff: staff[3] }); await flush(150, 3);
    fireEvent.click(document.querySelector('[data-table="t1"]')); await flush(80, 2); await tap(/^Fire Desserts$/, 150);
    expect(printKitchenTicket.mock.calls.map(c => c[0].items.map(i => [i.name, i.specialInstructions]))).toEqual([[['Ice Cream', 'START NOW']]]);
  });
  it.each([[false], [true]])('does not offer to send again what the kitchen already has (new design: %s)', async (v2) => {
    setCase('till sent'); setup({ orders: [bill()] });
    const { default: T } = await import('@/components/pos/POSTablesView.jsx');
    mount(<MemoryRouter><T restaurantId="r1" posTheme="light" restaurant={fx.data.Restaurant[0]} /></MemoryRouter>, { restaurant: fx.data.Restaurant[0], v2, staff: staff[3] }); await flush(150, 3);
    fireEvent.click(document.querySelector('[data-table="t1"]')); await flush(80, 2);
    expect(shown()).toMatch(/Sent to the kitchen/); expect(button(/^Fire /)).toBeFalsy();
  });
  it('still starts a course that the till has put aside', async () => {
    setCase('till courses'); setup({ orders: [bill({ items: [{ menu_item_id: 'd1', name: 'Masala Dosai', price: 300, quantity: 1, course: 'mains', fired: true, fired_at: ago(5) }, { menu_item_id: 'i1', name: 'Ice Cream', price: 250, quantity: 1, course: 'desserts' }] })] });
    const { default: T } = await import('@/components/pos/POSTablesView.jsx');
    mount(<MemoryRouter><T restaurantId="r1" posTheme="light" restaurant={fx.data.Restaurant[0]} /></MemoryRouter>, { restaurant: fx.data.Restaurant[0], v2: true, staff: staff[3] }); await flush(150, 3);
    fireEvent.click(document.querySelector('[data-table="t1"]')); await flush(80, 2);
    expect(button(/^Fire Desserts$/)).toBeTruthy(); expect(shown()).toMatch(/Mains sent/); expect(button(/^Mains sent/)).toBeFalsy();   // nothing to press on what has gone
  });
  it('is told on any screen, once, and only for its own shop', async () => {
    setCase('call'); setup(); const go = vi.fn();
    const { default: Calls } = await import('@/components/pos/BillCalls.jsx');
    mount(<Calls restaurantId="r1" onOpen={go} />); await flush(40, 1);
    const say = (t) => act(async () => live.RestaurantTable.forEach(fn => fn({ type: 'update', id: t.id, data: t })));
    const t1 = { id: 't1', restaurant_id: 'r1', table_number: '4', bill_requested_at: new Date().toISOString() };
    await say(t1); await say({ ...t1, party_size: 3 }); await say({ ...t1, id: 'zz', restaurant_id: 'r2' });
    expect(toasts.filter(t => /wants the bill/.test(t.text)).map(t => t.text)).toEqual(['Table 4 wants the bill']);
    toasts[0].opts.action.onClick(); expect(go).toHaveBeenCalled();
  });
  it('gives the phones a code to scan', async () => {
    setCase('settings'); setup(); const { default: Card } = await import('@/components/pos/POSWaiterPhonesSettings.jsx');
    mount(<Card restaurantId="r1" />); await flush(80, 2);
    expect(shown()).toMatch(/Waiter phones.*Sign in once with the restaurant's account/);
  });
});
