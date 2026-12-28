/**
 * Opening the waiter app: who the phone belongs to, which restaurant, who works
 * there. The same checks as the till (POSDashboard), and like the till it opens
 * from the copy on the device when there is no internet.
 */
import useFreshServiceRate from '@/lib/useFreshServiceRate';
import { useCallback, useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { listStaff } from '@/lib/restaurantData';
import { START_TIMEOUT_MS, forgetTill, isConnectionProblem, keepTillPageOnDevice, recallTill, rememberTill, withTimeout } from '@/lib/tillOffline';

const RETRY_MS = 20000;
const askedFor = () => { const q = new URLSearchParams(window.location.search); return q.get('restaurantId') || q.get('restaurant_id'); };

/** { phase, restaurant, staffList, choices, name, retry, choose } */
export default function useWaiterStart() {
    const [start, setStart] = useState({ phase: 'loading' });

    const open = useCallback(async (chosen) => {
        setStart({ phase: 'loading' });
        const wanted = chosen || askedFor();
        const saved = await recallTill(wanted);
        // With a copy to open from, don't wait on a dead connection for minutes.
        const ask = (promise) => (saved ? withTimeout(promise, START_TIMEOUT_MS) : promise);
        try {
            const user = await ask(base44.auth.me());
            if (!user) { await forgetTill(); setStart({ phase: 'signed-out' }); return; }
            let id = wanted;
            if (user.role !== 'admin') {
                const [manager] = await ask(base44.entities.RestaurantManager.filter({ user_email: user.email, is_active: true }));
                const mine = manager?.restaurant_ids || [];
                if (!mine.length || (wanted && !mine.includes(wanted))) { setStart({ phase: 'no-access' }); return; }
                if (!wanted && mine.length > 1) {
                    const rows = await ask(base44.entities.Restaurant.filter({ id: { $in: mine } }));
                    setStart({ phase: 'choose', choices: rows.map((r) => ({ id: r.id, name: r.name })) });
                    return;
                }
                id = wanted || mine[0];
            }
            if (!id) { setStart({ phase: 'no-restaurant' }); return; }
            const [restaurant] = await ask(base44.entities.Restaurant.filter({ id }));
            if (!restaurant) { setStart({ phase: 'no-restaurant' }); return; }
            if (user.role !== 'admin' && !restaurant.pos_enabled) { setStart({ phase: 'pos-off', name: restaurant.name }); return; }
            const staffList = await ask(listStaff(id, { activeOnly: true }));
            setStart({ phase: 'ready', user, restaurant, staffList: staffList || [] });
            rememberTill({ user, restaurant, staff: staffList });
            keepTillPageOnDevice();
        } catch (e) {
            console.warn('[WAITER] could not start:', e?.message || e);
            if (isConnectionProblem(e)) setStart(saved ? { phase: 'ready', user: saved.user, restaurant: saved.restaurant, staffList: saved.staff || [], fromDevice: true } : { phase: 'no-internet' });
            else if ([401, 403].includes(e?.status || e?.response?.status)) { await forgetTill(); setStart({ phase: 'signed-out' }); }
            else setStart({ phase: 'failed' });
        }
    }, []);

    useEffect(() => { open(); }, [open]);

    // Opened from the device: read the real thing as soon as the server answers,
    // leaving the waiter and their order alone.
    const { fromDevice, restaurant } = start;
    useEffect(() => {
        if (!fromDevice) return undefined;
        let stopped = false;
        const read = async () => {
            try {
                const user = await withTimeout(base44.auth.me(), START_TIMEOUT_MS);
                const [fresh] = await base44.entities.Restaurant.filter({ id: restaurant.id });
                const staffList = await listStaff(restaurant.id, { activeOnly: true });
                if (stopped || !fresh) return;
                setStart({ phase: 'ready', user, restaurant: fresh, staffList: staffList || [] });
                rememberTill({ user, restaurant: fresh, staff: staffList });
            } catch { /* still down: asked again */ }
        };
        const timer = setInterval(read, RETRY_MS);
        window.addEventListener('online', read);
        return () => { stopped = true; clearInterval(timer); window.removeEventListener('online', read); };
    }, [fromDevice, restaurant?.id]);

    useFreshServiceRate(restaurant, (patch) => setStart((s) => ({ ...s, restaurant: { ...s.restaurant, ...patch } })));

    return { ...start, retry: () => open(), choose: open };
}
