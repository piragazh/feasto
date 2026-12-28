/**
 * The driver's orders: what they have, what is waiting at the shop, what they delivered.
 *
 * Read straight from the orders (the access rule lets a driver see their own, and those
 * waiting at their shops), kept fresh by the live feed, and read again every so often
 * because a phone misses live messages. Only changes go through a server function: those
 * cost credits, reads do not.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import { staffErrorMessage } from '@/lib/function-errors';
import { SAVE_TIMEOUT_MS, isConnectionProblem, withTimeout } from '@/lib/tillOffline';
import { buzz } from '@/lib/useReadyAlerts';
import { askMe } from '@/lib/useDriverStart';
import { addStep, keepSending, onOutbox, openOutbox, unsentNow } from '@/lib/driverOutbox';
import { atShop, dayStart, onRoad, orderNumber, shopPoint, stopOrder, withUnsent } from '@/lib/driver-logic';

const NONE = [];
const JOBS_MS = 15000;
const WEEK_MS = 7 * 24 * 3600e3;
const SEEN = 'driver_seen_messages';
const readSeen = () => { try { return new Set(JSON.parse(localStorage.getItem(SEEN) || '[]')); } catch { return new Set(); } };

export default function useDriverWork({ driver: opened, shops }) {
    const [driver, setDriver] = useState(opened);
    useEffect(() => { setDriver(opened); }, [opened]);
    const driverId = driver.id;
    const atWork = driver.on_shift ?? (driver.is_available === true || !!driver.current_order_id);
    const shopIds = driver.restaurant_ids;

    const live = { networkMode: 'always', refetchInterval: JOBS_MS, refetchIntervalInBackground: false };
    const jobsQ = useQuery({ ...live, queryKey: ['driver-jobs', driverId], queryFn: () => base44.entities.Order.filter({ driver_id: driverId, status: { $in: ['preparing', 'out_for_delivery'] } }, 'created_date', 50) });
    const waitingQ = useQuery({
        ...live, queryKey: ['driver-waiting', driverId, shopIds], enabled: atWork,
        queryFn: () => base44.entities.Order.filter({ restaurant_id: { $in: shopIds }, status: 'preparing', order_type: 'delivery', driver_id: null }, 'created_date', 50),
    });
    const doneQ = useQuery({
        networkMode: 'always', queryKey: ['driver-done', driverId], staleTime: 60000,
        queryFn: () => base44.entities.Order.filter({ driver_id: driverId, status: { $nin: ['preparing', 'out_for_delivery', 'cancelled'] }, actual_delivery_time: { $gte: new Date(dayStart().getTime() - WEEK_MS).toISOString() } }, '-actual_delivery_time', 300),
    });
    const { refetch: readJobs } = jobsQ, { refetch: readWaiting } = waitingQ, { refetch: readDone } = doneQ;
    const refresh = useCallback(() => Promise.all([readJobs(), atWork ? readWaiting() : null]), [readJobs, readWaiting, atWork]);

    // ── Kept on the phone until sent ─────────────────────────────────────────
    const [unsent, setUnsent] = useState(unsentNow);
    useEffect(() => {
        const off = onOutbox((event) => {
            if (event.type === 'sent' && event.data?.driver) setDriver(event.data.driver);
            for (const r of (event.type === 'sent' && event.data?.refused) || []) toast.error(r.error, { duration: 12000 });
            if (event.type === 'refused') { buzz(); toast.error(`Not saved, ${event.item.label}. ${event.message}`, { duration: 15000 }); }
            // The list is read before the step leaves the outbox's view, so a finished job never flashes back.
            if (event.type === 'changed') setUnsent(unsentNow());
            else Promise.all([readJobs(), event.item.action === 'completeDelivery' ? readDone() : null]).finally(() => setUnsent(unsentNow()));
        });
        openOutbox(driverId);
        const stop = keepSending();
        return () => { off(); stop(); };
    }, [driverId, readJobs, readDone]);

    // ── News ─────────────────────────────────────────────────────────────────
    useEffect(() => {
        let timer;
        const soon = () => { clearTimeout(timer); timer = setTimeout(refresh, 300); };
        const stop = base44.entities.Order.subscribe((event) => { const o = event?.data; if (!o || o.driver_id === driverId || shopIds.includes(o.restaurant_id)) soon(); });
        const awake = () => { if (document.visibilityState === 'visible') soon(); };
        document.addEventListener('visibilitychange', awake);
        window.addEventListener('online', soon);
        return () => { clearTimeout(timer); stop?.(); document.removeEventListener('visibilitychange', awake); window.removeEventListener('online', soon); };
    }, [refresh, driverId, shopIds]);

    const shopOf = useCallback((order) => shops.find((s) => s.id === order?.restaurant_id) || shops[0] || null, [shops]);
    const jobs = useMemo(() => withUnsent(jobsQ.data || NONE, unsent.items), [jobsQ.data, unsent]);
    const collecting = useMemo(() => jobs.filter(atShop), [jobs]);
    const stops = useMemo(() => { const road = jobs.filter(onRoad); return stopOrder(road, shopPoint(shopOf(road[0]))); }, [jobs, shopOf]);
    // The two lists are read one after the other: an order just taken must not be offered again.
    const waiting = useMemo(() => {
        if (!atWork || stops.length || !waitingQ.data) return NONE;
        const have = new Set((jobsQ.data || NONE).map((o) => o.id));
        return waitingQ.data.filter((o) => !have.has(o.id));
    }, [atWork, stops, waitingQ.data, jobsQ.data]);

    // ── Messages: from the shop, and from the customers of these orders ──────
    const notesQ = useQuery({
        ...live, queryKey: ['driver-notes', driverId], enabled: jobs.length > 0,
        queryFn: () => base44.entities.DriverMessage.filter({ driver_id: driverId, sender_type: 'restaurant', is_read: false }, '-created_date', 20),
    });
    const jobIds = useMemo(() => jobs.map((j) => j.id).sort(), [jobs]);
    const repliesQ = useQuery({
        ...live, queryKey: ['driver-replies', jobIds], enabled: jobIds.length > 0,
        queryFn: () => base44.entities.Message.filter({ order_id: { $in: jobIds }, sender_type: 'customer' }, '-created_date', 30),
    });
    const [seen, setSeen] = useState(readSeen);
    const sawMessages = useCallback((_orderId, messages) => setSeen((s) => { const next = new Set([...s, ...messages.map((m) => m.id)].slice(-200)); try { localStorage.setItem(SEEN, JSON.stringify([...next])); } catch { /* shown again after a refresh */ } return next; }), []);
    const notes = useMemo(() => {
        const mineNow = (m) => jobs.find((j) => j.id === m.order_id);
        // What the customer wrote before a driver had the order was for the shop.
        const since = (m) => String(m.created_date) >= String(mineNow(m)?.driver_accepted_at || mineNow(m)?.picked_up_at || '');
        return [
            ...(notesQ.data || NONE).filter(mineNow).map((m) => ({ ...m, from: 'shop' })),
            ...(repliesQ.data || NONE).filter((m) => mineNow(m) && since(m) && !seen.has(m.id)).map((m) => ({ ...m, from: 'customer' })),
        ].sort((a, b) => String(b.created_date).localeCompare(String(a.created_date)));
    }, [notesQ.data, repliesQ.data, jobs, seen]);

    // ── A buzz for news, once ────────────────────────────────────────────────
    const heard = useRef(null);
    const mine = useRef(new Set());          // taken on this phone: no buzz for those
    const loaded = !!jobsQ.data;
    // What was already there when the app was opened is on the screen, and does not ring.
    const quiet = !loaded || (atWork && !waitingQ.data) || (jobs.length > 0 && !heard.current && (!notesQ.data || !repliesQ.data));
    useEffect(() => {
        if (quiet) return;
        const keys = [...waiting.map((o) => `w${o.id}`), ...jobs.filter((o) => !mine.current.has(o.id)).map((o) => `j${o.id}`), ...notes.map((m) => `m${m.id}`)];
        const known = heard.current;
        if (known && keys.some((k) => !known.has(k) && !(k[0] === 'j' && known.has(`w${k.slice(1)}`)))) buzz();
        heard.current = new Set([...(known || []), ...keys]);
    }, [quiet, waiting, jobs, notes]);

    // ── A job that went away without the driver doing it ─────────────────────
    const before = useRef(new Map());
    const left = useRef(new Set());          // finished, given back or handed in here
    useEffect(() => {
        if (!loaded) return;
        const now = new Map((jobsQ.data || []).map((o) => [o.id, o]));
        for (const [id, order] of before.current) {
            if (now.has(id) || left.current.has(id)) continue;
            left.current.add(id);
            base44.entities.Order.get(id).catch(() => null).then((o) => {
                const who = o?.driver_id === driverId ? o.status : 'moved';
                if (who === 'delivered') { toast(`${orderNumber(order)}: the shop marked it as delivered.`, { duration: 10000 }); return; }
                buzz();
                toast.error(who === 'cancelled' || who === 'refunded' ? `${orderNumber(order)} was cancelled. Don’t deliver it: call the shop.` : `${orderNumber(order)} is not yours any more. Ask the shop.`, { duration: 30000, closeButton: true });
            });
        }
        before.current = now;
    }, [loaded, jobsQ.data, driverId]);
    // The server frees the driver when that happens; a record left "busy" would get no more work.
    useEffect(() => {
        if (!loaded || jobsQ.data?.length || unsent.items.length || (!driver.current_order_id && (!atWork || driver.is_available))) return undefined;
        const t = setTimeout(() => askMe().then((d) => { if (d) setDriver(d); }).catch(() => {}), 3000);
        return () => clearTimeout(t);
    }, [loaded, jobsQ.data, unsent, driver.current_order_id, driver.is_available, atWork]);

    // ── What the driver does ─────────────────────────────────────────────────
    const [busy, setBusy] = useState('');
    /** Things that need an answer now: is the order still free, may I start work. */
    const ask = useCallback(async (key, body, failed) => {
        setBusy(key);
        try {
            const r = await withTimeout(base44.functions.invoke('driverAction', body), SAVE_TIMEOUT_MS);
            const data = r?.data ?? r;
            if (data?.success === false) throw new Error(data.error);
            if (data?.driver) setDriver(data.driver);
            return data;
        } catch (e) {
            toast.error(isConnectionProblem(e) ? 'No internet. Try again in a moment.' : staffErrorMessage(e, failed));
            return null;
        } finally { await refresh().catch(() => {}); setBusy(''); }
    }, [refresh]);

    const setAtWork = useCallback((yes) => ask('work', { action: 'setAvailability', isAvailable: yes }, 'That did not work. Try again.'), [ask]);
    const take = useCallback((order) => { mine.current.add(order.id); return ask(order.id, { action: 'takeOrder', orderId: order.id }, 'The order could not be taken. Try again.'); }, [ask]);
    const giveBack = useCallback((order) => { left.current.add(order.id); return ask(order.id, { action: 'putBack', orderId: order.id }, 'That did not work. Try again.').then((ok) => { if (!ok) left.current.delete(order.id); return ok; }); }, [ask]);
    // In the order they will be dropped: the customers' times are worked out from it.
    const collect = useCallback((orders) => { const run = stopOrder(orders, shopPoint(shopOf(orders[0]))); return addStep({ action: 'pickUp', orderIds: run.map((o) => o.id), label: `${run.map(orderNumber).join(', ')} collected` }); }, [shopOf]);
    const deliver = useCallback((order, { how, note, photo }) => { left.current.add(order.id); return addStep({ action: 'completeDelivery', orderIds: [order.id], body: { how, ...(note ? { note } : {}) }, photo, label: `${orderNumber(order)} delivered` }); }, []);
    const bringBack = useCallback((order, { reason, note }) => { left.current.add(order.id); return addStep({ action: 'couldNotDeliver', orderIds: [order.id], body: { reason, ...(note ? { note } : {}) }, label: `${orderNumber(order)} coming back` }); }, []);

    return {
        driver, atWork, jobs, collecting, stops, waiting, notes, unsent, done: doneQ.data || NONE, shopOf, busy, refresh, readDone, readNotes: notesQ.refetch, sawMessages,
        loading: jobsQ.isLoading, failed: jobsQ.isError && !jobsQ.data, stale: jobsQ.isError || (jobsQ.failureCount > 0),
        setAtWork, take, giveBack, collect, deliver, bringBack,
    };
}
