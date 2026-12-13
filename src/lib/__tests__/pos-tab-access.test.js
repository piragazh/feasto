import { describe, it, expect } from 'vitest';
import { allowedTabs, landingTab, canUse, ALL_TABS } from '../pos-tab-access';
import { PERMISSIONS as P } from '../posPermissions';

const staff = (role) => ({ id: role, full_name: role, role });

describe('POS screens by role', () => {
    it('no staff signed in (no staff set up) keeps every screen', () => {
        expect([...allowedTabs(null, undefined)].sort()).toEqual([...ALL_TABS].sort());
        expect(canUse(null, undefined, P.SETTINGS_MANAGE)).toBe(true);
    });

    it('a manager sees every screen', () => {
        expect(allowedTabs(staff('manager')).size).toBe(ALL_TABS.length);
    });

    it('a cashier sells and takes payment but cannot open reports, settings or the Z-report', () => {
        const tabs = allowedTabs(staff('cashier'));
        for (const t of ['order-entry', 'queue', 'tables', 'payment', 'kitchen', 'history', 'eod', 'staff']) expect(tabs.has(t)).toBe(true);
        for (const t of ['reports', 'settings']) expect(tabs.has(t)).toBe(false);
        // End of Day opens for the cash drawer, but the Z-report needs eod.run
        expect(canUse(staff('cashier'), undefined, P.EOD_RUN)).toBe(false);
        expect(canUse(staff('cashier'), undefined, P.STAFF_MANAGE)).toBe(false);
    });

    it('a waiter has no payment, cash drawer, reports or settings', () => {
        const tabs = allowedTabs(staff('waiter'));
        expect(tabs.has('order-entry')).toBe(true);
        expect(tabs.has('tables')).toBe(true);
        for (const t of ['payment', 'eod', 'reports', 'settings']) expect(tabs.has(t)).toBe(false);
    });

    it('kitchen staff see the kitchen, the queue and the time clock, and land on the kitchen', () => {
        const tabs = allowedTabs(staff('kitchen_staff'));
        expect([...tabs].sort()).toEqual(['kitchen', 'queue', 'staff']);
        expect(landingTab(tabs)).toBe('kitchen');
    });

    it("follows the restaurant's own permission settings", () => {
        const custom = { cashier: [P.ORDER_CREATE, P.PAYMENT_TAKE, P.REPORTS_VIEW] };
        expect(allowedTabs(staff('cashier'), custom).has('reports')).toBe(true);
        // A role missing from the custom map has nothing
        expect([...allowedTabs(staff('waiter'), custom)].sort()).toEqual(['kitchen', 'queue', 'staff']);
    });

    it('lands a seller on Sales', () => {
        expect(landingTab(allowedTabs(staff('cashier')))).toBe('order-entry');
    });
});
