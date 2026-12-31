// A coupon or a loyalty reward has to be allowed by the cloud. With no answer the cashier
// is not stuck: they can carry on without it (30 Dec 2026).
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, act, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => {
  const m = await import('./mockbase44.js');
  const functions = { invoke: async (name, args) => { m.fx.calls.push(['invoke', name, args]); if (m.fx.down) throw new TypeError('Failed to fetch'); const h = m.fx.fn[name]; return { data: h ? await h(args) : { success: true } }; } };
  const base44 = { ...m.base44, functions }; return { base44, default: base44 };
});
const toasts = []; vi.mock('sonner', () => { const t = (kind) => (text, opts) => { toasts.push({ kind, text: String(text), opts }); }; const toast = Object.assign(t('plain'), Object.fromEntries(['success', 'error', 'warning', 'info', 'message'].map(k => [k, t(k)]))); return { toast, Toaster: () => null }; });

const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
const button = (re) => [...document.querySelectorAll('button')].filter(b => re.test(label(b)) && !b.disabled).pop();
const tap = async (re, ms = 60) => { const b = button(re); expect(b, `button ${re} in: ${shown().slice(0, 600)}`).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const invoked = (name) => fx.calls.filter(c => c[0] === 'invoke' && c[1] === name && !c[2]?.warmup).map(c => c[2]);
const db = () => import('@/components/pos/POSOfflineDB.jsx');
const pass = async (ms) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await flush(30, 1); };

let answer; const slow = (h) => (a) => new Promise((res, rej) => { answer = async () => { await act(async () => { try { res(h(a)); } catch (e) { rej(e); } }); await flush(60, 2); }; });
const setup = (fn = {}, over = {}) => {
  answer = null; fx.down = false; fx.calls.length = 0; toasts.length = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; fx.data = makeData(); const r = makeRestaurant({ printer_config: { centralized_printers: [] }, ...over }); fx.data.Restaurant = [r];
  fx.fn = { restaurantData: restaurantData(fx), posCreateOrder: (a) => (a.warmup ? {} : { order: { ...a, id: 'srv1' } }), posGetCoupons: () => ({ coupons: [{ id: 'c1', code: 'SAVE1', discount_type: 'fixed', discount_value: 1 }] }), posValidateCoupon: () => ({ valid: true, coupon_code: 'SAVE1', discount_amount: 1 }), ...fn };
  return r;
};
let paid;
const open = async (v2, restaurant, props = {}) => {
  paid = vi.fn(); const { default: P } = await import('@/components/pos/POSPayment.jsx');
  mount(<P cart={[{ id: 'a', menu_item_id: 'm3', name: 'Pepsi Can', price: 10, quantity: 1 }]} cartTotal={10} onPaymentComplete={paid} restaurantId="r1" restaurantName="Smoke" orderType="takeaway" posTheme="light" discount={null} restaurant={restaurant} terminal={1} {...props} />, { restaurant, v2, staff: staff[0] }); await flush(80, 2);
};
const dialog = () => document.querySelector('[role="dialog"]');

beforeAll(() => { installConsole(); Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => !fx.off }); });
beforeEach(() => { problems.length = 0; fx.off = false; globalThis.fetch = async () => new Response(''); vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(async () => {
  vi.useRealTimers(); cleanup(); localStorage.clear(); sessionStorage.clear(); const d = await db();
  for (const o of await d.getAllPendingUnsynced()) await d.discardPendingOrder(o.offline_id); for (const p of await d.getPendingSettlements()) await d.discardPendingSettlement(p.offline_id);
});

for (const v2 of [true, false]) describe(`a coupon, ${v2 ? 'new' : 'classic'} design`, () => {
  const askCoupon = async () => { await tap(/^(Add )?Coupon$/, 100); const list = [...document.querySelectorAll('[role="dialog"] button')].filter(b => /^Apply$/.test(b.textContent.trim()) && !b.disabled).pop(); expect(list).toBeTruthy(); fireEvent.click(list); await flush(40, 1); };
  it('no answer: the cashier can carry on without it, and a late yes changes nothing', async () => {
    setCase('coupon'); await open(v2, setup({ posValidateCoupon: slow(() => ({ valid: true, coupon_code: 'SAVE1', discount_amount: 1 })) })); await askCoupon(); await pass(4100);
    await tap(/^Carry on without the coupon$/); expect(dialog()).toBeNull(); await answer(); expect(shown()).not.toContain('£9.00'); expect(shown()).not.toContain('SAVE1');
  }, 40000);
  it('closed while it is checked: not added afterwards', async () => {
    setCase('coupon closed'); await open(v2, setup({ posValidateCoupon: slow(() => ({ valid: true, coupon_code: 'SAVE1', discount_amount: 1 })) })); await askCoupon(); await tap(/^Cancel$/); await answer(); expect(shown()).not.toContain('SAVE1');
  }, 40000);
  it('an ordinary one goes on as before', async () => {
    setCase('coupon fine'); await open(v2, setup()); await askCoupon(); await flush(60, 2); expect(shown()).toContain('SAVE1'); expect(shown()).toContain('£9.00');
  }, 40000);
});

it('a loyalty reward that arrives after the cashier went on without it: its points go back', async () => {
  setCase('loyalty'); const found = { enabled: true, phone: '447700900123', available_points: 500, restaurant_points: 500, legacy_points: 0, rewards: [{ id: 'rw1', name: 'Free drink', points_required: 100, value: 1, affordable: true }], stamp_cards: [] };
  let give; await open(true, setup({ posLoyalty: (a) => (a.action === 'lookup' ? found : a.action === 'redeem' ? new Promise(r => { give = () => r({ coupon_code: 'LOY1', discount_amount: 1, reward_name: 'Free drink', points_left: 400 }); }) : { success: true }) }, { loyalty_v2_enabled: true }));
  await tap(/^Loyalty customer$/); fireEvent.change(document.querySelector('input[type="tel"]'), { target: { value: '07700900123' } }); await flush(20, 1); await tap(/^Find$/, 80); await tap(/^Apply$/, 40); await pass(4100);
  await tap(/^Carry on without the reward$/); await act(async () => { give(); }); await flush(60, 2);
  expect(shown()).not.toContain('£9.00'); expect(invoked('posLoyalty').pop()).toMatchObject({ action: 'cancel', coupon_code: 'LOY1' });
}, 40000);
