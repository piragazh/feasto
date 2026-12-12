import { describe, it, expect } from 'vitest';
import {
    isOpenTableOrder, canClearTable, tableAmountDue, tablesForParty, clampTablePosition,
    seatPatch, minutesSeated, seatedTone, formatSeated, floorSummary,
} from '../pos-table-logic.js';
import { orderSourceKey, sourceCounts } from '../order-source.js';
import { hourlySales, hourIn } from '../pos-report-logic.js';
import {
    normaliseStations, lineStations, isOnStationBoard, stationStage, stationAction, involvedStations, stationLineIndexes,
} from '../kds-stations.js';

const dine = (o) => ({ order_type: 'dine_in', table_id: 't5', status: 'pending', payment_status: 'pending_payment', total: 10, ...o });

describe('table orders stay on their table until paid (Tilbury bug, Dec 2026)', () => {
    it('a READY unpaid table order is still an open table order', () => {
        expect(isOpenTableOrder(dine({ status: 'ready_for_collection' }))).toBe(true);
    });
    it('cancelled / takeaway / no-table orders are not', () => {
        expect(isOpenTableOrder(dine({ status: 'cancelled' }))).toBe(false);
        expect(isOpenTableOrder(dine({ order_type: 'takeaway' }))).toBe(false);
        expect(isOpenTableOrder(dine({ table_id: null }))).toBe(false);
    });
    it('a table with an unpaid bill cannot be cleared', () => {
        const r = canClearTable([dine({ status: 'ready_for_collection', total: 500 }), dine({ total: 2100 })]);
        expect(r).toEqual({ allowed: false, unpaidCount: 2, amountDue: 2600 });
    });
    it('a table whose bills are all paid can be cleared', () => {
        expect(canClearTable([dine({ payment_status: 'payment_confirmed' })]).allowed).toBe(true);
        expect(canClearTable([]).allowed).toBe(true);
    });
    it('amount due ignores orders already paid', () => {
        expect(tableAmountDue([dine({ total: 12.5 }), dine({ total: 7, payment_status: 'paid_card' })])).toBe(12.5);
    });
});

describe('seating', () => {
    const tables = [
        { id: 'a', table_number: 'Table 1', capacity: 2, status: 'available' },
        { id: 'b', table_number: 'Table 2', capacity: 4, status: 'available' },
        { id: 'c', table_number: 'Table 3', capacity: 8, status: 'available' },
        { id: 'd', table_number: 'Table 4', capacity: 4, status: 'occupied' },
        { id: 'e', table_number: 'Table 5', capacity: 6, status: 'available', current_order_id: 'x' },
    ];
    it('offers the smallest free table that fits, never a busy one', () => {
        expect(tablesForParty(tables, 3).map(t => t.id)).toEqual(['b', 'c']);
        expect(tablesForParty(tables, 9)).toEqual([]);
        expect(tablesForParty(tables, 9, { includeSmall: true }).map(t => t.id)).toEqual(['a', 'b', 'c']);
    });
    it('seat patch marks occupied and starts the timer', () => {
        const p = seatPatch({ partySize: 3.4, guestName: 'Smith' }, new Date('2026-12-10T10:00:00Z'));
        expect(p).toMatchObject({ status: 'occupied', party_size: 3, guest_name: 'Smith', seated_at: '2026-12-10T10:00:00.000Z' });
        expect(minutesSeated({ seated_at: p.seated_at }, new Date('2026-12-10T11:05:00Z'))).toBe(65);
        expect(seatedTone(65)).toBe('warning');
        expect(seatedTone(95)).toBe('danger');
        expect(formatSeated(65)).toBe('1h 05m');
    });
    it('floor summary counts free, seated and covers', () => {
        const s = floorSummary(
            [...tables.slice(0, 3), { id: 'd', status: 'occupied', party_size: 3 }, { id: 'f', status: 'needs_cleaning' }],
            [{ table_id: 'a' }],
        );
        expect(s).toMatchObject({ total: 5, free: 2, occupied: 2, covers: 3, cleaning: 1 });
    });
    it('dragged tables stay inside the floor and snap to the grid', () => {
        expect(clampTablePosition(-30, 1003, { width: 800, height: 600, tileW: 90, tileH: 90, grid: 10 })).toEqual({ x: 0, y: 510 });
        expect(clampTablePosition(124, 66, { width: 800, height: 600, grid: 20 })).toEqual({ x: 120, y: 60 });
    });
});

