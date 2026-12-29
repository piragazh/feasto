// The Quick Sale layout: popular items first, small photo tiles, one line per item in the order. 29 Dec 2026.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData, verifyStaffPin } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });

const text = (el) => el.textContent.replace(/\s+/g, ' ').trim();
const shown = () => text(document.body);
const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
const buttons = (re, root = document) => [...root.querySelectorAll('button')].filter(b => re.test(label(b)) && !b.disabled);
const tap = async (re, ms = 40, root = document) => { const b = buttons(re, root).pop(); expect(b, `button ${re} in: ${shown().slice(0, 700)}`).toBeTruthy(); fireEvent.pointerDown(b); fireEvent.click(b); await flush(ms, 2); };
const area = (name) => document.querySelector(`[data-pos-area="${name}"]`);
const tiles = () => [...area('menu').querySelectorAll('button[title]')].map(b => b.title).filter(t => MENU.some(m => m.name === t));
const add = async (name, ms = 40) => { const b = [...area('menu').querySelectorAll('button[title]')].find(x => x.title === name); expect(b, name).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const rail = () => [...area('categories').querySelectorAll('button')].map(b => b.title);
const keys = async (list) => { for (const key of list) { fireEvent.keyDown(document.activeElement || document.body, { key, bubbles: true }); await flush(5, 1); } };

const row = (category, name, more = {}) => ({ id: name, name, price: 100, category, is_available: true, restaurant_id: 'r1', ...more });
const size = { name: 'Size', type: 'single', required: true, options: [{ label: 'Small', price: 0 }, { label: 'Large', price: 40 }] };
const many = (category, n) => Array.from({ length: n }, (_, i) => row(category, `${category} ${i + 1}`));
const MENU = [...many('Dosai', 17), ...many('Juice', 12), ...many('Tea', 10), row('Tea', 'Masala Tea', { menu_item_no: '15', price: 150, customization_options: [size] }), ...many('Sweets', 8)];
const sale = (id, quantity) => ({ id: `o-${id}`, restaurant_id: 'r1', status: 'completed', created_date: '2026-12-20T10:00:00Z', items: [{ menu_item_id: id, name: id, quantity }] });

const start = async ({ v2 = true, orderType = 'takeaway', shop = {}, orders = [] } = {}) => {
  Object.defineProperty(window, 'innerWidth', { value: 1366, configurable: true }); Object.defineProperty(window, 'innerHeight', { value: 768, configurable: true });
  fx.calls.length = 0; fx.data = makeData(); fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; fx.data.StaffMember = staff; fx.data.MenuItem = MENU; fx.data.Order = orders;
  const restaurant = makeRestaurant({ country: 'LK', pos_layout: 'quick_sale', menu_categories: ['Dosai', 'Juice', 'Tea', 'Sweets'], ...shop }); fx.data.Restaurant = [restaurant]; fx.fn = { restaurantData: restaurantData(fx) };
  const { default: Entry } = await import('@/components/pos/POSOrderEntry.jsx'); const none = () => {}; const cart = { now: [] };
  const Till = () => { const [lines, set] = React.useState([]); cart.now = lines;
    const add = (i) => set(p => { const same = !Object.keys(i.customizations || {}).length && p.find(l => l.menu_item_id === i.id); return same ? p.map(l => (l === same ? { ...l, quantity: l.quantity + 1 } : l)) : [...p, { ...i, id: `${i.id}_${p.length}`, menu_item_id: i.id, quantity: i.quantity || 1 }]; });
    return <Entry restaurantId="r1" cart={lines} terminal={1} onAddItem={add} onRemoveItem={(id) => set(p => p.filter(l => l.id !== id))} onUpdateQuantity={(id, q) => set(p => p.map(l => (l.id === id ? { ...l, quantity: q } : l)))} onClearCart={() => set([])} onReplaceItem={none}
      cartTotal={0} orderType={orderType} setOrderType={none} posTheme="light" restaurant={restaurant} discount={null} onApplyDiscount={none} onRemoveDiscount={none} newDesign={v2} />; };
  mount(<Till />, { restaurant, v2, staff: staff[3] }); await flush(200, 4);
  return () => cart.now.map(l => `${l.quantity} ${l.name}`);
};

beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; });
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); expect(problems.filter(p => p.kind !== 'console.error')).toEqual([]); });

