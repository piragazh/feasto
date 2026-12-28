// Phone orders paid for when they are handed over, and refunds from the till.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, act, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => {
  const m = await import('./mockbase44.js');
  const functions = { invoke: async (name, args) => { m.fx.calls.push(['invoke', name, args]); if (m.fx.down) throw new TypeError('Failed to fetch'); const h = m.fx.fn[name]; return { data: h ? await h(args) : { success: true } }; } };
  const entities = new Proxy({}, { get: (_, n) => { const e = m.base44.entities[n]; return { ...e, filter: async (...a) => { if (m.fx.down) throw new Error('Network Error'); return e.filter(...a); } }; } });
  const base44 = { ...m.base44, functions, entities }; return { base44, default: base44 };
});
const toasts = []; vi.mock('sonner', () => { const t = (kind) => (text, opts) => { toasts.push({ kind, text: String(text), opts }); }; const toast = Object.assign(t('plain'), Object.fromEntries(['success', 'error', 'warning', 'info', 'message'].map(k => [k, t(k)]))); return { toast, Toaster: () => null }; });
const printed = []; let drawer = 0;
vi.mock('@/lib/printUtils', async (orig) => ({ ...await orig(), hasPrinterForChannel: () => true, printWithCentralizedConfig: async (o, r, c, b, opts) => { printed.push({ ...o, opts }); return { printed: [{ name: 'Till' }], failed: [], drawerOpened: !!opts?.openCashDrawer }; }, openCashDrawer: async () => { drawer += 1; return true; } }));

const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
const buttons = (re) => [...document.querySelectorAll('button,[role=menuitem]')].filter(b => re.test(label(b)) && !b.disabled);
const tap = async (re, ms = 80) => { const b = buttons(re).pop(); expect(b, `button ${re} in: ${shown().slice(0, 700)}`).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const invoked = (name) => fx.calls.filter(c => c[0] === 'invoke' && c[1] === name && !c[2]?.warmup).map(c => c[2]);
const said = () => toasts.map(t => t.text).join(' ; ');
const online = (yes) => { fx.down = !yes; window.dispatchEvent(new Event(yes ? 'online' : 'offline')); };
const db = () => import('@/components/pos/POSOfflineDB.jsx');
const by = (role) => staff.find(s => s.role === role);
const chips = { menu_item_id: 'm1', name: 'Chips', quantity: 2, price: 3, customizations: {} }, cola = { menu_item_id: 'm2', name: 'Cola', quantity: 1, price: 1.5, customizations: { Size: 'Large' } };
const order = (o = {}) => ({ id: 'o1', restaurant_id: 'r1', order_number: 'P-004', order_source: 'pos', order_type: 'takeaway', status: 'confirmed', payment_method: 'cash', payment_status: 'payment_confirmed', items: [chips, cola], subtotal: 7.5, discount: 0, total: 7.5, cash_amount: 7.5, card_amount: 0, terminal: 1, created_date: new Date(Date.now() - 6e5).toISOString(), ...o });
const phone = (o = {}) => order({ id: 'ph1', order_number: 'P-005', order_type: 'collection', pay_on: 'collection', payment_status: 'pending_payment', cash_amount: undefined, card_amount: undefined, guest_name: 'Ann', phone: '07700900123', status: 'ready_for_collection', ...o });
// As posRefund answers, worked out by the same rules.
const refund = async (a) => { const { planRefund, refundedSoFar } = await import('@/lib/pos-refund-logic.js'); const o = fx.data.Order.find(x => x.id === a.order_id); const { full, ...p } = planRefund(o, a); const r = { ...p, id: a.refund_id, at: new Date().toISOString(), reason: a.reason, note: a.note, staff_name: 'Mo', terminal: a.terminal };
  Object.assign(o, { refunds: [...(o.refunds || []), r], till_refunded: true, last_refund_at: r.at, ...(full ? { status: 'refunded' } : {}) }); o.refund_amount = refundedSoFar(o).amount; return { success: true, refund: r, order: { ...o } }; };
const setup = (orders = [], over) => {
  fx.down = false; fx.data = makeData(); fx.calls.length = 0; toasts.length = 0; printed.length = 0; drawer = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; const r = makeRestaurant(over); fx.data.Restaurant = [r]; fx.data.Order = orders;
  fx.fn = { restaurantData: restaurantData(fx), posCashSession: () => ({ session: null }), posCreateOrder: (a) => ({ order: { ...a, id: 'new1' } }), posRefund: refund,
    posSettleTable: (a) => { fx.data.Order = fx.data.Order.map(o => (a.order_ids.some(id => id === o.id || id === o.offline_id) ? { ...o, status: 'collected', payment_status: 'payment_confirmed' } : o)); return { success: true }; },
    syncOfflineOrder: (a) => { const o = phone({ ...a, id: 'synced1', status: 'confirmed' }); fx.data.Order = [...fx.data.Order, o]; return { order: o }; } };
  return r;
};
// As the POS page does: it watches the connection for every screen in it.
const mountTill = async (node, opts) => { const { useTillSync } = await import('@/components/pos/POSOfflineSyncBanner.jsx'); const Till = () => { useTillSync('r1'); return node; }; mount(<Till />, opts); await flush(150, 3); };
const board = async (restaurant, v2, who = by('manager')) => { const { default: Q } = await import('@/components/pos/POSOrderQueue.jsx'); await mountTill(<Q restaurantId="r1" posTheme="light" restaurant={restaurant} activeStaffMember={who} terminal={1} />, { restaurant, v2, staff: who }); };
const history = async (restaurant, v2, who = by('manager')) => { const { default: H } = await import('@/components/pos/POSOrderHistory.jsx'); await mountTill(<H restaurantId="r1" posTheme="light" restaurant={restaurant} />, { restaurant, v2, staff: who }); };
const pay = async (restaurant, v2, over = {}) => { const { default: P } = await import('@/components/pos/POSPayment.jsx'); const done = vi.fn(); mount(<P cart={[chips, cola]} cartTotal={7.5} onPaymentComplete={done} onBackToCart={() => {}} restaurantId="r1" restaurantName="Shop" restaurant={restaurant} orderType="phone_collection" posTheme="light" terminal={1} phoneDetails={{ name: 'Ann', phone: '07700900123' }} {...over} />, { restaurant, v2, staff: by('manager') }); await flush(120, 2); return done; };
const more = async (v2) => { if (v2) { const b = buttons(/^More actions$/).pop(); expect(b).toBeTruthy(); fireEvent.pointerDown(b, { button: 0, ctrlKey: false }); fireEvent.keyDown(b, { key: 'Enter' }); await flush(80, 2); } };

beforeAll(() => { installConsole(); Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => !fx.down }); Element.prototype.hasPointerCapture ||= () => false; Element.prototype.scrollIntoView ||= () => {}; });
beforeEach(() => { problems.length = 0; globalThis.fetch = async () => { if (fx.down) throw new TypeError('Failed to fetch'); return new Response(''); }; });
afterEach(async () => { await act(async () => { online(true); }); cleanup(); localStorage.clear(); sessionStorage.clear(); const d = await db(); for (const p of await d.getPendingSettlements()) await d.discardPendingSettlement(p.offline_id); for (const o of await d.getAllPendingUnsynced()) await d.discardPendingOrder(o.offline_id); });

