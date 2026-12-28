// Serving tables with no connection (Krishna Bhavan, 27 Dec 2026): orders went on
// to a table, but its bill could not be opened or paid until the internet was back.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData, verifyStaffPin } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, act, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => {
  const m = await import('./mockbase44.js');
  const functions = { invoke: async (name, args) => { m.fx.calls.push(['invoke', name, args]); if (m.fx.down) throw new TypeError('Failed to fetch'); const h = m.fx.fn[name]; return { data: h ? await h(args) : { success: true } }; } };
  const entities = new Proxy({}, { get: (_, n) => { const e = m.base44.entities[n]; return { ...e, filter: async (...a) => { if (m.fx.down) throw new Error('Network Error'); return e.filter(...a); } }; } });
  const auth = { ...m.base44.auth, me: async () => { if (m.fx.down) throw new Error('Network Error'); return m.fx.user; } };
  const base44 = { ...m.base44, functions, entities, auth }; return { base44, default: base44 };
});
const toasts = []; vi.mock('sonner', () => { const t = (kind) => (text, opts) => { toasts.push({ kind, text: String(text), opts }); }; const toast = Object.assign(t('plain'), Object.fromEntries(['success', 'error', 'warning', 'info', 'message'].map(k => [k, t(k)]))); return { toast, Toaster: () => null }; });

