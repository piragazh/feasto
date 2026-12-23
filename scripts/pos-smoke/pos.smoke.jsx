import { describe, it, vi, beforeAll, afterAll, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, verifyStaffPin, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, crashed, buttonByText, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });
vi.mock('@/lib/AuthContext', async (orig) => { const m = await orig(); const { fx: f } = await import('./mockbase44.js'); return { ...m, useAuth: () => ({ user: f.user, isLoadingAuth: false, isAuthenticated: !!f.user }) }; });

const results = [];
const LOCKED = ['MenuItem', 'Coupon', 'StaffMember', 'StaffPayRate', 'Order', 'RestaurantTable', 'Customer', 'Promotion', 'MealDeal', 'DeliveryZone', 'NotificationTemplate', 'RestaurantMessage', 'SharedFile', 'Screen', 'ScreenCommandLog', 'MediaFile', 'PromotionalContent', 'MediaWallContent', 'MediaWallPlaylist', 'LayoutTemplate', 'WidgetConfiguration', 'WidgetLayout'];
const READ_LOCKED = ['StaffMember', 'StaffPayRate', 'Coupon', 'Customer'];
const directHits = [];   // browser writes/reads that would be refused once the tables are locked
const admin = { id: 'u1', email: 'owner@example.com', role: 'admin', full_name: 'Owner' };
const manager = { id: 'u2', email: 'tilbury@example.com', role: 'user', full_name: 'Tilbury' };
beforeAll(() => { installConsole(); });
afterEach(() => {
  for (const c of fx.calls) {
    if (['create', 'update', 'delete', 'bulkCreate'].includes(c[0]) && LOCKED.includes(c[1])) directHits.push(`${c[0]} ${c[1]}`);
    if (c[0] === 'read' && READ_LOCKED.includes(c[1])) directHits.push(`read ${c[1]}`);
  }
  cleanup(); localStorage.clear(); sessionStorage.clear(); document.documentElement.removeAttribute('data-pos-v2');
});
afterAll(async () => {
  results.push({ name: 'no browser write to menu/coupon/staff/pay-rate/order/table/customer tables, no browser read of staff, pay rates, coupons or customers', ok: directHits.length === 0, extra: [...new Set(directHits)].join(', ') });
  const fs = await import('node:fs'); fs.writeFileSync('/tmp/pos-smoke-out.json', JSON.stringify({ results, problems }, null, 1));
});
function reset(over = {}) {
  fx.data = makeData(); fx.calls.length = 0; fx.user = over.user || admin;
  fx.fn = { posVerifyStaffPin: verifyStaffPin, restaurantData: restaurantData(fx) };
  if (over.restaurant) fx.data.Restaurant = [over.restaurant];
  if (over.staff) fx.data.StaffMember = over.staff;
  fx.data.RestaurantManager = [{ id: 'rm', user_email: manager.email, is_active: true, restaurant_ids: ['r1'] }];
}
function note(name, ok, extra = '') { results.push({ name, ok, extra }); }
const invokes = (name) => fx.calls.filter(c => c[0] === 'invoke' && c[1] === name);
const TABS = ['Orders', 'Queue', 'Messages', 'Tables', 'Waitlist', 'Payment', 'Kitchen', 'History', 'Reports', 'End of Day', 'Staff', 'Settings'];
const tabBar = () => TABS.filter(l => [...document.querySelectorAll('button.border-b-2')].some(b => (b.textContent || '').replace(/\s+/g, ' ').trim().replace(/\d+$/, '') === l));
async function press(text) { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === text && !x.disabled); if (b) { fireEvent.click(b); await flush(40, 1); } return !!b; }
async function loginByNumber(num, pin = '1111') { for (const d of num) await press(d); await press('Next'); for (const d of pin) await press(d); await flush(150, 3); }
const typeInto = (el, value) => fireEvent.change(el, { target: { value } });

describe('owner with no staff: every tab', () => {
  for (const theme of ['dark', 'light']) it(`classic ${theme}`, async () => {
    reset(); localStorage.setItem('pos_theme', theme); setCase(`owner ${theme}`);
    const { default: POSDashboard } = await import('@/pages/POSDashboard.jsx');
    const r = mount(<POSDashboard />, { restaurant: makeRestaurant() }); await flush(150, 3);
    note(`owner ${theme}: all 12 tabs`, tabBar().length === 12, tabBar().join(','));
    for (const tab of TABS) { setCase(`owner ${theme}/${tab}`); const b = buttonByText(document.body, tab); if (b) { fireEvent.click(b); await flush(100, 3); } note(`owner ${theme} / ${tab} mounts`, !!b && !crashed(r.container)); }
  }, 60000);
  it('new design primary nav', async () => {
    reset(); localStorage.setItem('mealdrop.pos.newDesign', '1'); setCase('owner v2');
    const { default: POSDashboard } = await import('@/pages/POSDashboard.jsx');
    const r = mount(<POSDashboard />, { restaurant: makeRestaurant() }); await flush(150, 3);
    const nav = document.querySelector('nav[aria-label="POS sections"]');
    for (const b of nav ? [...nav.querySelectorAll('button')].slice(0, 4) : []) { fireEvent.click(b); await flush(100, 3); note(`v2 / ${b.getAttribute('aria-label')}`, !crashed(r.container)); }
    note('v2 nav present', !!nav);
  }, 40000);
  it('the POS will not open "with no staff" when the staff list cannot load', async () => {
    reset({ staff }); setCase('staff list fails');
    fx.fn.restaurantData = () => { const e = new Error('Request failed with status code 500'); e.response = { status: 500, data: { error: 'down' } }; throw e; };
    const { default: POSDashboard } = await import('@/pages/POSDashboard.jsx');
    mount(<POSDashboard />, { restaurant: makeRestaurant() }); await flush(150, 3);
    note('staff list failure does not open every screen', tabBar().length === 0, tabBar().join(','));
  }, 30000);
});

