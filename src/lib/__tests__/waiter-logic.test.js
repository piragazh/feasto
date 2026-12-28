import { describe, it, expect } from 'vitest';
import {
    lineState, tableParties, partyView, serveUpdate, tileName, guestsText, minutesText,
    addToBasket, setLineQuantity, basketView, orderItems, courseGuess, quickNotes, noteText, allergyText, orderAllergy,
    menuByCategory, fromPrice, tellKitchenText, isMine, splitByTiming, replaceLine, allergyFrom, allergyClash, gather,
} from '../waiter-logic.js';
import { isHeldItem, kitchenAction, kitchenStage } from '../kds-board.js';
import { fireCourse } from '../pos-course-logic.js';
import { stationAction } from '../kds-stations.js';

const NOW = new Date('2026-12-28T12:30:00.000Z');
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const table = (n, over = {}) => ({ id: `t${n}`, table_number: `Table ${n}`, capacity: 4, status: 'available', ...over });
const order = (over = {}) => ({
    id: 'o1', order_type: 'dine_in', table_id: 't1', table_number: 'Table 1', status: 'preparing', order_source: 'pos',
    payment_status: 'pending_payment', total: 600, created_date: ago(6), items: [{ name: 'Masala Dosai', price: 300, quantity: 2 }], ...over,
});
const only = (tables, orders, ctx) => partyView(tableParties(tables)[0], orders, { now: NOW, ...ctx });

describe('what each line of an order is doing', () => {
    it('is cooking from the moment it is sent', () => {
        const o = order();
        expect(lineState(o, o.items[0])).toBe('cooking');
    });

    it('is ready when the kitchen says so, and served once the ticket has gone out', () => {
        const ready = order({ ...kitchenAction(order(), 'ready', { now: NOW }).update });
        expect(lineState(ready, ready.items[0])).toBe('ready');
        const out = { ...ready, ...kitchenAction(ready, 'bump', { now: NOW }).update };
        expect(lineState(out, out.items[0])).toBe('served');
    });

    it('waits when it is to be cooked later, and is never shown as cooking', () => {
        const o = order({ items: [
            { name: 'Vadai', quantity: 1, course: 'starters', fired: true, fired_at: ago(5) },
            { name: 'Biriyani', quantity: 1, course: 'mains', fired: false },
        ] });
        expect(o.items.map(i => lineState(o, i))).toEqual(['cooking', 'later']);
    });

    it('waits even when everything on the order is for later', () => {
        const o = order({ status: 'confirmed', items: [{ name: 'Ice cream', quantity: 4, course: 'desserts', fired: false }] });
        expect(lineState(o, o.items[0])).toBe('later');
        expect(isHeldItem(o, o.items[0])).toBe(true);      // and the kitchen screen agrees
    });

    it('starts the later food and keeps what has already been eaten as served', () => {
        let o = order({ items: [
            { name: 'Vadai', quantity: 1, course: 'starters', fired: true, fired_at: ago(20) },
            { name: 'Biriyani', quantity: 1, course: 'mains', fired: false },
        ] });
        o = { ...o, ...kitchenAction(o, 'ready', { now: NOW }).update };
        o = { ...o, ...kitchenAction(o, 'bump', { now: NOW }).update };
        o = { ...o, items: fireCourse(o.items, 'mains', NOW) };
        expect(o.items.map(i => lineState(o, i))).toEqual(['served', 'cooking']);
    });

    it('knows the bar is ready while the kitchen is still cooking', () => {
        const stations = [{ id: 'kitchen', name: 'Kitchen', categories: [], order_types: [], is_default: true }, { id: 'bar', name: 'Bar', categories: ['Drinks'], order_types: [] }];
        const menuById = new Map([['f', { category: 'Dosai' }], ['d', { category: 'Drinks' }]]);
        const o = order({ items: [{ menu_item_id: 'f', name: 'Dosai', quantity: 1 }, { menu_item_id: 'd', name: 'Soda', quantity: 1 }],
            kitchen_stations: { bar: { stage: 'ready', cycle: '', ready_at: ago(1) } } });
        expect(o.items.map(i => lineState(o, i, { stations, menuById }))).toEqual(['cooking', 'ready']);
        // Served: the bar's part has gone, the kitchen's is still being made.
        const { update } = serveUpdate(o, { stations, menuById, now: NOW, by: 'Kavi' });
        const after = { ...o, ...update };
        expect(after.items.map(i => lineState(after, i, { stations, menuById }))).toEqual(['cooking', 'served']);
        expect(kitchenStage(after)).toBe('preparing');
        // The kitchen finishes too: the drink that was served does not come back as ready.
        const done = { ...after, ...stationAction(after, 'kitchen', 'ready', stations, menuById, { now: NOW }).update };
        expect(kitchenStage(done)).toBe('ready');
        expect(done.items.map(i => lineState(done, i, { stations, menuById }))).toEqual(['ready', 'served']);
    });

    it('has not reached the kitchen while it is only on this phone', () => {
        const o = order({ kept_on_till: true });
        expect(lineState(o, o.items[0])).toBe('unsent');
    });
});

