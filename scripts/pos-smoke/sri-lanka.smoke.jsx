import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData, verifyStaffPin } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, crashed, buttonByText, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });
// What reaches a printer: QZ Tray is the route a till PC uses.
const printed = [];
vi.mock('@/lib/qzTrayService', () => ({ default: { isConnected: () => true, connect: async () => {}, getStatus: () => ({}), print: async (name, bytes) => { printed.push([name, String.fromCharCode(...bytes)]); }, subscribe: () => () => {}, onStatusChange: () => () => {}, listPrinters: async () => [] } }));

const LK = { country: 'LK', timezone: 'UTC', name: 'Prince Hotel' };
const dosai = { menu_item_id: 'd1', id: 'd1', name: 'Masala Dosai', quantity: 1, price: 1250, category: 'Box Meals', customizations: {}, specialInstructions: 'no chilli' };
let down;
const setup = (over = {}) => {
  down = false; printed.length = 0;
  fx.data = makeData(); fx.calls.length = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' };
  fx.data.Restaurant = [makeRestaurant({ ...LK, ...over })];
  const rd = restaurantData(fx);
  const guard = (h) => (a) => { if (down) throw new TypeError('Failed to fetch'); return h(a); };
  fx.fn = { restaurantData: guard(rd), posVerifyStaffPin: guard(verifyStaffPin),
    posCreateOrder: guard((a) => ({ order: { ...a, id: 'srv1', order_number: a.order_number || 'P-009' } })),
    syncOfflineOrder: guard((a) => ({ order: { id: 'srv2', ...a } })) };
  return fx.data.Restaurant[0];
};
const sent = (name) => fx.calls.filter(c => c[1] === name && !c[2]?.warmup).map(c => c[2]);
const click = async (text, exact = false, ms = 80) => { const b = buttonByText(document.body, text, exact); expect(b, `button "${text}"`).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const pay = async (restaurant, v2, props = {}) => {
  const { default: P } = await import('@/components/pos/POSPayment.jsx');
  const r = mount(<P cart={[dosai]} cartTotal={1250} restaurantId="r1" restaurantName="Prince Hotel" orderType="takeaway" posTheme="dark" restaurant={restaurant} terminal={2} onPaymentComplete={() => {}} {...props} />, { restaurant, v2, staff: staff[0] });
  await flush(80, 2); return r;
};

beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; });
afterEach(async () => {
  cleanup(); localStorage.clear(); sessionStorage.clear();
  const db = await import('@/components/pos/POSOfflineDB.jsx');
  for (const o of await db.getAllPendingUnsynced()) await db.discardPendingOrder(o.offline_id);
  for (const o of await db.getAllPendingTableOrders()) await db.discardPendingTableOrder(o.offline_id);
  await db.deleteDeviceNote('till_start');
  window.history.replaceState({}, '', '/');
});

for (const v2 of [false, true]) describe(`Sri Lankan till, ${v2 ? 'new' : 'classic'} design`, () => {
  it('quick cash uses rupee notes, and the keypad types whole rupees', async () => {
    setCase('cash'); await pay(setup(), v2);
    const quick = [...document.querySelectorAll('button')].map(b => b.textContent.trim()).filter(t => /^Rs ?\d+$/.test(t)).map(t => Number(t.replace(/\D/g, '')));
    expect(quick).toEqual([1300, 1500, 2000, 5000]);
    if (v2) await click('Other amount'); else { const b = [...document.querySelectorAll('button')].find(x => /other|custom|keypad|enter/i.test(x.textContent) && !x.disabled); fireEvent.click(b); await flush(60, 1); }
    for (const d of ['2', '0', '0', '0']) await click(d, true, 20);
    expect(shown()).toContain('Rs 2,000.00');
    await click(v2 ? 'Done' : 'OK', false, 60); await click('Process', false, 150);
    expect(sent('posCreateOrder')).toHaveLength(1);
    expect(sent('posCreateOrder')[0]).toMatchObject({ card_amount: 0, terminal: 2, items: [{ specialInstructions: 'no chilli' }] });
  }, 30000);

  it('connection drops: the queued sale keeps its split, till, staff and note', async () => {
    setCase('drop'); await pay(setup(), v2); down = true;
    await click(v2 ? 'Exact' : 'Exact Cash'); await click('Process', false, 200);
    const db = await import('@/components/pos/POSOfflineDB.jsx');
    const [q] = await db.getAllPendingUnsynced();
    expect(q).toMatchObject({ card_amount: 0, terminal: 2, offline_staff_id: 's1', payment_method: 'cash', total: 1250, items: [{ specialInstructions: 'no chilli' }] });
    down = false; const { triggerSync } = await import('@/components/pos/POSOfflineSyncBanner.jsx');
    await triggerSync('r1', { manual: true });
    expect(sent('syncOfflineOrder')).toHaveLength(1);
    expect(sent('syncOfflineOrder')[0]).toMatchObject({ offline_id: sent('posCreateOrder')[0].offline_id, created_at: q.created_at, offline_staff_id: 's1' });
  }, 30000);

  it('phone orders: no UK postcode, and the address is saved without a stray comma', async () => {
    setCase('phone'); const restaurant = setup(); const { default: D } = await import('@/components/pos/PhoneOrderDialog.jsx');
    mount(<D open onClose={() => {}} orderType="phone_delivery" onOrderTypeChange={() => {}} isDark restaurantId="r1" onDetailsChange={() => {}} />, { restaurant, v2 }); await flush(50, 1);
    const box = (re) => [...document.querySelectorAll('input,textarea')].find(i => re.test(i.placeholder || ''));
    expect(shown()).not.toMatch(/postcode/i); expect(box(/SW1A|postcode/i)).toBeUndefined();
    fireEvent.change(box(/^071/), { target: { value: '0712345678' } }); await click('Find', false, 100);
    fireEvent.change(box(/Customer name/), { target: { value: 'Kala' } }); fireEvent.change(box(/House number/), { target: { value: '12 Station Road' } });
    await click('Save Customer', false, 100);
    expect(sent('restaurantData').find(c => c.entity === 'Customer').data.delivery_address).toBe('12 Station Road');
  }, 30000);
});

