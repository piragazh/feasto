import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, crashed, buttonByText, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });

// Taking payment for a table on both screens that can: Tables, and Sales in
// dine-in. The fake server settles orders like posSettleTable, so the tables
// reload without them while the payment screen is still open.
const order = (id, over = {}) => ({ id, restaurant_id: 'r1', order_number: null, items: [{ menu_item_id: 'd1', name: 'Masala Dosai', quantity: 4, price: 300 }], subtotal: 1200, total: 1200,
  created_date: new Date(Date.now() - 6e5).toISOString(), status: 'preparing', order_type: 'dine_in', order_source: 'pos', payment_status: 'pending_payment', payment_method: 'cash', table_id: 't1', table_number: '1', ...over });
const withPrinter = { printer_config: { centralized_printers: [{ name: 'Till', connection_type: 'qz_tray', qz_printer_name: 'X', role: 'receipt', assigned_channels: ['pos_order'], enabled: true }] } };
let down;
const setup = (orders, over = {}) => {
  down = false;
  fx.data = makeData(); fx.calls.length = 0; fx.user = { role: 'admin', email: 'o@x' };
  fx.data.Restaurant = [makeRestaurant({ country: 'LK', timezone: 'Asia/Colombo', ...over })]; fx.data.Order = orders;
  const rd = restaurantData(fx);
  fx.fn = {
    restaurantData: (a) => { if (down) throw new TypeError('Failed to fetch'); return rd(a); },
    posApplyDiscount: (a) => ({ allowed: true, discount_amount: Math.round(a.subtotal * a.discount_value) / 100 }),
    posSettleTable: (a) => {
      if (down) throw new TypeError('Failed to fetch');
      if (fx.refuse) { const e = new Error('Request failed with status code 409'); e.data = fx.refuse; e.status = 409; throw e; }
      fx.data.Order = fx.data.Order.map(o => (a.order_ids.includes(o.id) ? { ...o, status: 'delivered', payment_status: 'payment_confirmed' } : o));
      return { success: true };
    },
  };
  fx.refuse = null;
  return fx.data.Restaurant[0];
};
const settled = () => fx.calls.filter(c => c[1] === 'posSettleTable').map(c => c[2]);
const orderWrites = () => fx.calls.filter(c => c[1] === 'restaurantData' && c[2]?.entity === 'Order').map(c => c[2]);
const click = async (text, exact = false, ms = 80) => { const b = buttonByText(document.body, text, exact); expect(b, `button "${text}"`).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const openTables = async (restaurant, v2) => {
  const { default: T } = await import('@/components/pos/POSTablesView.jsx');
  const r = mount(<T restaurantId="r1" posTheme="dark" restaurant={restaurant} onStartOrder={() => {}} />, { restaurant, v2, staff: staff[3] }); await flush(150, 3);
  const tile = [...document.querySelectorAll('div')].filter(d => /^\s*1\s*\d orders?/.test(d.textContent)).pop();
  expect(tile, 'table tile').toBeTruthy(); fireEvent.click(tile); await flush(120, 2);
  await click('Take', false, 120);
  return r;
};
const discount10 = async () => {
  await click('Add Discount'); await click('10%', true);
  const sel = [...document.querySelectorAll('select')].pop(); fireEvent.change(sel, { target: { value: [...sel.options][1].value } });
  await flush(30, 1); await click('Apply Discount', true);
};
const payCard = async (v2) => { await click('Card', !v2 ? true : false); await click('Charge'); await click('Confirm', true, 200); };
const payCash = async (v2) => { await click(v2 ? 'Exact' : 'Exact Cash'); await click('Process', false, 200); };

beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; });
afterEach(async () => {
  cleanup(); localStorage.clear(); sessionStorage.clear();
  const db = await import('@/components/pos/POSOfflineDB.jsx');
  for (const p of await db.getPendingSettlements()) await db.discardPendingSettlement(p.offline_id);
});