describe('a table, in one word', () => {
    const word = (tb, orders = [], ctx) => { const v = only([tb], orders, ctx); return [v.state, v.word, v.detail]; };
    it('is free, with its seats', () => expect(word(table(1))).toEqual(['free', 'Free', '4 seats']));
    it('is seated until something is ordered', () => expect(word(table(1, { status: 'occupied', seated_at: ago(3), party_size: 2 }))).toEqual(['seated', 'No order yet', '2 guests, 3 min']));
    it('is cooking', () => expect(word(table(1, { status: 'occupied', seated_at: ago(12), party_size: 3 }), [order()])).toEqual(['cooking', 'Cooking', '3 guests, 12 min']));
    it('says there is food still to be started while they eat', () => {
        let o = order({ items: [{ name: 'Vadai', quantity: 1, course: 'starters', fired: true, fired_at: ago(20) }, { name: 'Biriyani', quantity: 2, course: 'mains', fired: false }] });
        o = { ...o, ...kitchenAction(o, 'bump', { now: NOW }).update };
        expect(word(table(1, { status: 'occupied', seated_at: ago(38), party_size: 2 }), [o])).toEqual(['eating', 'Eating', '2 to cook later']);
    });
    it('has food ready', () => {
        const o = order({ ...kitchenAction(order(), 'ready', { now: NOW }).update });
        expect(word(table(1, { status: 'occupied' }), [o])[1]).toBe('Food ready');
    });
    it('is eating once all of it has been served', () => {
        const o = order({ ...kitchenAction(order(), 'bump', { now: NOW }).update });
        expect(word(table(1, { status: 'occupied', seated_at: ago(38), party_size: 2 }), [o])).toEqual(['eating', 'Eating', '2 guests, 38 min']);
    });
    it('wants the bill, but food waiting in the kitchen comes first', () => {
        const tb = table(1, { status: 'occupied', bill_requested_at: ago(1) });
        const served = order({ ...kitchenAction(order(), 'bump', { now: NOW }).update });
        expect(word(tb, [served])[1]).toBe('Wants the bill');
        const ready = order({ id: 'o2', ...kitchenAction(order(), 'ready', { now: NOW }).update });
        expect(word(tb, [served, ready])[1]).toBe('Food ready');
    });
    it('is to clean, booked, or not in use', () => {
        expect(word(table(1, { status: 'needs_cleaning' }))).toEqual(['clean', 'To clean', 'Tap when clean']);
        expect(word(table(1, { status: 'reserved', guest_name: 'Priya' }))).toEqual(['booked', 'Booked', 'Priya']);
        expect(word(table(1, { status: 'maintenance' }))[1]).toBe('Not in use');
    });
    it('is in use whatever its record says while a bill is on it', () => {
        expect(word(table(1, { status: 'needs_cleaning' }), [order()])[0]).toBe('cooking');
        expect(word(table(1), [order()])[0]).toBe('cooking');
    });
    it('says when an order is still only on this phone', () => expect(word(table(1, { status: 'occupied' }), [order({ kept_on_till: true })]).slice(0, 2)).toEqual(['unsent', 'Not sent yet']));
    it('is waiting for the waiter when everything is for later', () => {
        const o = order({ status: 'confirmed', items: [{ name: 'Ice cream', quantity: 1, course: 'desserts', fired: false }] });
        expect(word(table(1, { status: 'occupied' }), [o]).slice(0, 2)).toEqual(['later', 'Not cooking yet']);
    });
});

describe('tables joined together', () => {
    it('are one tile with one bill', () => {
        const tables = [table(1, { merged_with: ['t2'] }), table(2, { merged_with: ['t1'] }), table(3)];
        const parties = tableParties(tables);
        expect(parties.map(p => p.name)).toEqual(['1 + 2', '3']);
        const v = partyView(parties[0], [order({ table_id: 't2', total: 100 }), order({ id: 'o2', total: 50 })], { now: NOW });
        expect(v.due).toBe(150);
        expect(v.title).toBe('Table 1 + Table 2');
    });
    it('leaves out a table that is switched off', () => expect(tableParties([table(1), table(2, { is_active: false })])).toHaveLength(1));
});