for (const v2 of [true, false]) describe(`pay later, ${v2 ? 'new' : 'classic'} design`, () => {
  it('a phone order can be saved to be paid for on collection: nothing taken, drawer shut, ticket says what is owed', async () => {
    setCase('later'); const r = setup(); const done = await pay(r, v2); await tap(/^Pay on collection$/); expect(shown()).toContain('£7.50'); await tap(/^Save order, pay later$/, 200);
    const [o] = invoked('posCreateOrder'); expect(o).toMatchObject({ pay_on: 'collection', payment_status: 'pending_payment', order_type: 'collection', guest_name: 'Ann', total: 7.5 }); expect(o.card_amount).toBe(undefined); expect(o.tip_amount).toBe(undefined); expect(o.order_number).toMatch(/^P-\d{3}$/);
    expect(printed).toHaveLength(1); expect(printed[0]).toMatchObject({ pay_on: 'collection', payment_status: 'pending_payment', order_number: o.order_number }); expect(printed[0].opts.openCashDrawer).toBe(false); expect(drawer).toBe(0);
    expect(done).toHaveBeenCalledTimes(1); expect(said()).toMatch(/£7\.50 to pay on collection/); expect(shown()).not.toMatch(/Payment complete/);
  }, 30000);
  it('delivery says delivery; a counter sale has no such choice, and nor has one with details missing', async () => {
    setCase('delivery'); let r = setup(); await pay(r, v2, { orderType: 'phone_delivery', phoneDetails: { name: 'Ann', phone: '1', address: '1 High St' } }); expect(buttons(/^Pay on delivery$/)).toHaveLength(1); cleanup();
    r = setup(); await pay(r, v2, { orderType: 'takeaway' }); expect(buttons(/^Pay on/)).toHaveLength(0); cleanup();
    r = setup(); await pay(r, v2, { phoneDetails: {} }); await tap(/^Pay on collection$/); expect(buttons(/^Save order, pay later$/)).toHaveLength(0);
  }, 30000);
  it('the Orders board shows what is owed, and takes the money as it is handed over', async () => {
    setCase('take'); const r = setup([phone()]); await board(r, v2); expect(shown()).toMatch(/To pay on collection/); expect(buttons(/^(Mark )?Collected$/)).toHaveLength(0);
    await tap(/^Take payment$/, 150); expect(shown()).toContain('Ann'); expect(buttons(/^Pay on/)).toHaveLength(0); expect(shown()).not.toMatch(/details required/i);
    await tap(v2 ? /^£10$/ : /^£10$/); await tap(/^Process/, 250); const [s] = invoked('posSettleTable'); expect(s).toMatchObject({ order_ids: ['ph1'], bill_total: 7.5, card_amount: 0, terminal: 1 }); expect(s.table_id).toBe(undefined);
    expect(shown()).toMatch(/£2\.50/); expect(printed.at(-1)).toMatchObject({ order_number: 'P-005', guest_name: 'Ann' }); expect(printed.at(-1).table_number).toBe(undefined);
    await tap(/^(New sale|New Order|Done|Back to orders)$/i, 200); expect(shown()).not.toContain('P-005'); expect(problems.filter(p => p.kind !== 'console.error')).toEqual([]);
  }, 40000);
  it('while it is still being made it moves on as usual, and can be paid for early', async () => {
    setCase('early'); const r = setup([phone({ status: 'preparing' })]); await board(r, v2); expect(buttons(/^Mark ready$/i)).toHaveLength(1);
    await more(v2); await tap(/^Take payment$/, 150); await tap(v2 ? /^Exact/ : /^Exact Cash/); await tap(/^Process/, 200); expect(invoked('posSettleTable')).toHaveLength(1);
  }, 40000);
  it('with no internet: saved here, on the board, paid for, and sent in that order when it is back', async () => {
    setCase('offline'); const r = setup(); online(false); await pay(r, v2); await tap(/^Pay on collection$/); await tap(/^Save order, pay later$/, 300); expect(invoked('posCreateOrder')).toHaveLength(0); expect(said()).toMatch(/saved on this till/i); cleanup();
    await board(r, v2); await flush(200, 2); expect(shown()).toMatch(/Waiting to sync/); expect(shown()).toContain('Ann'); await tap(/^Take payment$/, 150); await tap(v2 ? /^Exact/ : /^Exact Cash/); await tap(/^Process/, 300);
    if (buttons(/^(New sale|New Order|Done)$/i).length) await tap(/^(New sale|New Order|Done)$/i, 150); expect(shown()).not.toContain('Ann'); fx.calls.length = 0;
    await act(async () => { online(true); const { triggerSync } = await import('@/components/pos/POSOfflineSyncBanner.jsx'); await triggerSync('r1', { manual: true }); }); await flush(200, 3);
    const order = fx.calls.filter(c => ['syncOfflineOrder', 'posSettleTable'].includes(c[1])).map(c => c[1]); expect(order).toEqual(['syncOfflineOrder', 'posSettleTable']); expect(invoked('syncOfflineOrder')[0]).toMatchObject({ pay_on: 'collection', payment_status: 'pending_payment' });
    expect(invoked('posSettleTable')[0].order_ids).toEqual([invoked('syncOfflineOrder')[0].offline_id]);
  }, 60000);
});

