/**
 * The kitchen's own progress, kept apart from the order's status.
 *
 * Regression guards for the bugs this replaced:
 *  - "Ready" on a delivery order set out_for_delivery with no driver, so no
 *    driver could accept it (they can only take 'preparing' orders) and the
 *    customer was told it was on its way while it sat on the pass.
 *  - "Complete" on a delivery order set 'delivered' while it was still in the shop.
 *  - Table orders could never leave the board until the bill was paid, and a
 *    paid table was closed and freed as soon as its food went out.
 */
import { describe, it, expect } from 'vitest';
import {
    kitchenAction, kitchenStage, isOnKitchenBoard, undoFor, actionLabel, nextAction,
    isScheduledLater, ticketStart, itemModifiers, itemNote, mentionsAllergy, allDaySummary, isHeldItem,
} from '../kds-board.js';

const NOW = new Date('2026-12-08T12:00:00Z');
const at = (min) => new Date(NOW.getTime() + min * 60000).toISOString();
const order = (x = {}) => ({ id: 'o1', order_source: 'online', order_type: 'collection', status: 'confirmed', created_date: at(-5), items: [{ name: 'Burger', quantity: 1 }], ...x });
const run = (o, action) => { const r = kitchenAction(o, action, { now: NOW }); return r.update ? { ...o, ...r.update } : r; };

describe('delivery orders', () => {
    const d = order({ order_type: 'delivery', status: 'preparing' });

    it('REGRESSION GUARD: Ready keeps status preparing, so a driver can still accept it', () => {
        const after = run(d, 'ready');
        expect(after.status).toBe('preparing');
        expect(kitchenStage(after)).toBe('ready');
        expect(isOnKitchenBoard(after)).toBe(true);
    });

    it('REGRESSION GUARD: bumping never marks it delivered', () => {
        const after = run(run(d, 'ready'), 'bump');
        expect(after.status).toBe('preparing');
        expect(isOnKitchenBoard(after)).toBe(false);
    });

    it('leaves the board by itself once a driver picks it up', () => {
        expect(isOnKitchenBoard({ ...run(d, 'ready'), status: 'out_for_delivery' })).toBe(false);
    });

    it('a never-started delivery marked Ready goes to preparing (dispatchable)', () => {
        expect(run(order({ order_type: 'delivery', status: 'confirmed' }), 'ready').status).toBe('preparing');
    });
});

describe('table orders', () => {
    const t = order({ order_type: 'dine_in', order_source: 'pos', table_id: 't1', status: 'preparing', payment_status: 'pending_payment' });

    it('REGRESSION GUARD: served food leaves the board while the bill stays open', () => {
        const after = run(run(t, 'ready'), 'bump');
        expect(isOnKitchenBoard(after)).toBe(false);
        expect(after.status).toBe('ready_for_collection'); // not collected: the POS closes the bill
    });

    it('REGRESSION GUARD: a PAID table is not closed by the kitchen either', () => {
        const after = run(run({ ...t, payment_status: 'paid_card' }, 'ready'), 'bump');
        expect(after.status).not.toBe('collected');
    });

    it('a newly fired course brings the ticket back as New', () => {
        const coursed = { ...t, items: [
            { name: 'Soup', course: 'starters', fired: true, fired_at: at(-20) },
            { name: 'Steak', course: 'mains', fired: false },
        ] };
        const bumped = run(run(coursed, 'ready'), 'bump');
        expect(isOnKitchenBoard(bumped)).toBe(false);
        const fired = { ...bumped, items: [bumped.items[0], { ...bumped.items[1], fired: true, fired_at: at(-1) }] };
        expect(isOnKitchenBoard(fired)).toBe(true);
        expect(kitchenStage(fired)).toBe('new');
        expect(ticketStart(fired)).toBe(Date.parse(at(-1)));
    });

    it('held lines are marked and left out of the all-day count', () => {
        const o = { ...t, items: [{ name: 'Soup', course: 'starters', fired: true, fired_at: at(-1), quantity: 2 }, { name: 'Steak', course: 'mains', quantity: 3 }] };
        expect(isHeldItem(o, o.items[1])).toBe(true);
        expect(allDaySummary([o])).toEqual([{ name: 'Soup', qty: 2 }]);
    });
});