const manager = staff[3];
const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
const button = (re) => [...document.querySelectorAll('button')].filter(b => re.test(label(b)) && !b.disabled).pop();
const tap = async (re, ms = 80) => { const b = button(re); expect(b, `button ${re} in: ${shown().slice(0, 500)}`).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const invoked = (name) => fx.calls.filter(c => c[0] === 'invoke' && c[1] === name && !c[2]?.warmup).map(c => c[2]);
const names = () => fx.calls.filter(c => c[0] === 'invoke' && ['posCreateOrder', 'posSettleTable', 'posVoidOrder'].includes(c[1]) && !c[2]?.warmup).map(c => c[1]);
const tableWrites = () => invoked('restaurantData').filter(a => a.entity === 'RestaurantTable');
const online = (yes) => { fx.down = !yes; window.dispatchEvent(new Event(yes ? 'online' : 'offline')); };
const db = () => import('@/components/pos/POSOfflineDB.jsx');
const sync = async () => { const { triggerSync } = await import('@/components/pos/POSOfflineSyncBanner.jsx'); await act(async () => { await triggerSync('r1', { manual: true }); }); await flush(120, 2); };

const dosai = { menu_item_id: 'd1', name: 'Masala Dosai', quantity: 1, price: 300, customizations: {} };
const tea = { menu_item_id: 'd2', name: 'Plain Tea', quantity: 2, price: 50, customizations: {} };
const menu = [
  { id: 'd1', restaurant_id: 'r1', name: 'Masala Dosai', price: 300, category: 'Dosai', is_available: true, customization_options: [] },
  { id: 'd2', restaurant_id: 'r1', name: 'Plain Tea', price: 50, category: 'Tea', is_available: true, customization_options: [] },
  { id: 'd3', restaurant_id: 'r1', name: 'Soda', price: 150, category: 'Drinks', is_available: true, customization_options: [{ name: 'Size', type: 'single', required: true, options: [{ label: '400ml', price: 0 }, { label: '1500ml', price: 230 }], meal_customizations: [] }] },
];
const sentOrder = (over = {}) => ({ id: 'srvA', restaurant_id: 'r1', order_number: 'P-007', items: [{ ...dosai }], subtotal: 300, total: 300, discount: 0, created_date: new Date(Date.now() - 6e5).toISOString(), status: 'preparing', order_type: 'dine_in', order_source: 'pos', payment_status: 'pending_payment', payment_method: 'cash', table_id: 't1', table_number: 'Table 1', ...over });
let n;
const setup = ({ orders = [], tables } = {}) => {
  n = 0; fx.down = false; fx.calls.length = 0; toasts.length = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' };
  fx.data = makeData(); fx.data.Restaurant = [makeRestaurant({ country: 'LK', timezone: 'Asia/Colombo' })]; fx.data.MenuItem = menu; fx.data.Order = orders;
  fx.data.RestaurantTable = tables || ['1', '2'].map(x => ({ id: `t${x}`, restaurant_id: 'r1', table_number: `Table ${x}`, capacity: 4, status: orders.some(o => o.table_id === `t${x}`) ? 'occupied' : 'available', current_order_id: orders.find(o => o.table_id === `t${x}`)?.id || null, is_active: true }));
  const rd = restaurantData(fx);
  fx.fn = {
    restaurantData: (a) => { if (a.action === 'write' && a.entity === 'RestaurantTable') fx.data.RestaurantTable = fx.data.RestaurantTable.map(t => (t.id === a.id ? { ...t, ...a.data } : t)); return rd(a); },
    posCreateOrder: (a) => { const total = a.items.reduce((s, i) => s + i.price * i.quantity, 0); const o = sentOrder({ ...a, id: `srv${++n}`, order_number: `P-01${n}`, subtotal: total, total }); fx.data.Order = [...fx.data.Order, o]; return { order: o }; },
    posSettleTable: (a) => { fx.data.Order = fx.data.Order.map(o => (a.order_ids.includes(o.id) || a.order_ids.includes(o.offline_id) ? { ...o, status: 'delivered', payment_status: 'payment_confirmed' } : o)); return { success: true }; },
    posVoidOrder: (a) => { fx.data.Order = fx.data.Order.map(o => (o.id === a.order_id ? { ...o, status: 'cancelled' } : o)); return { success: true }; },
    posVerifyStaffPin: verifyStaffPin, syncOfflineOrder: (a) => ({ order: { id: 'c1', ...a } }),
  };
  return fx.data.Restaurant[0];
};
const keep = async (items, table = 't1', no = 'Table 1') => { const { refreshTillTables } = await import('@/lib/tillTables'); const o = await (await db()).savePendingTableOrder({ restaurant_id: 'r1', restaurant_name: 'Smoke Chicken', items, delivery_fee: 0, discount: 0, status: 'preparing', order_type: 'dine_in', payment_method: null, table_id: table, table_number: no, offline_staff_id: 's4' }, table, no); await refreshTillTables(); return o; };
const onStart = vi.fn();
const openTables = async (restaurant, v2) => {
  await (await db()).cacheMenuItems('r1', menu);                                                          // as the Sales screen does
  const { default: T } = await import('@/components/pos/POSTablesView.jsx'); const { useTillSync } = await import('@/components/pos/POSOfflineSyncBanner.jsx');
  const Till = () => { useTillSync('r1'); return <T restaurantId="r1" posTheme="light" restaurant={restaurant} onStartOrder={onStart} />; };   // as the POS page does
  mount(<Till />, { restaurant, v2, staff: manager }); await flush(150, 3);
};
const tile = (name) => [...document.querySelectorAll('div')].filter(d => new RegExp(`^\\s*${name}\\s*(\\d+ orders?|available|occupied|needs cleaning)`, 'i').test(d.textContent) && d.className.includes('select-none')).pop();
const openBill = async (name = 'Table 1') => { const t = tile(name); expect(t, `tile ${name} in: ${shown().slice(0, 400)}`).toBeTruthy(); fireEvent.click(t); await flush(120, 2); };
const payCash = async (v2) => { await tap(/^Take payment$/i, 120); await tap(v2 ? /^Exact/ : /^Exact Cash/); await tap(/^Process/, 200); if (button(/^(New sale|Done|Next sale|Finish|Back to tables)/i)) await tap(/^(New sale|Done|Next sale|Finish|Back to tables)/i, 120); };

beforeAll(() => { installConsole(); Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => !fx.down }); });
beforeEach(() => { problems.length = 0; onStart.mockClear(); globalThis.fetch = async () => { if (fx.down) throw new TypeError('Failed to fetch'); return new Response(''); }; });
afterEach(async () => {
  cleanup(); online(true); localStorage.clear(); sessionStorage.clear(); const d = await db();
  for (const p of await d.getPendingSettlements()) await d.discardPendingSettlement(p.offline_id);
  for (const o of await d.getAllPendingTableOrders()) await d.discardPendingTableOrder(o.offline_id);
  for (const k of ['table_changes:r1', 'open_orders:r1', 'till_start']) await d.deleteDeviceNote(k);
});