describe('names and times', () => {
    it('shortens a table to its number for the tile, and leaves names alone', () => {
        expect(['Table 4', '4', 'T4', 'Terrace 1'].map(tileName)).toEqual(['4', '4', '4', 'Terrace 1']);
    });
    it('says guests and time the way people do', () => {
        expect([guestsText(1), guestsText(2), guestsText(null)]).toEqual(['1 guest', '2 guests', '']);
        expect([minutesText(0), minutesText(12), minutesText(80), minutesText(null)]).toEqual(['just now', '12 min', '1 h 20 min', '']);
    });
});

describe('the ready list on the tables screen', () => {
    it('says how long the food has been waiting', () => {
        const o = order({ ...kitchenAction(order(), 'ready', { now: new Date(NOW - 2 * 60000) }).update });
        const v = only([table(1)], [o]);
        expect(v.readyMinutes).toBe(2);
        expect(v.ready.map(l => `${l.quantity} ${l.name}`)).toEqual(['2 Masala Dosai']);
    });
});

describe('the same dish from two rounds', () => {
    it('is one line to carry, unless it was asked for differently', () => {
        const l = (over) => ({ key: Math.random(), name: 'Dosai', quantity: 1, options: '', note: '', ...over });
        expect(gather([l(), l({ quantity: 2 }), l({ note: 'Not spicy' })]).map(x => [x.quantity, x.note])).toEqual([[3, ''], [1, 'Not spicy']]);
    });
});

describe('serving', () => {
    it('takes the ticket off the kitchen screen without touching the bill', () => {
        const o = order({ ...kitchenAction(order(), 'ready', { now: NOW }).update });
        const { update } = serveUpdate(o, { now: NOW, by: 'Kavi' });
        expect(update.kitchen).toMatchObject({ stage: 'bumped', bumped_by: 'Kavi' });
        expect(update.status).toBeUndefined();
    });
});

const dosai = { id: 'd', name: 'Masala Dosai', price: 300, category: 'Dosai', customization_options: [] };
const soda = { id: 's', name: 'Soda', price: 100, category: 'Water & Soda', customization_options: [{ name: 'Size', type: 'single', required: true, options: [{ label: 'Small', price: 0 }, { label: 'Medium', price: 50 }] }] };
const menu = new Map([['d', dosai], ['s', soda]]);
const plain = (item, over = {}) => ({ item_id: item.id, name: item.name, selection: { picks: {}, mealPicks: {}, isMeal: false }, notes: [], allergy: [], typed: '', quantity: 1, ...over });
const medium = { picks: { Size: 'Medium' }, mealPicks: {}, isMeal: false };

describe('the basket', () => {
    it('adds the same thing together, and keeps different ones apart', () => {
        let lines = addToBasket([], plain(dosai));
        lines = addToBasket(lines, plain(dosai));
        lines = addToBasket(lines, plain(dosai, { notes: ['Not spicy'] }));
        lines = addToBasket(lines, plain(soda, { selection: medium }));
        expect(lines.map(l => l.quantity)).toEqual([2, 1, 1]);
        expect(new Set(lines.map(l => l.key)).size).toBe(3);
    });
    it('takes a line out at nought', () => {
        const lines = addToBasket([], plain(dosai));
        expect(setLineQuantity(lines, lines[0].key, 0)).toEqual([]);
        expect(setLineQuantity(lines, lines[0].key, 5)[0].quantity).toBe(5);
    });
    it('puts a changed line back in its place, or joins it to its twin', () => {
        let lines = addToBasket(addToBasket([], plain(dosai)), plain(dosai, { notes: ['Not spicy'] }));
        expect(replaceLine(lines, lines[0].key, plain(dosai, { quantity: 3 })).map(l => l.quantity)).toEqual([3, 1]);
        lines = replaceLine(lines, lines[1].key, plain(dosai));
        expect(lines.map(l => l.quantity)).toEqual([2]);
    });
    it('is priced from the menu as it is now', () => {
        const lines = addToBasket(addToBasket([], plain(dosai, { quantity: 2 })), plain(soda, { selection: medium }));
        const v = basketView(lines, menu);
        expect([v.count, v.total]).toEqual([3, 750]);
        const happy = new Map([['d', { ...dosai, pos_price: 200 }], ['s', soda]]);
        expect(basketView(lines, happy).total).toBe(550);
    });
    it('points out what has sold out since', () => {
        const v = basketView(addToBasket([], plain(dosai)), new Map([['d', { ...dosai, is_available: false }]]));
        expect(v.gone.map(l => l.name)).toEqual(['Masala Dosai']);
        expect(basketView(addToBasket([], plain(dosai)), new Map()).gone).toHaveLength(1);
    });
    it('does not call everything sold out before the menu has loaded', () => expect(basketView(addToBasket([], plain(dosai)), null).gone).toEqual([]));
    it('asks again for a choice the menu has since made compulsory', () => {
        expect(basketView(addToBasket([], plain(soda)), menu).gone.map(l => l.problem)).toEqual(['choose']);
    });
});

