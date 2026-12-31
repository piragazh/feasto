import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData, verifyStaffPin } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, act, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => {
  const m = await import('./mockbase44.js');
  const functions = { invoke: async (name, args) => { m.fx.calls.push(['invoke', name, args]); const h = m.fx.fn[name]; return { data: h ? await h(args) : { success: true } }; } };
  const base44 = { ...m.base44, functions }; return { base44, default: base44 };
});
const toasts = []; vi.mock('sonner', () => { const t = (kind) => (text, opts) => { toasts.push({ kind, text: String(text), opts }); }; const toast = Object.assign(t('plain'), Object.fromEntries(['success', 'error', 'warning', 'info', 'message'].map(k => [k, t(k)]))); return { toast, Toaster: () => null }; });

const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const button = (re) => [...document.querySelectorAll('button')].filter(b => re.test((b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim()) && !b.disabled).pop();
const tap = async (re, ms = 60) => { const b = button(re); expect(b, `button ${re} in: ${shown().slice(0, 400)}`).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const invoked = (name) => fx.calls.filter(c => c[0] === 'invoke' && c[1] === name).map(c => c[2]);
const display = () => JSON.parse(localStorage.getItem('pos_customer_display') || '{}');
const printer = { centralized_printers: [{ name: 'A', enabled: true, role: 'receipt', connection_type: 'network', assigned_channels: ['pos_order'] }] };
const drinks = ['Water 500ml', 'Mango Can'].map((name, i) => ({ id: `d${i}`, restaurant_id: 'r1', name, price: 1, pos_price: 1, category: 'Drinks', is_available: true, availability_channel: 'both', customization_options: [], allergens: [] }));
let clockEntry;
const setup = ({ restaurant = {}, fn = {}, withStaff = false } = {}) => {
  fx.data = makeData(); fx.calls.length = 0; toasts.length = 0; clockEntry = null; fx.user = { id: 'u1', role: 'admin', email: 'o@x' };
  const r = makeRestaurant(restaurant); fx.data.Restaurant = [r]; fx.data.MenuItem.push(...drinks); if (withStaff) fx.data.StaffMember = staff;
  fx.fn = { restaurantData: restaurantData(fx), posVerifyStaffPin: verifyStaffPin, posCashSession: () => ({ session: null }), posCreateOrder: (a) => ({ order: { id: 'n1', ...a } }),
    posTimeClock: (a) => {
      if (a.action === 'status') return { entry: clockEntry, forgotten: null };
      if (a.action === 'clock_in') { const already = !!clockEntry; clockEntry = clockEntry || { id: 'e1', clock_in: new Date().toISOString() }; return { entry: clockEntry, already, forgotten: null }; }
      if (a.action === 'clock_out') { const e = { ...clockEntry, clock_out: new Date().toISOString() }; clockEntry = null; return { entry: e }; }
      clockEntry = { ...clockEntry, on_break_since: a.action === 'break_start' ? new Date().toISOString() : null }; return { entry: clockEntry };
    }, ...fn };
  return r;
};
const openTill = async (v2) => {
  localStorage.setItem('mealdrop.pos.newDesign', v2 ? '1' : '0');
  const { default: POSDashboard } = await import('@/pages/POSDashboard.jsx');
  mount(<POSDashboard />, { restaurant: fx.data.Restaurant[0] }); await flush(150, 3);
};
const signIn = async (num = '101') => { for (const d of num) await tap(new RegExp(`^${d}$`), 5); await tap(/^Next$/, 5); for (const d of '1111') await tap(/^1$/, 5); await flush(150, 3); };
const onSignIn = () => /Staff number/.test(shown());

beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; });
afterEach(async () => { const d = await import('@/components/pos/POSOfflineDB'); for (const o of await d.getPendingOrders()) await d.discardPendingOrder(o.offline_id); for (const p of await d.getPendingSettlements()) await d.discardPendingSettlement(p.offline_id); cleanup(); localStorage.clear(); sessionStorage.clear(); document.documentElement.removeAttribute('data-pos-v2'); expect(problems.filter(p => p.kind !== 'console.error')).toEqual([]); });