it('UK phone orders still ask for a postcode', async () => {
  const restaurant = setup({ country: 'GB' }); const { default: D } = await import('@/components/pos/PhoneOrderDialog.jsx');
  mount(<D open onClose={() => {}} orderType="phone_delivery" onOrderTypeChange={() => {}} isDark restaurantId="r1" onDetailsChange={() => {}} />, { restaurant }); await flush(50, 1);
  expect(shown()).toContain('Search by Postcode'); expect([...document.querySelectorAll('input')].some(i => /Postcode lookup/.test(i.placeholder))).toBe(true);
}, 30000);

const kitchenSetup = { printer_config: { centralized_printers: [
  { name: 'Till', connection_type: 'qz_tray', qz_printer_name: 'TILL', role: 'receipt', assigned_channels: ['pos_order'], enabled: true },
  { name: 'Kitchen', connection_type: 'qz_tray', qz_printer_name: 'KITCHEN', role: 'kitchen', station_id: 'kitchen', assigned_channels: ['pos_order'], enabled: true },
  { name: 'Bar', connection_type: 'qz_tray', qz_printer_name: 'BAR', role: 'kitchen', station_id: 'bar', assigned_channels: ['pos_order'], enabled: true },
] } };
const sendToTable = async (restaurant, cart) => {
  const { default: E } = await import('@/components/pos/POSOrderEntry.jsx');
  mount(<E restaurantId="r1" cart={cart} terminal={1} onAddItem={() => {}} onRemoveItem={() => {}} onUpdateQuantity={() => {}} onClearCart={() => {}} onReplaceItem={() => {}} cartTotal={10} orderType="dine_in" setOrderType={() => {}} posTheme="dark" restaurant={restaurant} discount={null} onApplyDiscount={() => {}} onRemoveDiscount={() => {}} pendingTable={fx.data.RestaurantTable[1]} />, { restaurant, staff: staff[0] });
  await flush(200, 3); const b = [...document.querySelectorAll('button')].find(x => /send|add to .*2/i.test(x.textContent) && !x.disabled); expect(b, 'send to table').toBeTruthy(); fireEvent.click(b); await flush(400, 2);
};
const meal = { id: 'c1', menu_item_id: 'm2', name: 'Smash Box Meal', price: 9.99, quantity: 1, customizations: {}, specialInstructions: 'no onions' };
const pepsi = { id: 'c2', menu_item_id: 'm3', name: 'Pepsi Can', price: 1.2, quantity: 2, customizations: {} };

it('sending to a table prints a kitchen ticket at each station, with only its own items', async () => {
  setCase('kitchen'); await sendToTable(setup(kitchenSetup), [meal, pepsi]);
  expect(printed.map(p => p[0]).sort()).toEqual(['BAR', 'KITCHEN']);
  const [bar, kitchen] = ['BAR', 'KITCHEN'].map(n => printed.find(p => p[0] === n)[1]);
  expect(kitchen).toContain('Smash Box Meal'); expect(kitchen).toContain('no onions'); expect(kitchen).not.toContain('Pepsi'); expect(kitchen).toContain('TABLE: 2'); expect(kitchen).toMatch(/P-\d{3}/); expect(kitchen).not.toContain('TOTAL');
  expect(bar).toContain('2x Pepsi Can'); expect(bar).not.toContain('Smash');
}, 30000);