describe('staff sign-in is required and screens follow the role', () => {
  const want = {
    '101': ['Orders', 'Queue', 'Messages', 'Tables', 'Waitlist', 'Payment', 'Kitchen', 'History', 'End of Day', 'Staff'],
    '102': ['Orders', 'Queue', 'Messages', 'Tables', 'Waitlist', 'Kitchen', 'History', 'Staff'],
    '103': ['Queue', 'Kitchen', 'Staff'],
    '104': TABS,
  };
  for (const [num, tabs] of Object.entries(want)) it(`staff ${num}`, async () => {
    reset({ staff, user: manager }); setCase(`login ${num}`);
    const { default: POSDashboard } = await import('@/pages/POSDashboard.jsx');
    const r = mount(<POSDashboard />, { restaurant: makeRestaurant() }); await flush(150, 3);
    note(`login ${num}: sign-in shown, no skip`, /Who's working today/.test(document.body.textContent) && !/Continue as manager|continue without logging in/i.test(document.body.textContent));
    await loginByNumber(num);
    const got = tabBar();
    note(`login ${num}: tabs = ${tabs.length}`, JSON.stringify(got) === JSON.stringify(tabs) && !crashed(r.container), got.join(','));
    if (num === '103') note('kitchen staff land on the kitchen display', /All stations|Recall/i.test(document.querySelector('main')?.textContent || ''));
    if (num === '101') {
      fireEvent.click(buttonByText(document.body, 'End of Day')); await flush(120, 3);
      note('cashier End of Day: drawer shown, Z-report hidden', !/End of Day Report/.test(document.querySelector('main')?.textContent || ''));
      fireEvent.click(buttonByText(document.body, 'Staff')); await flush(120, 3);
      note('cashier Staff tab: no team management', !/Add Staff|Staff Management/i.test(document.querySelector('main')?.textContent || ''));
    }
  }, 40000);
  it('pick from list: PIN still required', async () => {
    reset({ staff, user: manager }); setCase('list login');
    const { default: POSDashboard } = await import('@/pages/POSDashboard.jsx');
    mount(<POSDashboard />, { restaurant: makeRestaurant() }); await flush(150, 3);
    fireEvent.click(buttonByText(document.body, 'Pick from a list instead')); await flush(60, 1);
    fireEvent.click([...document.querySelectorAll('button')].find(b => /Alice/.test(b.textContent))); await flush(120, 3);
    note('list: Alice is asked for a PIN', /Enter PIN for Alice/.test(document.body.textContent) && tabBar().length === 0);
    for (const d of '1111') await press(d); await flush(150, 3);
    note('list: Alice in with the right PIN', tabBar().includes('Payment') && !tabBar().includes('Settings'), tabBar().join(','));
  }, 30000);
  it('list: staff with no PIN set', async () => {
    reset({ staff, user: manager }); setCase('list no pin');
    const { default: POSDashboard } = await import('@/pages/POSDashboard.jsx');
    mount(<POSDashboard />, { restaurant: makeRestaurant() }); await flush(150, 3);
    fireEvent.click(buttonByText(document.body, 'Pick from a list instead')); await flush(60, 1);
    fireEvent.click([...document.querySelectorAll('button')].find(b => /Nopin/.test(b.textContent))); await flush(150, 3);
    note('list: no-PIN staff member gets in with a session', tabBar().length > 0 && /tok-s5/.test(JSON.stringify(localStorage)), tabBar().join(','));
  }, 30000);
});

describe('actions follow the role', () => {
  const entry = async (who, cart) => {
    const restaurant = makeRestaurant();
    const { default: POSOrderEntry } = await import('@/components/pos/POSOrderEntry.jsx');
    return mount(<POSOrderEntry restaurantId="r1" cart={cart} terminal={1} onAddItem={() => {}} onRemoveItem={() => {}} onUpdateQuantity={() => {}} onClearCart={() => {}} onReplaceItem={() => {}} cartTotal={2.4} orderType="takeaway" setOrderType={() => {}} posTheme="dark" restaurant={restaurant} discount={null} onApplyDiscount={() => {}} onRemoveDiscount={() => {}} />, { restaurant, staff: who });
  };
  const cart = [{ id: 'm3_1', menu_item_id: 'm3', name: 'Pepsi Can', price: 1.2, quantity: 2 }];
  it('Charge: waiter needs a manager, cashier goes to payment', async () => {
    reset(); setCase('charge waiter');
    await entry(staff[1], cart); await flush(150, 3);
    fireEvent.click(buttonByText(document.body, 'Charge')); await flush(100, 2);
    note('waiter: Charge -> manager override', /can.t take payment/.test(document.body.textContent));
    cleanup(); setCase('charge cashier');
    await entry(staff[0], cart); await flush(150, 3);
    fireEvent.click(buttonByText(document.body, 'Charge')); await flush(120, 3);
    note('cashier: Charge -> payment screen', /Exact Cash|Quick cash|Amount due/.test(document.body.textContent) && !/can.t take payment/.test(document.body.textContent));
  }, 30000);
  it('No Sale', async () => {
    reset(); setCase('nosale cashier');
    const { default: POSNoSaleButton } = await import('@/components/pos/POSNoSaleButton.jsx');
    mount(<POSNoSaleButton restaurant={makeRestaurant()} isDark t={{}} />, { restaurant: makeRestaurant(), staff: staff[0] }); await flush(50, 1);
    fireEvent.click(buttonByText(document.body, 'No Sale')); await flush(50, 1);
    fireEvent.click(buttonByText(document.body, 'Open Drawer')); await flush(150, 2);
    note('cashier No Sale -> recorded via posCashSession', invokes('posCashSession')[0]?.[2]?.action === 'no_sale');
    cleanup(); reset(); setCase('nosale waiter');
    mount(<POSNoSaleButton restaurant={makeRestaurant()} isDark t={{}} />, { restaurant: makeRestaurant(), staff: staff[1] }); await flush(50, 1);
    fireEvent.click(buttonByText(document.body, 'No Sale')); await flush(50, 1);
    fireEvent.click(buttonByText(document.body, 'Open Drawer')); await flush(100, 2);
    note('waiter No Sale -> manager override first', /can.t open the drawer without a sale/.test(document.body.textContent) && invokes('posCashSession').length === 0);
  }, 30000);
  it('table screen: waiter void asks for a manager', async () => {
    reset(); setCase('tables waiter');
    const { default: POSTablesView } = await import('@/components/pos/POSTablesView.jsx');
    const r = mount(<POSTablesView restaurantId="r1" posTheme="dark" restaurant={makeRestaurant()} onStartOrder={() => {}} />, { restaurant: makeRestaurant(), staff: staff[1] }); await flush(150, 3);
    const t1 = [...document.querySelectorAll('div')].filter(d => /^\s*1\s*1 order/.test(d.textContent)).pop();
    if (t1) { fireEvent.click(t1); await flush(120, 2); }
    const v = buttonByText(document.body, 'Void', true); if (v) { fireEvent.click(v); await flush(100, 2); }
    note('tables: waiter Void -> manager override', /can.t void an order/.test(document.body.textContent) && !crashed(r.container), `table=${!!t1} void=${!!v}`);
  }, 30000);
});

describe('option sheets with the old empty group', () => {
  for (const v2 of [false, true]) for (const cl of ['classic', 'stepped', 'grid', 'fullscreen']) it(`${cl} ${v2 ? 'v2' : 'classic'}`, async () => {
    const restaurant = makeRestaurant({ pos_customization_layout: cl }); reset({ restaurant });
    const name = `options ${cl} ${v2 ? 'v2' : 'classic'}`; setCase(name);
    const before = problems.length;
    const { default: POSOrderEntry } = await import('@/components/pos/POSOrderEntry.jsx');
    const added = [];
    mount(<POSOrderEntry restaurantId="r1" cart={[]} terminal={1} onAddItem={(i) => added.push(i)} onRemoveItem={() => {}} onUpdateQuantity={() => {}} onClearCart={() => {}} onReplaceItem={() => {}} cartTotal={0} orderType="takeaway" setOrderType={() => {}} posTheme="dark" restaurant={restaurant} discount={null} onApplyDiscount={() => {}} onRemoveDiscount={() => {}} newDesign={v2} />, { restaurant, v2 });
    await flush(150, 3);
    const cat = buttonByText(document.body, 'Box Meals'); if (cat) { fireEvent.click(cat); await flush(60, 1); }
    const tile = [...document.querySelectorAll('button, [role="button"]')].find(b => /Smash Box Meal/.test(b.textContent)); if (tile) { fireEvent.click(tile); await flush(100, 2); }
    const find = (re) => [...document.querySelectorAll('button, [role="button"], label')].find(b => re.test(b.textContent) && b.textContent.length < 60);
    let d0 = false, c0 = false;
    for (let i = 0; i < 7 && added.length === 0; i++) {
      const d = !d0 && find(/Pepsi Max 330ml Can/); if (d) { fireEvent.click(d); d0 = true; await flush(40, 1); }
      const c = !c0 && find(/Add extra Cheese/); if (c) { fireEvent.click(c); c0 = true; await flush(40, 1); }
      const btns = [...document.querySelectorAll('button')].filter(b => !b.disabled && !/Cheese|Pepsi|7UP|Plain/.test(b.textContent)).reverse();
      const add = btns.find(b => /^(Add|Add to order|Add to cart|Confirm|Done|Update)/i.test(b.textContent.trim()) || /Add to Cart/.test(b.textContent));
      const nxt = btns.find(b => /^(Next|Continue|Skip)/i.test(b.textContent.trim()));
      if (add && (c0 || !nxt)) { fireEvent.click(add); await flush(60, 1); continue; }
      if (nxt) { fireEvent.click(nxt); await flush(60, 1); }
    }
    const line = added[0];
    note(`${name}: drink + extra cheese = 10.79`, !!line && Math.abs(Number(line.price) - 10.79) < 0.001, line ? `price=${line.price}` : '');
    note(`${name}: no console errors`, problems.length === before, problems.slice(before).map(p => p.msg.slice(0, 80)).join(' | '));
  }, 30000);
});

describe('payment: one sale, one order', () => {
  const cart = [{ id: 'm3_1', menu_item_id: 'm3', name: 'Pepsi Can', price: 1.2, quantity: 2 }];
  const pay = async (v2) => {
    const { default: POSPayment } = await import('@/components/pos/POSPayment.jsx');
    const restaurant = makeRestaurant();
    mount(<POSPayment cart={cart} cartTotal={2.4} onPaymentComplete={() => {}} restaurantId="r1" restaurantName="Smoke" orderType="takeaway" posTheme="dark" discount={null} restaurant={restaurant} terminal={1} />, { restaurant, v2 });
    await flush(150, 3);
    const cash = buttonByText(document.body, 'Cash'); if (cash) { fireEvent.click(cash); await flush(60, 1); }
    const exact = [...document.querySelectorAll('button')].find(b => /^(Exact|£2\.40)/.test(b.textContent.trim())); if (exact) { fireEvent.click(exact); await flush(60, 1); }
    const go = [...document.querySelectorAll('button')].reverse().find(b => /^Process £/.test(b.textContent.trim()) && !b.disabled); if (go) { fireEvent.click(go); await flush(200, 4); }
  };
  for (const v2 of [false, true]) it(`online sale ${v2 ? 'v2' : 'classic'}`, async () => {
    reset(); setCase(`pay ${v2}`);
    fx.fn.posCreateOrder = (a) => ({ success: true, order: { id: 'oNew', ...a } });
    await pay(v2);
    const a = invokes('posCreateOrder')[0]?.[2];
    note(`pay ${v2 ? 'v2' : 'classic'}: P-number, cash, £2.40, offline_id`, !!a && /^P-\d{3}$/.test(a.order_number) && a.payment_method === 'cash' && Math.abs(a.total - 2.4) < 0.001 && /^offline_/.test(a.offline_id || ''));
  }, 30000);
  it('reply lost -> queued offline under the same key', async () => {
    reset(); setCase('pay timeout');
    fx.fn.posCreateOrder = () => { throw new Error('Request timed out'); };
    await pay(false);
    const sent = invokes('posCreateOrder')[0]?.[2]?.offline_id;
    const { getPendingOrders } = await import('@/components/pos/POSOfflineDB.jsx');
    const ids = ((await getPendingOrders('r1')) || []).map(p => p.offline_id);
    note('timeout: queued with the key it was first sent with', !!sent && ids.includes(sent));
  }, 30000);
});

describe('menu, coupons and staff are written through restaurantData', () => {
  it('POS staff editor: add a member with a PIN', async () => {
    reset({ staff, user: manager }); setCase('pos staff add');
    const { default: POSStaffManager } = await import('@/components/pos/POSStaffManager.jsx');
    const r = mount(<POSStaffManager restaurantId="r1" posTheme="dark" currentUser={manager} canManage />, { restaurant: makeRestaurant(), staff: staff[3] }); await flush(150, 3);
    note('staff list loads through restaurantData', invokes('restaurantData').some(c => c[2].action === 'list_staff') && /Alice/.test(document.body.textContent) && !crashed(r.container));
    const add = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Add'); if (add) { fireEvent.click(add); await flush(80, 2); }
    const inputs = [...document.querySelectorAll('[role="dialog"] input')];
    const byPh = (ph) => inputs.find(i => i.getAttribute('placeholder') === ph);
    if (byPh('Jane Smith')) typeInto(byPh('Jane Smith'), 'Dee New');
    if (byPh('1234')) typeInto(byPh('1234'), '4821');
    const save = [...document.querySelectorAll('[role="dialog"] button')].find(b => /^(Save|Add|Create)/i.test(b.textContent.trim())); if (save) { fireEvent.click(save); await flush(120, 2); }
    const w = invokes('restaurantData').find(c => c[2].action === 'write');
    note('add staff -> restaurantData create StaffMember with the PIN (hashed by the server)', w?.[2]?.entity === 'StaffMember' && w?.[2]?.op === 'create' && w?.[2]?.data?.pin === '4821' && w?.[2]?.data?.restaurant_id === 'r1', `add=${!!add} save=${!!save} ${JSON.stringify(w?.[2] || {}).slice(0, 120)}`);
  }, 30000);
  it('POS staff editor: edit shows "leave blank to keep"', async () => {
    reset({ staff, user: manager }); setCase('pos staff edit');
    const { default: POSStaffManager } = await import('@/components/pos/POSStaffManager.jsx');
    mount(<POSStaffManager restaurantId="r1" posTheme="dark" currentUser={manager} canManage />, { restaurant: makeRestaurant(), staff: staff[3] }); await flush(150, 3);
    const alice = [...document.querySelectorAll('button')].find(b => /Alice Cashier/.test(b.textContent)); if (alice) { fireEvent.click(alice); await flush(80, 2); }
    const edit = [...document.querySelectorAll('button')].find(b => /^Edit/.test(b.getAttribute('aria-label') || ''));
    if (edit) { fireEvent.click(edit); await flush(80, 2); }
    note('edit staff: PIN field says leave blank to keep', !!edit && /leave blank to keep the current PIN/.test(document.body.textContent), `alice=${!!alice} edit=${!!edit}`);
  }, 30000);
  it('Restaurant Dashboard staff screen', async () => {
    reset({ staff, user: manager }); setCase('dashboard staff');
    const { default: StaffManagement } = await import('@/components/restaurant/StaffManagement.jsx');
    const r = mount(<StaffManagement restaurantId="r1" />, { restaurant: makeRestaurant() }); await flush(150, 3);
    note('Restaurant Dashboard staff screen loads through restaurantData', !crashed(r.container) && invokes('restaurantData').some(c => c[2].action === 'list_staff'));
  }, 30000);
  it('Restaurant Dashboard coupons and menu screens mount', async () => {
    reset({ user: manager }); setCase('dashboard coupons');
    const { default: CouponsManagement } = await import('@/components/restaurant/CouponsManagement.jsx');
    const r = mount(<CouponsManagement restaurantId="r1" />, { restaurant: makeRestaurant() }); await flush(150, 3);
    note('coupons screen mounts', !crashed(r.container) && /TEN/.test(document.body.textContent));
    cleanup(); setCase('dashboard menu');
    const { default: MenuManagement } = await import('@/components/restaurant/MenuManagement.jsx');
    const r2 = mount(<MenuManagement restaurantId="r1" />, { restaurant: makeRestaurant() }); await flush(200, 3);
    note('menu screen mounts', !crashed(r2.container) && /Smash Box Meal|Pepsi/.test(document.body.textContent));
  }, 30000);
  it('labour report reads pay rates through restaurantData', async () => {
    reset({ staff, user: manager }); setCase('labour');
    const { default: POSLabourReport } = await import('@/components/pos/POSLabourReport.jsx');
    const r = mount(<POSLabourReport restaurantId="r1" restaurant={makeRestaurant()} activeStaffMember={staff[3]} posTheme="dark" />, { restaurant: makeRestaurant() }); await flush(150, 3);
    note('labour report mounts, pay rates via restaurantData', !crashed(r.container) && invokes('restaurantData').some(c => c[2].action === 'list_pay_rates'));
  }, 30000);
});

describe('stage 3: orders, tables, customers and coupons go through restaurantData', () => {
  it('KDS bump saves through restaurantData', async () => {
    reset({ user: manager }); setCase('kds bump');
    const { default: KDS } = await import('@/components/kds/KitchenDisplaySystem.jsx');
    const r = mount(<KDS restaurant={makeRestaurant()} />, { restaurant: makeRestaurant() }); await flush(150, 3);
    note('KDS warms restaurantData on open', invokes('restaurantData').some(c => c[2].warmup));
    const bump = [...document.querySelectorAll('button')].find(b => /^(Start|Accept|Bump|Ready|Preparing|Mark ready|Done)/i.test(b.textContent.trim()));
    if (bump) { fireEvent.click(bump); await flush(150, 2); }
    const w = invokes('restaurantData').find(c => c[2].action === 'write');
    note('KDS: ticket change -> restaurantData Order update', !crashed(r.container) && w?.[2]?.entity === 'Order' && w?.[2]?.op === 'update', `bump=${bump?.textContent?.trim()?.slice(0, 20)} ${JSON.stringify(w?.[2] || {}).slice(0, 100)}`);
  }, 30000);
  it('seating a table saves through restaurantData', async () => {
    reset({ user: manager }); setCase('seat');
    const { default: SeatTableDialog } = await import('@/components/pos/SeatTableDialog.jsx');
    mount(<SeatTableDialog open onClose={() => {}} table={makeData().RestaurantTable[1]} onSeated={() => {}} onStartOrder={() => {}} isDark />, { restaurant: makeRestaurant(), staff: staff[3] }); await flush(100, 2);
    const go = [...document.querySelectorAll('[role="dialog"] button')].reverse().find(b => /^Seat/i.test(b.textContent.trim()) && !b.disabled);
    if (go) { fireEvent.click(go); await flush(150, 2); }
    const w = invokes('restaurantData').find(c => c[2].action === 'write');
    note('seat table -> restaurantData RestaurantTable update', w?.[2]?.entity === 'RestaurantTable' && w?.[2]?.op === 'update' && w?.[2]?.id === 't2', `go=${!!go}`);
  }, 30000);
  it('guest checkout coupon lookup', async () => {
    reset({ user: null }); setCase('checkout coupon');
    const { default: DiscountCodeInput } = await import('@/components/checkout/DiscountCodeInput.jsx');
    const r = mount(<DiscountCodeInput restaurantId="r1" subtotal={20} cartItems={[]} appliedCoupons={[]} onCouponApply={() => {}} onPromotionApply={() => {}} appliedPromotions={[]} />, { restaurant: makeRestaurant() }); await flush(80, 1);
    const input = document.querySelector('input'); if (input) fireEvent.change(input, { target: { value: 'ten' } });
    const apply = [...document.querySelectorAll('button')].find(b => /Apply/i.test(b.textContent)); if (apply) { fireEvent.click(apply); await flush(150, 2); }
    const l = invokes('restaurantData').find(c => c[2].action === 'lookup_coupon');
    note('checkout: coupon looked up by code on the server', !crashed(r.container) && l?.[2]?.code === 'TEN', `input=${!!input} apply=${!!apply}`);
  }, 30000);
  it('phone order: customer lookup', async () => {
    reset({ user: manager }); setCase('phone lookup');
    fx.data.Customer = [{ id: 'cu1', restaurant_id: 'r1', phone_number: '07700900000', full_name: 'Jo Bloggs', delivery_address: '2 Dock Rd' }];
    const { default: PhoneOrderDialog } = await import('@/components/pos/PhoneOrderDialog.jsx');
    const r = mount(<PhoneOrderDialog open onClose={() => {}} orderType="phone_collection" onOrderTypeChange={() => {}} isDark restaurantId="r1" onDetailsChange={() => {}} />, { restaurant: makeRestaurant(), staff: staff[3] }); await flush(80, 1);
    const tel = [...document.querySelectorAll('input')].find(i => i.type === 'tel' || /phone/i.test(i.placeholder || '') || /07/.test(i.placeholder || ''));
    if (tel) { fireEvent.change(tel, { target: { value: '07700900000' } }); await flush(40, 1); fireEvent.keyDown(tel, { key: 'Enter' }); await flush(200, 2); }
    const l = invokes('restaurantData').find(c => c[2].action === 'find_customers');
    note('phone order: customer found through restaurantData', !crashed(r.container) && !!l, `tel=${!!tel}`);
  }, 30000);
});

describe('money tables: promotions, meal deals, delivery zones', () => {
  for (const [file, label] of [['PromotionManagement', 'promotions'], ['MealDealsManagement', 'meal deals'], ['DeliveryZoneManagement', 'delivery zones'], ['NotificationTemplateEditor', 'message templates'], ['ReviewsManagement', 'reviews'], ['SharedFilesViewer', 'shared files'], ['RestaurantMessages', 'restaurant messages']]) it(label, async () => {
    reset({ user: manager }); setCase(label);
    const mod = await import(`@/components/restaurant/${file}.jsx`);
    const r = mount(<mod.default restaurantId="r1" restaurant={makeRestaurant()} />, { restaurant: makeRestaurant() }); await flush(150, 3);
    note(`${label} screen mounts`, !crashed(r.container));
  }, 20000);
});

describe('order and table data without an account', () => {
  const GUEST_ORDER = { id: 'o1', restaurant_id: 'r1', restaurant_name: 'Tilbury Chicken', status: 'preparing', total: 12.5, subtotal: 12.5,
    items: [{ name: 'Wings', quantity: 1, price: 12.5 }], created_date: new Date().toISOString(), order_type: 'delivery', delivery_address: '1 High St' };
  it('guest Orders page: texted code, then their orders - never reads the order table', async () => {
    reset(); fx.user = null; setCase('guest orders');
    fx.fn.guestOrders = (a) => (a.action === 'request_code' ? { sent: true }
      : a.action === 'verify_code' ? { token: 'a'.repeat(64), expires_at: new Date(Date.now() + 3600e3).toISOString(), orders: [GUEST_ORDER] }
      : a.action === 'list' ? { orders: [GUEST_ORDER] } : {});
    const mod = await import('@/pages/Orders.jsx');
    const r = mount(<MemoryRouter><mod.default /></MemoryRouter>, { restaurant: makeRestaurant() }); await flush(150, 2);
    note('guest Orders page mounts', !crashed(r.container));
    const phone = r.container.querySelector('input[aria-label="Mobile number"]');
    note('asks for the mobile number (no lookup by phone alone)', !!phone && !!buttonByText(r.container, 'Text me a code'));
    fireEvent.change(phone, { target: { value: '07700 900123' } });
    fireEvent.click(buttonByText(r.container, 'Text me a code')); await flush(150, 2);
    const req = fx.calls.find(c => c[0] === 'invoke' && c[1] === 'guestOrders' && c[2]?.action === 'request_code');
    note('a code is requested from the server', req?.[2]?.phone === '07700 900123');
    const codeBox = r.container.querySelector('input[aria-label="6-digit code"]');
    fireEvent.change(codeBox, { target: { value: '123456' } });
    fireEvent.click(buttonByText(r.container, 'Show my orders')); await flush(200, 3);
    note('after the code, their order is shown', (r.container.textContent || '').includes('Tilbury Chicken'));
    note('the order table is never read from the browser', !fx.calls.some(c => c[0] === 'read' && c[1] === 'Order'));
  }, 20000);
  it('guest Orders page: orders placed on this browser show without a code', async () => {
    reset(); fx.user = null; setCase('guest device orders');
    localStorage.setItem('md_guest_device', JSON.stringify({ token: 'd'.repeat(64), expires_at: new Date(Date.now() + 86400e3).toISOString() }));
    fx.fn.guestOrders = (a) => (a.action === 'device_orders' ? { orders: [{ ...GUEST_ORDER, restaurant_name: 'PK STORE' }] } : {});
    const mod = await import('@/pages/Orders.jsx');
    const r = mount(<MemoryRouter><mod.default /></MemoryRouter>, { restaurant: makeRestaurant() }); await flush(200, 3);
    const text = r.container.textContent || '';
    note('this browser\'s order is shown straight away', text.includes('PK STORE') && text.includes('Showing the orders placed on this browser'));
    note('the code form is offered for the full history', !!r.container.querySelector('input[aria-label="Mobile number"]') && text.includes('See every order for your number'));
    note('asked the server for this browser\'s orders, never the order table', fx.calls.some(c => c[0] === 'invoke' && c[1] === 'guestOrders' && c[2]?.action === 'device_orders' && c[2]?.device_token === 'd'.repeat(64)) && !fx.calls.some(c => c[0] === 'read' && c[1] === 'Order'));
  }, 20000);
  it('QR table page asks the server for the table', async () => {
    reset(); fx.user = null; setCase('qr table');
    const base = fx.fn.restaurantData;
    fx.fn.restaurantData = (a) => (a.action === 'table_info' ? { table: { id: 't1', restaurant_id: 'r1', table_number: '7', status: 'available', is_active: true } } : base(a));
    window.history.pushState({}, '', '/TableOrder?restaurant_id=r1&table_id=t1');
    const mod = await import('@/pages/TableOrder.jsx');
    const r = mount(<MemoryRouter><mod.default /></MemoryRouter>, { restaurant: makeRestaurant() }); await flush(200, 3);
    note('QR page mounts', !crashed(r.container));
    note('table looked up through restaurantData table_info', fx.calls.some(c => c[0] === 'invoke' && c[1] === 'restaurantData' && c[2]?.action === 'table_info' && c[2]?.table_id === 't1'));
    note('the table list is never read from the browser', !fx.calls.some(c => c[0] === 'read' && c[1] === 'RestaurantTable'));
    note('shows the table number', (r.container.textContent || '').includes('7'));
    window.history.pushState({}, '', '/');
  }, 20000);
});

describe('Screen Studio and the screen player', () => {
  for (const file of ['StudioOverview', 'StudioPlaylists', 'StudioMediaLibrary', 'StudioWidgets', 'StudioTemplateGallery', 'ScreenControl', 'ScreenHealthMonitor', 'MediaWallManager']) it(file, async () => {
    reset({ user: manager }); setCase(file);
    fx.data.Screen = [{ id: 'sc1', restaurant_id: 'r1', screen_name: 'Main Screen', is_active: true }];
    const mod = await import(`@/components/mediascreen/${file}.jsx`);
    const r = mount(<mod.default restaurantId="r1" onNavigate={() => {}} />, { restaurant: makeRestaurant() }); await flush(150, 3);
    note(`${file} mounts`, !crashed(r.container));
  }, 20000);
  it('URL-mode screen checks in through the server, not the Screen table', async () => {
    reset({ user: null }); setCase('legacy screen');
    fx.data.Screen = [{ id: 'sc1', restaurant_id: 'r1', screen_name: 'Main Screen', is_active: true }];
    fx.fn.screenDevice = (a) => (a.action === 'legacy_heartbeat' ? { status: 'ok', heartbeat_interval: 300, server_time: new Date().toISOString() } : { status: 'ok' });
    const mod = await import('@/components/mediascreen/ScreenDisplay.jsx');
    const r = mount(<mod.default restaurantId="r1" screenName="Main Screen" />, { restaurant: makeRestaurant() }); await flush(200, 4);
    const hb = fx.calls.filter(c => c[0] === 'invoke' && c[1] === 'screenDevice' && c[2]?.action === 'legacy_heartbeat');
    note('player mounts', !crashed(r.container));
    note('check-in goes to screenDevice legacy_heartbeat for this screen', hb.length >= 1 && hb[0][2].screen_id === 'sc1', `calls=${hb.length}`);
    note('player never writes the Screen table', !fx.calls.some(c => ['update', 'create'].includes(c[0]) && c[1] === 'Screen'));
  }, 20000);
});

describe('screens still mount (both designs)', () => {
  const R = () => makeRestaurant(); const order = () => makeData().Order[1];
  const screens = [
    ['POSOrderQueue', (C, r) => <C restaurantId="r1" posTheme="dark" restaurant={r} terminal={1} />],
    ['POSTablesView', (C, r) => <C restaurantId="r1" posTheme="dark" restaurant={r} onStartOrder={() => {}} />],
    ['POSWaitlist', (C, r) => <C posTheme="dark" restaurantId="r1" restaurant={r} onStartOrder={() => {}} />],
    ['POSOrderHistory', (C, r) => <C restaurantId="r1" posTheme="dark" restaurant={r} />],
    ['POSReports', (C) => <C restaurantId="r1" posTheme="dark" />],
    ['POSExceptionsReport', (C) => <C restaurantId="r1" posTheme="dark" />],
    ['POSCashDrawer', (C) => <C restaurantId="r1" terminal={1} posTheme="dark" />],
    ['POSEndOfDay', (C, r) => <C restaurantId="r1" restaurant={r} posTheme="dark" />],
    ['POSPermissionSettings', (C, r) => <C restaurantId="r1" restaurant={r} />],
    ['POSPrinterStatus', (C, r) => <C restaurant={r} isDark />],
    ['POSNoSaleButton', (C, r) => <C restaurant={r} isDark t={{}} variant="icon" />],
    ['POSStaffLogin', (C, r) => <C staffList={staff} restaurant={r} isDark onLogin={() => {}} />],
    ['TableActionsDialog', (C) => <C open onClose={() => {}} table={makeData().RestaurantTable[0]} tables={makeData().RestaurantTable} onRefresh={() => {}} tableOrders={[order()]} />],
    ['FloorPlanView', (C) => <C tables={makeData().RestaurantTable} tableOrders={[order()]} onRefresh={() => {}} onTableClick={() => {}} />],
  ];
  for (const v2 of [false, true]) for (const [file, el] of screens) it(`${file} ${v2 ? 'v2' : 'classic'}`, async () => {
    reset(); const name = `${file} ${v2 ? 'v2' : 'classic'}`; setCase(name);
    const mod = await import(`@/components/pos/${file}.jsx`);
    const r = mount(el(mod.default, R()), { restaurant: R(), v2, staff: staff[3] }); await flush(120, 3);
    note(name, !crashed(r.container));
  }, 20000);
  it('kiosk + QR option screens with the empty group', async () => {
    reset(); setCase('kiosk modal');
    const { default: KioskItemModal } = await import('@/components/kiosk/KioskItemModal.jsx');
    const box = makeData().MenuItem[0];
    const r = mount(<KioskItemModal item={box} onClose={() => {}} onAdd={() => {}} kioskConfig={{}} />, { restaurant: R() }); await flush(100, 2);
    note('kiosk item modal mounts', !crashed(r.container) && /Add extra Cheese/.test(document.body.textContent));
    cleanup(); setCase('qr options');
    const { default: TableItemOptions } = await import('@/components/tableorder/TableItemOptions.jsx');
    const r2 = mount(<TableItemOptions item={box} money={(n) => `£${Number(n).toFixed(2)}`} onAdd={() => {}} onClose={() => {}} />, { restaurant: R() }); await flush(80, 1);
    note('QR options mount', !crashed(r2.container) && /Add extra Cheese/.test(document.body.textContent));
  }, 20000);
});

describe('customer messages', () => {
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  const seed = () => { fx.data.Message = [
    { id: 'n0', order_id: 'o3', restaurant_id: 'r1', sender_type: 'restaurant', message: 'Restaurant ACCEPTED order via WhatsApp', is_read: false, created_date: ago(9) },
    { id: 'n1', order_id: 'o3', restaurant_id: 'r1', sender_type: 'customer', message: 'Any update on my order?', is_read: false, created_date: ago(2) },
    { id: 'n2', order_id: 'o1', restaurant_id: 'r1', sender_type: 'customer', message: 'No sauce please', is_read: true, created_date: ago(300) },
    { id: 'n3', order_id: 'oX', restaurant_id: 'r2', sender_type: 'customer', message: 'Other shop', is_read: false, created_date: ago(1) }]; };
  for (const v2 of [false, true]) it(`alert, read and reply (${v2 ? 'new' : 'classic'})`, async () => {
    reset(); seed(); const n = v2 ? 'messages v2' : 'messages'; setCase(n); if (v2) localStorage.setItem('mealdrop.pos.newDesign', '1');
    let tones = 0; const RealCtx = window.AudioContext; const orig = RealCtx.prototype.createOscillator; RealCtx.prototype.createOscillator = function () { tones++; return orig.call(this); };
    const { default: POSDashboard } = await import('@/pages/POSDashboard.jsx');
    const r = mount(<POSDashboard />, { restaurant: makeRestaurant() }); await flush(150, 3);
    const alert = () => [...document.querySelectorAll('[role="alert"]')].find(x => /Customer message/.test(x.textContent));
    note(`${n}: banner shows on the Sales screen with the message`, /Any update on my order\?/.test(alert()?.textContent || ''), alert()?.textContent);
    note(`${n}: it makes a sound`, tones === 3, tones);
    note(`${n}: another shop's message is not shown`, !/Other shop/.test(document.body.textContent));
    fireEvent.click(buttonByText(document.body, 'Read and reply')); await flush(120, 3);
    const main = () => document.querySelector('main').textContent;
    note(`${n}: opens that order's conversation`, /C-266687/.test(main()) && /Any update on my order/.test(main()) && !crashed(r.container));
    note(`${n}: marked read, only that message`, fx.calls.filter(c => c[0] === 'update' && c[1] === 'Message').map(c => c[2]).join() === 'n1', JSON.stringify(fx.calls.filter(c => c[0] === 'update')));
    note(`${n}: banner goes once it is open`, !alert());
    fireEvent.click(buttonByText(document.body, 'Your order is on its way.')); await flush(40, 1);
    const sent = () => fx.calls.filter(c => c[0] === 'create' && c[1] === 'Message').map(c => c[2]);
    note(`${n}: a quick reply waits for Send`, sent().length === 0 && document.querySelector('textarea').value === 'Your order is on its way.');
    const old = [...document.querySelectorAll('[aria-label="Conversations"] button')].find(b => /No sauce/.test(b.textContent));
    fireEvent.click(old); await flush(60, 2);
    note(`${n}: REGRESSION GUARD: a half-written reply does not follow you to another customer`, document.querySelector('textarea').value === '');
    fireEvent.click([...document.querySelectorAll('[aria-label="Conversations"] button')].find(b => /C-266687/.test(b.textContent))); await flush(60, 2);
    fireEvent.click(buttonByText(document.body, 'Send', true)); await flush(120, 2);
    note(`${n}: reply goes to the right order, once`, sent().length === 1 && sent()[0].order_id === 'o3' && sent()[0].restaurant_id === 'r1' && sent()[0].sender_type === 'restaurant' && sent()[0].message === 'Your order is on its way.', JSON.stringify(sent()));
    note(`${n}: box empties after sending`, document.querySelector('textarea').value === '');
    RealCtx.prototype.createOscillator = orig;
  }, 40000);
  it('kitchen staff are not rung', async () => {
    reset({ staff, user: manager }); seed(); setCase('messages kitchen');
    const { default: POSDashboard } = await import('@/pages/POSDashboard.jsx');
    mount(<POSDashboard />, { restaurant: makeRestaurant() }); await flush(150, 3); await loginByNumber('103');
    note('messages: kitchen staff see no banner', !/Customer message ·/.test(document.body.textContent));
  }, 40000);
});
