import { base44 } from '@/api/base44Client';

// Order and table read rules trust a list of restaurants stored on the account,
// which only the server can set (copied from RestaurantManager / Driver records).
// Staff screens refresh it once per browser session; admin screens refresh it
// for a person straight after changing their access.
const FLAG = 'md_access_synced_v1';

export function syncMyAccessOnce() {
    try { if (sessionStorage.getItem(FLAG)) return; sessionStorage.setItem(FLAG, '1'); } catch { /* private mode */ }
    base44.functions.invoke('restaurantData', { action: 'sync_my_access' }).catch(() => {
        try { sessionStorage.removeItem(FLAG); } catch { /* private mode */ }
    });
}

/** Admin: refresh one person's access after their manager/driver record changed. Never throws. */
export async function syncAccessFor(email) {
    if (!email) return;
    try { await base44.functions.invoke('restaurantData', { action: 'sync_access', email }); } catch { /* next sign-in syncs it */ }
}
