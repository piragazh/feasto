import { describe, it, expect } from 'vitest';
import { placeOrder, isDecision, cashOrderKey, clearCashOrderKey } from '../place-order';

const wait = async () => {};
const refusal = (code, extra = {}, status = 409) => Object.assign(new Error('Request failed'), { status, data: { code, error: 'No', ...extra } });
const store = () => { const m = {}; return { getItem: (k) => m[k] ?? null, setItem: (k, v) => { m[k] = v; }, removeItem: (k) => { delete m[k]; } }; };

describe('sending an order', () => {
    it('reply lost but the order was saved: found, not sent as a new one', async () => {
        let sent = 0;
        const r = await placeOrder({ wait, send: async () => { sent++; throw new Error('Network Error'); }, find: async () => ({ found: true, order: { id: 'o1' } }) });
        expect(r.ok).toBe(true); expect(r.data.order_id).toBe('o1'); expect(sent).toBe(1);
    });
    it('request never arrived: the same request is sent again', async () => {
        let sent = 0;
        const r = await placeOrder({ wait, send: async () => { if (++sent < 3) throw new Error('Network Error'); return { data: { success: true, order_id: 'o2' } }; }, find: async () => ({ found: false }) });
        expect(r.ok).toBe(true); expect(sent).toBe(3);
    });
    it('a refusal is final and says whether the card was refunded', async () => {
        let sent = 0;
        const r = await placeOrder({ wait, send: async () => { sent++; throw refusal('PRICE_MISMATCH', { refunded: true }); }, find: async () => ({ found: false }) });
        expect(r).toEqual({ ok: false, refused: true, code: 'PRICE_MISMATCH', message: 'No', refunded: true }); expect(sent).toBe(1);
    });
    it('never says "failed" when it does not know', async () => {
        const r = await placeOrder({ wait, tries: 3, send: async () => { throw new Error('Network Error'); }, find: async () => { throw new Error('offline'); } });
        expect(r).toEqual({ ok: false, uncertain: true });
    });
    it('a server crash or an order still being saved is not a refusal', () => {
        expect(isDecision(refusal('ORDER_CREATE_FAILED', {}, 500))).toBe(false);
        expect(isDecision(refusal('ORDER_IN_PROGRESS'))).toBe(false);
        expect(isDecision(new Error('Network Error'))).toBe(false);
        expect(isDecision(refusal('DISCOUNT_UNSUPPORTED'))).toBe(true);
    });
});

describe("a cash order's key", () => {
    it('same basket, same key, even after a refresh; changed or later basket, new key', () => {
        const s = store(); const a = cashOrderKey(['r1', 20], s, 1000);
        expect(cashOrderKey(['r1', 20], s, 2000)).toBe(a);
        expect(a === cashOrderKey(['r1', 21], s, 3000)).toBe(false);
        const b = cashOrderKey(['r1', 20], s, 4000);
        expect(b === cashOrderKey(['r1', 20], s, 4000 + 16 * 60 * 1000)).toBe(false);
    });
    it('a second identical order after the first is saved is a new order', () => {
        const s = store(); const a = cashOrderKey(['r1'], s); clearCashOrderKey(s);
        expect(a === cashOrderKey(['r1'], s)).toBe(false);
        expect(a.length > 24 && a.startsWith('ps_cash_')).toBe(true);
    });
});
