import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });
const toasts = []; vi.mock('sonner', () => { const t = (kind) => (text) => { toasts.push({ kind, text: String(text) }); }; const toast = Object.assign(t('plain'), Object.fromEntries(['success', 'error', 'warning', 'info', 'message'].map(k => [k, t(k)]))); return { toast, Toaster: () => null }; });

const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
const button = (re, all = false) => [...document.querySelectorAll('button,[role="menuitem"]')].filter(b => re.test(label(b)) && (all || !b.disabled)).pop();
const tap = async (re, ms = 60) => { const b = button(re); expect(b, `button ${re} in: ${shown().slice(0, 500)}`).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const sent = (name) => fx.calls.filter(c => c[0] === 'invoke' && c[1] === name).map(c => c[2]);
const manager = staff.find(s => s.role === 'manager');
const at = (min) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(Date.now() + min * 60e3));
const MENU = [{ id: 'kids', restaurant_id: 'r1', name: 'Kids Meal', price: 4, pos_price: null, category: 'Kids', is_available: true, customization_options: [], price_windows: [{ start: at(-60), end: at(60), price: 2.5 }] }, { id: 'cola', restaurant_id: 'r1', name: 'Cola Can', price: 1.2, pos_price: null, category: 'Drinks', is_available: true, customization_options: [] },
  { id: 'brek', restaurant_id: 'r1', name: 'Breakfast Roll', price: 3, pos_price: null, category: 'Kids', is_available: true, customization_options: [], availability_windows: [{ start: at(-120), end: at(-60) }] }];
const kids = { menu_item_id: 'kids', name: 'Kids Meal', price: 2.5, quantity: 1 };
const order = (o = {}) => ({ id: 'o1', restaurant_id: 'r1', order_number: 'P-001', order_source: 'pos', order_type: 'takeaway', status: 'confirmed', payment_method: 'cash', payment_status: 'payment_confirmed', items: [kids], subtotal: 2.5, discount: 0, total: 2.5, created_date: new Date().toISOString(), ...o });
const open = { payment_status: 'pending_payment', order_type: 'dine_in', table_id: 't1', table_number: '1' };
const setup = (o) => { fx.data = makeData(); fx.calls.length = 0; toasts.length = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; const r = makeRestaurant(); fx.data.Restaurant = [r]; fx.data.MenuItem = MENU; fx.data.Order = [o];
  fx.fn = { restaurantData: restaurantData(fx), posUpdateOrder: (a) => ({ order: { ...o, ...a.updates, total: 9.99 } }), posGetCoupons: () => ({ coupons: [{ id: 'c1', code: 'SAVE10', discount_type: 'percentage', discount_value: 10 }] }), posValidateCoupon: () => ({ valid: true, coupon_code: 'SAVE10', discount_amount: 0.25 }) }; return r; };
beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; });
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); expect(problems.filter(p => p.kind !== 'console.error')).toEqual([]); });