describe('order source', () => {
    it('classifies every channel', () => {
        expect(orderSourceKey({ order_source: 'pos', order_type: 'takeaway' })).toBe('pos');
        expect(orderSourceKey({ order_source: 'pos', order_type: 'dine_in' })).toBe('pos');
        expect(orderSourceKey({ order_source: 'pos', order_type: 'collection' })).toBe('phone');
        expect(orderSourceKey({ order_source: 'qr' })).toBe('qr');
        expect(orderSourceKey({ order_source: 'kiosk' })).toBe('kiosk');
        expect(orderSourceKey({ order_source: 'online', ai_channel: 'phone' })).toBe('phone');
        expect(orderSourceKey({ order_source: 'online', ai_channel: 'whatsapp' })).toBe('whatsapp');
        expect(orderSourceKey({ order_source: 'online' })).toBe('online');
        expect(orderSourceKey({ order_source: 'third_party', third_party_platform: 'deliveroo' })).toBe('deliveroo');
    });
    it('counts in a fixed order', () => {
        const c = sourceCounts([{ order_source: 'online' }, { order_source: 'pos', order_type: 'takeaway' }, { order_source: 'online' }]);
        expect(c.map(x => [x.key, x.count])).toEqual([['pos', 1], ['online', 2]]);
    });
});

describe('hourly sales', () => {
    it('buckets by the restaurant clock and fills quiet hours', () => {
        // 11:30 and 13:10 London (GMT in December) -> 11:00 and 13:00, with 12:00 empty.
        const r = hourlySales([
            { created_date: '2026-12-10T11:30:00Z', total: 10 },
            { created_date: '2026-12-10T11:45:00Z', total: 20 },
            { created_date: '2026-12-10T13:10:00Z', total: 30 },
        ], 'Europe/London');
        expect(r.rows.map(x => [x.label, x.orders, x.revenue])).toEqual([['11:00', 2, 30], ['12:00', 0, 0], ['13:00', 1, 30]]);
        expect(r.total).toBe(60);
        expect(r.rows[0].share).toBe(50);
        expect(r.days).toBe(1);
    });
    it('uses the restaurant time zone, not UTC', () => {
        expect(hourIn('2026-12-10T06:30:00Z', 'Asia/Colombo')).toBe(12); // UTC+5:30
    });
    it('averages per day over a range', () => {
        const r = hourlySales([
            { created_date: '2026-12-09T12:10:00Z', total: 10 },
            { created_date: '2026-12-10T12:10:00Z', total: 30 },
        ], 'Europe/London');
        expect(r.days).toBe(2);
        expect(r.rows[0].perDay).toBe(20);
    });
    it('is empty with no orders', () => {
        expect(hourlySales([], 'Europe/London')).toMatchObject({ rows: [], peak: null });
    });
});

