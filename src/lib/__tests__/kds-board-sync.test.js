/**
 * Keeping the kitchen board in step with the server.
 *
 * The live feed can die without warning; a fetch every 30s (and on reconnect or
 * wake) catches what it missed. The fetch must add missed orders, drop finished
 * ones - and never undo a live event that landed while it was in flight.
 */
import { describe, it, expect } from 'vitest';
import { mergeBoardSnapshot, ticketStart } from '../kds-board.js';

const order = (id, x = {}) => ({ id, order_source: 'online', status: 'pending', created_date: `2026-12-08T08:0${id}:00Z`, ...x });

describe('board catch-up', () => {
    it('adds an order the live feed missed, and reports it as arrived', () => {
        const { board, arrived } = mergeBoardSnapshot([order(1)], [order(1), order(2)]);
        expect(board.map(o => o.id)).toEqual([1, 2]);
        expect(arrived.map(o => o.id)).toEqual([2]);
    });

    it('drops an order finished elsewhere while the feed was down', () => {
        const { board, arrived } = mergeBoardSnapshot([order(1), order(2)], [order(1), order(2, { status: 'collected' })]);
        expect(board.map(o => o.id)).toEqual([1]);
        expect(arrived).toEqual([]);
    });

    it('REGRESSION GUARD: a stale fetch does not undo a live event that landed meanwhile', () => {
        // The chef tapped Start Preparing; the fetch left before that and still says pending.
        const current = [order(1, { status: 'preparing' })];
        const { board } = mergeBoardSnapshot(current, [order(1, { status: 'pending' })], new Set([1]));
        expect(board[0].status).toBe('preparing');
    });

    it('a live removal is not put back by a stale fetch', () => {
        const { board } = mergeBoardSnapshot([], [order(1)], new Set([1]));
        expect(board).toEqual([]);
    });

    it('an order returned by both queries appears once, oldest first', () => {
        const k = order(3, { order_source: 'kiosk', order_status: 'preparing', payment_status: 'payment_confirmed' });
        const { board } = mergeBoardSnapshot([], [k, order(1), k]);
        expect(board.map(o => o.id)).toEqual([1, 3]);
    });

    it('unpaid kiosk orders stay off the board', () => {
        const unpaid = order(1, { order_source: 'kiosk', order_status: 'new', payment_status: 'pending_payment' });
        expect(mergeBoardSnapshot([], [unpaid]).board).toEqual([]);
    });
});

/**
 * Sales taken with no connection reach the server later, when they sync. These
 * are the four from Krishna Bhavan, 27 Dec 2026: the kitchen got P-002, P-004,
 * P-001, P-003, each with a clock that started at the sync.
 */
describe('sales taken with no connection', () => {
    const sale = (n, taken, synced) => ({ id: `P-00${n}`, order_source: 'pos', status: 'confirmed', offline_created: true, offline_created_at: `2026-12-27T20:${taken}Z`, created_date: `2026-12-27T20:${synced}Z` });
    const synced = [sale(2, '02:07.057', '02:49.658'), sale(4, '02:28.113', '02:50.658'), sale(1, '01:25.677', '02:52.384'), sale(3, '02:13.002', '02:53.582')];

    it('are cooked in the order they were taken, not the order they synced', () => {
        expect(mergeBoardSnapshot([], synced).board.map(o => o.id)).toEqual(['P-001', 'P-002', 'P-003', 'P-004']);
    });

    it('take their place among sales from a till that stayed online', () => {
        const live = order(9, { id: 'P2-001', created_date: '2026-12-27T20:02:10.000Z' });
        expect(mergeBoardSnapshot([], [live, ...synced]).board.map(o => o.id)).toEqual(['P-001', 'P-002', 'P2-001', 'P-003', 'P-004']);
    });

    it('have waited since they were taken', () => {
        expect(ticketStart(synced[2])).toBe(Date.parse('2026-12-27T20:01:25.677Z'));
        expect(ticketStart(order(1))).toBe(Date.parse('2026-12-08T08:01:00Z'));      // any other order: as before
    });

    it('a course fired later still restarts the clock', () => {
        const at = '2026-12-27T20:30:00.000Z';
        const table = { ...synced[2], order_type: 'dine_in', items: [{ name: 'Tea', course: 'mains', fired: true, fired_at: at }] };
        expect(ticketStart(table)).toBe(Date.parse(at));
    });
});