describe('the order that is sent', () => {
    const lines = (...l) => l.reduce(addToBasket, []);
    it('is the same as one from the till', () => {
        const items = orderItems(lines(plain(dosai, { quantity: 2 }), plain(soda, { selection: medium, notes: ['No ice'] })), menu, NOW);
        expect(items).toEqual([
            { menu_item_id: 'd', name: 'Masala Dosai', price: 300, quantity: 2, customizations: {} },
            { menu_item_id: 's', name: 'Soda', price: 150, quantity: 1, customizations: { Size: 'Medium' }, specialInstructions: 'No ice' },
        ]);
    });
    it('holds the food for later in a course of its own', () => {
        const items = orderItems(lines(plain(dosai), plain(dosai, { later: true })), menu, NOW);
        expect(items.map(i => [i.course, i.fired])).toEqual([['starters', true], ['mains', false]]);
        const o = order({ items });
        expect(items.map(i => lineState(o, i))).toEqual(['cooking', 'later']);
        expect(items[0].fired_at).toBe(NOW.toISOString());
    });
    it('keeps drinks, food and desserts in their usual order', () => {
        const falooda = { id: 'f', name: 'Falooda', price: 350, category: 'Shakes, Lassi & Ice Cream', customization_options: [] };
        const m = new Map([...menu, ['f', falooda]]);
        const items = orderItems(lines(plain(soda, { selection: medium }), plain(dosai), plain(falooda, { later: true })), m, NOW);
        expect(items.map(i => i.course)).toEqual(['drinks', 'mains', 'desserts']);
    });
    it('can bring the tea after the meal', () => {
        const items = orderItems(lines(plain(dosai), plain(soda, { selection: medium, later: true })), menu, NOW);
        expect(items.map(i => i.course)).toEqual(['mains', 'desserts']);
    });
    it('writes an allergy first, where the kitchen screen turns it red', () => {
        const [item] = orderItems(lines(plain(dosai, { allergy: ['nuts', 'milk'], notes: ['Not spicy'], typed: 'well done' })), menu, NOW);
        expect(item.specialInstructions).toBe('ALLERGY: tree nuts, milk. Not spicy, well done');
    });
});

describe('allergies', () => {
    it('reads one back off the bill, so the next round is warned too', () => {
        const orders = [order({ notes: allergyText(['nuts'], 'kiwi') }), order({ id: 'o2', notes: 'Birthday' })];
        expect(orderAllergy(orders)).toBe('ALLERGY: tree nuts, kiwi');
        expect(orderAllergy([order()])).toBe('');
    });
    it('keeps something typed with the ones that were tapped', () => {
        expect(noteText({ allergy: ['milk'], allergyOther: 'kiwi', notes: [], typed: '' })).toBe('ALLERGY: milk, kiwi');
        const lines = addToBasket(addToBasket([], plain(dosai, { allergyOther: 'kiwi' })), plain(dosai));
        expect(lines).toHaveLength(2);
    });
    it('can be read back, to warn about a dish on the next round', () => {
        expect(allergyFrom('ALLERGY: tree nuts, gluten (wheat), kiwi')).toEqual({ allergens: ['nuts', 'gluten'], other: 'kiwi' });
        expect(allergyFrom('')).toEqual({ allergens: [], other: '' });
        expect(allergyFrom('Birthday')).toEqual({ allergens: [], other: '' });
    });
    it('is matched only against allergens the shop has confirmed', () => {
        const milky = { allergens: ['milk'], allergens_confirmed: true };
        expect(allergyClash(milky, ['milk', 'nuts'])).toEqual(['milk']);
        expect(allergyClash({ ...milky, allergens_confirmed: false }, ['milk'])).toEqual([]);
        expect(allergyClash(undefined, ['milk'])).toEqual([]);
    });
    it('is nothing when nothing was chosen', () => expect(allergyText([], ' ')).toBe(''));
});