for (const v2 of [true, false]) describe(`${v2 ? 'new' : 'classic'} design`, () => {
  // ── 1. The name in the top bar ──────────────────────────────────────────────
  it('tapping the signed-in name asks first, and nothing is lost by saying no', async () => {
    setCase('name'); setup({ withStaff: true }); await openTill(v2); await signIn();
    await tap(/Currently: Alice Cashier/);
    expect(onSignIn()).toBe(false); expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    await tap(/^Stay signed in$/);
    expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(onSignIn()).toBe(false);
    await tap(/Currently: Alice Cashier/); await tap(/^Switch staff$/);
    expect(onSignIn()).toBe(true);
  }, 40000);
  it('Sign out asks first too: it needs the account password to undo', async () => {
    setCase('sign out'); setup(); await openTill(v2);
    if (v2) { const more = button(/^More/); fireEvent.pointerDown(more, { button: 0, ctrlKey: false, pointerType: 'mouse' }); fireEvent.keyDown(more, { key: 'Enter' }); await flush(80, 2); fireEvent.click([...document.querySelectorAll('[role="menuitem"]')].find(m => /Sign out/.test(m.textContent))); await flush(80, 2); }
    else await tap(/^Sign out$/);
    expect(fx.calls.some(c => c[0] === 'logout')).toBe(false);
    await tap(/^Stay signed in$/); expect(fx.calls.some(c => c[0] === 'logout')).toBe(false);
  }, 40000);

  it('a new order and a customer message get their own rows, between the menu and the screen, over neither', async () => {
    setCase('banners'); setup(); fx.data.RestaurantMessage = []; fx.data.Order[2] = { ...fx.data.Order[2], created_date: new Date(Date.now() - 60000).toISOString() };
    fx.data.Message = [{ id: 'msg1', order_id: 'o3', restaurant_id: 'r1', sender_type: 'customer', message: 'No onions please', is_read: false, created_date: new Date().toISOString() }];
    await openTill(v2); fireEvent(window, new Event('focus')); await flush(120, 3);
    const banners = [...document.querySelectorAll('[role="alert"]')]; expect(banners.some(b => /New online order/.test(b.textContent)), shown().slice(0, 300)).toBe(true); expect(banners.some(b => /Customer message/.test(b.textContent))).toBe(true);
    const menu = v2 ? document.querySelector('header') : [...document.querySelectorAll('button.border-b-2')].pop(), screen = [...document.querySelectorAll('main')].pop(); const after = Node.DOCUMENT_POSITION_FOLLOWING;
    for (const b of banners) { expect(b.className).not.toMatch(/\b(fixed|absolute)\b/); expect(menu.compareDocumentPosition(b) & after).toBeTruthy(); expect(b.compareDocumentPosition(screen) & after).toBeTruthy(); }
  }, 40000);

  // ── 2. The change to give back ──────────────────────────────────────────────
  const payTen = async (opts) => {
    const restaurant = setup(opts); const done = vi.fn();
    const { default: POSPayment } = await import('@/components/pos/POSPayment.jsx');
    mount(<POSPayment cart={[{ id: 'a', menu_item_id: 'm3', name: 'Pepsi Can', price: 6.5, quantity: 1 }]} cartTotal={6.5} onPaymentComplete={done} restaurantId="r1" restaurantName="Smoke" orderType="takeaway" posTheme="light" discount={null} restaurant={restaurant} terminal={1} {...(opts?.props || {})} />, { restaurant, v2 });
    await flush(100, 2);
    if (opts?.fn?.posValidateCoupon) { await tap(/^(Add )?Coupon$/, 100); const b = [...document.querySelectorAll('[role="dialog"] button')].filter(x => /^Apply$/.test(x.textContent.trim()) && !x.disabled).pop(); fireEvent.click(b); await flush(100, 2); }
    await tap(/^£10$/); await tap(/^Process/, 100); return done;
  };
  const paid = () => document.querySelector('[data-paid]');
  // Only a sale with a limit to check waits for the server (till-first.smoke.jsx has the rest).
  const coupon = { posGetCoupons: () => ({ coupons: [{ id: 'c1', code: 'HALF', discount_type: 'fixed', discount_value: 0.5 }] }), posValidateCoupon: () => ({ valid: true, coupon_code: 'HALF', discount_amount: 0.5 }) };
  for (const [label, printer_config] of [['no receipt printer', { centralized_printers: [] }], ['a receipt printer', printer]]) {
    it(`${label}: the change is on screen while a sale with a coupon saves, and stays until New sale`, async () => {
      setCase(label); let save; const done = await payTen({ restaurant: { printer_config }, fn: { ...coupon, posCreateOrder: (a) => new Promise(r => { save = () => r({ order: { id: 'n1', ...a } }); }) } });
      expect(paid()?.textContent).toContain('£4.00'); expect(button(/^New sale$|^New Order$/i)).toBeFalsy();      // still saving
      await act(async () => { save(); }); await flush(100, 2);
      expect(paid()?.textContent).toContain('£4.00'); expect(done).not.toHaveBeenCalled();
      expect(!!button(/^Reprint/)).toBe(printer_config === printer);
      await tap(/^New sale$|^New Order$/i); expect(done).toHaveBeenCalledTimes(1);
    }, 30000);
  }
  it('a refused sale takes the change off the screen again', async () => {
    setCase('refused'); const done = await payTen({ fn: { ...coupon, posCreateOrder: () => { const e = new Error('Request failed with status code 400'); e.data = { error: 'Price changed' }; throw e; } } });
    await flush(100, 2); expect(paid()).toBeNull(); expect(done).not.toHaveBeenCalled(); expect(toasts.some(t => /Sale NOT saved: Price changed/.test(t.text))).toBe(true);
    expect(display().status).toBe('order');
  }, 30000);
  for (const table of [false, true]) it(`a connection that hangs (${table ? 'table bill' : 'counter sale'}): kept on the till, once, and the cashier can carry on ${table ? 'after three seconds' : 'at once'}`, async () => {
    setCase('hangs'); vi.useFakeTimers({ shouldAdvanceTime: true }); const never = () => new Promise(() => {});
    try {
      const { settleTableBill } = await import('@/lib/settleTable'); const db = await import('@/components/pos/POSOfflineDB');
      const held = async () => (table ? await db.getPendingSettlements() : await db.getPendingOrders()).length; const before = await held();
      const done = await payTen({ fn: { posCreateOrder: never, posSettleTable: never }, ...(table ? { props: { skipOrderCreation: true, existingOrderIds: ['hung1'], orderType: undefined, onSettleBill: (payment) => settleTableBill({ restaurantId: 'r1', table: { id: 't1', table_number: '1' }, terminal: 1, payment }) } } : {}) });
      expect(paid()?.textContent).toContain('£3.50'); expect(await held()).toBe(before + 1); expect(!!button(/^New sale$|^New Order$/i)).toBe(!table);
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); }); await flush(100, 2); expect(button(/^New sale$|^New Order$/i)).toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(18000); }); await flush(100, 2);
      expect(await held()).toBe(before + 1); expect(invoked(table ? 'posSettleTable' : 'posCreateOrder').length).toBe(1);
      expect(paid()?.textContent).toContain('£3.50'); await tap(/^New sale$|^New Order$/i); expect(done).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  }, 60000);
  const fault = () => Object.assign(new Error('Request failed with status code 500'), { code: 'ERR_BAD_RESPONSE', status: 500, response: { status: 500, data: { error: 'Order creation failed. Please try again.' } }, data: { error: 'Order creation failed. Please try again.' } });   // as the browser gives it
  for (const table of [false, true]) it(`the server breaks while saving (${table ? 'table bill' : 'counter sale'}): kept on the till under the same id, and the cashier carries on`, async () => {
    setCase('fault'); const { settleTableBill } = await import('@/lib/settleTable'); const db = await import('@/components/pos/POSOfflineDB'); const kept = async () => (table ? await db.getPendingSettlements() : await db.getPendingOrders()); const before = (await kept()).length;
    const breaks = () => { throw fault(); };
    const done = await payTen({ fn: { posCreateOrder: breaks, posSettleTable: breaks }, ...(table ? { props: { skipOrderCreation: true, existingOrderIds: ['f1'], orderType: undefined, onSettleBill: (payment) => settleTableBill({ restaurantId: 'r1', table: { id: 't1', table_number: '1' }, terminal: 1, payment }) } } : {}) }); await flush(150, 2);
    const now = await kept(); expect(now.length).toBe(before + 1); const sentId = table ? invoked('posSettleTable')[0].settlement_id : invoked('posCreateOrder').find(a => !a.warmup).offline_id; expect(JSON.stringify(now)).toContain(sentId);
    expect(paid()?.textContent).toContain('£3.50'); expect(toasts.some(t => /NOT saved/.test(t.text))).toBe(false); expect(toasts.some(t => /kept on this till/i.test(t.text))).toBe(table); await tap(/^New sale$|^New Order$/i); expect(done).toHaveBeenCalledTimes(1);
  }, 30000);
  it('a refused sale never reads "Paid in full": the reason stays up, and trying again is the same sale', async () => {
    setCase('refused stays'); let refuse = true; const done = await payTen({ fn: { ...coupon, posCreateOrder: (a) => { if (a.warmup) return {}; if (refuse) throw Object.assign(new Error('Request failed with status code 409'), { status: 409, data: { error: 'The price for "Pepsi Can" has changed.' } }); return { order: { id: 'n1', ...a } }; } } }); await flush(120, 2);
    expect(shown()).not.toMatch(/Paid in full/i); const notice = document.querySelector('[data-not-saved]'); expect(notice.textContent).toMatch(/NOT saved/); expect(notice.textContent).toContain('The price for "Pepsi Can" has changed.');
    refuse = false; await tap(/^Try again$/, 150); const tries = invoked('posCreateOrder').filter(a => !a.warmup); expect(tries).toHaveLength(2); expect(tries[1].offline_id).toBe(tries[0].offline_id); expect(tries[1].order_number).toBe(tries[0].order_number);
    expect(document.querySelector('[data-not-saved]')).toBeNull(); await tap(/^New sale$|^New Order$/i); expect(done).toHaveBeenCalledTimes(1);
  }, 30000);
  it('or the payment can be taken off and done again', async () => {
    setCase('refused remove'); await payTen({ fn: { ...coupon, posCreateOrder: (a) => { if (a.warmup) return {}; throw Object.assign(new Error('x'), { status: 409, data: { error: 'Price changed' } }); } } }); await flush(120, 2);
    await tap(/^Remove the payment$/, 100); expect(document.querySelector('[data-not-saved]')).toBeNull(); expect(button(/^£10$/)).toBeTruthy();
  }, 30000);
  it("a table's bill shows the change as well", async () => {
    setCase('table'); let settled; const done = await payTen({ props: { skipOrderCreation: true, existingOrderIds: ['o2'], orderType: undefined, onSettleBill: async (p) => { settled = p; return { offline: false }; } } });
    expect(settled).toBeTruthy(); expect(paid()?.textContent).toContain('£3.50'); expect(done).not.toHaveBeenCalled();
  }, 30000);
  it('exact money and no printer: straight on to the next sale', async () => {
    setCase('exact'); const restaurant = setup(); const done = vi.fn(); const { default: POSPayment } = await import('@/components/pos/POSPayment.jsx');
    mount(<POSPayment cart={[{ id: 'a', menu_item_id: 'm3', name: 'Pepsi Can', price: 6.5, quantity: 1 }]} cartTotal={6.5} onPaymentComplete={done} restaurantId="r1" orderType="takeaway" posTheme="light" restaurant={restaurant} terminal={1} />, { restaurant, v2 });
    await flush(100, 2); await tap(/^Exact/); await tap(/^Process/, 150); expect(done).toHaveBeenCalledTimes(1);
  }, 30000);
  it('the customer screen shows the change', async () => {
    setCase('display'); await payTen({ restaurant: { printer_config: printer } });
    expect(display()).toMatchObject({ status: 'paid', change: 3.5 });
  }, 30000);

  // ── 4 and 5. Flip, and back to categories ───────────────────────────────────
  const till = async (restaurant) => {
    const added = []; const { default: Entry } = await import('@/components/pos/POSOrderEntry.jsx');
    const Till = () => { const [cart, setCart] = React.useState([]); return <Entry restaurantId="r1" restaurant={restaurant} cart={cart} cartTotal={0} orderType="takeaway" setOrderType={() => {}} posTheme="light" newDesign={v2} terminal={1}
      onAddItem={(i) => { added.push(i); setCart(c => [...c, { ...i, id: `${i.id}_${c.length}`, menu_item_id: i.id }]); }} onReplaceItem={() => {}} onRemoveItem={() => {}} onUpdateQuantity={() => {}} onClearCart={() => setCart([])} discount={null} onApplyDiscount={() => {}} onRemoveDiscount={() => {}} />; };
    mount(<Till />, { restaurant, v2, staff: staff[3] }); await flush(150, 3); return added;
  };
  const orderOf = (name) => document.querySelector(`[data-pos-area="${name}"]`)?.className.match(/md:order-(\d)/)?.[1];
  it('flip: order on the left, categories on the right; off = as before', async () => {
    setCase('flip'); Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    let r = setup(); await till(r); expect(orderOf('order')).toBeUndefined(); expect(orderOf('menu')).toBeUndefined(); cleanup();
    localStorage.setItem('mealdrop.pos.flipLayout', '1'); r = setup(); await till(r);
    expect([orderOf('order'), orderOf('menu'), orderOf('categories')]).toEqual(['1', '2', '3']);
  }, 30000);
  const inCategories = () => !!button(/^Box Meals/) && !!button(/^Seasonal Special/);
  it('category layout: back to the categories after each item, only when switched on', async () => {
    setCase('auto back'); let added = await till(setup({ restaurant: { pos_layout: 'category' } }));
    await tap(/^Drinks/); await tap(/Mango Can/); expect(added.length).toBe(1); expect(inCategories()).toBe(false); cleanup();
    localStorage.setItem('mealdrop.pos.backToCategories', '1'); added = await till(setup({ restaurant: { pos_layout: 'category' } }));
    await tap(/^Drinks/); await tap(/Mango Can/); expect(added.length).toBe(1); expect(inCategories()).toBe(true);
  }, 30000);
  it('an item with options goes back once it is added, not when it is opened or cancelled', async () => {
    setCase('auto back options'); localStorage.setItem('mealdrop.pos.backToCategories', '1');
    const added = await till(setup({ restaurant: { pos_layout: 'category', pos_customization_layout: v2 ? 'classic' : 'grid' } }));
    await tap(/^Box Meals/); await tap(/Smash Box Meal/, 100); await tap(/^Cancel$/); expect(inCategories()).toBe(false);
    await tap(/Smash Box Meal/, 100); await tap(/^Pepsi Max/); await tap(/^Add to (order|Cart)/, 100); expect(added.length).toBe(1); expect(inCategories()).toBe(true);
  }, 30000);
  it('other layouts keep the chosen category', async () => {
    setCase('auto back standard'); localStorage.setItem('mealdrop.pos.backToCategories', '1'); await till(setup());
    await tap(/^Drinks/); await tap(/Mango Can/); expect(button(/Smash Box Meal/)).toBeFalsy();
  }, 30000);

  // ── 6. The time clock ───────────────────────────────────────────────────────
  it('signing in with a PIN starts the shift; clocking out signs out', async () => {
    setCase('clock'); setup({ withStaff: true }); await openTill(v2); await signIn();
    expect(invoked('posTimeClock').filter(a => a.action === 'clock_in')).toEqual([expect.objectContaining({ auto: true, staff_session: 'tok-s1.sig' })]);
    expect(toasts.some(t => /^Alice clocked in at \d\d:\d\d$/.test(t.text))).toBe(true);
    await tap(/Currently: Alice Cashier/); expect(shown()).toMatch(/Clocked in · 0h 00m/);
    await tap(/^Start break$/); expect(shown()).toMatch(/On break/); await tap(/^End break$/);
    await tap(/^Clock out/, 150); expect(clockEntry).toBeNull(); expect(onSignIn()).toBe(true);
    expect(toasts.some(t => /^Alice clocked out at/.test(t.text))).toBe(true);
  }, 40000);
  it('switched off: signing in leaves the clock alone', async () => {
    setCase('clock off'); setup({ withStaff: true, restaurant: { pos_auto_clock_in: false } }); await openTill(v2); await signIn();
    expect(invoked('posTimeClock').filter(a => a.action === 'clock_in')).toEqual([]);
    await tap(/Currently: Alice Cashier/); expect(shown()).toMatch(/Not clocked in/); await tap(/^Clock in$/); expect(shown()).toMatch(/Clocked in ·/);
  }, 40000);
  it('someone with no PIN is asked, not clocked in: anyone can tap their name', async () => {
    setCase('no pin'); setup({ withStaff: true }); await openTill(v2); await tap(/Pick from a list/); await tap(/^NN/, 150);
    expect(onSignIn()).toBe(false); expect(invoked('posTimeClock').filter(a => a.action === 'clock_in')).toEqual([]);
    const ask = toasts.find(t => /not clocked in/i.test(t.text)); expect(ask).toBeTruthy(); expect(ask.opts.action.label).toBe('Clock in');
  }, 40000);
  it('a clock that cannot be reached never keeps anyone off the till', async () => {
    setCase('clock down'); setup({ withStaff: true, fn: { posTimeClock: () => { throw new Error('Network Error'); } } }); await openTill(v2); await signIn();
    expect(onSignIn()).toBe(false); expect(toasts.some(t => /not clocked in/i.test(t.text))).toBe(true);
  }, 40000);
});