for (const v2 of [true, false]) describe(`a table with no connection, ${v2 ? 'new' : 'classic'} design`, () => {
  it('opens its bill, takes the payment, and syncs the order before the payment', async () => {
    setCase('pay'); const r = setup(); await openTables(r, v2); online(false);
    await act(async () => { await keep([dosai]); await keep([tea]); }); await flush(150, 3);
    expect(tile('Table 1').textContent).toMatch(/2 orders/); expect(tile('Table 1').textContent).toContain('Rs 400.00');
    await openBill(); expect(shown()).toContain('Masala Dosai'); expect(shown()).toContain('Plain Tea'); expect(shown()).toContain('Rs 400.00');
    await payCash(v2);
    const d = await db(); const [bill] = await d.getPendingSettlements('r1');
    expect(bill.settlement).toMatchObject({ table_id: 't1', bill_total: 400, card_amount: 0, offline_staff_id: 's4' }); expect(bill.settlement.order_ids).toHaveLength(2);
    // Back on the floor: nothing owed, and ready to be cleaned.
    expect(tile('Table 1').textContent).toMatch(/needs cleaning/i); expect(tile('Table 1').textContent).not.toMatch(/order/);
    online(true); fx.calls.length = 0; await sync();
    expect(names()).toEqual(['posCreateOrder', 'posCreateOrder', 'posSettleTable']);
    expect(invoked('posCreateOrder').map(o => o.table_number)).toEqual(['Table 1', 'Table 1']);      // the kitchen needs it
    expect(invoked('posCreateOrder').every(o => !('created_at' in o) && !('void' in o) && !('synced' in o))).toBe(true);
    expect(fx.data.RestaurantTable[0]).toMatchObject({ status: 'needs_cleaning', current_order_id: null });
    expect(await d.getAllPendingTableOrders()).toHaveLength(0); expect(await d.getPendingSettlements('r1')).toHaveLength(0);
    fx.calls.length = 0; await sync(); expect(names()).toEqual([]);
    expect(tile('Table 1').textContent).toMatch(/needs cleaning/i);
    expect(problems).toEqual([]);
  }, 40000);

  it('an order can be changed, and one can be voided, before it has been sent', async () => {
    setCase('edit'); const r = setup(); await openTables(r, v2); online(false);
    await act(async () => { await keep([dosai]); }); await flush(150, 3); await openBill();
    await tap(/^Edit items$/, 120); expect(shown()).toContain('Plain Tea');       // the menu, from the copy on the till
    await tap(/^Plain Tea/); await tap(/^Save changes$/i); await tap(/^Save changes$/i, 150);
    expect(toasts.filter(t => t.kind === 'error')).toEqual([]);
    expect(shown()).toContain('Rs 350.00');
    await act(async () => { await keep([tea], 't2', 'Table 2'); }); await tap(/^(All tables|Back)$/); await openBill('Table 2');
    await tap(/^Void$/, 120);
    if (v2) { fireEvent.click([...document.querySelectorAll('[role=radio]')][0]); } else { fireEvent.change([...document.querySelectorAll('select')].pop(), { target: { value: 'operator_error' } }); }
    await flush(40, 1); await tap(/^Void Order$/i, 200);
    expect(tile('Table 2').textContent).toMatch(/available/i);
    online(true); fx.calls.length = 0; await sync();
    expect(invoked('posCreateOrder')[0].items).toMatchObject([{ menu_item_id: 'd1', quantity: 1 }, { menu_item_id: 'd2', quantity: 1, price: 50 }]);
    expect(invoked('posVoidOrder')).toHaveLength(1);
    expect(invoked('posVoidOrder')[0]).toMatchObject({ order_id: 'srv2', reason_code: v2 ? 'customer_changed_mind' : 'operator_error', offline_staff_id: 's4' });
    expect(invoked('posVoidOrder')[0].voided_at).toBeTruthy();
    expect(fx.data.RestaurantTable[1].status).toBe('available');
  }, 40000);

  it('an order moves to another table before it has been sent', async () => {
    setCase('move'); const r = setup(); await openTables(r, v2); online(false);
    await act(async () => { await keep([dosai]); }); await flush(150, 3); await openBill();
    await tap(/^Move table$/); await tap(/^Table 2/, 200);
    expect(tile('Table 2').textContent).toMatch(/1 order/); expect(tile('Table 1').textContent).toMatch(/available/i);
    online(true); fx.calls.length = 0; await sync();
    expect(invoked('posCreateOrder')[0]).toMatchObject({ table_id: 't2', table_number: 'Table 2' });
    expect(fx.data.RestaurantTable.map(t => t.status)).toEqual(['available', 'occupied']);
  }, 40000);

  it('an order sent before the outage: more can be added and it can be paid; what needs the internet says so', async () => {
    setCase('sent'); const r = setup({ orders: [sentOrder()] }); await openTables(r, v2); online(false); await flush(150, 2);
    await openBill(); fx.calls.length = 0;
    for (const re of [/^Edit items$/, /^Move table$/, /^Void$/]) { toasts.length = 0; await tap(re); expect(toasts.at(-1)?.text, String(re)).toMatch(/no internet/i); }
    expect(document.querySelector('[role=dialog],[role=alertdialog]')).toBeNull();
    await tap(/^Add items$/); expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }));
    await act(async () => { await keep([tea]); }); await flush(150, 3);
    expect(shown()).toContain('Rs 400.00'); await payCash(v2);
    const [bill] = await (await db()).getPendingSettlements('r1'); expect(bill.settlement.bill_total).toBe(400); expect(bill.settlement.order_ids).toContain('srvA');
  }, 40000);

  it('seating, cleaning and freeing a table work, and reach the server later', async () => {
    setCase('seat'); const r = setup({ tables: [{ id: 't1', restaurant_id: 'r1', table_number: 'Table 1', capacity: 4, status: 'needs_cleaning', is_active: true }] });
    await openTables(r, v2); online(false); await openBill(); await tap(/^Seat & order$/, 150);
    expect(onStart).toHaveBeenCalled(); expect(toasts.filter(t => t.kind === 'error')).toEqual([]);
    expect(tile('Table 1').textContent).toMatch(/occupied/i);
    await openBill(); await tap(/^Guests left/, 150); expect(tile('Table 1').textContent).toMatch(/available/i);
    online(true); await sync(); expect(fx.data.RestaurantTable[0]).toMatchObject({ status: 'available', seated_at: null });
    expect(await (await db()).getTableChanges('r1')).toEqual({});
  }, 40000);
});

