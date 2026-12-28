import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });
const toasts = []; vi.mock('sonner', () => { const t = (kind) => (text, opts) => { toasts.push({ kind, text: String(text), opts }); }; const toast = Object.assign(t('plain'), Object.fromEntries(['success', 'error', 'warning', 'info', 'message'].map(k => [k, t(k)]))); return { toast, Toaster: () => null }; });

const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const button = (re) => [...document.querySelectorAll('button')].filter(b => re.test((b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim()) && !b.disabled).pop();
const tap = async (re, ms = 60) => { const b = button(re); expect(b, `button ${re} in: ${shown().slice(0, 500)}`).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const by = (role) => staff.find(s => s.role === role);
const said = () => toasts.map(t => t.text).join(' ; ');
const sent = (fn) => fx.calls.filter(c => c.kind === 'fn' && c.name === fn).map(c => c.args);
const order = (o = {}) => ({ id: 'o1', restaurant_id: 'r1', order_number: 'P-009', order_source: 'pos', order_type: 'dine_in', status: 'preparing', payment_method: 'cash', payment_status: 'pending_payment', table_id: 't1', table_number: 'Table 1', items: [{ name: 'Tea', quantity: 2, price: 2 }, { name: 'Cake', quantity: 1, price: 30.99 }], subtotal: 34.99, total: 34.99, created_date: new Date().toISOString(), ...o });
const setup = (orders = [], over) => { fx.data = makeData(); fx.calls.length = 0; toasts.length = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; const r = makeRestaurant(over); fx.data.Restaurant = [r]; fx.data.Order = orders; fx.fn = { restaurantData: restaurantData(fx), posCashSession: () => ({ session: null }) }; return r; };
beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; });
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); expect(problems.filter(p => p.kind !== 'console.error')).toEqual([]); });