// ── 3. The new style everywhere on the sales screen ───────────────────────────
describe('new design: every option layout is in the till, not the old pop-up', () => {
  for (const layout of ['classic', 'grid', 'stepped', 'fullscreen']) it(layout, async () => {
    setCase(`options ${layout}`); const restaurant = setup({ restaurant: { pos_customization_layout: layout } }); const added = [];
    const { default: Entry } = await import('@/components/pos/POSOrderEntry.jsx');
    mount(<Entry restaurantId="r1" restaurant={restaurant} cart={[]} cartTotal={0} orderType="takeaway" setOrderType={() => {}} posTheme="light" newDesign terminal={1} onAddItem={(i) => added.push(i)} onRemoveItem={() => {}} onUpdateQuantity={() => {}} onClearCart={() => {}} />, { restaurant, v2: true, staff: staff[0] }); await flush(150, 3);
    await tap(/^Naga spicy Wrap/, 100);
    expect(document.querySelector('section[aria-label^="Options for Naga"]')).toBeTruthy(); expect(document.querySelector('[role="dialog"]')).toBeNull();
    const oneAtATime = layout === 'stepped' || layout === 'fullscreen';
    await tap(/^Meal/, 300); if (oneAtATime) expect(document.querySelectorAll('section [role="group"]').length).toBe(1);
    expect(button(/^Add to order/)).toBeFalsy(); await tap(/^Water 500ml/, 300);          // the meal's drink is required
    await tap(/^Add to order £6\.99/); expect(added[0]).toMatchObject({ price: 6.99, isMeal: true, mealCustomizations: { Drink: 'Water 500ml' } });
  }, 30000);
  it('Retail layout: Tables from a takeaway sale shows what each table owes, and takes payment', async () => {
    setCase('retail tables'); const restaurant = setup({ restaurant: { pos_layout: 'retail' } }); fx.data.Order[1].payment_status = 'pending_payment'; const { default: Entry } = await import('@/components/pos/POSOrderEntry.jsx');
    mount(<Entry restaurantId="r1" restaurant={restaurant} cart={[]} cartTotal={0} orderType="takeaway" setOrderType={() => {}} posTheme="light" newDesign terminal={1} onAddItem={() => {}} onRemoveItem={() => {}} onUpdateQuantity={() => {}} onClearCart={() => {}} />, { restaurant, v2: true, staff: staff[0] }); await flush(150, 3);
    await tap(/^Tables$/, 200); expect(shown()).toContain('£2.40'); await tap(/^1.*£2\.40$/, 150); expect(shown()).toMatch(/Amount due£2\.40/);
  }, 30000);
  it('one at a time: a required question cannot be skipped, and Back returns to it', async () => {
    setCase('stepped rules'); const restaurant = setup({ restaurant: { pos_customization_layout: 'stepped' } }); const { default: Entry } = await import('@/components/pos/POSOrderEntry.jsx');
    mount(<Entry restaurantId="r1" restaurant={restaurant} cart={[]} cartTotal={0} orderType="takeaway" setOrderType={() => {}} posTheme="light" newDesign terminal={1} onAddItem={() => {}} onRemoveItem={() => {}} onUpdateQuantity={() => {}} onClearCart={() => {}} />, { restaurant, v2: true, staff: staff[0] }); await flush(150, 3);
    await tap(/^Smash Box Meal/, 100); const heading = () => document.querySelector('section [role="group"] h3').textContent;
    expect(heading()).toBe('Choose A Drink'); await tap(/^Choose A Drink$/); expect(heading()).toBe('Choose A Drink'); expect(toasts.some(t => /Choose A Drink/.test(t.text))).toBe(true);
    await tap(/^7UP/, 300); expect(heading()).toBe('Options'); await tap(/^Back$/); expect(heading()).toBe('Choose A Drink');
  }, 30000);
});

