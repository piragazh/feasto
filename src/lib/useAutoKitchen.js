/**
 * Finishes orders whose time is over, for a kitchen with no screen
 * (auto-kitchen.js has the rules). Runs while a till is open, on whatever screen.
 *
 * Two tills in one shop both run it. The first terminal goes first and the
 * others a little later, so they find the order finished already. Each order is
 * read again just before it is written: it may have been voided since.
 */
import { useEffect } from 'react';
import { base44 } from '@/api/base44Client';
import { autoMinutes, finishIfDue } from '@/lib/auto-kitchen';
import { updateRecord } from '@/lib/restaurantData';

const EVERY_MS = 30 * 1000;
const AFTER_YOU_MS = 45 * 1000;
const AT_ONCE = 25;

export async function finishDueOrders(restaurant, { terminal = 1, now = Date.now(), stopped = () => false } = {}) {
    const minutes = autoMinutes(restaurant);
    if (!minutes || !navigator.onLine) return 0;
    const ask = { restaurant_id: restaurant.id, status: { $in: ['confirmed', 'preparing', 'ready_for_collection'] } };
    // The newest, should a shop have hundreds open; finished oldest first.
    const open = (await base44.entities.Order.filter(ask, '-created_date', 200) || []).reverse();
    const upTo = now - Math.max(0, (Number(terminal) || 1) - 1) * AFTER_YOU_MS;
    let done = 0;
    for (const { id } of open.filter((o) => finishIfDue(o, minutes, upTo)).slice(0, AT_ONCE)) {
        if (stopped()) break;
        const [order] = await base44.entities.Order.filter({ id });
        const update = finishIfDue(order, minutes, upTo);
        if (!update) continue;
        await updateRecord('Order', id, update);
        done += 1;
    }
    return done;
}

export default function useAutoKitchen(restaurant, terminal) {
    const id = restaurant?.id, minutes = autoMinutes(restaurant);
    useEffect(() => {
        if (!id || !minutes) return undefined;
        let busy = false, off = false;
        const look = async () => {
            if (busy || off) return;
            busy = true;
            try { await finishDueOrders({ id, kitchen_auto_minutes: minutes }, { terminal, stopped: () => off }); }
            catch (e) { console.warn('[AUTO-KITCHEN] tried again in half a minute:', e?.message || e); }
            finally { busy = false; }
        };
        look();
        const timer = setInterval(look, EVERY_MS);
        window.addEventListener('online', look);
        return () => { off = true; clearInterval(timer); window.removeEventListener('online', look); };
    }, [id, minutes, terminal]);
}
