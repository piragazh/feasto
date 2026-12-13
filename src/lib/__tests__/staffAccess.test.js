import { describe, it, expect, vi, beforeEach } from 'vitest';

const invoke = vi.fn(() => Promise.resolve({ data: { synced: true } }));
vi.mock('@/api/base44Client', () => ({ base44: { functions: { invoke: (...a) => invoke(...a) } } }));

const store = {};
globalThis.sessionStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };

describe('staff access list refresh', () => {
    beforeEach(() => { invoke.mockClear(); for (const k of Object.keys(store)) delete store[k]; });
    it('refreshes once per browser session', async () => {
        const { syncMyAccessOnce } = await import('../staffAccess.js');
        syncMyAccessOnce(); syncMyAccessOnce(); syncMyAccessOnce();
        expect(invoke).toHaveBeenCalledTimes(1);
        expect(invoke).toHaveBeenCalledWith('restaurantData', { action: 'sync_my_access' });
    });
    it('tries again next time if the refresh failed', async () => {
        invoke.mockImplementationOnce(() => Promise.reject(new Error('offline')));
        const { syncMyAccessOnce } = await import('../staffAccess.js');
        syncMyAccessOnce();
        await new Promise(r => setTimeout(r, 0));
        syncMyAccessOnce();
        expect(invoke).toHaveBeenCalledTimes(2);
    });
    it('admin refresh for a person never throws', async () => {
        invoke.mockImplementationOnce(() => Promise.reject(new Error('403')));
        const { syncAccessFor } = await import('../staffAccess.js');
        await expect(syncAccessFor('mgr@r1.test')).resolves.toBeUndefined();
        await expect(syncAccessFor('')).resolves.toBeUndefined();
    });
});