// ── A clock-out somebody forgot ───────────────────────────────────────────────
describe('labour report: finishing a forgotten shift', () => {
  const ago = (h) => new Date(Date.now() - h * 3600e3);
  const local = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const open = async (who, fn = {}) => {
    setCase('forgotten'); const restaurant = setup({ withStaff: true, fn: { posTimeClock: () => ({ entry: { id: 'e1' } }), ...fn } });
    localStorage.setItem('pos_staff_session:r1', JSON.stringify({ session: `tok-${who.id}.sig`, staff_id: who.id }));
    fx.data.TimeEntry = [{ id: 'e1', restaurant_id: 'r1', staff_id: 's1', staff_name: 'Alice Cashier', clock_in: ago(30).toISOString(), break_minutes: 0, status: 'open' }];
    const { default: Labour } = await import('@/components/pos/POSLabourReport.jsx');
    mount(<Labour restaurantId="r1" restaurant={restaurant} activeStaffMember={who} posTheme="light" />, { restaurant, v2: true, staff: who }); await flush(150, 3);
  };
  const set = (label, value) => fireEvent.change(document.querySelector(`[aria-label="${label}"]`), { target: { value } });
  it('a manager adds the finish time with a reason', async () => {
    await open(staff[3]); await tap(/^Add finish time$/); await tap(/^Save$/); expect(invoked('posTimeClock')).toEqual([]);   // nothing entered yet
    const finish = new Date(Math.floor(ago(22).getTime() / 60000) * 60000); set('Finished at', local(finish)); set('Reason', 'Forgot to clock out'); await tap(/^Save$/, 100);
    expect(invoked('posTimeClock')).toEqual([{ action: 'correct', restaurant_id: 'r1', staff_session: 'tok-s4.sig', entry_id: 'e1', clock_out: finish.toISOString(), break_minutes: 0, reason: 'Forgot to clock out' }]);
    expect(document.querySelector('[aria-label="Finished at"]')).toBeNull();
  }, 30000);
  it("the server's refusal is shown in its own words, and the form stays", async () => {
    await open(staff[3], { posTimeClock: () => { const e = new Error('Request failed with status code 403'); e.data = { error: 'Another manager must correct your own timesheet.' }; throw e; } });
    await tap(/^Add finish time$/); set('Finished at', local(ago(22))); set('Reason', 'x'); await tap(/^Save$/, 100);
    expect(toasts.some(t => t.text === 'Another manager must correct your own timesheet.')).toBe(true); expect(document.querySelector('[aria-label="Finished at"]')).toBeTruthy();
  }, 30000);
  it('a cashier does not see the button', async () => { await open(staff[0]); expect(shown()).toContain('forgot to clock out'); expect(button(/^Add finish time$/)).toBeFalsy(); }, 30000);
});