it('a payment waits for its order: it is not sent, or counted as failed, before the order has gone', async () => {
  setCase('waits'); setup(); const d = await db(); const o = await keep([dosai]);
  await d.savePendingSettlement({ settlement_id: 'offline_settle1', restaurant_id: 'r1', table_id: 't1', order_ids: [o.offline_id], bill_total: 300, card_amount: 0 }, { total: 300, tableNumber: 'Table 1' });
  const create = fx.fn.posCreateOrder; fx.fn.posCreateOrder = () => { throw new Error('boom'); };
  await sync(); expect(invoked('posSettleTable')).toHaveLength(0); expect((await d.getPendingSettlements('r1'))[0].syncAttempts).toBe(0);
  fx.fn.posCreateOrder = create; await sync(); expect(names().slice(-2)).toEqual(['posCreateOrder', 'posSettleTable']);
}, 30000);

it('a till that is already back online never sends a payment ahead of an order it still holds', async () => {
  setCase('back online'); setup(); const o = await keep([dosai]); const { settleTableBill } = await import('@/lib/settleTable');
  const res = await settleTableBill({ restaurantId: 'r1', table: { id: 't1', table_number: 'Table 1' }, terminal: 1, staffId: 's4', payment: { settlement_id: 'offline_settle2', order_ids: [o.offline_id], bill_total: 300, card_amount: 0, total: 300 } });
  expect(res.offline).toBe(true); expect(invoked('posSettleTable')).toHaveLength(0);
}, 30000);

it('a void is finished on the next sync if the connection drops half-way, and the order is not made twice', async () => {
  setCase('half void'); setup(); const d = await db(); const o = await keep([dosai]);
  await d.changePendingTableOrder(o.offline_id, { void: { reason_code: 'operator_error', at: new Date().toISOString(), staff_id: 's4' } });
  const ok = fx.fn.posVoidOrder; fx.fn.posVoidOrder = () => { throw new TypeError('Failed to fetch'); }; await sync();
  expect(await d.getAllPendingTableOrders()).toHaveLength(1);
  fx.fn.posVoidOrder = ok; await sync(); expect(await d.getAllPendingTableOrders()).toHaveLength(0);
  expect(new Set(invoked('posCreateOrder').map(a => a.offline_id)).size).toBe(1);
}, 30000);

