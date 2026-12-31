// A discount is decided on the till: a cashier alone up to the shop's limit, above it with
// a manager's number and PIN, checked here. No internet needed, and nobody waits for it.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, act, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => {
  const m = await import('./mockbase44.js');
  const functions = { invoke: async (name, args) => { m.fx.calls.push(['invoke', name, args]); if (m.fx.down || m.fx.off) throw new TypeError('Failed to fetch'); const h = m.fx.fn[name]; return { data: h ? await h(args) : { success: true } }; } };
  const base44 = { ...m.base44, functions }; return { base44, default: base44 };
});
const toasts = []; vi.mock('sonner', () => { const t = (kind) => (text, opts) => { toasts.push({ kind, text: String(text), opts }); }; const toast = Object.assign(t('plain'), Object.fromEntries(['success', 'error', 'warning', 'info', 'message'].map(k => [k, t(k)]))); return { toast, Toaster: () => null }; });

const [alice, , , mo] = staff;
const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
const button = (re, inside = document) => [...inside.querySelectorAll('button')].filter(b => re.test(label(b)) && !b.disabled).pop();
const tap = async (re, ms = 60) => { const b = button(re); expect(b, `button ${re} in: ${shown().slice(0, 700)}`).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const invoked = (name) => fx.calls.filter(c => c[0] === 'invoke' && c[1] === name && !c[2]?.warmup).map(c => c[2]);
const db = () => import('@/components/pos/POSOfflineDB.jsx');
const pass = async (ms) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await flush(30, 1); };
const no = (status, data) => Object.assign(new Error(`Request failed with status code ${status}`), { status, data });
const never = () => new Promise(() => {});

const setup = (fn = {}, over = {}) => {
  fx.calls.length = 0; toasts.length = 0; fx.user = { id: 'u1', role: 'manager', email: 'o@x' }; fx.data = makeData(); const r = makeRestaurant({ printer_config: { centralized_printers: [] }, ...over }); fx.data.Restaurant = [r];
  fx.fn = { restaurantData: restaurantData(fx), posCreateOrder: (a) => (a.warmup ? {} : { order: { ...a, id: 'srv1' } }), posAuthorizeAction: (a) => ({ authorized: true, override: 'tok', approver: { id: 's4', name: 'Mo Manager', role: 'manager' } }), ...fn };
  return r;
};
let paid, screen;
const open = async (v2, restaurant, { who = alice, price = 10, ...props } = {}) => {
  paid = vi.fn(); const { default: P } = await import('@/components/pos/POSPayment.jsx');
  screen = mount(<P cart={[{ id: 'a', menu_item_id: 'm3', name: 'Pepsi Can', price, quantity: 1 }]} cartTotal={price} onPaymentComplete={paid} restaurantId="r1" restaurantName="Smoke" orderType="takeaway" posTheme="light" discount={null} restaurant={restaurant} terminal={1} {...props} />, { restaurant, v2, staff: who, staffList: staff }); await flush(80, 2);
};
/** Mo has signed in on this till before, so the till can check his PIN. */
const signedInBefore = async (person = mo, pin = '1111') => { const { cacheStaffPin } = await db(); const { pinHash } = await import('@/lib/tillApproval.js'); await cacheStaffPin(person.id, 'r1', await pinHash(person.id, pin, 'r1'), person); };
const ask = async (much, fixed = false) => {
  await tap(/^Add Discount$/); if (fixed) await tap(/^Fixed/);
  const box = document.querySelector('input[aria-label="How much off"]'); fireEvent.change(box, { target: { value: String(much) } });
  const sel = document.querySelector('select[aria-label="Reason for the discount"]'); fireEvent.change(sel, { target: { value: 'staff_meal' } }); await flush(30, 1);
};
const apply = /^Apply Discount$/, askManager = /^Ask a manager$/;
const manager = () => [...document.querySelectorAll('[role="dialog"]')].find(d => /staff number and PIN/.test(d.textContent));
const type = async (digits) => { for (const d of digits) { const b = button(new RegExp(`^${d}$`), manager()); expect(b, `key ${d}`).toBeTruthy(); fireEvent.click(b); } await flush(40, 1); };
const approve = async (number = '104', pin = '1111') => { await type(number); fireEvent.click(button(/^Next$/, manager())); await flush(20, 1); await type(pin); await pass(150); };
const exact = (v2, sign = '£') => (v2 ? new RegExp(`^Exact ${sign}`) : /^Exact Cash/);
const pay = async (v2, sign) => { await tap(exact(v2, sign)); await tap(/^Process/, 100); };