describe('the menu', () => {
  it('opens on the popular items: 30 of 48, the best sellers among them, in menu order', async () => {
    setCase('popular'); await start({ orders: [sale('Dosai 17', 40), sale('Sweets 8', 30), { ...sale('Juice 12', 99), status: 'cancelled' }] });
    expect(rail()).toEqual(['Popular', 'Dosai', 'Juice', 'Tea', 'Sweets', 'All items']);
    const seen = tiles(); expect(seen).toHaveLength(30); expect(seen).toContain('Dosai 17'); expect(seen).toContain('Sweets 8'); expect(seen).not.toContain('Juice 12');
    expect(seen).toEqual(MENU.map(m => m.name).filter(n => seen.includes(n)));
    await tap(/^Dosai/, 40, area('categories')); expect(tiles()).toHaveLength(17); await tap(/^All items/, 40, area('categories')); expect(tiles()).toHaveLength(48);
  }, 30000);
  it('what the shop chose is always there', async () => {
    setCase('chosen'); await start({ shop: { pos_popular_items: ['Juice 12'] }, orders: [sale('Dosai 17', 40)] }); expect(tiles()).toContain('Juice 12'); expect(tiles()).toHaveLength(30);
  }, 30000);
  it('past orders are read once, not on every opening of the till', async () => {
    setCase('once'); const reads = () => fx.calls.filter(c => c[0] === 'read' && c[1] === 'Order' && c[2].restaurant_id === 'r1' && !c[2].status && !c[2].table_id).length;
    await start({ orders: [sale('Dosai 17', 40)] }); expect(reads()).toBe(1); cleanup(); await start({ orders: [] }); expect(reads()).toBe(0); expect(tiles()).toContain('Dosai 17');
    cleanup(); await start({ shop: { pos_layout: 'standard' } }); expect(reads()).toBe(0);
  }, 30000);
  it('a search looks through the whole menu, not only the popular ones', async () => {
    setCase('search'); await start(); expect(tiles()).not.toContain('Dosai 16'); fireEvent.change(document.querySelector('[data-pos-search]'), { target: { value: 'dosai 16' } }); await flush(30, 1); expect(tiles()).toEqual(['Dosai 16']);
  }, 30000);
  it('the next customer starts at the popular items again', async () => {
    setCase('next'); const cart = await start(); await tap(/^Sweets/, 40, area('categories')); await add('Sweets 3'); expect(cart()).toEqual(['1 Sweets 3']); expect(tiles()).toHaveLength(8);
    await tap(/^Clear$/); await tap(/^Clear order$/); expect(cart()).toEqual([]); expect(tiles()).toHaveLength(30);
  }, 30000);
  it('back to the popular items after each item, on a till that asked for it', async () => {
    setCase('back'); localStorage.setItem('mealdrop.pos.backToCategories', '1'); await start(); await tap(/^Sweets/, 40, area('categories')); await add('Sweets 3'); expect(tiles()).toHaveLength(30);
  }, 30000);
  it('keys: 2 opens the second category; with item numbers on, 15 is Masala Tea', async () => {
    setCase('keys'); await start(); await keys(['2']); expect(tiles()).toHaveLength(12); cleanup();
    localStorage.setItem('mealdrop.pos.itemNumbers', '1'); const cart = await start(); await keys(['1', '5', 'Enter']); await flush(60, 2); await keys(['2', 'Enter']); await flush(40, 2); expect(cart()).toEqual(['1 Masala Tea']);
    expect(shown()).toMatch(/Large/);
  }, 30000);
  it('every tool is still there', async () => {
    setCase('tools'); await start({ shop: { quick_sale_items: [{ menu_item_id: 'Tea 1', label: 'Tea' }] } });
    for (const t of [/^Item #$/, /^Custom item$/, /^Held/, /^Popular/, /^No Sale$/]) expect(buttons(t).length, String(t)).toBeGreaterThan(0);
    expect(buttons(/^Tables$/)).toEqual([]); expect(buttons(/^Tea.*Rs 100/).some(b => /Quick sale: Tea 1/.test(b.title))).toBe(true);
    await add('Dosai 1'); await tap(/^Hold$/); expect(buttons(/^Held/).map(text).join()).toMatch(/1/);
    cleanup(); await start({ orderType: 'dine_in' }); expect(buttons(/^Tables$/)).toHaveLength(1); expect(buttons(/Select table/)).toHaveLength(1);
  }, 30000);
  it('flipped: the order on the left, the categories on the right', async () => {
    setCase('flip'); localStorage.setItem('mealdrop.pos.flipLayout', '1'); await start(); const at = (n) => area(n).className.match(/md:order-(\d)/)?.[1]; expect([at('order'), at('menu'), at('categories')]).toEqual(['1', '2', '3']);
  }, 30000);
});

describe('the order', () => {
  const lines = () => [...area('order').querySelectorAll('[data-line]')]; const open = () => lines().filter(l => buttons(/^Increase/, l).length).map(l => text(l));
  it('one line each; the newest has its buttons out, a tap brings out another\'s', async () => {
    setCase('lines'); const cart = await start(); await add('Dosai 1'); await add('Dosai 2'); await add('Tea 1');
    expect(lines()).toHaveLength(3); expect(open()).toHaveLength(1); expect(open()[0]).toMatch(/Tea 1/);
    await tap(/^Increase quantity of Tea 1/); expect(cart()).toEqual(['1 Dosai 1', '1 Dosai 2', '2 Tea 1']);
    await tap(/^Dosai 1, 1/, 40, area('order')); expect(open()).toHaveLength(1); expect(open()[0]).toMatch(/Dosai 1/); await tap(/^Increase quantity of Dosai 1/); expect(open()[0]).toMatch(/Dosai 1/);
    await tap(/^Dosai 1, 2/, 40, area('order')); expect(open()).toEqual([]);
    await add('Dosai 2'); expect(open()[0]).toMatch(/Dosai 2/);
  }, 30000);
  it('removing still asks first', async () => {
    setCase('remove'); const cart = await start(); await add('Dosai 1'); await add('Dosai 2'); await tap(/^Remove Dosai 2/); expect(cart()).toHaveLength(2); await tap(/^Remove$/); expect(cart()).toEqual(['1 Dosai 1']);
    await tap(/^Dosai 1, 1/, 40, area('order')); await tap(/^Decrease quantity of Dosai 1/); expect(cart()).toHaveLength(1); expect(shown()).toMatch(/Remove Dosai 1\?/);
  }, 30000);
  it('choices are shown and can be changed', async () => {
    setCase('choices'); await start({ shop: { pos_customization_layout: 'grid' } }); await tap(/^Tea/, 40, area('categories')); await add('Masala Tea', 100); await tap(/^Large/); await tap(/^Add to order/, 100);
    expect(open()[0]).toMatch(/Masala Tea.*Large/); expect(buttons(/^Change options for Masala Tea/)).toHaveLength(1);
  }, 30000);
  it('the newest line is brought into view', async () => {
    setCase('follow'); const seen = []; const was = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function () { if (this.dataset.line) seen.push(this.dataset.line); };
    await start(); await add('Dosai 1'); await add('Dosai 2'); expect(seen.map(s => s.replace(/_\d+$/, ''))).toEqual(['Dosai 1', 'Dosai 2']); Element.prototype.scrollIntoView = was;
  }, 30000);
});

it('a till in the classic design shows its Standard layout instead', async () => {
  setCase('classic'); const cart = await start({ v2: false }); expect(shown()).toMatch(/All Items/); expect(shown()).not.toMatch(/Popular/); await add('Dosai 1'); expect(cart()).toEqual(['1 Dosai 1']);
}, 30000);

describe('the notices', () => {
  const openTill = async (layout) => {
    setCase(`notices ${layout}`); fx.calls.length = 0; fx.data = makeData(); fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; fx.data.StaffMember = staff; fx.data.MenuItem = MENU; fx.data.Order = [];
    const restaurant = makeRestaurant({ pos_layout: layout, menu_categories: ['Dosai', 'Juice', 'Tea', 'Sweets'] }); fx.data.Restaurant = [restaurant];
    fx.fn = { restaurantData: restaurantData(fx), posVerifyStaffPin: verifyStaffPin, posCashSession: () => ({ session: null }), posTimeClock: () => ({ entry: null, forgotten: null }) };
    localStorage.setItem('mealdrop.pos.newDesign', '1'); const { default: Page } = await import('@/pages/POSDashboard.jsx'); mount(<Page />, { restaurant }); await flush(150, 3);
    for (const d of '104') await tap(new RegExp(`^${d}$`), 5); await tap(/^Next$/, 5); for (let i = 0; i < 4; i += 1) await tap(/^1$/, 5); await flush(200, 3);
  };
  it('are one small button, which says what it is about and leads to it', async () => {
    await openTill('quick_sale'); expect(shown()).not.toMatch(/Count the float/); await tap(/^1 thing to set up/, 80); expect(shown()).toMatch(/cash drawer isn't open\. Count the float/);
    await tap(/^Open drawer$/, 200); expect(shown()).toMatch(/End of day/);
  }, 40000);
  it('Not now puts the button away', async () => { await openTill('quick_sale'); await tap(/^1 thing to set up/, 80); await tap(/^Not now$/, 80); expect(buttons(/thing to set up/)).toEqual([]); expect(shown()).not.toMatch(/Count the float/); }, 40000);
  it('stay a bar in the other layouts', async () => { await openTill('standard'); expect(shown()).toMatch(/Count the float/); expect(buttons(/thing to set up/)).toEqual([]); }, 40000);
});

describe('settings', () => {
  const settings = async (shop = {}) => {
    fx.calls.length = 0; fx.data = makeData(); fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; fx.data.MenuItem = MENU; const restaurant = makeRestaurant({ menu_categories: ['Dosai', 'Juice', 'Tea', 'Sweets'], ...shop }); fx.data.Restaurant = [restaurant];
    fx.fn = { updateRestaurantSettings: (a) => { fx.data.Restaurant = [{ ...fx.data.Restaurant[0], ...a.updates }]; return { success: true }; } };
    const { default: S } = await import('@/components/pos/POSSalesScreenSettings.jsx'); mount(<S restaurantId="r1" />, { restaurant }); await flush(150, 3);
  };
  const saved = () => fx.calls.filter(c => c[0] === 'invoke' && c[1] === 'updateRestaurantSettings').map(c => c[2].updates);
  it('the layout can be chosen, and then its popular items', async () => {
    setCase('choose'); await settings(); expect(shown()).not.toMatch(/Choose popular items/); await tap(/^Quick Sale/, 150); expect(saved()).toEqual([{ pos_layout: 'quick_sale' }]);
    expect(buttons(/^Quick Sale/)[0].className).not.toMatch(/bg-accent-50(\s|$)/);   // a light card under light words in dark mode
    await tap(/^Choose popular items/, 150); const box = (n) => document.querySelector(`input[aria-label="${n}"]`); expect(box('Juice 12').checked).toBe(false); fireEvent.click(box('Juice 12')); fireEvent.click(box('Dosai 2')); await flush(20, 1); expect(shown()).toMatch(/2 of 30 chosen/);
    await tap(/^Save$/, 150); expect(saved()[1]).toEqual({ pos_popular_items: ['Dosai 2', 'Juice 12'] }); expect(shown()).toMatch(/2 always shown/);
  }, 30000);
  it('no more than 30', async () => {
    setCase('limit'); await settings({ pos_layout: 'quick_sale', pos_popular_items: MENU.slice(0, 30).map(m => m.id) }); await tap(/^Choose popular items/, 150); expect(shown()).toMatch(/30 of 30 chosen/);
    expect(document.querySelector('input[aria-label="Sweets 8"]').disabled).toBe(true); expect(document.querySelector('input[aria-label="Dosai 1"]').disabled).toBe(false);
  }, 30000);
});
