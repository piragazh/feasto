import { describe, it, expect } from 'vitest';
import {
    scanToPayPollPlan, secondsLeft, formatCountdown, kioskMethodOrder, defaultKioskMethod, phoneMessage,
} from '../kiosk-scan-to-pay.js';
import { getKioskPaymentOptions } from '../kioskTerminalReadiness.js';

describe('kiosk Scan to Pay helpers', () => {
    it('polls every 3 seconds and checks Stripe every 12', () => {
        const plans = Array.from({ length: 25 }, (_, t) => scanToPayPollPlan(t));
        expect(plans.filter((p) => p.poll).length).toBe(9);            // ticks 0,3,...,24
        expect(plans.map((p, t) => (p.checkStripe ? t : null)).filter((t) => t !== null)).toEqual([12, 24]);
        expect(scanToPayPollPlan(-1)).toEqual({ poll: true, checkStripe: false });
    });

    it('counts down to zero and never below', () => {
        const now = Date.parse('2026-12-21T10:00:00Z');
        expect(secondsLeft('2026-12-21T10:05:00Z', now)).toBe(300);
        expect(secondsLeft('2026-12-21T10:00:00.400Z', now)).toBe(1);   // rounds up: 0 only when really over
        expect(secondsLeft('2026-12-21T09:59:00Z', now)).toBe(0);
        expect(secondsLeft('nonsense', now)).toBeNull();
        expect(formatCountdown(245)).toBe('4:05');
        expect(formatCountdown(9)).toBe('0:09');
        expect(formatCountdown(-3)).toBe('0:00');
    });

    it('shows Pay at the counter first, Scan to Pay second, card last', () => {
        expect(kioskMethodOrder({ showCounter: true, showQr: true, showCard: true })).toEqual(['cash', 'qr', 'card']);
        expect(defaultKioskMethod({ showCounter: true, showQr: true, showCard: true })).toBe('cash');
        expect(defaultKioskMethod({ showCounter: false, showQr: true, showCard: true })).toBe('qr');
        expect(defaultKioskMethod({})).toBe('cash');
    });

    it('offers Scan to Pay only when switched on and Stripe is available', () => {
        expect(getKioskPaymentOptions({ payment_qr_enabled: true }).showQr).toBe(true);
        expect(getKioskPaymentOptions({}).showQr).toBe(false);
        expect(getKioskPaymentOptions({ payment_qr_enabled: true }, { cardAllowed: false }).showQr).toBe(false);
    });

    it('a Scan-to-Pay-only kiosk is not forced to show the counter', () => {
        const o = getKioskPaymentOptions({ payment_qr_enabled: true, payment_counter_enabled: false });
        expect(o.showQr).toBe(true);
        expect(o.showCounter).toBe(false);
        expect(o.counterIsFallback).toBe(false);
    });

    it('still falls back to the counter where Scan to Pay cannot run (no card provider)', () => {
        const o = getKioskPaymentOptions({ payment_qr_enabled: true, payment_counter_enabled: false }, { cardAllowed: false });
        expect(o.showCounter).toBe(true);
        expect(o.counterIsFallback).toBe(true);
    });

    it('tells the phone what happened', () => {
        expect(phoneMessage('order_created').tone).toBe('success');
        expect(phoneMessage('refunded').text).toMatch(/refunded/);
        expect(phoneMessage('needs_review').text).toMatch(/Do not pay again/);
        expect(phoneMessage(undefined).title).toMatch(/Checking/);
    });
});