it('a connection that keeps dropping never parks an order for a manager: only a refusal counts', async () => {
  setCase('flaky'); setup(); const d = await db(); await keep([dosai]); await d.savePendingOrder({ restaurant_id: 'r1', offline_id: 'offline_counter1', items: [tea], total: 100 });
  const { useOfflineSyncState } = await import('@/components/pos/POSOfflineSyncBanner.jsx'); expect(useOfflineSyncState).toBeTruthy();
  fx.down = true; for (let i = 0; i < 7; i++) await sync();
  expect(toasts.filter(t => t.kind === 'error')).toEqual([]);
  expect((await d.getAllPendingTableOrders())[0].syncAttempts).toBe(0); expect((await d.getAllPendingUnsynced())[0].syncAttempts).toBe(0);
  fx.down = false; await sync(); expect(await d.getAllPendingTableOrders()).toHaveLength(0); expect(await d.getAllPendingUnsynced()).toHaveLength(0);
}, 30000);

for (const v2 of [true, false]) describe(`the Edit window, ${v2 ? 'new' : 'classic'} design`, () => {
  const openEdit = async (order) => {
    const r = setup({ orders: [order] }); const { default: E } = await import('@/components/pos/OrderEditDialog.jsx');
    const done = vi.fn(); mount(<E order={order} open onClose={done} onUpdate={done} restaurantId="r1" />, { restaurant: r, v2, staff: manager }); await flush(120, 2); return done;
  };
  it('adding an item sends no discount (the server refused every edit without a reason: error 400)', async () => {
    setCase('400'); await openEdit(sentOrder()); await tap(/^Plain Tea/); await tap(/^Save changes$/i); await tap(/^Save changes$/i, 150);
    expect(invoked('posUpdateOrder')).toHaveLength(1); expect(Object.keys(invoked('posUpdateOrder')[0].updates)).toEqual(['items']);
    expect(invoked('posUpdateOrder')[0].updates.items).toHaveLength(2);
  }, 30000);
  it('an item with a size asks for it', async () => {
    setCase('size'); await openEdit(sentOrder()); await tap(/^Soda/); expect(shown()).toContain('1500ml');
    const opt = [...document.querySelectorAll('button,label,[role=radio]')].filter(x => /^1500ml/.test(x.textContent.trim())).pop(); fireEvent.click(opt); await flush(60, 1);
    await tap(/^(Add|Confirm|Done)/, 100); await tap(/^Save changes$/i); await tap(/^Save changes$/i, 150);
    expect(invoked('posUpdateOrder')[0].updates.items[1]).toMatchObject({ menu_item_id: 'd3', price: 380, quantity: 1, customizations: { Size: '1500ml' } });
  }, 30000);
  it('a refusal shows the reason, not a status code', async () => {
    setCase('reason'); const e = Object.assign(new Error('Request failed with status code 409'), { status: 409, data: { error: 'This order is already paid by card.' } });
    await openEdit(sentOrder()); fx.fn.posUpdateOrder = () => { throw e; }; await tap(/^Plain Tea/); await tap(/^Save changes$/i); await tap(/^Save changes$/i, 150);
    expect(toasts.at(-1)).toMatchObject({ kind: 'error', text: 'This order is already paid by card.' });
  }, 30000);
});