for (const v2 of [true, false]) describe(`refunds, ${v2 ? 'new' : 'classic'} design`, () => {
  it('one item charged by mistake, from History: the money, the drawer and the record', async () => {
    setCase('item'); const r = setup([order({ status: 'collected' })]); await history(r, v2); await tap(/P-004/); await tap(/^Refund$/, 120);
    expect(shown()).toContain('Cola'); await tap(/^One more Cola/); await tap(/^Charged by mistake$/); expect(shown()).toMatch(/£1\.50/); await tap(/^Refund £1\.50$/, 250);
    expect(invoked('posRefund')[0]).toMatchObject({ order_id: 'o1', items: [{ line: 1, quantity: 1 }], reason: 'charged_by_mistake', expected: 1.5, terminal: 1 }); expect(invoked('posRefund')[0].refund_id).toMatch(/^offline_/);
    expect(shown()).toMatch(/Give £1\.50 back in cash/); expect(drawer).toBe(1);
    await tap(/^Print refund slip$/, 120); expect(printed.at(-1)).toMatchObject({ order_number: 'P-004', total: 1.5, order_type: 'refund', payment_method: 'refunded_in_cash' }); expect(printed.at(-1).notes).toMatch(/REFUND/);
    await tap(/^Done$/, 200); expect(shown()).toMatch(/Refunded £1\.50/); expect(shown()).toContain('Mo');
  }, 40000);
  it('a card sale: nothing from the drawer, and it says to use the card machine; the whole order at once', async () => {
    setCase('card'); const r = setup([order({ status: 'collected', payment_method: 'card', payment_status: 'paid_card', cash_amount: 0, card_amount: 8.5, tip_amount: 1, tip_method: 'card' })]); await history(r, v2); await tap(/P-004/); await tap(/^Refund$/, 120);
    await tap(/^Whole order$/); expect(shown()).toMatch(/£1\.00 tip/); await tap(/^Problem with the food$/); await tap(/^Refund £8\.50$/, 250); expect(invoked('posRefund')[0]).toMatchObject({ full: true, expected: 8.5 }); expect(shown()).toMatch(/Refund £8\.50 on the card machine/); expect(drawer).toBe(0);
  }, 40000);
  it('paid part in cash, part by card, with a tip: what was paid, which way it all goes back, and History says so', async () => {
    setCase('split'); const r = setup([order({ status: 'collected', payment_status: 'payment_confirmed', cash_amount: 2, card_amount: 6.5, tip_amount: 1 })]); await history(r, v2); await tap(/P-004/); await tap(/^Refund$/, 120); expect(shown()).toContain('£8.50 paid, with a £1.00 tip');
    await tap(/^One more Cola/); await tap(/^Charged by mistake$/); await tap(/^Refund £1\.50$/, 250); await tap(/^Done$/, 200);
    await tap(/^Refund$/, 120); await tap(/^Whole order$/); expect(shown()).toContain('Give £2.00 back in cash, and refund £5.00 on the card machine, including the £1.00 tip.'); await tap(/^Problem with the food$/); await tap(/^Refund £7\.00$/, 250); await tap(/^Done$/, 200);
    expect(shown()).toMatch(/Refunded £1\.50 on the card: 1× Cola/); expect(shown()).toMatch(/Refunded £2\.00 in cash and £5\.00 on the card/);
  }, 40000);
  it('any amount, on the keypad, but no more than was paid; "Other" has to be explained', async () => {
    setCase('amount'); const r = setup([order({ status: 'collected' })]); await history(r, v2); await tap(/P-004/); await tap(/^Refund$/, 120); await tap(/^Other amount$/); for (const k of ['8', '0', '0']) await tap(new RegExp(`^${k}$`)); expect(shown()).toMatch(/Only £7\.50 is left/); expect(buttons(/^Refund £/)).toHaveLength(0);
    await tap(/^(Clear|CLR)$/); for (const k of ['2', '0', '0']) await tap(new RegExp(`^${k}$`)); await tap(/^(Done|OK)$/); expect(document.activeElement?.textContent).toBe('Charged by mistake'); await tap(/^Other$/); expect(buttons(/^Refund £2\.00$/)).toHaveLength(0); expect(shown()).toMatch(/Write what it is for/); fireEvent.change(document.querySelector('textarea'), { target: { value: 'Waited too long' } }); await flush(40, 1); await tap(/^Refund £2\.00$/, 250); expect(invoked('posRefund')[0]).toMatchObject({ amount: 2, reason: 'other', note: 'Waited too long' });
    await tap(/^Done$/, 200); await tap(/^Refund$/, 120); await tap(/^One more Cola/); for (let i = 0; i < 2 && buttons(/^One more Chips/).length; i++) await tap(/^One more Chips/); expect(shown()).toMatch(/Only £5\.50 is left/);
  }, 40000);
  it('from the Orders board, while it is being made: the kitchen is told, the board shows what is left, and it can no longer be voided', async () => {
    setCase('board'); const r = setup([order({ status: 'preparing' })]); await board(r, v2); await more(v2); await tap(/^Refund$/, 120); await tap(/^One more Cola/); await tap(/^Charged by mistake$/); await tap(/^Refund £1\.50$/, 250); expect(shown()).toMatch(/Tell the kitchen.*1× Cola/); await tap(/^Done$/, 300);
    expect(shown()).not.toContain('Cola'); expect(shown()).toContain('Chips'); expect(shown()).toMatch(/£1\.50 refunded/i); await more(v2); expect(buttons(/^Void( order)?$/i)).toHaveLength(0); expect(buttons(/^Edit/)).toHaveLength(0); expect(buttons(/^Refund$/)).toHaveLength(1);
  }, 40000);
  it('a cashier needs a manager; an unpaid order and one paid online have no refund', async () => {
    setCase('who'); let r = setup([order({ status: 'collected' })]); await history(r, v2, by('cashier')); await tap(/P-004/); await tap(/^Refund$/, 120); expect(shown()).toMatch(/manager/i); expect(shown()).not.toMatch(/Whole order/); cleanup();
    for (const o of [phone({ order_number: 'P-004' }), order({ order_source: 'online', payment_method: 'card', payment_intent_id: 'pi_1' }), order({ status: 'cancelled' })]) { r = setup([o]); await history(r, v2); await tap(/P-004/); expect(buttons(/^Refund$/), JSON.stringify(o.status)).toHaveLength(0); cleanup(); }
  }, 40000);
  it('no internet: it says so, and gives nothing', async () => {
    setCase('off'); const r = setup([order({ status: 'collected' })]); await history(r, v2); await tap(/P-004/); await tap(/^Refund$/, 120); await act(async () => { online(false); }); await tap(/^Whole order$/); await tap(/^Charged by mistake$/); expect(shown()).toMatch(/need the internet/i); expect(buttons(/^Refund £/)).toHaveLength(0);
  }, 40000);
  it('the server says no: the reason stays up, and the same refund is sent again, not a second one', async () => {
    setCase('refused'); const r = setup([order({ status: 'collected' })]); let first = true; fx.fn.posRefund = (a) => { if (first) { first = false; throw Object.assign(new Error('Request failed with status code 500'), { status: 500, data: { error: 'The refund could not be saved. Nothing has been refunded: please try again.' } }); } return refund(a); };
    await history(r, v2); await tap(/P-004/); await tap(/^Refund$/, 120); await tap(/^Whole order$/); await tap(/^Charged by mistake$/); await tap(/^Refund £7\.50$/, 200); expect(shown()).toMatch(/could not be saved/); expect(drawer).toBe(0);
    await tap(/^Refund £7\.50$/, 250); const ids = invoked('posRefund').map(a => a.refund_id); expect(ids).toHaveLength(2); expect(ids[0]).toBe(ids[1]); expect(shown()).toMatch(/Give £7\.50 back in cash/);
  }, 40000);
});

