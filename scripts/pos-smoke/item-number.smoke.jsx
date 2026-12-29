// Items rung in by number: 15, Enter. With options: arrows, Enter. Asked for on 29 Dec 2026.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });
const beeps = vi.hoisted(() => ({ n: 0 }));
vi.mock('@/lib/posSound', async (real) => ({ ...(await real()), playError: () => { beeps.n += 1; } }));

const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
const button = (re) => [...document.querySelectorAll('button')].filter(b => re.test(label(b)) && !b.disabled).pop();
const tap = async (re, ms = 40) => { const b = button(re); expect(b, `button ${re} in: ${shown().slice(0, 600)}`).toBeTruthy(); fireEvent.pointerDown(b); fireEvent.click(b); await flush(ms, 1); };
/** Keys as the page gets them: nothing is focused unless `on` says so. */
const keys = async (list, on = null) => { for (const key of (Array.isArray(list) ? list : [...list])) { fireEvent.keyDown(on || document.activeElement || document.body, { key, bubbles: true }); await flush(5, 1); } };
const strip = () => document.querySelector('[data-item-number]')?.textContent.replace(/\s+/g, ' ').trim() || null;
const marked = () => document.querySelector('[data-marked]')?.textContent.replace(/\s+/g, ' ').trim() || null;
const row = (group, name) => ({ id: name, name, price: 100, category: 'Drinks', is_available: true, restaurant_id: 'r1', ...group });
const size = { name: 'Size', type: 'single', required: true, options: [{ label: '500ml', price: 0 }, { label: '1000ml', price: 40 }, { label: '1500ml', price: 70 }] };
const extras = { name: 'Extras', type: 'multiple', required: false, max_quantity: 2, options: [{ label: 'Lime', price: 10 }, { label: 'Mint', price: 10 }, { label: 'Ice', price: 0 }] };
const MENU = [row({ menu_item_no: '15', price: 150 }, 'Masala Tea'), row({ menu_item_no: '1', price: 70 }, 'Vadai'), row({ menu_item_no: 'P5' }, 'Strips'),
  row({ menu_item_no: '62', price: 80, customization_options: [size] }, 'Water'), row({ menu_item_no: '63', price: 200, customization_options: [size, extras] }, 'Juice'),
  row({ menu_item_no: '7', is_available: false }, 'Rolls'), row({ menu_item_no: '20', pos_price: 90 }, 'Till price'), row({ menu_item_no: '30', availability_channel: 'online_only' }, 'Online only')];

const start = async ({ v2 = true, on = true, orderType = 'takeaway', shop = {} } = {}) => {
  beeps.n = 0; fx.calls.length = 0; fx.data = makeData(); fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; fx.data.StaffMember = staff; fx.data.MenuItem = MENU;
  if (on) localStorage.setItem('mealdrop.pos.itemNumbers', '1');
  const restaurant = makeRestaurant({ country: 'LK', menu_categories: ['Food', 'Drinks'], ...shop }); fx.data.Restaurant = [restaurant]; fx.fn = { restaurantData: restaurantData(fx) };
  const { default: Entry } = await import('@/components/pos/POSOrderEntry.jsx'); const none = () => {};
  const cart = { now: [] };
  const Till = () => { const [lines, set] = React.useState([]); cart.now = lines;
    const add = (i) => set(p => { const same = !Object.keys(i.customizations || {}).length && p.find(l => l.menu_item_id === i.id); return same ? p.map(l => (l === same ? { ...l, quantity: l.quantity + i.quantity } : l)) : [...p, { ...i, id: `${i.id}_${p.length}`, menu_item_id: i.id, quantity: i.quantity || 1 }]; });
    const quantity = (id, q) => set(p => (q < 1 ? p.filter(l => l.id !== id) : p.map(l => (l.id === id ? { ...l, quantity: q } : l))));
    return <Entry restaurantId="r1" cart={lines} terminal={1} onAddItem={add} onRemoveItem={none} onUpdateQuantity={quantity} onClearCart={none} onReplaceItem={none} cartTotal={0} orderType={orderType} setOrderType={none} posTheme="dark" restaurant={restaurant} discount={null} onApplyDiscount={none} onRemoveDiscount={none} newDesign={v2} />; };
  mount(<Till />, { restaurant, v2, staff: staff[3] }); await flush(200, 4);
  return () => cart.now.map(l => `${l.quantity} ${l.name}${l.customizations && Object.keys(l.customizations).length ? ` ${Object.values(l.customizations).flat().join('+')}` : ''} ${l.price}`);
};

beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; });
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); expect(problems.filter(p => p.kind !== 'console.error')).toEqual([]); });

for (const v2 of [true, false]) describe(`${v2 ? 'new' : 'classic'} design`, () => {
  it('15 and Enter adds Masala Tea; what it is shows before Enter', async () => {
    setCase('plain'); const cart = await start({ v2 });
    await keys('15'); expect(strip()).toMatch(/15.*Masala Tea.*Rs 150\.00, Enter to add/); expect(cart()).toEqual([]);
    await keys(['Enter']); expect(cart()).toEqual(['1 Masala Tea 150']); expect(strip()).toBeNull();
    await keys(['1', 'Enter']); expect(cart()).toEqual(['1 Masala Tea 150', '1 Vadai 70']);
    await keys(['p', '5', 'Enter', '2', '0', 'Enter']); expect(cart().slice(2)).toEqual(['1 Strips 100', '1 Till price 90']);
    expect(shown()).not.toMatch(/Amount due|Quick cash/i);
  }, 30000);
  it('3*15 adds three; + and - change the last one; - at one takes it out', async () => {
    setCase('quantity'); const cart = await start({ v2 });
    await keys(['1', 'Enter', '3', '*', '1', '5']); expect(strip()).toMatch(/3 × 15.*Rs 450\.00/); await keys(['Enter']); expect(cart()).toEqual(['1 Vadai 70', '3 Masala Tea 150']);
    await keys('+'); expect(cart()[1]).toBe('4 Masala Tea 150'); await keys('--'); expect(cart()[1]).toBe('2 Masala Tea 150');
    await keys(['1', 'Enter', '+']); expect(cart()).toEqual(['3 Vadai 70', '2 Masala Tea 150']);
    await keys('---'); expect(cart()).toEqual(['2 Masala Tea 150']);
  }, 30000);
  it('a wrong number or one off sale adds nothing, says so and sounds', async () => {
    setCase('wrong'); const cart = await start({ v2 });
    await keys(['9', '9', 'Enter']); expect(strip()).toMatch(/No item has the number 99/); expect(beeps.n).toBe(1);
    await keys(['7', 'Enter']); expect(strip()).toMatch(/Rolls is not on sale now/); expect(beeps.n).toBe(2);
    await keys(['3', '0', 'Enter']); expect(strip()).toMatch(/No item has the number 30/);
    await keys([...'5012345678900', 'Enter']); expect(strip()).toMatch(/No item has the number 5012345678900/);
    expect(cart()).toEqual([]);
    await keys(['1', '6', 'Backspace', '5', 'Enter']); expect(cart()).toEqual(['1 Masala Tea 150']);
    await keys(['1', 'Escape', 'Enter']); expect(cart()).toEqual(['1 Masala Tea 150']);
  }, 30000);
  it('options: the first is marked, an arrow moves, Enter adds; a digit goes straight to a choice', async () => {
    setCase('options'); const cart = await start({ v2 });
    await keys(['6', '2']); expect(strip()).toMatch(/Water.*Enter to choose options/); await keys(['Enter']); await flush(60, 2);
    expect(document.activeElement.getAttribute('aria-label') || '').not.toMatch(/close|cancel/i);   // one outline on the screen: the marked choice
    expect(marked()).toMatch(/500ml/); await keys(['ArrowRight']); expect(marked()).toMatch(/1000ml/); expect(cart()).toEqual([]);
    await keys(['Enter']); await flush(40, 2); expect(cart()).toEqual(['1 Water 1000ml 120']); expect(marked()).toBeNull();
    await keys(['2', '*', '6', '2', 'Enter']); await flush(60, 2); await keys(['3']); await flush(40, 2); expect(marked()).toMatch(/1500ml/); expect(cart()).toHaveLength(1);   // the number only marks: the Enter staff press after it must not open the payment
    await keys(['Enter']); await flush(40, 2); expect(cart()[1]).toBe('2 Water 1500ml 150');
    await keys(['6', '2', 'Enter']); await flush(60, 2); await keys(['ArrowRight', 'Escape']); await flush(40, 2); expect(cart()).toHaveLength(2);
    await keys(['1', '5', 'Enter']); expect(cart()[2]).toBe('1 Masala Tea 150');
  }, 30000);
  it('the order follows the item just added, new line or more of an old one', async () => {
    setCase('follow'); const seen = []; const was = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function () { if (this.dataset.line) seen.push(this.textContent); };
    await start({ v2 }); await keys(['1', 'Enter', '1', '5', 'Enter', '1', 'Enter']); await flush(30, 1);
    expect(seen.map(s => (/Vadai/.test(s) ? 'Vadai' : 'Tea'))).toEqual(['Vadai', 'Tea', 'Vadai']); Element.prototype.scrollIntoView = was;
  }, 30000);
  it('two questions: Enter goes past an optional one, Space ticks, Backspace goes back', async () => {
    for (const layout of ['classic', 'grid', 'stepped', 'fullscreen']) {
      setCase(layout); const cart = await start({ v2, shop: { pos_customization_layout: layout } });
      await keys(['6', '3', 'Enter']); await flush(60, 2); await keys(['Enter']); await flush(20, 1); expect(marked(), layout).toBeNull();
      await keys(['Enter']); await flush(40, 2); expect(cart()).toEqual(['1 Juice 500ml 200']);
      await keys(['6', '3', 'Enter']); await flush(60, 2); await keys(['ArrowDown', 'Enter', 'ArrowDown']); expect(marked()).toMatch(/Lime/);
      await keys([' ', 'ArrowRight', ' ', 'ArrowRight', ' ']); expect(marked()).toMatch(/Ice/); expect([...document.querySelectorAll('[data-question="1"] [aria-pressed="true"]')]).toHaveLength(2);   // two at most
      await keys(['ArrowLeft', 'Backspace']); expect(marked()).toMatch(/1000ml/); await keys(['3', 'Enter', 'Enter']); await flush(40, 2);
      expect(cart()[1]).toBe('1 Juice 1500ml+Lime+Mint 290'); cleanup(); localStorage.clear();
    }
  }, 60000);
  it('Enter alone still takes payment, once, and a held key does not', async () => {
    setCase('charge'); await start({ v2 }); await keys(['1', '5', 'Enter']);
    fireEvent.keyDown(document.body, { key: 'Enter', repeat: true, bubbles: true }); await flush(60, 2); expect(shown()).not.toMatch(/Amount due|Quick cash/i);
    await keys(['Enter']); await flush(120, 2); expect(shown()).toMatch(/Amount due|Quick cash|Exact/i);
  }, 30000);
  it('typing in a box is only typing; tapping something clears a half typed number', async () => {
    setCase('boxes'); const cart = await start({ v2 }); const search = document.querySelector('input'); expect(search).toBeTruthy(); search.focus();
    await keys(['1', '5', 'Enter'], search); expect(cart()).toEqual([]); expect(strip()).toBeNull(); search.blur();
    await keys('1'); expect(strip()).toMatch(/Vadai/); await tap(/^Food/); expect(strip()).toBeNull(); await keys(['5', 'Enter']); expect(strip()).toMatch(/No item has the number 5/);
  }, 30000);
  it('switched off: nothing is different from before', async () => {
    setCase('off'); const cart = await start({ v2, on: false }); await keys('15'); expect(strip()).toBeNull(); expect(cart()).toEqual([]);
  }, 30000);
  it('Item # with a finger: one press adds, it stays open, and comes back after options', async () => {
    setCase('popup'); const cart = await start({ v2, on: false }); await tap(/^Item #$/, 80);
    await tap(/^1$/); await tap(/^5$/); expect(shown()).toMatch(/Masala Tea ?Rs 150\.00/); await tap(/^Add to order$/); expect(cart()).toEqual(['1 Masala Tea 150']); expect(shown()).toMatch(/Added: Masala Tea/);
    await tap(/^2$/); await tap(/^Times$/); await tap(/^1$/); await tap(/^Add to order$/); expect(cart()[1]).toBe('2 Vadai 70'); expect(shown()).toMatch(/Added: 2 × Vadai/);
    await tap(/^9$/); await tap(/^Add to order$/); expect(shown()).toMatch(/No item has the number 9/); expect(beeps.n).toBe(1);
    await tap(/^6$/); await tap(/^2$/); await tap(/^Choose options$/, 120); const big = [...document.querySelectorAll('button, label, [role="radio"]')].filter(b => /1000ml/.test(b.textContent)).pop(); fireEvent.click(big); await flush(60, 2); await tap(/^(Add to order|Add to cart)/i, 120);
    expect(cart()[2]).toBe('1 Water 1000ml 120'); expect(shown()).toMatch(/press 3 × 15/); await tap(/^Done$/); expect(shown()).not.toMatch(/press 3 × 15/);
  }, 30000);
});

it('in Dine In the same numbers work', async () => { setCase('dine in'); const cart = await start({ orderType: 'dine_in' }); await keys(['1', '5', 'Enter', 'Enter']); expect(cart()).toEqual(['1 Masala Tea 150']); expect(shown()).not.toMatch(/Amount due/i); }, 30000);
it('it works without internet', async () => {
  setCase('offline'); const cart = await start(); Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  await keys(['1', '5', 'Enter']); Object.defineProperty(navigator, 'onLine', { value: true, configurable: true }); expect(cart()).toEqual(['1 Masala Tea 150']);
}, 30000);

describe('numbers on the menu', () => {
  const menu = async (items, fn = {}) => {
    fx.calls.length = 0; fx.data = makeData(); fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; fx.data.MenuItem = items;
    const restaurant = makeRestaurant({ name: 'Krishna Bhavan', country: 'LK', menu_categories: ['Eats', 'Tea'], item_order: {} }); fx.data.Restaurant = [restaurant]; const rd = restaurantData(fx);
    fx.fn = { restaurantData: (a) => { if (a.action !== 'number_menu') return rd(a); if (fn.refuse) return { error: fn.refuse }; for (const n of a.numbers) fx.data.MenuItem = fx.data.MenuItem.map(i => (i.id === n.id ? { ...i, menu_item_no: n.menu_item_no } : i)); return { changed: a.numbers.length }; } };
    const { default: M } = await import('@/components/restaurant/MenuManagement.jsx'); mount(<M restaurantId="r1" />, { restaurant }); await flush(200, 3);
  };
  const box = (name) => document.querySelector(`[aria-label="Number for ${name}"]`);
  const sent = () => fx.calls.filter(c => c[0] === 'invoke' && c[1] === 'restaurantData' && c[2].action === 'number_menu').map(c => c[2].numbers);
  const list = [row({ category: 'Eats' }, 'Vadai'), row({ category: 'Eats' }, 'Rolls'), row({ category: 'Tea', menu_item_no: '15' }, 'Masala Tea'), row({ category: 'Tea' }, 'Milk Tea'), row({ category: 'Tea', availability_channel: 'online_only' }, 'Web tea')];
  it('fills in the missing ones, keeps the rest, saves only when asked', async () => {
    setCase('number'); await menu(list); await tap(/^Number the menu$/, 100);
    expect(shown()).toMatch(/3 of 4 items have no number yet/); expect(box('Masala Tea').value).toBe('15'); expect(box('Vadai').value).toBe('21'); expect(box('Milk Tea').value).toBe('31'); expect(box('Web tea')).toBeNull();
    await tap(/^One after another/); expect(box('Vadai').value).toBe('1'); expect(box('Milk Tea').value).toBe('3'); expect(box('Masala Tea').value).toBe('15'); expect(sent()).toEqual([]);
    fireEvent.change(box('Milk Tea'), { target: { value: '015' } }); await flush(20, 1); expect(shown()).toMatch(/Used twice/); expect(button(/^Save/)).toBeFalsy(); expect(button(/^Print the list/)).toBeFalsy();
    fireEvent.change(box('Milk Tea'), { target: { value: 'T1' } }); await flush(20, 1); await tap(/^Save 3 numbers$/, 200);
    expect(sent()).toEqual([[{ id: 'Vadai', menu_item_no: '1' }, { id: 'Rolls', menu_item_no: '2' }, { id: 'Milk Tea', menu_item_no: 'T1' }]]); expect(shown()).not.toMatch(/Staff type an item/);
  }, 30000);
  it('refused by the server: it stays open with the numbers in it', async () => {
    setCase('refused'); await menu(list, { refuse: 'The menu has changed. Open this again.' }); await tap(/^Number the menu$/, 100); await tap(/^Save 3 numbers$/, 200); expect(box('Vadai').value).toBe('21');
  }, 30000);
  it('one item can not be given a number another one has', async () => {
    setCase('clash'); await menu(list); await tap(/^Edit.*Vadai|^Edit$/, 150); const f = [...document.querySelectorAll('input')].find(i => i.placeholder === 'e.g. 43, 101, A5'); expect(f).toBeTruthy();
    fireEvent.change(f, { target: { value: '15' } }); await flush(20, 1); fireEvent.submit(f.closest('form')); await flush(150, 2);
    expect(fx.calls.filter(c => c[2]?.action === 'write')).toEqual([]);
  }, 30000);
  it('the list on paper: number, name and till price, nothing off sale, names made safe', async () => {
    const { numberListHtml } = await import('@/lib/item-number-list.js');
    const html = numberListHtml({ shop: { name: 'A & B', country: 'LK' }, groups: [{ name: 'Tea', items: [{ id: 'a', name: '<b>Tea</b>', price: 150, pos_price: 140 }, { id: 'b', name: 'Gone', price: 1, is_available: false }, { id: 'c', name: 'No number', price: 1 }] }], numbers: { a: '15', b: '16' } });
    expect(html).toContain('A &amp; B: item numbers'); expect(html).toMatch(/15<\/td><td>&lt;b&gt;Tea&lt;\/b&gt;<\/td><td class="p">Rs 140/); expect(html).not.toMatch(/Gone|No number/);
  });
  it('the number is on the tile when the till types numbers, and only then', async () => {
    for (const on of [true, false]) for (const v2 of [true, false]) { setCase(`tile ${on} ${v2}`); await start({ v2, on }); expect([...document.querySelectorAll('[data-tile-number]')].map(b => b.textContent).includes('15')).toBe(on); if (on) expect([...document.querySelectorAll('button')].some(b => /15 Masala Tea/.test(b.textContent)), 'a space, so a long name can wrap').toBe(true); cleanup(); localStorage.clear(); }
  }, 30000);
});

it('a meal: Enter keeps it on its own, or picks the meal and asks for the drink', async () => {
  const tower = row({ menu_item_no: '9', price: 4.99, customization_options: [{ name: 'Flavour', type: 'single', required: true, options: [{ label: 'Normal', price: 0 }, { label: 'Spicy', price: 0 }] },
    { name: 'Tower', type: 'meal_upgrade', required: true, options: [{ label: 'On its Own', price: 0 }, { label: 'Meal', price: 2 }], meal_customizations: [{ name: 'Drink', type: 'single', required: true, options: [{ label: 'Coke', price: 0 }, { label: 'Pepsi', price: 0 }] }] }] }, 'Tower');
  MENU.push(tower); for (const v2 of [true, false]) for (const layout of ['classic', 'stepped']) {
    setCase(`meal ${v2} ${layout}`); const cart = await start({ v2, shop: { country: undefined, pos_customization_layout: layout } });
    await keys(['9', 'Enter']); await flush(60, 2); await keys(['Enter', 'Enter']); await flush(40, 2); expect(cart()).toEqual(['1 Tower Normal 4.99']);
    await keys(['9', 'Enter']); await flush(60, 2); await keys(['2', 'Enter', '2', 'Enter']); await flush(30, 2); expect(marked()).toMatch(/Coke/); await keys(['ArrowRight', 'Enter']); await flush(40, 2);
    expect(cart()[1]).toBe('1 Tower Spicy+Pepsi 6.99'); cleanup(); localStorage.clear();
  } MENU.pop();
}, 60000);
