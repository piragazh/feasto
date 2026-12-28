// A service charge at the tables the owner chose, from the tile to End of day.
// Asked for by Krishna Bhavan, 28 Dec 2026. The server's side is in check-table-settlement.mjs.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });
const jobs = []; vi.mock('@/lib/printUtils', async (real) => ({ ...(await real()), resolvePosUtilityPrinter: () => ({ printer_width: '80mm', command_set: 'esc_pos' }), printRawBytesToPosPrinter: async (r, bytes) => { jobs.push(String.fromCharCode(...bytes)); } }));

const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
const button = (re) => [...document.querySelectorAll('button')].filter(b => re.test(label(b)) && !b.disabled).pop();
const tap = async (re, ms = 80) => { const b = button(re); expect(b, `button ${re} in: ${shown().slice(0, 900)}`).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const invoked = (name) => fx.calls.filter(c => c[0] === 'invoke' && c[1] === name).map(c => c[2]);
const order = (id, over = {}) => ({ id, restaurant_id: 'r1', items: [{ menu_item_id: 'd1', name: 'Masala Dosai', quantity: 4, price: 300 }], subtotal: 1200, total: 1200, created_date: new Date(Date.now() - 6e5).toISOString(),
  status: 'preparing', order_type: 'dine_in', order_source: 'pos', payment_status: 'pending_payment', payment_method: 'cash', table_id: 't1', table_number: 'Room 1', ...over });
const tbl = (n, over = {}) => ({ id: `t${n}`, restaurant_id: 'r1', table_number: `Room ${n}`, capacity: 4, status: 'available', is_active: true, ...over });
const premium = { service_charge: true };

const setup = ({ orders = [order('a')], tables = [tbl(1, { ...premium, status: 'occupied' }), tbl(2)], shop = {} } = {}) => {
  jobs.length = 0; fx.calls.length = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' };
  fx.data = makeData(); fx.data.StaffMember = staff; fx.data.Order = orders; fx.data.RestaurantTable = tables;
  fx.data.Restaurant = [makeRestaurant({ country: 'LK', timezone: 'Asia/Colombo', service_charge_percent: 10, ...shop })];
  const rd = restaurantData(fx);
  fx.fn = {
    restaurantData: (a) => { if (a.action === 'write' && a.op === 'update' && fx.data[a.entity]) fx.data[a.entity] = fx.data[a.entity].map(r => (r.id === a.id ? { ...r, ...a.data } : r));
      if (a.action === 'table_info') return { table: fx.data.RestaurantTable.find(t => t.id === a.table_id) }; return rd(a); },
    posApplyDiscount: (a) => ({ allowed: true, discount_amount: Math.round(a.subtotal * a.discount_value) / 100 }),
    posAuthorizeAction: () => ({ authorized: true, override: 'ovr.sig', approver: { full_name: 'Mo Manager' } }),
    updateRestaurantSettings: (a) => { fx.data.Restaurant = [{ ...fx.data.Restaurant[0], ...(a.settings || a.updates || {}) }]; return { success: true }; },
    posSettleTable: (a) => { fx.data.Order = fx.data.Order.map(o => (a.order_ids.includes(o.id) ? { ...o, status: 'delivered', payment_status: 'payment_confirmed' } : o)); return { success: true }; },
  };
  return fx.data.Restaurant[0];
};
const pay = async (opts, { v2 = true, who = staff[3] } = {}) => {
  const restaurant = setup(opts);
  const { default: T } = await import('@/components/pos/POSTablesView.jsx');
  mount(<T restaurantId="r1" posTheme="dark" restaurant={restaurant} onStartOrder={() => {}} />, { restaurant, v2, staff: who }); await flush(150, 3);
};
const openTable = async (n = 1) => { const el = [...document.querySelectorAll('div')].filter(d => new RegExp(`^\\s*Room ${n}`).test(d.textContent) && d.className.includes('cursor-pointer')).pop(); expect(el, `tile ${n}: ${shown()}`).toBeTruthy(); fireEvent.click(el); await flush(120, 2); };
const settled = () => invoked('posSettleTable');
const cash = async (v2) => { await tap(v2 ? /^Exact/ : /^Exact Cash/); await tap(/^Process/, 200); };

beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; });
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); expect(problems.filter(p => p.kind !== 'console.error')).toEqual([]); });