describe('collection, takeaway and kiosk', () => {
    it('Ready tells the customer (ready_for_collection); bump closes it as collected', () => {
        const r = run(order(), 'ready');
        expect(r.status).toBe('ready_for_collection');
        const b = run(r, 'bump');
        expect(b.status).toBe('collected');
        expect(isOnKitchenBoard(b)).toBe(false);
    });

    it('kiosk orders keep both status fields in step', () => {
        const k = order({ order_source: 'kiosk', order_type: 'takeaway', status: 'confirmed', order_status: 'confirmed', payment_status: 'paid_card' });
        const s = run(k, 'start');
        expect([s.order_status, s.status]).toEqual(['preparing', 'preparing']);
        const b = run(run(s, 'ready'), 'bump');
        expect([b.order_status, b.status]).toEqual(['completed', 'collected']);
    });

    it('Start on an order the till has not accepted moves it to preparing', () => {
        expect(run(order({ status: 'pending' }), 'start').status).toBe('preparing');
    });

    it('the next action and its wording follow the stage', () => {
        expect(['new', 'preparing', 'ready'].map(nextAction)).toEqual(['start', 'ready', 'bump']);
        expect(actionLabel(order({ order_type: 'delivery' }), 'ready')).toBe('Sent out');
        expect(actionLabel(order({ order_type: 'dine_in' }), 'ready')).toBe('Served');
    });

    it('another screen ahead of the kitchen wins (till marked it ready)', () => {
        const started = run(order(), 'start');
        expect(kitchenStage({ ...started, status: 'ready_for_collection' })).toBe('ready');
    });
});

describe('undo and recall', () => {
    it('undo puts back exactly the fields the tap changed', () => {
        const o = order({ status: 'ready_for_collection' });
        const { update } = kitchenAction(o, 'bump', { now: NOW });
        const prev = undoFor(o, update);
        expect(prev).toEqual({ status: 'ready_for_collection', kitchen: {} });
        expect(isOnKitchenBoard({ ...o, ...update, ...prev })).toBe(true);
    });

    it('recall brings a bumped collection order back to Ready', () => {
        const b = run(run(order(), 'ready'), 'bump');
        const r = run(b, 'recall');
        expect(r.status).toBe('ready_for_collection');
        expect(kitchenStage(r)).toBe('ready');
        expect(isOnKitchenBoard(r)).toBe(true);
    });

    it('cancelled orders cannot be started, bumped or recalled', () => {
        for (const a of ['start', 'ready', 'bump', 'recall']) {
            expect(kitchenAction(order({ status: 'cancelled' }), a).error).toBeTruthy();
        }
    });
});

describe('pre-orders', () => {
    const pre = order({ is_scheduled: true, scheduled_for: at(60), created_date: at(-300) });
    it('stay off the board until their lead time, then start their clock there', () => {
        expect(isScheduledLater(pre, NOW.getTime(), 20)).toBe(true);
        expect(isScheduledLater(pre, NOW.getTime() + 45 * 60000, 20)).toBe(false);
        expect(ticketStart(pre, 20)).toBe(Date.parse(at(40)));
    });
});

describe('what the cook reads', () => {
    it('removals and additions are told apart, with option counts', () => {
        const mods = itemModifiers({
            customizations: { Remove: ['Onions'], Extras: ['Cheese', 'Bacon'], Sauce: 'Mayo', Meal_meal_Drink: 'Coke' },
            itemQuantities: { Extras_Cheese: 2 },
        });
        expect(mods).toEqual([
            { label: 'Remove', text: 'Onions', tone: 'remove' },
            { label: 'Extras', text: '2× Cheese, Bacon', tone: 'add' },
            { label: 'Sauce', text: 'Mayo', tone: 'normal' },
            { label: 'Drink', text: 'Coke', tone: 'normal' },
        ]);
    });

    it('drops the colon menu option names end with (no "Options:: Plain")', () => {
        expect(itemModifiers({ customizations: { 'Options:': 'Plain', 'Choose A Drink:': 'Pepsi Max' } }).map(m => m.label))
            .toEqual(['Options', 'Choose A Drink']);
    });

    it('reads the till\'s per-item instructions', () => {
        expect(itemNote({ specialInstructions: ' no salt ' })).toBe('no salt');
        expect(itemNote({})).toBe('');
    });

    it('spots allergy notes', () => {
        expect(mentionsAllergy('Severe nut allergy!!')).toBe(true);
        expect(mentionsAllergy('Coeliac - gluten free please')).toBe(true);
        expect(mentionsAllergy('Extra napkins')).toBe(false);
    });
});