for (const v2 of [true, false]) describe(`the day's figures, ${v2 ? 'new' : 'classic'} design`, () => {
  const given = (over = {}) => ({ id: 'r1', at: new Date().toISOString(), amount: 1.5, tip: 0, cash: 1.5, card: 0, items: [{ line: 1, name: 'Cola', quantity: 1, amount: 1.5 }], reason: 'charged_by_mistake', staff_name: 'Mo', terminal: 1, ...over });
  const old = order({ id: 'old', order_number: 'P-050', status: 'refunded', created_date: '2026-01-05T10:00:00.000Z', refunds: [given({ id: 'r2', amount: 7.5, cash: 7.5, items: [] })], till_refunded: true, refund_amount: 7.5 });
  it('End of day: refunds given today come off today, whichever day the sale was', async () => {
    setCase('eod'); const r = setup([order({ status: 'collected', refunds: [given()], till_refunded: true, refund_amount: 1.5 }), order({ id: 'o2', order_number: 'P-006', status: 'collected' }), old]); const { default: E } = await import('@/components/pos/POSEndOfDay.jsx');
    await mountTill(<E restaurantId="r1" restaurant={r} posTheme="light" />, { restaurant: r, v2, staff: by('manager') }); await flush(100, 2); const t = shown();
    expect(t).toMatch(/Total Sales\s*£6\.00/); expect(t).toMatch(/Refunds given \(2\).{0,40}£9\.00/); expect(t).toContain('P-004'); expect(t).toContain('P-050'); expect(t).toContain('Charged by mistake'); expect(t).toContain('Mo');
  }, 30000);
  it('Reports and History agree with it', async () => {
    setCase('reports'); const orders = [order({ status: 'collected', refunds: [given()], till_refunded: true, refund_amount: 1.5 }), order({ id: 'o2', order_number: 'P-006', status: 'collected' })]; let r = setup(orders); const { default: R } = await import('@/components/pos/POSReports.jsx');
    await mountTill(<R restaurantId="r1" posTheme="light" />, { restaurant: r, v2, staff: by('manager') }); await flush(150, 2); expect(shown()).toContain('£13.50'); expect(shown()).toMatch(/Refunds.{0,40}£1\.50/); cleanup();
    r = setup(orders); await history(r, v2); expect(shown()).toMatch(/Revenue\s*£13\.50/);
  }, 30000);
});