it('no kitchen printer set up: sending to a table prints nothing, as before', async () => {
  setCase('no kitchen'); await sendToTable(setup({ printer_config: { centralized_printers: [kitchenSetup.printer_config.centralized_printers[0]] } }), [meal]);
  expect(sent('posCreateOrder')).toHaveLength(1); expect(printed).toEqual([]);
}, 30000);

it('a table order is queued under the id it was first sent with', async () => {
  setCase('table drop'); const restaurant = setup(); const real = fx.fn.posCreateOrder;
  fx.fn.posCreateOrder = () => { throw new TypeError('Failed to fetch'); };
  await sendToTable(restaurant, [meal]);
  const db = await import('@/components/pos/POSOfflineDB.jsx'); const [q] = await db.getAllPendingTableOrders();
  expect(q.offline_id).toBe(sent('posCreateOrder')[0].offline_id); expect(q.offline_staff_id).toBe('s1');
  fx.fn.posCreateOrder = real; fx.calls.length = 0;
  const { triggerSync } = await import('@/components/pos/POSOfflineSyncBanner.jsx'); await triggerSync('r1', { manual: true });
  expect(sent('posCreateOrder')[0]).toMatchObject({ offline_id: q.offline_id, offline_created_at: q.created_at, table_id: 't2' });
}, 30000);