describe('the whole till', () => {
  const openTill = async (v2 = true) => {
    localStorage.setItem('mealdrop.pos.newDesign', v2 ? '1' : '0'); window.history.replaceState({}, '', '/POSDashboard?restaurant_id=r1');
    const { default: Page } = await import('@/pages/POSDashboard.jsx'); mount(<MemoryRouter><Page /></MemoryRouter>, { restaurant: fx.data.Restaurant[0] }); await flush(250, 4);
  };
  const signIn = async (pin = '1111') => { for (const d of '104') await tap(new RegExp(`^${d}$`), 5); await tap(/^Next$/, 5); for (const d of pin) await tap(new RegExp(`^${d}$`), 5); await flush(250, 3); };

  it('paying a table from the Sales screen frees it', async () => {
    setCase('sales pay'); const restaurant = setup({ orders: [sentOrder()] }); const { default: E } = await import('@/components/pos/POSOrderEntry.jsx');
    mount(<E restaurantId="r1" cart={[]} terminal={1} newDesign onAddItem={() => {}} onRemoveItem={() => {}} onUpdateQuantity={() => {}} onClearCart={() => {}} onReplaceItem={() => {}} cartTotal={0} orderType="dine_in" setOrderType={() => {}} posTheme="light" restaurant={restaurant} discount={null} onApplyDiscount={() => {}} onRemoveDiscount={() => {}} />, { restaurant, v2: true, staff: manager }); await flush(200, 3);
    await tap(/^(View )?Tables?$/i, 150); await tap(/^Table 1.*Rs 300/, 150); await tap(/^Exact/); await tap(/^Process/, 250); if (button(/^(New sale|Done|Next sale|Finish)/i)) await tap(/^(New sale|Done|Next sale|Finish)/i, 150);
    expect(invoked('posSettleTable')).toHaveLength(1); expect(fx.data.RestaurantTable[0]).toMatchObject({ status: 'needs_cleaning', current_order_id: null });
  }, 40000);

  it('signed in with no connection: the PIN is checked again by itself when it returns, so the name is kept', async () => {
    setCase('re-pin'); setup(); fx.data.StaffMember = staff.map(s => ({ ...s })); const d = await db();
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('s4:1111:r1'));
    await d.cacheStaffPin('s4', 'r1', [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join(''), manager);
    await openTill(); online(false); await flush(50, 1); await signIn(); expect(shown()).toContain('Masala Dosai');
    expect(localStorage.getItem('pos_staff_session:r1')).toBeNull();
    const stored = JSON.stringify({ ...localStorage, ...sessionStorage }); expect(stored).not.toContain('1111');
    fx.calls.length = 0; online(true); await flush(300, 4);
    expect(invoked('posVerifyStaffPin')).toEqual([expect.objectContaining({ staff_id: 's4', pin: '1111' })]);
    expect(JSON.parse(localStorage.getItem('pos_staff_session:r1'))).toMatchObject({ staff_id: 's4' });
    expect(invoked('posTimeClock').filter(a => a.action === 'clock_in')).toHaveLength(1);
    online(false); await flush(50, 1); fx.calls.length = 0; online(true); await flush(300, 3); expect(invoked('posVerifyStaffPin')).toEqual([]);
  }, 40000);

  for (const v2 of [true, false]) it(`${v2 ? 'new' : 'classic'} design: an order taken, opened, added to and paid with no internet, then synced`, async () => {
    setCase('walk'); setup(); await openTill(v2); online(false); await flush(80, 2);
    const addToTable1 = async (item) => {
      await tap(item); await tap(/^Select table/i, 120); await tap(/^Table 1/, 120);
      await tap(/^Send to Table( 1)?$/i, 300);
    };
    const floor = async () => { fireEvent.click([...document.querySelectorAll('button')].find(b => /^Tables$/.test(label(b)))); await flush(200, 2); };   // the menu's, not the Sales bar's
    await tap(/^Dine[ -]?In$/i); await addToTable1(/^Masala Dosai/);
    await floor(); expect(tile('Table 1').textContent).toMatch(/1 order/); await openBill(); expect(shown()).toContain('Waiting to sync');
    await tap(/^Add items$/, 200); await tap(/^Plain Tea/); await tap(/^Send to Table( 1)?$/i, 300);      // the table is already chosen
    await floor(); await openBill(); expect(shown()).toContain('Rs 350.00'); await payCash(v2);
    expect(tile('Table 1').textContent).toMatch(/needs cleaning/i); expect(names()).toEqual([]);
    online(true); await flush(900, 4);
    expect(names()).toEqual(['posCreateOrder', 'posCreateOrder', 'posSettleTable']); expect(invoked('posSettleTable')[0]).toMatchObject({ bill_total: 350, card_amount: 0, table_id: 't1' });
    expect(fx.data.RestaurantTable[0]).toMatchObject({ status: 'needs_cleaning', current_order_id: null }); expect(tile('Table 1').textContent).toMatch(/needs cleaning/i);
    expect(shown()).not.toMatch(/to sync/i); expect(problems.filter(p => p.kind !== 'console.error')).toEqual([]);
  }, 60000);

  for (const v2 of [true, false]) it(`${v2 ? 'new' : 'classic'} design: an ordinary order to a table, with the internet`, async () => {
    setCase('connected'); setup(); await openTill(v2); fx.calls.length = 0; await tap(/^Dine[ -]?In$/i); await tap(/^Masala Dosai/); await tap(/^Select table/i, 120); await tap(/^Table 1/, 120); await tap(/^Send to Table( 1)?$/i, 500);
    expect(toasts.map(t => t.text).join(' ; ')).toMatch(/Order added to Table 1/); expect(toasts.map(t => t.text).join(' ; ')).not.toMatch(/fail|not defined/i);
    expect(invoked('posCreateOrder')).toHaveLength(1); expect(fx.data.RestaurantTable[0]).toMatchObject({ status: 'occupied', current_order_id: expect.any(String) });
  }, 40000);

  for (const v2 of [true, false]) it(`${v2 ? 'new' : 'classic'} design: a counter sale and a table order never share a number, with the internet or without`, async () => {
    setCase('numbers'); setup(); let n = 0; const real = fx.fn.posCreateOrder; fx.fn.posCreateOrder = (a) => real({ order_number: a.warmup ? undefined : `P-${String(++n).padStart(3, '0')}`, ...a }); await openTill(v2); fx.calls.length = 0;
    const toTable = async () => { await tap(/^Dine[ -]?In$/i); await tap(/^Plain Tea/); await tap(/^(Select|Change) table/i, 120); await tap(/^Table 1/, 120); await tap(/^Send to Table( 1)?$/i, 400); };
    const counter = async () => { await tap(/^Takeaway$/i); await tap(/^Plain Tea/); await tap(/^Charge/, 150); await payNow(v2); };
    const payNow = async (v2) => { await tap(v2 ? /^Exact/ : /^Exact Cash/); await tap(/^Process/, 300); if (button(/^(New sale|New Order|Done)/i)) await tap(/^(New sale|New Order|Done)/i, 200); };
    await counter(); await toTable(); await counter(); await toTable(); online(false); await flush(60, 1); await toTable(); online(true); await flush(900, 4);
    const nums = fx.calls.filter(c => c[0] === 'invoke' && c[1] === 'posCreateOrder' && !c[2].warmup).map(c => c[2].order_number); expect(nums).toHaveLength(5); expect(nums.every(Boolean), nums.join()).toBe(true); expect(new Set(nums).size, nums.join()).toBe(5);
  }, 60000);

  it('two devices on the same till number: a table order here goes above one the other device sent', async () => {
    setCase('two devices'); setup(); await openTill(true); await tap(/^Dine[ -]?In$/i); await flush(200, 2);
    fx.data.Order = [...fx.data.Order, sentOrder({ id: 'o9', restaurant_id: 'r1', table_id: 't2', table_number: 'Table 2', items: [], total: 100, order_number: 'P-009', created_date: new Date().toISOString() })]; await flush(3300, 1);
    fx.calls.length = 0; await tap(/^Plain Tea/); await tap(/^(Select|Change) table/i, 120); await tap(/^Table 1/, 120); await tap(/^Send to Table( 1)?$/i, 400);
    expect(invoked('posCreateOrder').filter(a => !a.warmup).map(a => a.order_number)).toEqual(['P-010']);
  }, 40000);

  it('the internet comes back while the Tables screen is open: the till notices and sends everything', async () => {
    setCase('tables tab'); setup(); await openTill(); await tap(/^Tables$/, 200); online(false); await flush(80, 2);
    await act(async () => { await keep([dosai]); }); await flush(150, 3); expect(shown()).toContain('OFFLINE'); expect(tile('Table 1').textContent).toMatch(/1 order/);
    online(true); await flush(700, 4);
    expect(shown()).not.toContain('OFFLINE'); expect(invoked('posCreateOrder')).toHaveLength(1);
    expect(tile('Table 1').textContent).toMatch(/1 order/); expect(await (await db()).getAllPendingTableOrders()).toHaveLength(0);
  }, 40000);

  it('a first try that fails is tried again by itself', async () => {
    setCase('retry'); setup(); await openTill(); await tap(/^Tables$/, 200); online(false); await flush(60, 1); await act(async () => { await keep([dosai]); });
    const real = fx.fn.posCreateOrder; let tries = 0; fx.fn.posCreateOrder = (a) => { if (++tries === 1) throw new TypeError('Failed to fetch'); return real(a); };
    online(true); await flush(6000, 3); expect(tries).toBe(2); expect(await (await db()).getAllPendingTableOrders()).toHaveLength(0);
  }, 60000);

  it('the Payment screen with an empty dine-in order points to the tables', async () => {
    setCase('payment tab'); setup(); await openTill(); await tap(/^Dine In$/); const more = [...document.querySelectorAll('button')].find(b => /^More/.test(label(b)));
    more.focus(); fireEvent.keyDown(more, { key: 'Enter' }); await flush(120, 1);
    const item = [...document.querySelectorAll('[role=menuitem]')].find(i => /^Payment/.test(i.textContent.trim())); fireEvent.click(item); await flush(150, 2);
    expect(shown()).toContain('No items to pay for'); await tap(/^Open tables$/i, 150); expect(shown()).toMatch(/\d free · \d seated/);
  }, 40000);
});