for (const v2 of [true, false]) describe(`paying at the till, ${v2 ? 'new' : 'classic'} design`, () => {
  it('is on the tile, on the bill and in what is sent; the tip question is gone', async () => {
    setCase('pay'); await pay({}, { v2 });
    expect(shown()).toMatch(/Rs 1,320\.00/); expect(shown()).toMatch(/\+10% service/);
    await openTable(); expect(shown()).toMatch(/With Rs 120\.00 service charge \(10%\)/);
    await tap(/^Take/, 120);
    expect(document.querySelector('[data-service-charge]').textContent).toMatch(/Service charge 10%.*Rs 120\.00/);
    expect(shown()).toMatch(/Total ?Rs 1,320\.00/); expect(shown()).not.toMatch(/Add a tip|No tip/i);
    const more = [...document.querySelectorAll('button')].find(b => /^Rs ?[\d,]+$/.test(b.textContent.trim())); fireEvent.click(more); await flush(60, 1); await tap(/^Process/, 200);
    expect(settled()).toHaveLength(1);
    expect(settled()[0]).toMatchObject({ bill_total: 1200, service_charge: 120, service_charge_percent: 10, card_amount: 0, tip_amount: 0 });
    expect(settled()[0].service_charge_off).toBeUndefined();
    await flush(3300, 1); expect(shown()).toContain('1,320.00');       // still right once the table has gone
  }, 30000);

  it('a manager can take it off, with a reason; and put it back', async () => {
    setCase('off'); await pay({}, { v2 }); await openTable(); await tap(/^Take (payment|Rs)/i, 120);
    await tap(/^Take off$/); expect(shown()).toMatch(/Take off the service charge\?.*goes down by Rs 120\.00/);
    await tap(/^Guest asked for it$/); expect(shown()).toMatch(/Taken off: Guest asked for it/); expect(shown()).toMatch(/Total ?Rs 1,200\.00/);
    await tap(/^Put back$/); expect(shown()).toMatch(/Total ?Rs 1,320\.00/);
    await tap(/^Take off$/); await tap(/^Wrong table$/); await cash(v2);
    expect(settled()[0]).toMatchObject({ bill_total: 1200, service_charge: 0, service_charge_off: true, service_charge_off_reason: 'Wrong table' });
  }, 30000);

  it('a cashier needs a manager for that, and the approval is sent', async () => {
    setCase('cashier'); await pay({}, { v2, who: staff[0] }); await openTable(); await tap(/^Take (payment|Rs)/i, 120);
    await tap(/^Take off$/); await tap(/^Guest asked for it$/);
    expect(shown()).toMatch(/Authorisation required/); expect(document.querySelector('[data-service-charge]').textContent).not.toMatch(/Taken off/);
    for (const d of '104') await tap(new RegExp(`^${d}$`), 10); await tap(/^(Next|Continue|OK)$/i, 30); for (const d of '1111') await tap(/^1$/, 10); await flush(150, 2);
    expect(invoked('posAuthorizeAction')[0]).toMatchObject({ permission: 'discount.over_limit', order_id: 'a', amount: 120 });
    await cash(v2); expect(settled()[0]).toMatchObject({ service_charge: 0, service_charge_off: true, service_charge_override: 'ovr.sig' });
  }, 30000);

  it('joined tables pay the higher rate once; a plain table pays none', async () => {
    setCase('joined'); await pay({ orders: [order('a', { table_id: 't2', table_number: 'Room 2' })], tables: [tbl(1, { status: 'occupied', combined_with: ['t2'] }), tbl(2, { status: 'occupied', combined_with: ['t1'], service_charge: true, service_charge_percent: 15 }), tbl(3)] }, { v2 });
    expect(shown()).toMatch(/Rs 1,380\.00/); cleanup();
    setCase('plain'); await pay({ tables: [tbl(1, { status: 'occupied' }), tbl(2, premium)] }, { v2 }); await openTable(); await tap(/^Take (payment|Rs)/i, 120);
    expect(document.querySelector('[data-service-charge]')).toBeNull(); await cash(v2);
    expect(settled()[0].bill_total).toBe(1200); expect(settled()[0]).not.toHaveProperty('service_charge');
  }, 30000);
});

it('in Dine In the Enter key does not take payment past the table; for a takeaway it still does', async () => {
  for (const [orderType, pays] of [['dine_in', false], ['takeaway', true]]) {
    setCase(orderType); const restaurant = setup({ orders: [] }); const { default: E } = await import('@/components/pos/POSOrderEntry.jsx'); const none = () => {};
    mount(<E restaurantId="r1" cart={[{ id: 'c1', name: 'Tea', price: 100, quantity: 1 }]} terminal={1} onAddItem={none} onRemoveItem={none} onUpdateQuantity={none} onClearCart={none} onReplaceItem={none} cartTotal={100} orderType={orderType} setOrderType={none} posTheme="dark" restaurant={restaurant} discount={null} onApplyDiscount={none} onRemoveDiscount={none} />, { restaurant, v2: true, staff: staff[3] });
    await flush(200, 3); fireEvent.keyDown(window, { key: 'Enter' }); await flush(100, 2);
    expect(/Amount due/i.test(shown()), orderType).toBe(pays); cleanup();
  }
}, 30000);

