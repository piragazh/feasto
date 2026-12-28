/**
 * The floor as the waiter's phone sees it: tables, what is on them, the menu.
 *
 * What the waiter just did shows at once and is put back if it did not save.
 * News from the kitchen arrives on the live feed; the list is also read every few
 * seconds, and whenever the phone wakes, because a phone misses live messages.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { cacheMenuItems, getCachedMenuItems, setCacheMeta } from '@/components/pos/POSOfflineDB';
import { loadOpenTableOrders, loadTables, saveTable, useTableBills } from '@/lib/tillTables';
import { updateRecord } from '@/lib/restaurantData';
import { isConnectionProblem } from '@/lib/tillOffline';
import { undoFor } from '@/lib/kds-board';
import { normaliseStations } from '@/lib/kds-stations';
import { menuAsSoldNow } from '@/lib/pos-schedule-logic';
import { getRestaurantTimeZone, wholeMoney } from '@/lib/region';
import { withUsableOptions } from '@/lib/option-groups';
import { menuThumb, precacheMenuImages } from '@/lib/menuImages';
import { partyView, serveUpdate, tableParties } from '@/lib/waiter-logic';

const POLL_MS = 8000;
const NONE = [];

/** All of it, not only what is on sale: what ran out is shown as sold out. */
async function loadMenu(restaurantId) {
    try {
        const items = (await base44.entities.MenuItem.filter({ restaurant_id: restaurantId })).filter((i) => i.availability_channel !== 'online_only');
        if (items.length) {
            cacheMenuItems(restaurantId, items);
            setCacheMeta(restaurantId, 'menu_items', new Date().toISOString());
        }
        return items;
    } catch (e) {
        const kept = await getCachedMenuItems(restaurantId).catch(() => []);
        if (!kept.length && !isConnectionProblem(e)) throw e;
        return kept;
    }
}

export default function useWaiterFloor({ restaurantId, restaurant, staff, on }) {
    const query = { networkMode: 'always', enabled: on && !!restaurantId, refetchInterval: POLL_MS };
    const tablesQ = useQuery({ ...query, queryKey: ['waiter-tables', restaurantId], queryFn: () => loadTables(restaurantId) });
    const ordersQ = useQuery({ ...query, queryKey: ['waiter-orders', restaurantId], queryFn: () => loadOpenTableOrders(restaurantId) });
    const menuQ = useQuery({ ...query, queryKey: ['waiter-menu', restaurantId], queryFn: () => loadMenu(restaurantId), refetchInterval: 2 * 60 * 1000 });
    const { refetch: refetchTables } = tablesQ;
    const { refetch: refetchOrders } = ordersQ;
    const { refetch: refetchMenu } = menuQ;
    const refresh = useCallback(() => Promise.all([refetchTables(), refetchOrders()]), [refetchTables, refetchOrders]);
    const bills = useTableBills(restaurantId, ordersQ.data || NONE, refresh);

    // ── News ─────────────────────────────────────────────────────────────────
    useEffect(() => {
        if (!on || !restaurantId) return undefined;
        let timer;
        const soon = () => { clearTimeout(timer); timer = setTimeout(refresh, 250); };
        const stop = base44.entities.Order.subscribe((event) => {
            const from = event?.data?.restaurant_id;
            if (!from || from === restaurantId) soon();
        });
        const awake = () => { if (document.visibilityState === 'visible') soon(); };
        document.addEventListener('visibilitychange', awake);
        window.addEventListener('online', soon);
        return () => { clearTimeout(timer); stop?.(); document.removeEventListener('visibilitychange', awake); window.removeEventListener('online', soon); };
    }, [on, restaurantId, refresh]);

    // Minutes on the tiles, and timed prices, move with the clock.
    const [now, setNow] = useState(() => new Date());
    useEffect(() => { const id = setInterval(() => setNow(new Date()), 20000); return () => clearInterval(id); }, []);
    useEffect(() => { setNow(new Date()); }, [ordersQ.data, tablesQ.data]);

    // ── What was just done here, shown while it saves ────────────────────────
    const [doing, setDoing] = useState({ tables: {}, orders: {} });
    const turn = useRef(0);
    const show = useCallback(async (kind, id, patch, save) => {
        const mine = ++turn.current;
        setDoing((d) => ({ ...d, [kind]: { ...d[kind], [id]: { mine, patch: { ...d[kind][id]?.patch, ...patch } } } }));
        try { return await save(); } finally {
            await (kind === 'tables' ? refetchTables() : refetchOrders()).catch(() => {});
            setDoing((d) => { if (d[kind][id]?.mine !== mine) return d; const { [id]: _done, ...rest } = d[kind]; return { ...d, [kind]: rest }; });
        }
    }, [refetchTables, refetchOrders]);

    const changeTable = useCallback((id, patch) => show('tables', id, patch, () => saveTable(restaurantId, id, patch)), [show, restaurantId]);

    // ── The menu ─────────────────────────────────────────────────────────────
    const zone = getRestaurantTimeZone(restaurant);
    const minute = Math.floor(now.getTime() / 60000);
    const menu = useMemo(() => menuAsSoldNow((menuQ.data || NONE).map(withUsableOptions), new Date(minute * 60000), zone), [menuQ.data, minute, zone]);
    const menuById = useMemo(() => (menuQ.data ? new Map(menu.map((i) => [i.id, i])) : null), [menu, menuQ.data]);
    useEffect(() => { precacheMenuImages((menuQ.data || NONE).map((i) => menuThumb(i.image_url))); }, [menuQ.data]);

    // ── Parties ──────────────────────────────────────────────────────────────
    const stations = useMemo(() => normaliseStations(restaurant?.kds_stations), [restaurant?.kds_stations]);
    const tables = useMemo(() => (tablesQ.data || NONE).map((t) => ({ ...t, ...doing.tables[t.id]?.patch })), [tablesQ.data, doing.tables]);
    const orders = useMemo(() => bills.map((o) => ({ ...o, ...doing.orders[o.id]?.patch })), [bills, doing.orders]);
    const parties = useMemo(
        () => tableParties(tables).map((p) => partyView(p, orders, { now, stations, menuById, restaurant, wholeMoney: wholeMoney(restaurant) })),
        [tables, orders, now, stations, menuById, restaurant],
    );

    /** Record that food went to the table. Returns how to take it back. */
    const serve = useCallback(async (serving, { all = false } = {}) => {
        const undo = await Promise.all(serving.map(async (shown) => {
            // Freshest copy first: the record holds every station's progress, and
            // the kitchen may have just written to it.
            const order = (await base44.entities.Order.get(shown.id).catch(() => null)) || shown;
            const { update, error } = serveUpdate(order, { stations, menuById, by: staff?.full_name || 'Waiter', all });
            if (error) throw new Error(error);
            if (!Object.keys(update).length) return () => {};
            const back = undoFor(order, update);
            await show('orders', order.id, update, () => updateRecord('Order', order.id, update));
            return () => show('orders', order.id, back, () => updateRecord('Order', order.id, back));
        }));
        return () => Promise.all(undo.map((f) => f()));
    }, [show, stations, menuById, staff?.full_name]);

    return {
        tables, orders, parties, menu, menuById, refresh, refetchMenu, changeTable, serve,
        loading: tablesQ.isLoading || ordersQ.isLoading, menuLoading: menuQ.isLoading,
        failed: (tablesQ.isError && !tablesQ.data) || (ordersQ.isError && !ordersQ.data), menuFailed: menuQ.isError && !menuQ.data,
    };
}