describe('small things the kitchen is often told', () => {
    it('fit the kind of item', () => {
        expect(quickNotes({ category: 'Water & Soda' })).toContain('No ice');
        expect(quickNotes({ category: 'Tea & Coffee' })).toContain('Less sugar');
        expect(quickNotes({ category: 'Dosai' })).toContain('Not spicy');
        expect(quickNotes({ category: 'Dosai' })).not.toContain('No ice');
    });
    it('are written on one line', () => expect(noteText({ notes: ['No ice', 'Less sugar'], typed: '', allergy: [] })).toBe('No ice, Less sugar'));
});

describe('the menu', () => {
    const r = { menu_categories: ['Dosai', 'Tea', 'Empty'], category_order: ['Tea'], item_order: { Dosai: ['d2'] } };
    const items = [
        { id: 'd1', name: 'Plain', category: 'Dosai', price: 1 }, { id: 'd2', name: 'Ghee', category: 'Dosai', price: 1 },
        { id: 't', name: 'Tea', category: 'Tea', price: 1 }, { id: 'x', name: 'Extra', category: 'New', price: 1 },
        { id: 'off', name: 'Off', category: 'Dosai', price: 1, is_available: false }, { id: 'so', name: 'Sold', category: 'Dosai', price: 1, is_available: false, auto_86ed: true },
        { id: 'late', name: 'Breakfast', category: 'Dosai', price: 1, is_available: false, _scheduled_out: true },
    ];
    it('is in the shop\'s own order, with nothing lost and nothing empty', () => {
        const m = menuByCategory(r, items);
        expect(m.map(c => c.name)).toEqual(['Tea', 'Dosai', 'New']);
        expect(m[1].items.map(i => i.id)).toEqual(['d2', 'd1', 'so']);
    });
    it('shows what ran out, and hides what is switched off', () => expect(menuByCategory(r, items)[1].items.at(-1)).toMatchObject({ id: 'so', soldOut: true }));
    it('gives the least an item can cost', () => {
        expect(fromPrice(soda)).toEqual({ price: 100, varies: true });
        expect(fromPrice(dosai)).toEqual({ price: 300, varies: false });
        const must = { ...soda, customization_options: [{ ...soda.customization_options[0], options: [{ label: 'M', price: 50 }, { label: 'L', price: 90 }] }] };
        expect(fromPrice(must)).toEqual({ price: 150, varies: true });
    });
    it('sorts by the kind of food for courses', () => {
        expect(['Tea & Coffee', 'Short Eats', 'Rice & Noodles', 'Shakes, Lassi & Ice Cream', 'Side Orders'].map(courseGuess)).toEqual(['drinks', 'starters', 'mains', 'desserts', 'mains']);
    });
});

describe('telling the kitchen by mouth', () => {
    it('is one sentence with everything that matters', () => {
        const items = [{ name: 'Masala Dosai', quantity: 2 }, { name: 'Soda', quantity: 1, customizations: { Size: 'Medium' }, specialInstructions: 'No ice' }, { name: 'Falooda', quantity: 1, fired: false }];
        expect(tellKitchenText('Table 1', items)).toBe('Table 1: 2 Masala Dosai, 1 Soda (Medium, No ice). For later: 1 Falooda');
    });
    it('puts now and later apart', () => {
        const s = splitByTiming([{ name: 'A', quantity: 2 }, { name: 'B', quantity: 1, fired: true }, { name: 'C', quantity: 1, fired: false }]);
        expect([s.now.length, s.later.length]).toEqual([2, 1]);
    });
});

describe('whose table it is', () => {
    const me = { id: 's2', full_name: 'Kavi Kumar' };
    it('goes by the name on the table, then by who took the order', () => {
        const mine = (tb, orders) => isMine(only([tb], orders), me);
        expect(mine(table(1, { status: 'occupied', assigned_server: 'kavi kumar' }), [])).toBe(true);
        expect(mine(table(1, { status: 'occupied', assigned_server: 'Priya' }), [order({ staff_id: 's2' })])).toBe(false);
        expect(mine(table(1, { status: 'occupied' }), [order({ staff_id: 's2' })])).toBe(true);
        expect(mine(table(1), [])).toBe(false);
    });
});