for (const v2 of [false, true]) describe(`table payment, ${v2 ? 'new' : 'classic'} design`, () => {
  it('card with 10% off sends the whole payment, once', async () => {
    setCase('card'); const r = await openTables(setup([order('a'), order('b', { total: 330, items: [{ name: 'Tea', price: 330, quantity: 1 }] })]), v2);
    await discount10(); await payCard(v2);
    expect(settled()).toHaveLength(1);
    expect(settled()[0]).toMatchObject({ restaurant_id: 'r1', table_id: 't1', order_ids: ['a', 'b'], bill_total: 1530, discount: 153, card_amount: 1377, tip_amount: 0, terminal: 1 });
    expect(settled()[0].discount_reason_code).toBeTruthy();
    expect(orderWrites()).toHaveLength(0);
    expect(crashed(r.container)).toBe(false);
    expect(problems.filter(p => p.kind !== 'console.error')).toEqual([]);
  }, 30000);

  it('cash with a tip: tip sent beside the bill, not in it', async () => {
    setCase('tip'); await openTables(setup([order('a')]), v2);
    await click('10%'); await payCash(v2);
    expect(settled()[0]).toMatchObject({ bill_total: 1200, tip_amount: 120, tip_method: 'cash', card_amount: 0 });
  }, 30000);

  it('the change stays on screen after the table reloads without its paid orders', async () => {
    setCase('change'); await openTables(setup([order('a')], withPrinter), v2);
    const quick = [...document.querySelectorAll('button')].find(b => /^Rs ?\d+$/.test(b.textContent.trim())); const given = Number(quick.textContent.replace(/\D/g, ''));
    fireEvent.click(quick); await flush(60, 1); await click('Process', false, 200);
    await flush(3300, 1);   // the 3-second reload
    expect(fx.data.Order[0].status).toBe('delivered');
    expect(shown()).toContain(`Rs ${(given - 1200).toFixed(2)}`);
    expect(shown()).toContain('Rs 1,200.00');
    expect(shown()).not.toContain('No items to pay for');
    await click(v2 ? 'New sale' : 'New Order');
    expect(fx.calls.some(c => c[2]?.entity === 'RestaurantTable' && c[2].data.status === 'needs_cleaning')).toBe(true);
  }, 30000);

  it('an order already discounted with Edit is charged what it says', async () => {
    setCase('edited'); await openTables(setup([order('a', { discount: 200, total: 1000 })]), v2);
    expect(shown()).toContain('Already taken off this bill');
    await payCash(v2);
    expect(settled()[0]).toMatchObject({ bill_total: 1000, discount: 0 });
  }, 30000);

  it('a refusal is shown, and the bill can be paid again with the same id', async () => {
    setCase('refused'); await openTables(setup([order('a')]), v2);
    fx.refuse = { error: "This table's bill is now Rs 1500.00, not Rs 1200.00.", code: 'BILL_CHANGED' };
    await payCash(v2);
    expect(fx.calls.some(c => c[2]?.entity === 'RestaurantTable')).toBe(false);
    fx.refuse = null; const rm = [...document.querySelectorAll('button')].find(b => b.querySelector('svg.lucide-trash-2, svg.lucide-trash2')); fireEvent.click(rm); await flush(40, 1);
    await payCash(v2);
    expect(settled()).toHaveLength(2); expect(settled()[1].settlement_id).toBe(settled()[0].settlement_id);
  }, 30000);

  it('connection drops: kept on the till, table no longer owes, then synced once', async () => {
    setCase('offline'); await openTables(setup([order('a')]), v2);
    await discount10(); down = true; await payCard(v2);
    const db = await import('@/components/pos/POSOfflineDB.jsx');
    const q = await db.getPendingSettlements('r1');
    expect(q).toHaveLength(1); expect(q[0].settlement).toMatchObject({ order_ids: ['a'], discount: 120, card_amount: 1080 }); expect(q[0].total).toBe(1080);
    expect(shown()).not.toMatch(/1 order/);
    down = false; fx.calls.length = 0;
    const { triggerSync } = await import('@/components/pos/POSOfflineSyncBanner.jsx');
    await triggerSync('r1', { manual: true });
    expect(settled()).toHaveLength(1); expect(settled()[0].settlement_id).toBe(q[0].offline_id);
    expect(await db.getPendingSettlements('r1')).toHaveLength(0);
    await triggerSync('r1', { manual: true }); expect(settled()).toHaveLength(1);
  }, 30000);
});