for (const v2 of [true, false]) describe(`${v2 ? 'new' : 'classic'} design`, () => {
  const split = async (o) => { const restaurant = setup([o]); const { default: S } = await import('@/components/pos/SplitBillDialog.jsx'); mount(<S open orders={[o]} title={`#${o.order_number}`} onClose={() => {}} />, { restaurant, v2, staff: by('manager') }); await flush(60, 1); };
  it('split bill: adds up to the penny, says which order, and writes nothing on it', async () => {
    setCase('split'); await split(order()); expect(shown()).toContain('#P-009'); expect(shown()).toContain('£17.50'); expect(shown()).toContain('£17.49');
    await tap(/^One more person$/); expect(shown()).toContain('£11.67'); expect(shown()).toContain('£11.66');
    await tap(/^Done$/); expect(sent('posUpdateOrder')).toEqual([]); expect(sent('restaurantData').filter(a => a.action === 'write')).toEqual([]);
  }, 30000);
  it('split by item: each one of a line goes to a person, a discount is shared, and what is left over shows', async () => {
    setCase('by item'); await split(order({ discount: 3.5, total: 31.49 })); await tap(/^By item$/); expect(shown()).toMatch(/3 items? still to give/i);
    await tap(/^Tea\D*2\.00/); await tap(/^Person 2/); await tap(/^Tea\D*2\.00/); await tap(/^Cake/); expect(shown()).toMatch(/All given out/i); expect(shown()).toContain('£1.80'); expect(shown()).toContain('£29.69');
  }, 30000);

  it('an order from a table with a name on it shows both', async () => {
    setCase('named'); const o = order({ guest_name: 'Priya', order_source: 'qr' }); const restaurant = setup([o]); const { default: Q } = await import('@/components/pos/POSOrderQueue.jsx');
    mount(<Q restaurantId="r1" posTheme="dark" restaurant={restaurant} activeStaffMember={by('manager')} terminal={1} />, { restaurant, v2, staff: by('manager') }); await flush(200, 3); expect(shown()).toContain('Table 1'); if (v2) expect(shown()).toContain('Priya');
  }, 30000);

  it('a waiter is not asked to open a drawer they cannot open; a cashier is', async () => {
    setCase('drawer notice'); const { default: N } = await import('@/components/pos/POSSetupNotices.jsx'); const { allowedTabs } = await import('@/lib/pos-tab-access');
    for (const [role, asked] of [['waiter', false], ['cashier', true]]) { const restaurant = setup(); mount(<N restaurant={restaurant} terminal={1} staffCount={4} allowed={allowedTabs(by(role), restaurant.role_permissions)} onGo={() => {}} />, { restaurant, v2, staff: by(role) }); await flush(100, 2); expect(/cash drawer isn't open/.test(shown()), role).toBe(asked); cleanup(); }
  }, 30000);

  it('Staff: sales are counted by when they were made, past 500 orders, and unpaid ones are not', async () => {
    setCase('staff sales'); const now = Date.now(), at = (days) => new Date(now - days * 86400000).toISOString(); const paid = { order_type: 'takeaway', payment_status: 'payment_confirmed', table_id: null, table_number: null, staff_id: by('cashier').id };
    const many = Array.from({ length: 1200 }, (_, i) => order({ ...paid, id: `m${i}`, total: 1, created_date: at(20 + i / 1000) }));
    const restaurant = setup([order({ ...paid, id: 'late', total: 7, created_date: at(0), offline_created: true, offline_created_at: at(3) }), order({ ...paid, id: 'today', total: 5, created_date: at(0) }), order({ staff_id: by('cashier').id, id: 'open', total: 100 }), ...many]);
    const { default: M } = await import('@/components/pos/POSStaffManager.jsx'); fx.data.StaffMember = [{ ...by('cashier'), restaurant_id: 'r1', is_active: true }]; mount(<M restaurantId="r1" posTheme="dark" canManage />, { restaurant, v2, staff: by('manager') }); await flush(200, 3);
    await tap(/^Today$/, 150); expect(shown()).toContain('£5.00'); expect(shown()).not.toContain('£12.00'); await tap(/^Last 7 days$/, 150); expect(shown()).toContain('£12.00'); await tap(/^All time$/, 250); expect(shown()).toMatch(/£1,?212\.00/);
  }, 40000);

  it('No Sale with no printer: one short line saying what to check', async () => {
    setCase('no sale'); const restaurant = setup([], { printer_config: { centralized_printers: [{ enabled: true, connection_type: 'qz_tray', qz_printer_name: 'EPSON', role: 'receipt', assigned_channels: ['pos_order'] }] } }); const { default: B } = await import('@/components/pos/POSNoSaleButton.jsx');
    mount(<B restaurant={restaurant} isDark t={{}} />, { restaurant, v2, staff: by('manager') }); await flush(30, 1); await tap(/^No Sale$/); await tap(/^(Open drawer|Open|Yes.*)$/i, 400); await flush(300, 2);
    const last = toasts.at(-1); expect(last.kind).toBe('error'); expect(last.text).toMatch(/drawer did not open/i); expect(last.text.length).toBeLessThan(110); expect(last.text).not.toMatch(/localhost|certificate|Site settings/i);
  }, 40000);
});

it('tables are listed in order, 2 before 10', async () => {
  setCase('order'); const restaurant = setup(); fx.data.RestaurantTable = ['Table 10', 'Table 2', 'Terrace 1', 'Table 1'].map((table_number, i) => ({ id: `t${i}`, restaurant_id: 'r1', is_active: true, status: 'available', table_number })); void restaurant;
  const { loadTables } = await import('@/lib/tillTables'); expect((await loadTables('r1')).map(t => t.table_number)).toEqual(['Table 1', 'Table 2', 'Table 10', 'Terrace 1']);
});
it('a paid table is freed as it is paid, not when "New sale" is pressed', async () => {
  setCase('free'); setup([order()]); fx.data.RestaurantTable = [{ id: 't1', restaurant_id: 'r1', is_active: true, status: 'occupied', current_order_id: 'o1', table_number: 'Table 1' }]; fx.fn.posSettleTable = () => ({ success: true }); const real = fx.fn.restaurantData; fx.fn.restaurantData = (a) => { if (a.action === 'write' && a.entity === 'RestaurantTable') Object.assign(fx.data.RestaurantTable.find(t => t.id === a.id), a.data); return real(a); };
  const { settleTableBill } = await import('@/lib/settleTable'); await settleTableBill({ restaurantId: 'r1', table: fx.data.RestaurantTable[0], terminal: 1, payment: { total: 34.99, order_ids: ['o1'] } }); await flush(60, 2);
  expect(fx.data.RestaurantTable[0]).toMatchObject({ status: 'needs_cleaning', current_order_id: null });
});
it('phone order: how many orders the customer has had', async () => {
  setCase('phone'); const { default: P } = await import('@/components/pos/PhoneOrderDialog.jsx'); const restaurant = setup(); const real = fx.fn.restaurantData; fx.fn.restaurantData = (a) => (a.action === 'find_customers' ? { customers: [{ id: 'c1', full_name: 'Ana', phone_number: '07123456789', order_count: 3 }] } : real(a));
  mount(<P open onClose={() => {}} restaurantId="r1" restaurant={restaurant} orderType="phone_collection" setOrderType={() => {}} posTheme="dark" country="GB" />, { restaurant, v2: true, staff: by('cashier') }); await flush(60, 1);
  const f = [...document.querySelectorAll('input')].find(i => /07/.test(i.placeholder)); fireEvent.change(f, { target: { value: '07123456789' } }); await flush(30, 1); fireEvent.keyDown(f, { key: 'Enter' }); await flush(900, 2); if (!/3 orders/.test(shown())) { const s = button(/^Search$/i); if (s) { fireEvent.click(s); await flush(200, 2); } }
  expect(shown()).toMatch(/3 orders/); expect(said()).toMatch(/3 previous orders/);
}, 30000);
