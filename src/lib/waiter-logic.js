/**
 * The waiter's phone: what each table is doing, in one word, and the order
 * being taken. Pure, so every rule is tested (__tests__/waiter-logic.test.js).
 *
 * The kitchen's side of an order is read with the kitchen screen's own rules
 * (kds-board, kds-stations): the phone and the kitchen can never disagree about
 * what is cooking, ready or served.
 */
import { billWithService } from './service-charge.js';
import {
    isHeldItem, isServedLine, itemNote, kitchenAction, kitchenCycle, kitchenStage, kitchenStateOf, mentionsAllergy, ticketStart,
} from './kds-board.js';
import { involvedStations, lineStations, stationAction, stationServed, stationStage, stationStateOf } from './kds-stations.js';
import { COURSES, COURSE_LABELS, courseOf } from './pos-course-logic.js';
import { isUnpaid, joinedTables, tableAmountDue, tableLabel } from './pos-table-logic.js';
import { itemsLeft } from './pos-refund-logic.js';
import { confirmItem, firstMissing, selectionPrice, startSelection } from './pos-item-options.js';
import { optionPrice } from './item-pricing.js';
import { usableOptionGroups } from './option-groups.js';
import { optionsText } from './item-options-text.js';
import { allergenDisplay } from './allergen-logic.js';

const pennies = (n) => Math.round((Number(n) || 0) * 100) / 100;
const minutesSince = (iso, now) => {
    const t = Date.parse(iso || '');
    return Number.isFinite(t) ? Math.max(0, Math.floor((now.getTime() - t) / 60000)) : null;
};

// ── What the kitchen is doing with a line ────────────────────────────────────

/** 'unsent' (only on this phone) | 'later' | 'cooking' | 'ready' | 'served' */
export function lineState(order, item, { stations = [], menuById } = {}) {
    if (order.kept_on_till) return 'unsent';
    if (isHeldItem(order, item)) return 'later';
    if (isServedLine(order, item) || kitchenStateOf(order)?.stage === 'bumped') return 'served';
    // The drinks can be ready at the bar, or served, while the kitchen is still cooking.
    const made = lineStations(item, order, stations, menuById);
    const gone = (id) => stationServed(order, item, id) || stationStateOf(order, id)?.stage === 'bumped';
    if (made.length && made.every(gone)) return 'served';
    if (kitchenStage(order) === 'ready') return 'ready';
    return made.length && made.every((id) => gone(id) || stationStage(order, id) === 'ready') ? 'ready' : 'cooking';
}

/** When the food that is ready was made. */
function readySince(order, { stations = [] } = {}) {
    const times = [kitchenStateOf(order)?.ready_at, ...stations.map((s) => stationStateOf(order, s.id)?.ready_at)].filter(Boolean).sort();
    return times[0] || order.updated_date || null;
}

/**
 * The food has been taken to the table: the same record as "Served" on the
 * kitchen screen, so the ticket leaves it. With several stations only the ones
 * that are ready are done. all: also what the kitchen never marked as ready (it
 * works from paper).
 */
export function serveUpdate(order, { stations = [], menuById, now = new Date(), by, all = false } = {}) {
    if (all || !stations.length || kitchenStage(order) === 'ready') return kitchenAction(order, 'bump', { now, by });
    let update = {};
    let current = order;
    for (const id of involvedStations(order, stations, menuById)) {
        if (stationStage(order, id) !== 'ready') continue;
        const res = stationAction(current, id, 'bump', stations, menuById, { now, by });
        if (res.error) return res;
        update = { ...update, ...res.update };
        current = { ...current, ...res.update };
    }
    return { update };
}

// ── Words ────────────────────────────────────────────────────────────────────

/** "Table 4", "T4" and "4" are all 4 on a tile that is obviously a table. */
export const tileName = (number) => tableLabel(number).replace(/^Table (?=\d)/, '');

export const guestsText = (n) => (Number(n) > 0 ? `${n} ${Number(n) === 1 ? 'guest' : 'guests'}` : '');