describe('opening the till', () => {
  const open = async () => {
    window.history.replaceState({}, '', '/POSDashboard?restaurant_id=r1');
    const { default: Page } = await import('@/pages/POSDashboard.jsx');
    const r = mount(<MemoryRouter><Page /></MemoryRouter>, { restaurant: fx.data.Restaurant[0] }); await flush(250, 4); return r;
  };
  const cut = async () => {
    const { base44 } = await import('./mockbase44.js'); down = true;
    const me = base44.auth.me; base44.auth.me = async () => { throw new Error('Network Error'); };
    const real = base44.entities; base44.entities = new Proxy({}, { get: () => ({ filter: async () => { throw new Error('Network Error'); }, list: async () => { throw new Error('Network Error'); }, subscribe: () => () => {} }) });
    return () => { base44.auth.me = me; base44.entities = real; down = false; };
  };
  it('never opened here and no connection: says so, and does not go to the login page', async () => {
    setCase('first'); setup(); const back = await cut();
    await open(); expect(shown()).toContain('No connection'); expect(fx.calls.some(c => c[0] === 'redirectToLogin')).toBe(false);
    back(); await click('Try again', false, 250); expect(shown()).toContain('Smash Box Meal');
  }, 30000);
  it('opens from the device in an outage, with the menu, and sells', async () => {
    setCase('offline open'); setup(); const r = await open(); expect(shown()).toContain('Smash Box Meal'); r.unmount(); await flush(50, 1);
    const back = await cut(); fx.calls.length = 0;
    const o = await open(); expect(crashed(o.container)).toBe(false);
    expect(shown()).toContain('Prince Hotel'); expect(shown()).toContain('Pepsi Can'); expect(fx.calls.some(c => c[0] === 'redirectToLogin')).toBe(false);
    back();
  }, 40000);
  it('staff still need their PIN, checked on the till', async () => {
    setCase('offline pin'); setup(); fx.data.StaffMember = staff.map(s => ({ ...s, pin_hash: 'secret' }));
    const r = await open(); expect(shown()).toMatch(/Staff number/i); r.unmount();
    const db = await import('@/components/pos/POSOfflineDB.jsx');
    const kept = JSON.stringify(await db.readDeviceNote('till_start')); expect(kept).toContain('Alice'); expect(kept).not.toContain('secret');
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('s1:1111:r1'));
    await db.cacheStaffPin('s1', 'r1', [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join(''), staff[0]);
    const back = await cut(); await open();
    expect(shown()).not.toContain('Pepsi Can');
    const pin = async (p) => { for (const d of p) await click(d, true, 20); await flush(200, 2); };
    await pin('101'); await click('Next', true, 30); await pin('2222'); expect(shown()).toContain('Incorrect'); expect(shown()).not.toContain('Pepsi Can');
    await pin('1111'); expect(shown()).toContain('Pepsi Can');
    back();
  }, 40000);
  it('signing out, or a refusal from the server, removes the copy', async () => {
    setCase('sign out'); setup(); const r = await open(); const db = await import('@/components/pos/POSOfflineDB.jsx');
    expect(await db.readDeviceNote('till_start')).toBeTruthy();
    fireEvent.click(document.querySelector('[aria-label="Sign out"]')); await flush(80, 1);
    // It asks first: until that is answered the till, and its copy, stay.
    expect(await db.readDeviceNote('till_start')).toBeTruthy(); expect(fx.calls.some(c => c[0] === 'logout')).toBe(false);
    fireEvent.click([...document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')].find(b => b.textContent.trim() === 'Sign out')); await flush(80, 1);
    expect(await db.readDeviceNote('till_start')).toBeNull(); expect(fx.calls.some(c => c[0] === 'logout')).toBe(true); r.unmount();
    setup(); const again = await open(); expect(await db.readDeviceNote('till_start')).toBeTruthy(); again.unmount();
    const { base44 } = await import('./mockbase44.js'); const me = base44.auth.me; base44.auth.me = async () => { throw Object.assign(new Error('Unauthorized'), { status: 401 }); };
    await open(); base44.auth.me = me; expect(await db.readDeviceNote('till_start')).toBeNull();
  }, 40000);
});

describe('reports', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => ({ id: `x${i}`, restaurant_id: 'r1', items: [{ name: 'Tea', quantity: 1, price: 100 }], subtotal: 100, total: 100, status: 'collected', payment_status: 'payment_confirmed', payment_method: 'cash', cash_amount: 100, card_amount: 0, order_type: 'takeaway', order_source: 'pos', created_date: new Date(Date.now() - i * 1000).toISOString() }));
  const paged = async () => { const { base44 } = await import('./mockbase44.js'); const real = base44.entities;   // the platform's 4th argument: skip
    base44.entities = new Proxy({}, { get: (_, n) => ({ ...real[n], filter: async (q, s, limit = 50, skip = 0) => (await real[n].filter(q, s, 1e6)).slice(skip, skip + limit) }) }); return () => { base44.entities = real; }; };
  it('2,500 orders in a day are all counted, on every screen', async () => {
    setCase('many'); const restaurant = setup(); fx.data.Order = many(2500).map(o => ({ ...o, created_date: new Date(Math.max(new Date().setHours(0, 0, 1, 0), new Date(o.created_date).getTime())).toISOString() })); const undo = await paged();
    for (const file of ['POSEndOfDay', 'POSReports', 'POSOrderHistory']) {
      const mod = { POSEndOfDay: () => import('@/components/pos/POSEndOfDay.jsx'), POSReports: () => import('@/components/pos/POSReports.jsx'), POSOrderHistory: () => import('@/components/pos/POSOrderHistory.jsx') }[file];
      const { default: C } = await mod(); const r = mount(<C restaurantId="r1" restaurant={restaurant} posTheme="dark" />, { restaurant }); await flush(500, 3);
      expect(shown(), file).toContain('Rs 250,000.00'); r.unmount();
    }
    undo();
  }, 60000);
  it('an offline sale counts on the day it was made', async () => {
    setCase('late'); const restaurant = setup(); const y = new Date(); y.setDate(y.getDate() - 1); y.setHours(21, 0, 0, 0);
    fx.data.Order = [{ ...many(1)[0], offline_created: true, offline_created_at: y.toISOString(), total: 777 }]; const undo = await paged();
    const { default: C } = await import('@/components/pos/POSReports.jsx'); mount(<C restaurantId="r1" restaurant={restaurant} posTheme="dark" />, { restaurant }); await flush(200, 3);
    expect(shown()).not.toContain('777'); await click('Yesterday', true, 200); expect(shown()).toContain('Rs 777.00'); undo();
  }, 30000);
  it('a failed load says so instead of showing an empty day', async () => {
    setCase('failed load'); const restaurant = setup(); const { base44 } = await import('./mockbase44.js'); const real = base44.entities;
    base44.entities = new Proxy({}, { get: (_, n) => (n === 'Order' ? { filter: async () => { throw new Error('boom'); } } : real[n]) });
    const { default: C } = await import('@/components/pos/POSEndOfDay.jsx'); mount(<C restaurantId="r1" restaurant={restaurant} posTheme="dark" />, { restaurant }); await flush(150, 2);
    expect(shown()).toContain('not complete'); expect(shown()).not.toContain('No orders on this date'); base44.entities = real;
  }, 30000);
});

it('tips can be switched off for the restaurant', async () => {
  setCase('tips'); const restaurant = setup(); const { default: S } = await import('@/components/pos/POSTipSettings.jsx');
  mount(<S restaurantId="r1" restaurant={restaurant} />, { restaurant }); fireEvent.click(document.querySelector('[aria-label="Offer a tip on dine-in bills"]')); await flush(60, 1);
  expect(sent('updateRestaurantSettings')[0].updates).toEqual({ tips_enabled: false }); cleanup();
  await pay({ ...restaurant, tips_enabled: false }, true, { orderType: 'dine_in' }); expect(shown()).not.toContain('No tip'); cleanup();
  await pay(restaurant, true, { orderType: 'dine_in' }); expect(shown()).toContain('No tip');
}, 30000);
