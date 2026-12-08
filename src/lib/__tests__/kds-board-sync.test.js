/**
 * Keeping the kitchen board in step with the server.
 *
 * The live feed can die without warning; a fetch every 30s (and on reconnect or
 * wake) catches what it missed. The fetch must add missed orders, drop finished
 * ones - and never undo a live event that landed while it was in flight.
 */
import { describe, it, expect } from 'vitest';
import { mergeBoardSnapshot } from '../kds-board.js';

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