// ── Tables pushed together, and what was chosen (28 Dec 2026) ────────────────
for (const v2 of [true, false]) describe(`joined tables, ${v2 ? 'new' : 'classic'} design`, () => {
  const joined = () => ['1', '2', '3'].map(x => ({ id: `t${x}`, restaurant_id: 'r1', table_number: `Table ${x}`, capacity: 4, status: x === '1' ? 'occupied' : 'available', merged_with: { 1: ['t2'], 2: ['t1'], 3: [] }[x], current_order_id: null, is_active: true }));
  const anyTile = (name) => [...document.querySelectorAll('div')].filter(d => d.className.includes?.('select-none') && d.textContent.includes(name)).sort((a, b) => a.textContent.length - b.textContent.length)[0];
  for (const net of [true, false]) it(`${net ? 'online' : 'offline'}: either table shows one bill for both, it is paid once, and both are freed and separate again`, async () => {
    setCase('joined'); const restaurant = setup({ orders: [sentOrder(), sentOrder({ id: 'srvB', order_number: 'P-008', table_id: 't2', table_number: 'Table 2', items: [{ ...tea }], subtotal: 100, total: 100 })], tables: joined() }); await openTables(restaurant, v2);
    if (!net) { online(false); await flush(60, 1); }
    for (const t of ['Table 1', 'Table 2']) { const own = document.querySelector(`[data-table="${t === 'Table 1' ? 't1' : 't2'}"]`); expect(own.textContent).toContain('Rs 400.00'); expect(own.textContent).toMatch(/\+ Table [12]/); }
    fireEvent.click(document.querySelector('[data-table="t2"]')); await flush(120, 2);
    expect(shown()).toContain('Table 2 + Table 1'); expect(shown()).toContain('#P-007'); expect(shown()).toContain('#P-008'); expect(shown()).toContain('Rs 400.00');
    await payCash(v2);
    if (!net) { online(true); await sync(); await flush(200, 2); }
    expect(invoked('posSettleTable')).toHaveLength(1); const paid = invoked('posSettleTable')[0]; expect(paid.bill_total).toBe(400); expect([...paid.order_ids].sort()).toEqual(['srvA', 'srvB']); expect(paid.table_id).toBeUndefined(); expect([...paid.table_ids].sort()).toEqual(['t1', 't2']);
    for (const t of fx.data.RestaurantTable.slice(0, 2)) expect(t).toMatchObject({ status: 'needs_cleaning', current_order_id: null, merged_with: [] });
    expect(fx.data.RestaurantTable[2].status).toBe('available');
  }, 40000);
  it('a table on its own is paid as before', async () => {
    setCase('own'); const restaurant = setup({ orders: [sentOrder()] }); await openTables(restaurant, v2); await openBill(); await payCash(v2);
    expect(invoked('posSettleTable')[0]).toMatchObject({ table_id: 't1', bill_total: 300 }); expect(invoked('posSettleTable')[0].table_ids).toBeUndefined();
  }, 30000);
  it('the bill says which size and toppings', async () => {
    setCase('options'); const restaurant = setup({ orders: [sentOrder({ items: [{ ...dosai, customizations: { Size: 'Large', Toppings: ['Cheese', 'Onion'] }, specialInstructions: 'no chilli' }] })] }); await openTables(restaurant, v2); await openBill();
    expect(shown()).toMatch(/Masala Dosai.*Large, Cheese, Onion/); expect(shown()).toContain('no chilli');
  }, 30000);
});