describe('when things change', () => {
  it('without internet the charge is kept with the payment', async () => {
    setCase('offline'); await pay({}); await openTable(); Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    await tap(/^Take (payment|Rs)/i, 120); await cash(true); Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    const db = await import('@/components/pos/POSOfflineDB.jsx'); const kept = await db.getPendingSettlements();
    expect(settled()).toHaveLength(0); expect(kept).toHaveLength(1); expect(JSON.stringify(kept[0])).toMatch(/"service_charge":120/); expect(JSON.stringify(kept[0])).toMatch(/"total":1320/);
    for (const k of kept) await db.discardPendingSettlement(k.offline_id);
  }, 30000);
  it('a rate the owner changed elsewhere reaches a till that was left open', async () => {
    setCase('stale'); const restaurant = setup(); const { default: use, askForServiceRate } = await import('@/lib/useFreshServiceRate.js');
    const Till = () => { const [r, set] = React.useState(restaurant); use(r, (p) => set(x => ({ ...x, ...p }))); return <p>{r.name} {r.service_charge_percent}%</p>; };
    mount(<Till />, { restaurant }); fx.data.Restaurant = [{ ...restaurant, service_charge_percent: 12.5 }];
    const { settleTableBill } = await import('@/lib/settleTable.js'); expect(askForServiceRate).toBeTruthy();
    fx.fn.posSettleTable = () => { throw Object.assign(new Error('Request failed with status code 409'), { status: 409, data: { error: 'The service charge on this table is now Rs 150.00', code: 'BILL_CHANGED' } }); };
    await expect(settleTableBill({ restaurantId: 'r1', table: { id: 't1' }, payment: { total: 1320, order_ids: ['a'] } })).rejects.toThrow(/now Rs 150/);
    await flush(80, 2); expect(shown()).toContain('12.5%');
  }, 30000);
  it('one bill in equal shares: the shares add up to the bill with its charge', async () => {
    setCase('split'); const restaurant = setup(); const { default: S } = await import('@/components/pos/SplitBillDialog.jsx');
    mount(<S open orders={fx.data.Order} serviceRate={10} title="Room 1" onClose={() => {}} onOpenChange={() => {}} />, { restaurant, v2: true, staff: staff[3] }); await flush(80, 2);
    expect(shown()).toMatch(/with the Rs 120\.00 service charge/); expect(shown()).toMatch(/Rs 660\.00|Rs 1,320\.00/);
  }, 30000);
});

describe('telling the guests first', () => {
  it('the till says it when guests sit down', async () => {
    setCase('seat'); await pay({ orders: [], tables: [tbl(1, premium), tbl(2)] }); await openTable();
    if (!/service charge is added at this table/.test(shown())) await tap(/^Seat/i, 100);
    expect(shown()).toMatch(/A 10% service charge is added at this table\. Tell the guests/);
  }, 30000);
  it('the QR menu says it before anything is ordered, and only at that table', async () => {
    setup({ tables: [tbl(1, premium), tbl(2)] }); const { default: P } = await import('@/pages/TableOrder.jsx');
    for (const [t, yes] of [['t1', true], ['t2', false]]) {
      setCase(t); window.history.replaceState(null, '', `/TableOrder?restaurant_id=r1&table_id=${t}`);
      mount(<MemoryRouter><P /></MemoryRouter>); await flush(150, 3);
      expect(shown()).toMatch(/Dine-in menu/); expect(/A 10% service charge is added to the bill at this table/.test(shown())).toBe(yes); cleanup();
    }
  }, 30000);
});