it('a payment the server keeps refusing waits for a manager instead of retrying for ever', async () => {
  setup([order('a')]); const db = await import('@/components/pos/POSOfflineDB.jsx'); const { triggerSync } = await import('@/components/pos/POSOfflineSyncBanner.jsx');
  await db.savePendingSettlement({ settlement_id: 'offline_stuck_1', restaurant_id: 'r1', order_ids: ['a'] }, { total: 1200, tableNumber: '1' });
  fx.refuse = { error: 'This bill has already been paid.', code: 'ALREADY_PAID' };
  for (let i = 0; i < 8; i++) await triggerSync('r1', { manual: true });
  expect(settled()).toHaveLength(db.MAX_SYNC_ATTEMPTS);
  const [s] = await db.getStuckSettlements('r1'); expect(s.syncError).toBe('This bill has already been paid.');
}, 30000);

it('Sales screen, dine-in: the table is paid through the same route', async () => {
  setCase('sales'); const restaurant = setup([order('a')]);
  const { default: E } = await import('@/components/pos/POSOrderEntry.jsx');
  mount(<E restaurantId="r1" cart={[]} terminal={2} onAddItem={() => {}} onRemoveItem={() => {}} onUpdateQuantity={() => {}} onClearCart={() => {}} onReplaceItem={() => {}} cartTotal={0} orderType="dine_in" setOrderType={() => {}} posTheme="dark" restaurant={restaurant} discount={null} onApplyDiscount={() => {}} onRemoveDiscount={() => {}} />, { restaurant, staff: staff[3] }); await flush(200, 3);
  const nav = [...document.querySelectorAll('button')].find(b => /^(View )?Tables?\b|Tables/i.test(b.textContent.trim())); if (nav) { fireEvent.click(nav); await flush(150, 2); }
  const pay = [...document.querySelectorAll('button')].find(b => /pay|bill|charge/i.test(b.textContent) && !b.disabled) || [...document.querySelectorAll('button,div')].filter(d => /Rs 1,200\.00/.test(d.textContent)).pop();
  fireEvent.click(pay); await flush(150, 2);
  await payCard(false);
  expect(settled()[0]).toMatchObject({ order_ids: ['a'], bill_total: 1200, card_amount: 1200, terminal: 2 });
  expect(orderWrites()).toHaveLength(0);
}, 30000);

// Outline buttons are white by default: white text on one is a blank box (PK STORE, 26 Dec).
const blank = () => [...document.querySelectorAll('button')].filter(b => { const c = b.className.split(/\s+/); return c.includes('bg-background') && c.some(x => /^text-(white|gray-[1-3]00)$/.test(x)); }).map(b => b.textContent.trim());
for (const theme of ['dark', 'light']) it(`table bill, classic design, ${theme}: every button can be read`, async () => {
  setCase(`readable ${theme}`); const restaurant = setup([order('a')]);
  const { default: T } = await import('@/components/pos/POSTablesView.jsx');
  mount(<T restaurantId="r1" posTheme={theme} restaurant={restaurant} onStartOrder={() => {}} />, { restaurant, v2: false, staff: staff[3] }); await flush(150, 3);
  fireEvent.click([...document.querySelectorAll('div')].filter(d => /^\s*1\s*\d orders?/.test(d.textContent)).pop()); await flush(120, 2);
  for (const t of ['Back', 'Edit items', 'Move table', 'Void', 'Take']) expect(buttonByText(document.body, t), t).toBeTruthy();
  expect(blank()).toEqual([]);
  await click('Move table'); expect(blank()).toEqual([]); await click('Cancel');
  await click('Take', false, 120); expect(blank()).toEqual([]);
}, 30000);