export function minutesText(mins) {
    if (mins == null) return '';
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min`;
    return `${Math.floor(mins / 60)} h ${mins % 60} min`;
}

const listed = (...parts) => parts.filter(Boolean).join(', ');

// ── Tables ───────────────────────────────────────────────────────────────────

/** One tile for each party: tables joined together are one tile with one bill. */
export function tableParties(tables) {
    const seen = new Set();
    const out = [];
    for (const table of (tables || []).filter((t) => t && t.is_active !== false)) {
        if (seen.has(table.id)) continue;
        const group = joinedTables(tables, table);
        group.forEach((t) => seen.add(t.id));
        out.push({ id: table.id, table, tables: group, name: group.map((t) => tileName(t.table_number)).join(' + ') });
    }
    return out;
}

const WORDS = {
    free: 'Free', seated: 'No order yet', unsent: 'Not sent yet', cooking: 'Cooking', later: 'Not cooking yet', ready: 'Food ready',
    eating: 'Eating', bill: 'Wants the bill', clean: 'To clean', booked: 'Booked', closed: 'Not in use',
};

/** Everything the phone shows about one party. orders: the restaurant's open table orders. */
export function partyView(party, orders, { now = new Date(), stations = [], menuById, restaurant, wholeMoney = false } = {}) {
    const ids = new Set(party.tables.map((t) => t.id));
    const mine = (orders || []).filter((o) => ids.has(o.table_id));
    const ctx = { stations, menuById };
    const lines = mine.flatMap((order) => {
        // The kitchen's rules look at the whole order; what was refunded is left off the list.
        const whole = { ...order, items: itemsLeft(order) };
        return whole.items.map((item, i) => ({
            key: `${order.id}:${i}`, order, item, name: item.name, quantity: Number(item.quantity) || 1,
            options: optionsText(item.customizations), note: itemNote(item), allergy: mentionsAllergy(itemNote(item)),
            state: lineState(whole, item, ctx),
        }));
    });
    const by = (state) => lines.filter((l) => l.state === state);
    const ready = by('ready'), cooking = by('cooking'), unsent = by('unsent');
    const later = COURSES.map((course) => ({ course, label: COURSE_LABELS[course], lines: by('later').filter((l) => courseOf(l.item) === course) })).filter((g) => g.lines.length);
    const { table } = party;
    const first = (field) => party.tables.map((t) => t[field]).find(Boolean);
    // What the guests pay: the food, and the table's service charge where it has one.
    const { total: due, service, percent } = billWithService(tableAmountDue(mine), party.tables, restaurant, wholeMoney);

    const state = ready.length ? 'ready'
        : unsent.length ? 'unsent'
        : first('bill_requested_at') && mine.length ? 'bill'
        : cooking.length ? 'cooking'
        : lines.length ? (later.length && !by('served').length ? 'later' : 'eating')
        : { occupied: 'seated', needs_cleaning: 'clean', reserved: 'booked', maintenance: 'closed' }[table.status] || 'free';

    const guests = first('party_size') || null;
    const minutes = minutesSince(first('seated_at') || mine.map((o) => o.created_date).filter(Boolean).sort()[0], now);
    const seats = party.tables.reduce((n, t) => n + (Number(t.capacity) || 0), 0);
    const oldest = (list, since) => list.reduce((max, l) => Math.max(max, minutesSince(since(l.order), now) ?? 0), 0);
    const detail = {
        free: seats ? `${seats} ${seats === 1 ? 'seat' : 'seats'}` : '',
        clean: 'Tap when clean',
        booked: table.guest_name || (seats ? `${seats} seats` : ''),
        closed: '',
        // What the waiter still has to do about this table says more than the clock.
        eating: later.length ? `${later.flatMap((g) => g.lines).reduce((n, l) => n + l.quantity, 0)} to cook later` : undefined,
    }[state] ?? listed(guestsText(guests), minutesText(minutes));

    return {
        ...party, title: party.tables.map((t) => tableLabel(t.table_number)).join(' + '), state, word: WORDS[state], detail,
        orders: mine, lines, ready, cooking, later, unsent, served: by('served'), due, service, servicePercent: percent, paid: mine.length > 0 && !mine.some(isUnpaid),
        guests, minutes, seats, billAskedAt: first('bill_requested_at') || null, server: first('assigned_server') || '',
        cookingMinutes: oldest(cooking, (o) => new Date(ticketStart(o)).toISOString()),
        readyMinutes: oldest(ready, (o) => readySince(o, ctx)),
        // One buzz for each time food becomes ready, whichever phone sees it.
        readyKey: ready.map((l) => `${l.key}@${readySince(l.order, ctx) || kitchenCycle(l.order)}`).join('|'),
    };
}

/** The same dish from two rounds, on one line: what has to be carried, not how it was rung in. */
export function gather(lines) {
    const out = new Map();
    for (const l of lines) {
        const id = JSON.stringify([l.name, l.options, l.note]);
        out.set(id, out.has(id) ? { ...out.get(id), quantity: out.get(id).quantity + l.quantity } : l);
    }
    return [...out.values()];
}

/** Is this party looked after by me? By the name on the table, else by who took the order. */
export function isMine(view, staff) {
    if (!staff?.id) return false;
    const me = String(staff.full_name || '').trim().toLowerCase();
    if (view.server) return view.server.trim().toLowerCase() === me;
    return view.orders.some((o) => o.staff_id === staff.id || o.offline_staff_id === staff.id);
}

// ── The menu ─────────────────────────────────────────────────────────────────

/** Ran out by itself (stock reached nought): shown as sold out. Anything else that is off is hidden. */
const ranOut = (item) => item.is_available === false && !item._scheduled_out && (item.auto_86ed === true || (item.track_stock === true && Number(item.stock_quantity) <= 0));

/** [{ name, items }] in the shop's own order; a category missing from the shop's list still shows. */
export function menuByCategory(restaurant, items) {
    const known = restaurant?.menu_categories || [];
    const first = (restaurant?.category_order || []).filter((c) => known.includes(c));
    const names = [...new Set([...first, ...known, ...(items || []).map((i) => i.category || 'Other')])];
    return names.map((name) => {
        const all = (items || []).filter((i) => (i.category || 'Other') === name);
        const order = restaurant?.item_order?.[name] || [];
        const place = (i) => { const at = order.indexOf(i.id); return at < 0 ? order.length : at; };
        const sorted = all.map((i, n) => [i, n]).sort(([a, x], [b, y]) => place(a) - place(b) || x - y).map(([i]) => i);
        return { name, items: [...sorted.filter((i) => i.is_available !== false), ...sorted.filter(ranOut).map((i) => ({ ...i, soldOut: true }))] };
    }).filter((c) => c.items.length);
}

/** The least this item can cost, and whether choices change it ("from Rs 100.00"). */
export function fromPrice(item) {
    const groups = usableOptionGroups(item?.customization_options);
    const base = Number(item?.pos_price != null ? item.pos_price : item?.price) || 0;
    const least = groups.filter((g) => g.required && g.type !== 'meal_upgrade').reduce((sum, g) => sum + Math.min(...g.options.map((o) => optionPrice(o))), 0);
    return { price: pennies(base + least), varies: groups.some((g) => g.options.some((o) => optionPrice(o) !== 0)) };
}

// First match wins: "Shakes, Lassi & Ice Cream" is brought after the meal.
const COURSE_BY_NAME = [
    ['desserts', /dessert|ice cream|sweet|cake|pudding|falooda|faluda/i],
    ['starters', /starter|short eat|snack|appeti[sz]er|soup|nibble/i],
    ['drinks', /drink|juice|water|soda|tea\b|coffee|beverage|beer|wine|spirit|cocktail|mocktail|shake|smoothie|lassi/i],
];
export const courseGuess = (category) => COURSE_BY_NAME.find(([, re]) => re.test(category || ''))?.[0] || 'mains';

const HOT_DRINK = /tea\b|coffee/i;
/** One-tap notes that suit the item, so nothing has to be typed. */
export function quickNotes(item) {
    const category = item?.category || '';
    const kind = courseGuess(category);
    if (kind === 'drinks') return HOT_DRINK.test(category) ? ['Less sugar', 'No sugar', 'No milk', 'Extra hot'] : ['No ice', 'Less ice', 'Less sugar', 'Not cold'];
    if (kind === 'desserts') return ['Less sugar', 'Extra spoons'];
    return ['Not spicy', 'Extra spicy', 'No onion', 'Sauce on the side'];
}

// ── Allergies and notes ──────────────────────────────────────────────────────

/** What guests call the 14 allergens. */
export const ALLERGY_WORDS = {
    nuts: 'tree nuts', peanuts: 'peanuts', milk: 'milk', eggs: 'eggs', gluten: 'gluten (wheat)', fish: 'fish', crustaceans: 'prawns or crab', sesame: 'sesame',
    soya: 'soya', mustard: 'mustard', molluscs: 'squid or mussels', celery: 'celery', lupin: 'lupin', sulphites: 'sulphites',
};

/** "ALLERGY: tree nuts, milk". The word is what turns it red on the kitchen screen. */
export function allergyText(allergens = [], other = '') {
    const what = [...allergens.map((a) => ALLERGY_WORDS[a] || a), String(other || '').trim()].filter(Boolean);
    return what.length ? `ALLERGY: ${what.join(', ')}` : '';
}

const ALLERGEN_OF = Object.fromEntries(Object.entries(ALLERGY_WORDS).map(([id, words]) => [words, id]));
/** An allergy written on an earlier order, back as what was tapped and what was typed. */
export function allergyFrom(text) {
    const what = /^ALLERGY:\s*(.*)$/i.exec(String(text || '').trim())?.[1];
    const parts = (what || '').split(/ALLERGY:|,/i).map((p) => p.trim()).filter(Boolean);
    return { allergens: [...new Set(parts.map((p) => ALLERGEN_OF[p]).filter(Boolean))], other: [...new Set(parts.filter((p) => !ALLERGEN_OF[p]))].join(', ') };
}

/** What a dish has in it that a guest can't have. Only allergens the shop has confirmed: never a guess. */
export const allergyClash = (item, allergens) => allergenDisplay(item).allergens.filter((a) => (allergens || []).includes(a));

/** What this party has already told us, so the next round is warned as well. */
export const orderAllergy = (orders) => [...new Set((orders || []).map((o) => String(o.notes || '').trim()).filter((n) => /^ALLERGY:/i.test(n)))].join(' ');

/** A line's note as the kitchen reads it: the allergy first. */
export function noteText({ allergy = [], allergyOther = '', notes = [], typed = '' }) {
    const rest = [...notes, String(typed || '').trim()].filter(Boolean).join(', ');
    return [allergyText(allergy, allergyOther), rest].filter(Boolean).join('. ');
}

// ── The basket ───────────────────────────────────────────────────────────────
//
// A line holds what was chosen, not what it cost: a phone sits in a pocket for
// hours and a timed price or a sold-out item changes meanwhile. It is priced and
// checked against the menu every time it is shown.

const sameAs = (l) => JSON.stringify([l.item_id, l.selection, [...(l.notes || [])].sort(), [...(l.allergy || [])].sort(), String(l.allergyOther || '').trim(), String(l.typed || '').trim(), !!l.later]);

export function addToBasket(lines, line) {
    const twin = lines.find((l) => sameAs(l) === sameAs(line));
    if (twin) return lines.map((l) => (l === twin ? { ...l, quantity: l.quantity + line.quantity } : l));
    const next = lines.reduce((n, l) => Math.max(n, Number(l.key.slice(1)) || 0), 0) + 1;
    return [...lines, { ...line, key: `l${next}` }];
}

/** Put a changed line back in its place, joining it to one that is now the same. */
export function replaceLine(lines, key, line) {
    const twin = lines.find((l) => l.key !== key && sameAs(l) === sameAs(line));
    if (!twin) return lines.map((l) => (l.key === key ? { ...line, key } : l));
    return lines.filter((l) => l.key !== key).map((l) => (l === twin ? { ...l, quantity: l.quantity + line.quantity } : l));
}

export const setLineQuantity = (lines, key, quantity) => (quantity < 1 ? lines.filter((l) => l.key !== key) : lines.map((l) => (l.key === key ? { ...l, quantity: Math.min(99, quantity) } : l)));

const chosen = (item, line) => startSelection(item, { customizations: line.selection?.picks, mealCustomizations: line.selection?.mealPicks, isMeal: line.selection?.isMeal });

/** The basket as shown: priced from the menu, with what can no longer be sent. menuById null: not loaded yet. */
export function basketView(lines, menuById) {
    const view = (lines || []).map((line) => {
        const item = menuById?.get(line.item_id);
        const problem = !menuById ? '' : !item || item.is_available === false ? 'sold_out' : firstMissing(item, chosen(item, line)) ? 'choose' : '';
        const price = item ? selectionPrice(item, chosen(item, line)) : Number(line.price) || 0;
        const made = item && confirmItem(item, chosen(item, line), '');
        return { ...line, item, problem, price, total: pennies(price * line.quantity), options: optionsText(made?.customizations), note: noteText(line) };
    });
    return {
        lines: view, now: view.filter((l) => !l.later), later: view.filter((l) => l.later), gone: view.filter((l) => l.problem),
        count: view.reduce((n, l) => n + l.quantity, 0), total: pennies(view.reduce((n, l) => n + l.total, 0)),
    };
}

/**
 * The lines as they are sent, the same as the till's. With something to cook
 * later the food is put in courses: the kitchen holds a course until it is told
 * to start it, so now and later must never share one.
 */
export function orderItems(lines, menuById, now = new Date()) {
    const rank = (line) => {
        const at = COURSES.indexOf(courseGuess(menuById.get(line.item_id)?.category));
        return line.later && at === 0 ? COURSES.length - 1 : at;       // a drink for later comes after the meal
    };
    const firstLater = Math.max(1, Math.min(...lines.filter((l) => l.later).map(rank)));
    const holding = lines.some((l) => l.later);
    return lines.map((line) => {
        const item = menuById.get(line.item_id);
        const made = confirmItem(item, chosen(item, line), noteText(line));
        const out = { menu_item_id: item.id, name: item.name, price: made.price, quantity: line.quantity, customizations: made.customizations || {} };
        if (made.specialInstructions) out.specialInstructions = made.specialInstructions;
        if (!holding) return out;
        if (line.later) return { ...out, course: COURSES[Math.max(firstLater, rank(line))], fired: false };
        return { ...out, course: COURSES[Math.min(firstLater - 1, rank(line))], fired: true, fired_at: now.toISOString() };
    });
}

/** What is cooked now and what waits, in an order that has been sent. */
export const splitByTiming = (items) => ({ now: (items || []).filter((i) => i.fired !== false), later: (items || []).filter((i) => i.fired === false) });

const spoken = (i) => `${i.quantity} ${i.name}${[optionsText(i.customizations), i.specialInstructions].filter(Boolean).length ? ` (${[optionsText(i.customizations), i.specialInstructions].filter(Boolean).join(', ')})` : ''}`;

/** Said to the kitchen in person when the phone can't reach it. */
export function tellKitchenText(tableName, items) {
    const { now, later } = splitByTiming(items);
    const text = [now.map(spoken).join(', '), later.length && `For later: ${later.map(spoken).join(', ')}`].filter(Boolean).join('. ');
    return `${tableName}: ${text}`;
}