describe('settings', () => {
  const open = async (opts) => { const restaurant = setup(opts); const { default: S } = await import('@/components/pos/ServiceChargeSettings.jsx'); mount(<S restaurantId="r1" restaurant={restaurant} />, { restaurant, v2: true }); await flush(120, 3); };
  const sw = (n) => document.querySelector(`[aria-label="Service charge at Room ${n}"]`);
  it('no rate yet: nothing can be switched on until one is chosen', async () => {
    setCase('norate'); await open({ shop: { service_charge_percent: null }, tables: [tbl(1), tbl(2)] });
    expect(sw(1).disabled).toBe(true); expect(shown()).toMatch(/Choose the rate first/);
    await tap(/^10%$/, 150); expect(JSON.stringify(invoked('updateRestaurantSettings')[0])).toContain('"service_charge_percent":10'); expect(sw(1).disabled).toBe(false);
  }, 30000);
  it('a table is switched on, and may have its own rate', async () => {
    setCase('table'); await open({ tables: [tbl(1), tbl(2)] });
    fireEvent.click(sw(2)); await flush(150, 2); expect(fx.data.RestaurantTable[1].service_charge).toBe(true); expect(shown()).toMatch(/On at 1 of 2 tables/);
    const sel = document.querySelector('[aria-label="Rate at Room 2"]'); fireEvent.change(sel, { target: { value: '15' } }); await flush(150, 2);
    expect(fx.data.RestaurantTable[1].service_charge_percent).toBe(15); expect(fx.data.RestaurantTable[0].service_charge).toBeUndefined();
  }, 30000);
  it('a rate typed in must make sense', async () => {
    setCase('typed'); await open({}); const box = document.querySelector('[aria-label="Another rate"]');
    fireEvent.change(box, { target: { value: '60' } }); await flush(30, 1); expect(shown()).toMatch(/number up to 25/); expect(button(/^Save$/)).toBeFalsy();
    fireEvent.change(box, { target: { value: '8' } }); await flush(30, 1); await tap(/^Save$/, 150); expect(JSON.stringify(invoked('updateRestaurantSettings')[0])).toContain('"service_charge_percent":8');
  }, 30000);
});

describe('End of day, reports and refunds', () => {
  const paid = (id, o) => order(id, { status: 'delivered', payment_status: 'payment_confirmed', order_number: id.toUpperCase(), created_date: new Date(Math.max(new Date().setHours(0, 0, 1, 0), Date.now() - 1000)).toISOString(), ...o });
  const DAY = () => [paid('a', { total: 1200, cash_amount: 1320, card_amount: 0, service_charge: 120, service_charge_percent: 10, service_charge_method: 'cash' }),
    paid('b', { total: 1000, payment_method: 'card', payment_status: 'paid_card', cash_amount: 0, card_amount: 1100, service_charge: 100, service_charge_percent: 10, service_charge_method: 'card' })];
  const row = (k) => document.querySelector(`[data-pay="${k}"]`)?.textContent.replace(/\s+/g, ' ').trim();
  const show = async (load, props = {}) => { const restaurant = setup({ orders: DAY(), }); const { default: C } = await load(); mount(<C restaurantId="r1" restaurant={restaurant} posTheme="light" {...props} />, { restaurant, v2: true, staff: staff[3] }); await flush(200, 4); };
  it('sales are the food; the charge has its own lines, on screen and on the Z-report', async () => {
    setCase('eod'); await show(() => import('@/components/pos/POSEndOfDay.jsx'));
    expect(row('cash')).toContain('Rs 1,200.00'); expect(row('card')).toContain('Rs 1,000.00'); expect(shown()).toContain('Rs 2,200.00');
    expect(row('cash-service')).toContain('Rs 120.00'); expect(row('card-service')).toContain('Rs 100.00'); expect(row('cash-taken')).toContain('Rs 1,320.00');
    await tap(/Print Z-Report/i, 200); const z = jobs[0].replace(/ +/g, ' ');
    expect(z).toMatch(/Service charge, not in sales:/); expect(z).toMatch(/Paid in cash: Rs ?120\.00/); expect(z).toMatch(/Cash taken: Rs ?1,320\.00/);
  }, 30000);
  it('Reports says it is on top of revenue', async () => { setCase('reports'); await show(() => import('@/components/pos/POSReports.jsx')); expect(document.querySelector('[data-service-line]').textContent).toMatch(/Rs 220\.00 taken on top/); }, 30000);
  it('a full refund gives the charge back too, and says so', async () => {
    setCase('refund'); const restaurant = setup({ orders: DAY() }); fx.fn.posRefund = (a) => ({ success: true, refund: { amount: 1200, cash: 1320, card: 0, tip: 0, service: 120, id: a.refund_id } });
    const { default: R } = await import('@/components/pos/RefundDialog.jsx'); mount(<R open order={fx.data.Order[0]} restaurant={restaurant} onClose={() => {}} onRefunded={() => {}} />, { restaurant, v2: true, staff: staff[3] }); await flush(120, 3);
    expect(shown()).toMatch(/Rs 1,320\.00 paid/); await tap(/^Whole order$/); await tap(/^Charged by mistake$/); expect(shown()).toMatch(/including Rs 120\.00 service charge/);
  }, 30000);
});