beforeAll(() => { installConsole(); Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => !fx.off }); });
beforeEach(() => { problems.length = 0; fx.off = false; fx.down = false; globalThis.fetch = async () => new Response(''); vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(async () => {
  vi.useRealTimers(); cleanup(); localStorage.clear(); sessionStorage.clear(); const d = await db();
  for (const s of staff) await d.forgetStaffPin(s.id);
  for (const o of await d.getAllPendingUnsynced()) await d.discardPendingOrder(o.offline_id); for (const p of await d.getPendingSettlements()) await d.discardPendingSettlement(p.offline_id);
  expect(problems).toEqual([]);
});

for (const v2 of [true, false]) describe(`a discount on the till, ${v2 ? 'new' : 'classic'} design`, () => {
  it('10% by the cashier: on at once, nothing asked, and the sale does not wait either', async () => {
    setCase('ten'); await open(v2, setup({ posCreateOrder: (a) => (a.warmup ? {} : never()) })); await ask(10); expect(shown()).toMatch(/Up to 10% needs no manager/); await tap(apply);
    expect(manager()).toBeFalsy(); expect(shown()).toContain('£9.00'); expect(invoked('posApplyDiscount')).toEqual([]); expect(invoked('posAuthorizeAction')).toEqual([]);
    await tap(/^£10$/); await tap(/^Process/, 100); expect(button(/^New (sale|Order)$/)).toBeTruthy();
    expect(invoked('posCreateOrder')[0]).toMatchObject({ discount: 1, total: 9, discount_reason_code: 'staff_meal', discount_approval: { kind: 'limit', staff_id: 's1' } });
  }, 40000);

  it("50%: a manager's number and PIN, checked here, with no wait for the cloud", async () => {
    setCase('fifty'); await signedInBefore(); await open(v2, setup({ posAuthorizeAction: never })); await ask(50); expect(button(apply)).toBeFalsy(); await tap(askManager);
    expect(manager().textContent).toMatch(/Alice Cashier can.t give 50% off \(£5\.00\)/); await approve();
    expect(manager()).toBeFalsy(); expect(shown()).toContain('£5.00'); expect(shown()).toMatch(/approved by Mo Manager/i);
    await pay(v2); expect(invoked('posCreateOrder')[0]).toMatchObject({ discount: 5, total: 5, discount_approval: { kind: 'manager', staff_id: 's4', staff_name: 'Mo Manager' } });
  }, 40000);

  it('no internet: both work, and the sale is kept on the till with who approved it', async () => {
    setCase('offline'); await signedInBefore(); fx.off = true; await open(v2, setup()); await ask(50); await tap(askManager); await approve(); expect(shown()).toMatch(/approved by Mo Manager/i);
    await pay(v2); expect(await (await db()).getAllPendingUnsynced()).toMatchObject([{ discount: 5, total: 5, discount_approval: { kind: 'manager', staff_id: 's4', offline: true } }]);
  }, 40000);

  it('five wrong PINs: that manager can not approve here for a while, right PIN or not', async () => {
    setCase('wrong'); await signedInBefore(); fx.off = true; await open(v2, setup()); await ask(50); await tap(askManager); await type('104'); fireEvent.click(button(/^Next$/, manager())); await flush(20, 1);
    for (let i = 0; i < 4; i++) { await type('9999'); await pass(150); expect(manager().textContent, `try ${i + 1}`).toMatch(/Incorrect staff number or PIN/); }
    await type('9999'); await pass(150); expect(manager().textContent).toMatch(/Too many wrong PINs/); await approve(); expect(manager().textContent).toMatch(/Too many wrong PINs/); expect(shown()).not.toMatch(/approved by/i);
    await pass(15 * 60000 + 1000); await approve(); expect(manager()).toBeFalsy(); expect(shown()).toMatch(/approved by Mo Manager/i);
  }, 60000);

  it('the first time on this till: the cloud checks the PIN, and from then on the till can', async () => {
    setCase('first time'); await open(v2, setup()); await ask(50); await tap(askManager); await approve(); expect(invoked('posAuthorizeAction')).toMatchObject([{ permission: 'discount.over_limit', staff_number: '104', amount: 5 }]);
    expect(shown()).toMatch(/approved by Mo Manager/i); expect(await (await db()).getCachedStaffPin('s4')).toMatchObject({ staff_id: 's4', restaurant_id: 'r1' });
  }, 40000);

  it('the first time, and the cloud does not answer: carry on without the discount', async () => {
    setCase('slow'); await open(v2, setup({ posAuthorizeAction: never })); await ask(50); await tap(askManager); await approve(); await pass(4100);
    await tap(/^Carry on without the discount$/); expect(manager()).toBeFalsy(); expect(button(/^Add Discount$/)).toBeTruthy(); await pay(v2); expect(invoked('posCreateOrder')[0]).toMatchObject({ discount: 0, total: 10 });
  }, 40000);
});

describe('who may approve', () => {
  it('never signed in on this till, and no internet: said plainly', async () => {
    setCase('never here'); fx.off = true; await open(true, setup()); await ask(50); await tap(askManager); await approve(); expect(manager().textContent).toMatch(/No internet.*not signed in on this till/); expect(invoked('posAuthorizeAction')).toEqual([]);
  }, 40000);
  it("a cashier's own PIN approves nothing", async () => {
    setCase('cashier'); await signedInBefore(alice); await open(true, setup()); await ask(50); await tap(askManager); await approve('101'); expect(manager().textContent).toMatch(/Alice Cashier can.t approve this/); expect(shown()).not.toMatch(/approved by/i);
  }, 40000);
  it('someone who has left can not, even if this till still knows the PIN', async () => {
    setCase('left'); await signedInBefore(); fx.off = true; const r = setup(); paid = vi.fn(); const { default: P } = await import('@/components/pos/POSPayment.jsx');
    mount(<P cart={[{ id: 'a', menu_item_id: 'm3', name: 'Pepsi Can', price: 10, quantity: 1 }]} cartTotal={10} onPaymentComplete={paid} restaurantId="r1" orderType="takeaway" posTheme="light" discount={null} restaurant={r} terminal={1} />, { restaurant: r, v2: true, staff: alice, staffList: staff.map(s => (s.id === 's4' ? { ...s, is_active: false } : s)) }); await flush(80, 2);
    await ask(50); await tap(askManager); await approve(); expect(shown()).not.toMatch(/approved by/i);
  }, 40000);
  it('a PIN changed since: the discount comes off again, and the till forgets the old PIN', async () => {
    setCase('changed'); await signedInBefore(); let refuse; await open(true, setup({ posAuthorizeAction: () => new Promise((_, rej) => { refuse = () => rej(no(401, { authorized: false, error: 'Incorrect staff number or PIN' })); }) })); await ask(50); await tap(askManager); await approve(); expect(shown()).toMatch(/approved by Mo Manager/i);
    await act(async () => { refuse(); }); await flush(60, 2); expect(shown()).not.toMatch(/approved by/i); expect(button(/^Add Discount$/)).toBeTruthy(); expect(toasts.some(t => t.kind === 'error' && /Mo Manager.*PIN/.test(t.text))).toBe(true); expect(await (await db()).getCachedStaffPin('s4')).toBeFalsy();
  }, 40000);
  it('the account signed out meanwhile says nothing about the PIN: the discount stays', async () => {
    setCase('signed out'); await signedInBefore(); await open(true, setup({ posAuthorizeAction: () => { throw no(401, { error: 'Unauthorized' }); } })); await ask(50); await tap(askManager); await approve(); await flush(60, 2); expect(shown()).toMatch(/approved by Mo Manager/i);
  }, 40000);
  for (const v2 of [true, false]) it(`a manager on the till gives any discount with no PIN, and a free meal can be finished (${v2 ? 'new' : 'classic'} design)`, async () => {
    setCase('manager'); await open(v2, setup(), { who: mo }); await ask(100); await tap(apply); expect(manager()).toBeFalsy(); expect(shown()).toContain('Nothing to pay'); expect(button(/^Cash$|^£5$/)).toBeFalsy(); await tap(/^Finish the sale$/, 100);
    expect(invoked('posCreateOrder')[0]).toMatchObject({ discount: 10, total: 0, payment_method: 'cash', card_amount: 0, discount_approval: { kind: 'own', staff_id: 's4' } }); expect(paid).toHaveBeenCalledTimes(1);
  }, 40000);
  it('a shop with no staff set up: its owner decides', async () => { setCase('owner'); await open(true, setup(), { who: null }); await ask(50); await tap(apply); expect(shown()).toContain('£5.00'); expect(manager()).toBeFalsy(); }, 40000);
  it('the manager window can be closed: no discount, and the amount is still there to change', async () => { setCase('closed'); await open(true, setup()); await ask(50); await tap(askManager); await tap(/^Cancel$/); expect(manager()).toBeFalsy(); expect(document.querySelector('input[aria-label="How much off"]').value).toBe('50'); }, 40000);
});

describe("the shop's own limit", () => {
  it('0: a manager is always asked', async () => { setCase('zero'); await open(true, setup({}, { cashier_discount_percent: 0 })); await ask(1); expect(shown()).toMatch(/A manager approves every discount/); expect(button(apply)).toBeFalsy(); await tap(askManager); expect(manager()).toBeTruthy(); }, 40000);
  it('25: that much alone', async () => { setCase('25'); await open(true, setup({}, { cashier_discount_percent: 25 })); await ask(25); await tap(apply); expect(shown()).toContain('£7.50'); }, 40000);
  it('never more than £20 alone, and it says so', async () => { setCase('cap'); await open(true, setup(), { price: 300 }); await ask(10); expect(button(apply)).toBeFalsy(); expect(shown()).toMatch(/Up to 10%, and not more than £20, needs no manager/); }, 40000);
  it('Sri Lanka: whole rupees, and Rs 5,000', async () => { setCase('rs'); const r = setup({}, { country: 'LK' }); await open(true, r, { price: 1253 }); await ask(10); await tap(apply); expect(shown()).toMatch(/Rs ?1,128/); await pay(true, 'Rs'); expect(invoked('posCreateOrder')[0]).toMatchObject({ discount: 125, total: 1128 }); }, 40000);
  it('more than the bill is not a discount', async () => { setCase('too much'); await open(true, setup(), { who: mo }); await ask(12, true); expect(shown()).toMatch(/more than the bill/i); expect(button(apply)).toBeFalsy(); expect(button(askManager)).toBeFalsy(); }, 40000);
});

describe('the bill changes after the discount', () => {
  const given = (over = {}) => ({ type: 'percentage', value: 10, amount: 1, reason_code: 'staff_meal', approval: { kind: 'limit', staff_id: 's1', at: 'x' }, ...over });
  it('10% follows the bill', async () => { setCase('follows'); await open(true, setup(), { price: 40, discount: given() }); expect(shown()).toContain('£36.00'); await pay(true); expect(invoked('posCreateOrder')[0]).toMatchObject({ discount: 4, total: 36 }); }, 40000);
  it("£1 off is too much for a cashier alone once the bill is £5: it comes off, and says so", async () => { setCase('shrinks'); const off = vi.fn(); await open(true, setup(), { price: 5, discount: given({ type: 'fixed', value: 1 }), onRemoveDiscount: off }); expect(shown()).toContain('£5.00'); expect(off).toHaveBeenCalled(); expect(toasts.some(t => /discount was taken off/i.test(t.text))).toBe(true); expect(button(/^Add Discount$/)).toBeTruthy(); }, 40000);
  it("a manager's approval stays", async () => { setCase('stays'); await open(true, setup(), { price: 5, discount: given({ type: 'fixed', value: 1, approval: { kind: 'manager', staff_id: 's4', staff_name: 'Mo Manager', at: 'x' } }) }); expect(shown()).toContain('£4.00'); }, 40000);
});

it("a table's bill goes the same way, and the cloud is told who approved it", async () => {
  setCase('table'); await signedInBefore(); const { settleTableBill } = await import('@/lib/settleTable');
  await open(true, setup({ posSettleTable: () => ({ success: true, orders: [] }) }), { skipOrderCreation: true, existingOrderIds: ['o2'], orderType: undefined, onSettleBill: (payment) => settleTableBill({ restaurantId: 'r1', table: { id: 't1', table_number: '1' }, terminal: 1, payment }) });
  await ask(50); await tap(askManager); await approve(); await pay(true); await flush(100, 2);
  expect(invoked('posSettleTable')[0]).toMatchObject({ discount: 5, discount_approval: { kind: 'manager', staff_id: 's4' } });
}, 40000);

it("a table's whole bill taken off by a manager", async () => {
  setCase('free table'); const { settleTableBill } = await import('@/lib/settleTable');
  await open(true, setup({ posSettleTable: () => ({ success: true, orders: [] }) }), { who: mo, skipOrderCreation: true, existingOrderIds: ['o2'], orderType: undefined, onSettleBill: (payment) => settleTableBill({ restaurantId: 'r1', table: { id: 't1', table_number: '1' }, terminal: 1, payment }) });
  await ask(100); await tap(apply); await tap(/^Finish the sale$/, 100); await flush(60, 2); expect(invoked('posSettleTable')[0]).toMatchObject({ discount: 10, card_amount: 0 }); expect(paid).toHaveBeenCalledTimes(1);
}, 40000);

for (const v2 of [true, false]) describe(`Edit on an order not paid yet, ${v2 ? 'new' : 'classic'} design`, () => {
  const edit = async (much, over = {}) => {
    const r = setup({ posUpdateOrder: (a) => ({ order: { id: 'o9', ...a.updates } }) }); const { default: E } = await import('@/components/pos/OrderEditDialog.jsx');
    mount(<E open order={{ id: 'o9', restaurant_id: 'r1', order_number: 'P-009', order_source: 'pos', order_type: 'dine_in', status: 'preparing', payment_status: 'pending_payment', items: [{ menu_item_id: 'm3', name: 'Pepsi Can', price: 10, quantity: 2 }], subtotal: 20, total: 20, discount: 0, ...over }} onClose={() => {}} onUpdate={() => {}} restaurantId="r1" restaurant={r} />, { restaurant: r, v2, staff: alice, staffList: staff }); await flush(100, 2);
    fireEvent.change(document.querySelector('input[type="number"]'), { target: { value: String(much) } }); await flush(30, 1);
    fireEvent.click(document.querySelector('[role="combobox"]')); await flush(40, 1); const choice = [...document.querySelectorAll('[role="option"]')].find(o => /Staff Meal/.test(o.textContent)); fireEvent.click(choice); await flush(30, 1);
    await tap(/^Save changes$/i); await tap(/^Save Changes$/);
  };
  beforeAll(() => { Element.prototype.hasPointerCapture ||= () => false; Element.prototype.scrollIntoView ||= () => {}; });
  it('a small discount is saved', async () => { setCase('edit small'); await edit(2); expect(manager()).toBeFalsy(); expect(invoked('posUpdateOrder')[0]).toMatchObject({ updates: { discount: 2 }, discount_approval: { kind: 'limit', staff_id: 's1' } }); }, 40000);
  it('a bigger one asks a manager first', async () => { setCase('edit big'); await signedInBefore(); await edit(10); expect(invoked('posUpdateOrder')).toEqual([]); expect(manager()).toBeTruthy(); await approve(); await flush(60, 2); expect(invoked('posUpdateOrder')[0]).toMatchObject({ updates: { discount: 10 }, discount_approval: { kind: 'manager', staff_id: 's4' } }); }, 40000);
  it('taking some off an earlier discount asks nobody', async () => { setCase('edit less'); await edit(8, { discount: 10, total: 10 }); expect(manager()).toBeFalsy(); expect(invoked('posUpdateOrder')[0]).toMatchObject({ updates: { discount: 8 } }); }, 40000);
});

describe('the setting', () => {
  const settings = async (over = {}) => { const r = setup({ updateRestaurantSettings: () => ({ success: true }) }, over); const saved = vi.fn(); const { default: S } = await import('@/components/pos/DiscountLimitSettings.jsx'); mount(<S restaurantId="r1" restaurant={r} onSaved={saved} />, { restaurant: r, v2: true, staff: mo }); await flush(40, 1); return saved; };
  const chosen = () => [...document.querySelectorAll('button[aria-pressed="true"]')].map(label);
  it('10% until the shop chooses, and a tap saves another', async () => { setCase('setting'); const saved = await settings(); expect(chosen()).toEqual(['10%']); await tap(/^20%$/); expect(JSON.stringify(fx.calls)).toContain('"cashier_discount_percent":20'); expect(saved).toHaveBeenCalledWith({ cashier_discount_percent: 20 }); }, 30000);
  it('changed on another screen: the till hears of it within two minutes', async () => {
    setCase('setting fresh'); const { default: useFresh } = await import('@/lib/useFreshServiceRate.js'); const r = setup(); const heard = vi.fn(); const Till = () => { useFresh(r, heard); return null; }; mount(<Till />, { restaurant: r }); await pass(120500); expect(heard).not.toHaveBeenCalled();
    fx.data.Restaurant = [{ ...r, cashier_discount_percent: 5 }]; await pass(120500); expect(heard).toHaveBeenCalledWith(expect.objectContaining({ cashier_discount_percent: 5 }));
  }, 30000);
  it('or: always ask a manager', async () => { setCase('setting always'); const saved = await settings({ cashier_discount_percent: 5 }); expect(chosen()).toEqual(['5%']); await tap(/^Always ask a manager$/); expect(saved).toHaveBeenCalledWith({ cashier_discount_percent: 0 }); }, 30000);
});