for (const v2 of [true, false]) describe(`${v2 ? 'new' : 'classic'} design`, () => {
  const edit = async (o) => { const restaurant = setup(o); const { default: E } = await import('@/components/pos/OrderEditDialog.jsx'); mount(<E order={o} open onClose={() => {}} onUpdate={() => {}} restaurantId="r1" restaurant={restaurant} />, { restaurant, v2, staff: manager }); await flush(150, 3); };
  const board = async (o) => { const restaurant = setup(o); const { default: Q } = await import('@/components/pos/POSOrderQueue.jsx'); mount(<Q restaurantId="r1" posTheme="dark" restaurant={restaurant} activeStaffMember={manager} terminal={1} />, { restaurant, v2, staff: manager }); await flush(200, 3); };
  const menu = async () => { if (!v2) return; const m = button(/^More actions$/); fireEvent.pointerDown(m, { button: 0, ctrlKey: false, pointerType: 'mouse' }); fireEvent.keyDown(m, { key: 'Enter' }); await flush(80, 2); };

  it('Edit shows and uses the price in force now, and hides what is not sold at this hour', async () => {
    setCase('timed'); await edit(order(open)); const tile = button(/^Kids Meal/);
    if (v2) expect(tile.textContent).toContain('£2.50'); expect(button(/^Breakfast Roll/)).toBeFalsy();
    await tap(/^Cola Can/); await tap(/^Kids Meal/); expect(shown()).toContain('£6.20');       // 2 x 2.50 + 1.20
  }, 30000);
  it('adding one more after the timed price has ended is a new line at today\'s price', async () => {
    setCase('ended'); const was = MENU[0].price_windows; MENU[0].price_windows = [{ start: at(-120), end: at(-60), price: 2.5 }];
    try { await edit(order(open)); await tap(/^Kids Meal/); expect(shown()).toContain('£6.50'); await tap(/^Save changes$/i); await tap(/^Save changes$/i, 150); expect(sent('posUpdateOrder')[0].updates.items.map(i => i.price)).toEqual([2.5, 4]); } finally { MENU[0].price_windows = was; }
  }, 30000);
  it('the total shown includes the delivery fee, as the order does', async () => {
    setCase('fee'); await edit(order({ payment_status: 'pending_payment', order_source: 'online', order_type: 'delivery', delivery_fee: 2, total: 4.5 })); expect(shown()).toContain('£4.50');
  }, 30000);
  it('if the server saves a different total, the cashier is told', async () => {
    setCase('differs'); await edit(order(open)); await tap(/^Cola Can/); await tap(/^Save changes$/i); await tap(/^Save changes$/i, 150);
    expect(toasts.some(t => /£9\.99/.test(t.text))).toBe(true);
  }, 30000);
  it('an order already paid says so, and cannot be saved with another total', async () => {
    setCase('paid'); await edit(order()); expect(shown()).toMatch(/already paid/i); expect(document.querySelector('input[type="number"]')).toBeNull();   // no discount box
    await tap(/^Cola Can/); expect(button(/^Save changes$/i, true).disabled).toBe(true); expect(shown()).toMatch(/new sale/i);
  }, 30000);

  it('the Orders screen offers no discount or bill split on a paid order', async () => {
    setCase('menu paid'); await board(order()); await menu();
    expect(button(/^(Edit items|Edit)$/)).toBeTruthy(); expect(button(/^(Discount \/ coupon|Promo)$/)).toBeFalsy(); expect(button(/^Split( bill)?$/)).toBeFalsy(); expect(button(/^Void/)).toBeTruthy();
  }, 30000);
  it('a coupon on an unpaid order: "applied" is said once, after it was saved', async () => {
    setCase('coupon'); await board(order(open)); await menu(); await tap(/^(Discount \/ coupon|Promo)$/, 150); const code = document.querySelector('input[placeholder="e.g. SAVE10"]'); fireEvent.change(code, { target: { value: 'save10' } }); await flush(30, 1); await tap(/^Apply$/, 150);
    expect(sent('posUpdateOrder')[0].updates).toMatchObject({ coupon_code: 'SAVE10', discount_reason_code: 'coupon' });
    expect(toasts.filter(t => /applied/.test(t.text)).length).toBe(1); expect(toasts.some(t => t.kind === 'error')).toBe(false);
  }, 30000);
  it('a refused coupon says why, and never that it was applied', async () => {
    setCase('coupon refused'); await board(order(open)); fx.fn.posUpdateOrder = () => { throw Object.assign(new Error('Request failed with status code 400'), { data: { error: 'This coupon has expired' } }); };
    await menu(); await tap(/^(Discount \/ coupon|Promo)$/, 150); fireEvent.change(document.querySelector('input[placeholder="e.g. SAVE10"]'), { target: { value: 'SAVE10' } }); await flush(30, 1); await tap(/^Apply$/, 150);
    expect(toasts.map(t => t.text).join()).toContain('This coupon has expired'); expect(toasts.some(t => /applied/.test(t.text))).toBe(false); expect(shown()).toContain('This coupon has expired');
  }, 30000);
});