describe('kitchen stations', () => {
    const stations = normaliseStations([
        { name: 'Kitchen' },
        { name: 'Cocktail bar', categories: ['Cocktails'] },
        { name: 'Parcel counter', order_types: ['takeaway', 'delivery', 'collection'] },
    ]);
    const menu = new Map([['m1', { category: 'Burgers' }], ['m2', { category: 'cocktails' }]]);
    const order = (o) => ({
        id: 'o1', status: 'pending', order_type: 'dine_in', created_date: '2026-12-10T12:00:00Z',
        items: [{ name: 'Burger', menu_item_id: 'm1', quantity: 1 }, { name: 'Mojito', menu_item_id: 'm2', quantity: 2 }],
        ...o,
    });

    it('normalises ids and a single default', () => {
        expect(stations.map(s => s.id)).toEqual(['kitchen', 'cocktail-bar', 'parcel-counter']);
        expect(stations.filter(s => s.is_default).length).toBe(1);
    });
    it('routes by category; the bar gets cocktails only, the kitchen everything else', () => {
        const o = order();
        expect(lineStations(o.items[0], o, stations, menu)).toEqual(['kitchen']);
        expect(lineStations(o.items[1], o, stations, menu)).toEqual(['cocktail-bar']);
        expect(stationLineIndexes(o, 'cocktail-bar', stations, menu)).toEqual([1]);
    });
    it('the parcel counter also gets every line of a takeaway order', () => {
        const o = order({ order_type: 'takeaway' });
        expect(lineStations(o.items[0], o, stations, menu)).toEqual(['kitchen', 'parcel-counter']);
        expect(involvedStations(o, stations, menu)).toEqual(['kitchen', 'cocktail-bar', 'parcel-counter']);
        expect(isOnStationBoard(order(), 'parcel-counter', stations, menu)).toBe(false); // dine-in
    });
    it('the order is ready only when every station is ready', () => {
        let o = order();
        const a = stationAction(o, 'kitchen', 'start', stations, menu);
        expect(a.orderMoved).toBe('start');
        expect(a.update.status).toBe('preparing');
        o = { ...o, ...a.update };
        const b = stationAction(o, 'kitchen', 'ready', stations, menu);
        expect(b.orderMoved).toBe(null);
        expect(b.update.status).toBeUndefined();
        o = { ...o, ...b.update };
        expect(stationStage(o, 'kitchen')).toBe('ready');
        expect(stationStage(o, 'cocktail-bar')).toBe('preparing'); // follows the order, which is preparing
        const c = stationAction(o, 'cocktail-bar', 'ready', stations, menu);
        expect(c.orderMoved).toBe('ready');
        expect(c.update.status).toBe('ready_for_collection');
        expect(c.update.kitchen_stations.kitchen.stage).toBe('ready');
    });
    it('a station that bumps leaves the others alone until the last one bumps', () => {
        let o = order({ order_type: 'takeaway', status: 'ready_for_collection', payment_status: 'payment_confirmed' });
        const a = stationAction(o, 'kitchen', 'bump', stations, menu);
        expect(a.orderMoved).toBe(null);
        o = { ...o, ...a.update };
        expect(isOnStationBoard(o, 'kitchen', stations, menu)).toBe(false);
        expect(isOnStationBoard(o, 'parcel-counter', stations, menu)).toBe(true);
        o = { ...o, ...stationAction(o, 'cocktail-bar', 'bump', stations, menu).update };
        const last = stationAction(o, 'parcel-counter', 'bump', stations, menu);
        expect(last.orderMoved).toBe('bump');
        expect(last.update.status).toBe('collected');
    });
});

import { cashSettledOnCompletion, statusUpdateFor, kitchenAction } from '../kds-board.js';
describe('cash orders are paid when handed over (12 Dec 2026)', () => {
    const cash = { payment_method: 'cash', payment_status: 'pending_payment', order_type: 'collection', status: 'ready_for_collection' };
    it('collected / delivered cash orders become paid', () => {
        expect(cashSettledOnCompletion(cash, 'collected')).toEqual({ payment_status: 'payment_confirmed' });
        expect(cashSettledOnCompletion({ ...cash, order_type: 'delivery' }, 'delivered')).toEqual({ payment_status: 'payment_confirmed' });
        expect(statusUpdateFor(cash, { status: 'collected' })).toEqual({ status: 'collected', payment_status: 'payment_confirmed' });
        expect(kitchenAction(cash, 'bump').update.payment_status).toBe('payment_confirmed');
    });
    it('leaves card, already-paid, table and unfinished orders alone', () => {
        expect(cashSettledOnCompletion({ ...cash, payment_method: 'card' }, 'collected')).toEqual({});
        expect(cashSettledOnCompletion({ ...cash, payment_status: 'paid_card' }, 'collected')).toEqual({});
        expect(cashSettledOnCompletion({ ...cash, order_type: 'dine_in' }, 'delivered')).toEqual({});
        expect(cashSettledOnCompletion(cash, 'preparing')).toEqual({});
        expect(statusUpdateFor(cash, { status: 'preparing' })).toEqual({ status: 'preparing' });
    });
});
