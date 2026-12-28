import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
    ACTIVE_STATUSES, KIOSK_ACTIVE_STATUSES, isOnKitchenBoard, mergeBoardSnapshot,
    kitchenStage, kitchenAction, nextAction, undoFor, isScheduledLater, ticketStart,
    allDaySummary, itemsSignature, isHeldItem, isServedLine,
} from '@/lib/kds-board';
import { loadSettings, saveSettings, loadDoneLines, saveDoneLines, normaliseSettings } from '@/lib/kds-settings';
import { normaliseStations, isOnStationBoard, stationStage, stationAction, stationLineIndexes, stationProgress, stationServed } from '@/lib/kds-stations';
import { SOUNDS, unlock as unlockAudio, isLocked as audioIsLocked } from '@/lib/kds-sound';
import { base44 } from '@/api/base44Client';
import { toast } from 'sonner';
import KDSColumn from '@/components/kds/KDSColumn';
import KDSOrderCard from '@/components/kds/KDSOrderCard';
import KDSPanels from '@/components/kds/KDSPanels';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import POSConfirmDialog from '@/components/pos/POSConfirmDialog';
import { UtensilsCrossed, Volume2, VolumeX, Maximize, RefreshCw, Clock, LogOut, ListOrdered, RotateCcw, CalendarClock, Settings2, MonitorSmartphone, Check } from 'lucide-react';
import { updateRecord, warmRestaurantData } from '@/lib/restaurantData';
import { itemsLeft } from '@/lib/pos-refund-logic';

// ── Staying connected ─────────────────────────────────────────────────────
// The live connection is the main feed. It can die without any sign - a Wi-Fi
// blip, or a tablet waking from sleep - and orders sent meanwhile are never
// replayed. So the board also fetches:
//   - every POLL_MS as a safety net (RETRY_MS while fetches are failing)
//   - straight away when the network returns, the screen comes back, or the
//     tablet wakes (a timer that fired far later than asked = it was asleep)
const POLL_MS = 30000;
const RETRY_MS = 5000;
const CHECK_MS = 5000;
const WAKE_GAP_MS = 20000;   // a 5s check that took 20s+: the tablet was asleep
const STALE_MS = 75000;      // no successful sync for this long: don't show "Live"
const ORDER_LIMIT = 200;
const MENU_REFRESH_MS = 10 * 60000;
const UPDATED_FLAG_MS = 3 * 60000;   // how long "Changed" stays on a ticket
const UNDO_MS = 8000;

const STAGES = [
    { id: 'new', title: 'New', emoji: '🟡', color: 'yellow' },
    { id: 'preparing', title: 'Preparing', emoji: '🔵', color: 'blue' },
    { id: 'ready', title: 'Ready', emoji: '🟢', color: 'green' },
];

const isCancelled = (o) => ['cancelled', 'refunded'].includes(o?.status) || o?.order_status === 'cancelled';

/** onSignOut: the till's own way of signing out, which asks first. Without it (the kitchen page) this screen asks. */
export default function KitchenDisplaySystem({ restaurant, onSignOut = null }) {
    const [askSignOut, setAskSignOut] = useState(false);
    const [orders, setOrders] = useState([]);
    // The current board, readable synchronously. A setState updater is not
    // guaranteed to run immediately in React 18, so a flag set INSIDE one cannot
    // be trusted straight afterwards - this is read instead.
    const ordersRef = useRef([]);
    const setBoard = useCallback((next) => { ordersRef.current = next; setOrders(next); }, []);

    const [settings, setSettings] = useState(() => loadSettings(restaurant.id));
    const settingsRef = useRef(settings);
    useEffect(() => { settingsRef.current = settings; }, [settings]);
    useEffect(() => { setSettings(loadSettings(restaurant.id)); }, [restaurant.id]);
    const changeSettings = (next) => { const s = normaliseSettings(next); setSettings(s); saveSettings(restaurant.id, s); };


    const play = useCallback((name) => { if (settingsRef.current.sound) SOUNDS[name]?.(); }, []);

    const [now, setNow] = useState(Date.now());
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), 15000);
        return () => clearInterval(t);
    }, []);

    // Tickets that need the kitchen's attention beyond their column
    const [voided, setVoided] = useState({});    // id -> order, cancelled while on the board
    const [updated, setUpdated] = useState({});  // id -> when its items changed
    const [busy, setBusy] = useState({});        // id -> true while a tap is being saved
    const [doneLines, setDoneLines] = useState(() => loadDoneLines());
    const [panel, setPanel] = useState(null);    // 'allday' | 'recall' | 'scheduled' | 'settings'
    const [recall, setRecall] = useState({ rows: [], loading: false });
    const [selected, setSelected] = useState({ col: 0, idx: 0 });
    const [audioLocked, setAudioLocked] = useState(false);
    const lastUndoRef = useRef(null);            // { order, prev, label } - the last tap, for Undo / Backspace
    const meRef = useRef(null);

    // Connection state
    const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
    const [sync, setSync] = useState({ ok: null, at: 0 }); // last fetch result, last time we heard from the server
    const [subKey, setSubKey] = useState(0);               // bump to re-join the live feed
    const fetchSeqRef = useRef(0);
    const lastFetchAtRef = useRef(0);
    const syncOkRef = useRef(null);
    const loadedRef = useRef(false);                       // no beep for the first load
    const touchedRef = useRef(new Map());                  // order id -> when a live event (or a tap here) changed it
    const lastResyncRef = useRef(0);

    // ── Allergens: the menu, refreshed every few minutes ──────────────────
    const [menuById, setMenuById] = useState(new Map());
    // Kitchen stations (Kitchen, Parcel counter, Bar...), refreshed with the
    // menu so a station added in Settings reaches every screen.
    const [stations, setStations] = useState(() => normaliseStations(restaurant?.kds_stations));
    useEffect(() => {
        let stop = false;
        const load = () => {
            base44.entities.MenuItem.filter({ restaurant_id: restaurant.id })
                .then(rows => { if (!stop) setMenuById(new Map((rows || []).map(m => [m.id, m]))); })
                .catch(() => { /* allergen chips are extra information; the board works without them */ });
            base44.entities.Restaurant.filter({ id: restaurant.id })
                .then(rows => { if (!stop && rows?.[0]) setStations(normaliseStations(rows[0].kds_stations)); })
                .catch(() => { /* keep the stations we have */ });
        };
        load();
        const t = setInterval(load, MENU_REFRESH_MS);
        return () => { stop = true; clearInterval(t); };
    }, [restaurant.id]);
    // Which station this screen is: ?station=bar in the address (handy for a
    // screen's start URL), else the screen's own setting. '' = all stations.
    const urlStation = (() => { try { return new URLSearchParams(window.location.search).get('station') || ''; } catch { return ''; } })();
    const wanted = urlStation || settings.stationId || '';
    const station = stations.find(st => st.id === wanted) || null;
    const stationId = station?.id || '';
    const stationIdRef = useRef(stationId);
    useEffect(() => { stationIdRef.current = stationId; }, [stationId]);
    const chooseStation = (id) => {
        changeSettings({ ...settings, stationId: id });
        try {
            const url = new URL(window.location.href);
            if (id) url.searchParams.set('station', id); else url.searchParams.delete('station');
            window.history.replaceState(window.history.state, '', url.toString());
        } catch { /* address bar unavailable */ }
        setPanel(null);
    };

    // A station screen only sounds for tickets that have something for it.
    const stationCtxRef = useRef({ stations, menuById });
    useEffect(() => { stationCtxRef.current = { stations, menuById }; }, [stations, menuById]);
    const concernsThisScreen = useCallback((o) => {
        const sid = stationIdRef.current;
        if (!sid) return true;
        const { stations: sts, menuById: m } = stationCtxRef.current;
        return isOnStationBoard(o, sid, sts, m);
    }, []);

    const showUnconfirmedAllergens = restaurant?.printer_config?.custom_show_allergens === true
        || (restaurant?.printer_config?.centralized_printers || []).some(p => p?.custom_show_allergens);

    useEffect(() => { base44.auth.me().then(u => { meRef.current = u; }).catch(() => {}); }, []);

    // ── Marking tickets ───────────────────────────────────────────────────
    const markVoided = useCallback((order) => {
        setVoided(v => (v[order.id] ? v : { ...v, [order.id]: order }));
        play('cancelled');
    }, [play]);

    const markUpdated = useCallback((id) => {
        setUpdated(u => ({ ...u, [id]: Date.now() }));
        play('updated');
    }, [play]);

    // ── Fetching ──────────────────────────────────────────────────────────
    // The live feed carries every restaurant's order events, so this can run
    // often: only re-render when the status would actually change.
    const lastHeardRef = useRef(0);
    const markHeard = useCallback(() => {
        const t = Date.now();
        if (syncOkRef.current === true && t - lastHeardRef.current < 5000) return;
        lastHeardRef.current = t;
        syncOkRef.current = true;
        setSync({ ok: true, at: t });
    }, []);

    const fetchOrders = useCallback(async () => {
        const seq = ++fetchSeqRef.current;
        const startedAt = Date.now();
        lastFetchAtRef.current = startedAt;
        try {
            // Two queries, as LiveOrders does: kiosk orders move through
            // order_status while status can sit at 'pending', so one query on
            // status alone would drop them mid-cook.
            const [legacy, kiosk] = await Promise.all([
                base44.entities.Order.filter({
                    restaurant_id: restaurant.id,
                    status: { $in: ACTIVE_STATUSES },
                }, '-created_date', ORDER_LIMIT),
                base44.entities.Order.filter({
                    restaurant_id: restaurant.id,
                    order_source: 'kiosk',
                    order_status: { $in: KIOSK_ACTIVE_STATUSES },
                }, '-created_date', ORDER_LIMIT),
            ]);
            if (seq !== fetchSeqRef.current) return; // a newer fetch is on its way

            // Orders a live event changed while this fetch was out: the board
            // already has the newer version of those.
            const touched = new Set();
            for (const [id, at] of touchedRef.current) {
                if (at >= startedAt) touched.add(id);
                else touchedRef.current.delete(id);
            }
            const before = ordersRef.current;
            const { board, arrived } = mergeBoardSnapshot(before, [...legacy, ...kiosk], touched);
            setBoard(board);

            if (loadedRef.current) {
                // Found orders the live feed missed: announce them like any new order.
                if (arrived.some(concernsThisScreen)) play('newOrder');
                // Edited while the live feed was down.
                const prevById = new Map(before.map(o => [o.id, o]));
                for (const o of board) {
                    const p = prevById.get(o.id);
                    if (p && itemsSignature(p) !== itemsSignature(o)) markUpdated(o.id);
                }
                // Gone from the board without a live event: finished elsewhere,
                // or CANCELLED. A cancelled order must not vanish silently - the
                // kitchen may be cooking it - so look the missing ones up.
                const onBoard = new Set(board.map(o => o.id));
                const gone = before.filter(o => !onBoard.has(o.id) && !touched.has(o.id)).slice(0, 5);
                for (const o of gone) {
                    base44.entities.Order.get(o.id)
                        .then(full => { if (full && isCancelled(full)) markVoided({ ...o, ...full }); })
                        .catch(() => {});
                }
            }
            loadedRef.current = true;
            markHeard();
        } catch (e) {
            if (seq !== fetchSeqRef.current) return;
            // Signed out or session expired: back through the login page, and
            // straight back to this board afterwards.
            const code = Number(e?.status ?? e?.response?.status ?? e?.originalError?.response?.status);
            if (code === 401) { base44.auth.redirectToLogin(window.location.href); return; }
            console.error('KDS fetch error', e);
            syncOkRef.current = false;
            setSync(s => ({ ok: false, at: s.at }));
        }
    }, [restaurant.id, play, markHeard, markUpdated, markVoided, setBoard]);

    // Re-join the live feed and catch up on anything missed while away.
    const resync = useCallback(() => {
        const t = Date.now();
        if (t - lastResyncRef.current < 2000) return; // 'online' and 'visible' often fire together
        lastResyncRef.current = t;
        setSubKey(k => k + 1);
        fetchOrders();
    }, [fetchOrders]);

    // Initial load (and a fresh board, with no beep, if the restaurant changes)
    useEffect(() => {
        loadedRef.current = false;
        touchedRef.current.clear();
        setBoard([]);
        setVoided({});
        setUpdated({});
        fetchOrders();
    }, [restaurant.id]);

    // ── Live feed ─────────────────────────────────────────────────────────
    useEffect(() => {
        const applyEvent = (event) => {
            const before = ordersRef.current;
            const prev = before.find(o => o.id === event.id);
            if (event.type === 'delete') {
                // Delete events may carry no data - removing an id that is not on
                // this board is harmless.
                touchedRef.current.set(event.id, Date.now());
                if (prev) setBoard(before.filter(o => o.id !== event.id));
                return;
            }
            if (event.data?.restaurant_id !== restaurant.id) return;
            touchedRef.current.set(event.id, Date.now());

            const data = event.data;
            // Create and update are handled the same way, so an order the safety
            // fetch already put on the board is replaced, never shown twice.
            const onBoard = isOnKitchenBoard(data);
            const next = before.filter(o => o.id !== event.id);
            // Completed, cancelled - or still awaiting payment - off the board.
            if (onBoard) next.push(data);
            setBoard(next);

            if (prev && !onBoard && isCancelled(data)) {
                markVoided({ ...prev, ...data });
            } else if (onBoard && !prev) {
                // A kiosk order joins the board by UPDATE when it is paid at the
                // till, so the sound plays on arrival, not only on create.
                if (concernsThisScreen(data)) play('newOrder');
            } else if (onBoard && prev && itemsSignature(prev) !== itemsSignature(data)) {
                // Items added, removed or changed - or a course fired - while on the board.
                markUpdated(event.id);
            }
        };

        const unsub = base44.entities.Order.subscribe((event) => {
            markHeard(); // any message at all proves the live feed is working
            // A large order can arrive slimmed for transport (items emptied).
            // Fetch the full record rather than show the kitchen a stub.
            if (event.type !== 'delete' && event.data?._oversize) {
                if (event.data.restaurant_id && event.data.restaurant_id !== restaurant.id) return;
                base44.entities.Order.get(event.id)
                    .then(full => full && applyEvent({ ...event, data: full }))
                    .catch(() => fetchOrders());
                return;
            }
            applyEvent(event);
        });
        return unsub;
    }, [restaurant.id, subKey, play, markHeard, markUpdated, markVoided, fetchOrders, setBoard]);

    // ── Safety-net polling, and spotting a tablet that has just woken up ──
    useEffect(() => {
        let lastCheck = Date.now();
        const check = () => {
            const t = Date.now();
            const slept = t - lastCheck > WAKE_GAP_MS;
            lastCheck = t;
            if (slept) { resync(); return; }
            const every = syncOkRef.current === false ? RETRY_MS : POLL_MS;
            if (t - lastFetchAtRef.current >= every) fetchOrders();
        };
        const timer = setInterval(check, CHECK_MS);
        return () => clearInterval(timer);
    }, [fetchOrders, resync]);

    // ── Network and screen events ─────────────────────────────────────────
    useEffect(() => {
        const goOnline = () => { setOnline(true); resync(); };
        const goOffline = () => setOnline(false);
        const onVisible = () => { if (document.visibilityState === 'visible') resync(); };
        const onPageShow = (e) => { if (e.persisted) resync(); };
        window.addEventListener('online', goOnline);
        window.addEventListener('offline', goOffline);
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('pageshow', onPageShow);
        return () => {
            window.removeEventListener('online', goOnline);
            window.removeEventListener('offline', goOffline);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('pageshow', onPageShow);
        };
    }, [resync]);

    // ── Keep the screen on, and get sound working ─────────────────────────
    useEffect(() => {
        let lock = null;
        const request = async () => {
            try {
                if (document.visibilityState === 'visible' && navigator.wakeLock && !lock) {
                    lock = await navigator.wakeLock.request('screen');
                    lock.addEventListener?.('release', () => { lock = null; });
                }
            } catch { /* not supported, or refused - the Android app keeps the screen on instead */ }
        };
        request();
        const onVis = () => { if (document.visibilityState === 'visible') request(); };
        document.addEventListener('visibilitychange', onVis);
        return () => { document.removeEventListener('visibilitychange', onVis); lock?.release?.().catch(() => {}); };
    }, []);

    useEffect(() => {
        // Sound stays locked until the screen is touched. Say so, rather than
        // let the first order of the day arrive in silence.
        setAudioLocked(audioIsLocked());
        const onTouch = () => { unlockAudio(); setTimeout(() => setAudioLocked(audioIsLocked()), 300); };
        window.addEventListener('pointerdown', onTouch);
        window.addEventListener('keydown', onTouch);
        return () => { window.removeEventListener('pointerdown', onTouch); window.removeEventListener('keydown', onTouch); };
    }, []);

    // ── What is on the board ──────────────────────────────────────────────
    const lead = settings.scheduledLeadMins;
    const scheduled = useMemo(
        () => orders.filter(o => isScheduledLater(o, now, lead))
            .sort((a, b) => Date.parse(a.scheduled_for) - Date.parse(b.scheduled_for)),
        [orders, now, lead]);

    const columns = useMemo(() => {
        const hidden = new Set(scheduled.map(o => o.id));
        const by = { new: [], preparing: [], ready: [] };
        for (const order of orders) {
            if (hidden.has(order.id) || voided[order.id]) continue;
            // Refunded at the till while it was still to be made: not to be made any more.
            const o = order.refunds?.length ? { ...order, items: itemsLeft(order) } : order;
            if (order.items?.length && !o.items.length) continue;
            if (stationId) {
                // This station's part of the ticket only, in this station's column.
                if (!isOnStationBoard(o, stationId, stations, menuById)) continue;
                const idx = new Set(stationLineIndexes(o, stationId, stations, menuById));
                const items = (o.items || []).filter((_, i) => idx.has(i)).map(it => ({ ...it, __served: stationServed(o, it, stationId) }));
                const st = stationStage(o, stationId);
                if (!by[st]) continue;
                by[st].push({ ...o, items, __otherLines: (o.items || []).length - items.length, __stage: st });
            } else {
                const st = kitchenStage(o);
                const items = (o.items || []).map(it => ({ ...it, __served: isServedLine(o, it) }));
                by[st].push({ ...o, items, ...(stations.length > 1 ? { __progress: stationProgress(o, stations, menuById) } : {}) });
            }
        }
        // Cancelled tickets stay where they were, at the top, until someone has seen them.
        const voidedList = Object.values(voided).map(o => ({ ...o, __voided: true }));
        for (const o of voidedList) (by[kitchenStage(o)] || by.new).unshift(o);
        const byStart = (a, b) => ticketStart(a, lead) - ticketStart(b, lead);
        by.new.sort((a, b) => (b.__voided ? 1 : 0) - (a.__voided ? 1 : 0) || byStart(a, b));
        by.preparing.sort((a, b) => (b.__voided ? 1 : 0) - (a.__voided ? 1 : 0) || byStart(a, b));
        by.ready.sort((a, b) => (Date.parse(a.kitchen?.ready_at || '') || ticketStart(a, lead)) - (Date.parse(b.kitchen?.ready_at || '') || ticketStart(b, lead)));
        return STAGES.filter(s => s.id !== 'ready' || settings.showReady).map(s => ({ ...s, orders: by[s.id] }));
    }, [orders, voided, scheduled, lead, settings.showReady, stationId, stations, menuById]);

    // A pre-order reaching its time is a new ticket for the kitchen.
    const scheduledIdsRef = useRef(new Set());
    useEffect(() => {
        const nowIds = new Set(scheduled.map(o => o.id));
        const prev = scheduledIdsRef.current;
        const due = [...prev].some(id => !nowIds.has(id) && orders.some(o => o.id === id && kitchenStage(o) === 'new'));
        if (loadedRef.current && due) play('newOrder');
        scheduledIdsRef.current = nowIds;
    }, [scheduled, orders, play]);

    // Remind while a new ticket waits unstarted.
    const lastReminderRef = useRef(0);
    useEffect(() => {
        const mins = settings.remindMins;
        if (!mins) return;
        const waiting = (columns.find(c => c.id === 'new')?.orders || []).some(o =>
            !o.__voided && !(o.items || []).every(i => isHeldItem(o, i))
            && now - ticketStart(o, lead) >= mins * 60000);
        if (waiting && now - lastReminderRef.current >= 60000) {
            lastReminderRef.current = now;
            play('reminder');
        }
    }, [now, columns, settings.remindMins, lead, play]);

    // "Changed" flags fade after a few minutes.
    useEffect(() => {
        setUpdated(u => {
            const keep = Object.fromEntries(Object.entries(u).filter(([, t]) => now - t < UPDATED_FLAG_MS));
            return Object.keys(keep).length === Object.keys(u).length ? u : keep;
        });
    }, [now]);

    // Ticket changes are saved through restaurantData; wake it once when the
    // screen opens so the first bump of the shift isn't the slow one.
    useEffect(() => { warmRestaurantData(); }, []);

    // ── Acting on a ticket ────────────────────────────────────────────────
    /** Save a change, showing it straight away and putting it back if the save fails. */
    const applyChange = useCallback(async (order, update, label) => {
        const optimistic = { ...order, ...update };
        touchedRef.current.set(order.id, Date.now());
        const before = ordersRef.current;
        const rest = before.filter(o => o.id !== order.id);
        setBoard(isOnKitchenBoard(optimistic) ? [...rest, optimistic] : rest);
        setBusy(b => ({ ...b, [order.id]: true }));
        try {
            await updateRecord('Order', order.id, update);
            return true;
        } catch {
            touchedRef.current.set(order.id, Date.now());
            const current = ordersRef.current.filter(o => o.id !== order.id);
            setBoard(isOnKitchenBoard(order) ? [...current, order] : current);
            toast.error(`${label} didn't save for ${order.order_number || 'this order'} — check the connection and try again`);
            return false;
        } finally {
            setBusy(b => { const n = { ...b }; delete n[order.id]; return n; });
        }
    }, [setBoard]);

    const undo = useCallback(async (entry = lastUndoRef.current) => {
        if (!entry) return;
        lastUndoRef.current = null;
        const ok = await applyChange({ ...entry.order, ...entry.update }, entry.prev, 'Undo');
        if (ok) toast.success(`${entry.label} undone`);
    }, [applyChange]);

    const act = useCallback(async (shown) => {
        if (!shown || busy[shown.id]) return;
        // Cards on a station screen carry only that station's lines - always
        // act on the full order.
        let order = ordersRef.current.find(o => o.id === shown.id) || shown;
        const sid = stationIdRef.current;
        let update, error, action;
        if (sid) {
            // Re-read first: the record holds every station's progress and
            // another screen may have just written to it.
            try { order = (await base44.entities.Order.get(order.id)) || order; } catch { /* use what we have */ }
            action = nextAction(stationStage(order, sid));
            ({ update, error } = stationAction(order, sid, action, stations, menuById, { by: meRef.current?.full_name || meRef.current?.email }));
        } else {
            action = nextAction(kitchenStage(order));
            ({ update, error } = kitchenAction(order, action, { by: meRef.current?.full_name || meRef.current?.email }));
        }
        if (error) { toast.error(error); return; }
        const prev = undoFor(order, update);
        const label = action === 'start' ? 'Start' : action === 'ready' ? 'Ready' : 'Bump';
        const ok = await applyChange(order, update, label);
        if (!ok) return;
        const entry = { order, update, prev, label: `${label} ${order.order_number || ''}`.trim() };
        lastUndoRef.current = entry;
        if (action === 'bump') {
            toast(`${order.order_number || 'Order'} bumped`, {
                duration: UNDO_MS,
                action: { label: 'Undo', onClick: () => undo(entry) },
            });
        }
    }, [busy, applyChange, undo, stations, menuById]);

    const dismissVoid = (id) => setVoided(v => { const n = { ...v }; delete n[id]; return n; });

    const toggleLine = (key) => setDoneLines(d => {
        const n = { ...d };
        if (n[key]) delete n[key]; else n[key] = Date.now();
        saveDoneLines(n);
        return n;
    });

    // ── Recall ────────────────────────────────────────────────────────────
    const loadRecall = useCallback(async () => {
        setRecall({ rows: [], loading: true });
        try {
            const rows = await base44.entities.Order.filter({ restaurant_id: restaurant.id }, '-updated_date', 60);
            const since = Date.now() - 2 * 60 * 60000;
            const bumped = (rows || [])
                .filter(o => o.kitchen?.stage === 'bumped' && Date.parse(o.kitchen.bumped_at) >= since && !isCancelled(o))
                .sort((a, b) => Date.parse(b.kitchen.bumped_at) - Date.parse(a.kitchen.bumped_at))
                .slice(0, 20);
            setRecall({ rows: bumped, loading: false });
        } catch {
            setRecall({ rows: [], loading: false });
            toast.error('Could not load finished tickets');
        }
    }, [restaurant.id]);

    const doRecall = async (order) => {
        const { update, error } = kitchenAction(order, 'recall');
        if (error) { toast.error(error); return; }
        const ok = await applyChange(order, update, 'Recall');
        if (ok) {
            toast.success(`${order.order_number || 'Order'} is back on the board`);
            setRecall(r => ({ ...r, rows: r.rows.filter(o => o.id !== order.id) }));
        }
    };

    const openPanel = (mode) => { setPanel(mode); if (mode === 'recall') loadRecall(); };

    // ── Bump bar / keyboard ───────────────────────────────────────────────
    // Arrows move between tickets, Enter or Space acts on the selected one,
    // Backspace (or U) undoes the last tap. Most bump bars send these keys.
    const columnsRef = useRef(columns);
    useEffect(() => { columnsRef.current = columns; }, [columns]);
    const selectedRef = useRef(selected);
    useEffect(() => { selectedRef.current = selected; }, [selected]);
    useEffect(() => {
        const onKey = (e) => {
            if (panel) return;
            const tag = e.target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;
            const cols = columnsRef.current;
            const sel = selectedRef.current;
            const colCount = cols.length;
            const clampIdx = (c, i) => Math.max(0, Math.min(i, (cols[c]?.orders.length || 1) - 1));
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                const c = Math.max(0, Math.min(colCount - 1, sel.col + (e.key === 'ArrowRight' ? 1 : -1)));
                setSelected({ col: c, idx: clampIdx(c, sel.idx) });
                e.preventDefault();
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                setSelected({ col: sel.col, idx: clampIdx(sel.col, sel.idx + (e.key === 'ArrowDown' ? 1 : -1)) });
                e.preventDefault();
            } else if ((e.key === 'Enter' || e.key === ' ') && !e.target?.closest?.('button')) {
                const o = cols[sel.col]?.orders[sel.idx];
                if (o) { o.__voided ? dismissVoid(o.id) : act(o); e.preventDefault(); }
            } else if (e.key === 'Backspace' || e.key === 'u' || e.key === 'U') {
                undo();
                e.preventDefault();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [panel, act, undo]);

    // ── Header figures ────────────────────────────────────────────────────
    const connStatus = !online ? 'offline'
        : sync.ok === false ? 'reconnecting'
        : sync.at && Date.now() - sync.at < STALE_MS ? 'live'
        : sync.at ? 'reconnecting'
        : 'connecting';

    const cooking = columns.filter(c => c.id !== 'ready').flatMap(c => c.orders).filter(o => !o.__voided);
    const allDay = panel === 'allday' ? allDaySummary(cooking) : [];
    const lateCount = cooking.filter(o => now - ticketStart(o, lead) >= settings.lateMins * 60000).length;

    // data-pos-dark-surface: the kitchen board is always dark; the POS's
    // light-mode colour remaps (index.css) must not reach inside it.
    return (
        <div data-pos-dark-surface="" className="min-h-screen h-full bg-gray-950 flex flex-col select-none" style={{ fontFamily: "'Inter', sans-serif" }}>
            {/* Top Bar */}
            <div className="bg-gray-900 border-b border-gray-800 px-4 py-2 flex items-center justify-between gap-3 shrink-0 flex-wrap">
                <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 bg-orange-500 rounded-xl flex items-center justify-center shrink-0">
                        <UtensilsCrossed className="h-5 w-5 text-white" />
                    </div>
                    <div className="min-w-0">
                        <h1 className="text-white font-bold text-lg leading-none truncate">{restaurant.name}</h1>
                        <p className="text-gray-500 text-xs mt-0.5">{station ? `${station.name} station` : stations.length ? 'All stations (expo)' : 'Kitchen Display'}</p>
                    </div>
                    {lateCount > 0 && (
                        <Badge className="bg-red-500 text-white text-sm px-3 py-1">🔥 {lateCount} late</Badge>
                    )}
                </div>

                <div className="flex items-center gap-2 flex-wrap justify-end">
                    <ConnectionStatus status={connStatus} lastSyncAt={sync.at} onRetry={() => { lastResyncRef.current = 0; resync(); }} />
                    <LiveClock />

                    {stations.length > 0 && (
                        <HeaderButton onClick={() => setPanel('station')} icon={MonitorSmartphone} label={station ? station.name : 'All stations'} />
                    )}
                    <HeaderButton onClick={() => openPanel('allday')} icon={ListOrdered} label="All day" />
                    <HeaderButton onClick={() => openPanel('scheduled')} icon={CalendarClock} label="Pre-orders" count={scheduled.length} />
                    <HeaderButton onClick={() => openPanel('recall')} icon={RotateCcw} label="Recall" />
                    <HeaderButton onClick={() => openPanel('settings')} icon={Settings2} label="Settings" />

                    <div className="flex items-center gap-1">
                        <Button variant="ghost" size="icon" onClick={() => changeSettings({ ...settings, sound: !settings.sound })} aria-label={settings.sound ? 'Mute sounds' : 'Unmute sounds'}
                            className="pos-icon-btn text-gray-400 hover:text-white" title={settings.sound ? 'Mute' : 'Unmute'}>
                            {settings.sound ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => { lastResyncRef.current = 0; resync(); }} aria-label="Refresh orders"
                            className="pos-icon-btn text-gray-400 hover:text-white" title="Refresh">
                            <RefreshCw className="h-5 w-5" />
                        </Button>
                        <Button variant="ghost" size="icon"
                            onClick={() => document.documentElement.requestFullscreen?.()?.catch?.(() => {})} aria-label="Full screen"
                            className="pos-icon-btn text-gray-400 hover:text-white" title="Fullscreen">
                            <Maximize className="h-5 w-5" />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={onSignOut || (() => setAskSignOut(true))} aria-label="Sign out"
                            className="pos-icon-btn text-gray-400 hover:text-red-400" title="Sign out">
                            <LogOut className="h-5 w-5" />
                        </Button>
                    </div>
                </div>
            </div>

            {/* One stray tap on this icon used to sign the whole restaurant out, mid-service. */}
            {askSignOut && (
                <POSConfirmDialog
                    title="Sign the restaurant out of this screen?"
                    message="No orders show here until someone signs in again with the restaurant account's email and password."
                    confirmLabel="Sign out" cancelLabel="Stay signed in"
                    onConfirm={() => base44.auth.logout(window.location.href)} onCancel={() => setAskSignOut(false)}
                />
            )}

            {/* A board that may be out of date must say so - the kitchen would
                otherwise trust an empty New column during a dead connection. */}
            {(connStatus === 'offline' || connStatus === 'reconnecting') && (
                <div role="status" className={`shrink-0 px-4 py-2 text-sm font-semibold text-center ${connStatus === 'offline' ? 'bg-red-600 text-white' : 'bg-amber-500 text-gray-950'}`}>
                    {connStatus === 'offline'
                        ? 'No internet — new orders will not appear until the connection is back'
                        : 'Connection problem — reconnecting… New orders may be delayed'}
                </div>
            )}
            {settings.sound && audioLocked && (
                <button type="button" onClick={() => { unlockAudio(); setTimeout(() => setAudioLocked(audioIsLocked()), 300); }}
                    className="shrink-0 h-11 px-4 text-sm font-semibold text-center bg-blue-600 text-white">
                    🔇 Tap here once to turn on order sounds
                </button>
            )}

            {/* Board */}
            <div className={`flex-1 grid gap-0 overflow-hidden min-h-0 ${columns.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
                {columns.map((col, c) => (
                    <KDSColumn
                        key={col.id}
                        title={col.title}
                        emoji={col.emoji}
                        color={col.color}
                        orders={col.orders}
                        last={c === columns.length - 1}
                        renderCard={(order, i) => (
                            <KDSOrderCard
                                order={order}
                                stage={col.id}
                                now={now}
                                settings={settings}
                                menuById={menuById}
                                showUnconfirmedAllergens={showUnconfirmedAllergens}
                                doneLines={doneLines}
                                onToggleLine={toggleLine}
                                onAction={(o) => { setSelected({ col: c, idx: i }); act(o); }}
                                busy={!!busy[order.id]}
                                selected={selected.col === c && selected.idx === i}
                                updated={!!updated[order.id]}
                                voided={!!order.__voided}
                                onDismissVoid={() => dismissVoid(order.id)}
                                stationProgress={order.__progress || null}
                                otherStationLines={order.__otherLines || 0}
                            />
                        )}
                    />
                ))}
            </div>

            {panel === 'station' && (
                <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={() => setPanel(null)}>
                    <div role="dialog" aria-label="Choose this screen's station" className="w-full max-w-md bg-gray-900 border border-gray-700 rounded-2xl p-5" onClick={e => e.stopPropagation()}>
                        <h2 className="text-white text-xl font-extrabold">This screen is…</h2>
                        <p className="text-gray-400 text-sm mt-1 mb-4">Each station sees only the items it makes. "All stations" is the expo view.</p>
                        <div className="space-y-2">
                            {[{ id: '', name: 'All stations (expo)' }, ...stations].map(st => (
                                <button key={st.id || 'all'} type="button" onClick={() => chooseStation(st.id)}
                                    className={`w-full h-14 px-4 rounded-xl border-2 text-left text-lg font-bold flex items-center justify-between ${stationId === st.id ? 'border-orange-500 bg-orange-500/15 text-white' : 'border-gray-700 text-gray-200 hover:border-gray-500'}`}>
                                    <span>{st.name}{st.categories?.length ? <span className="block text-xs font-semibold text-gray-400 truncate">{st.categories.join(', ')}</span> : null}</span>
                                    {stationId === st.id && <Check className="h-6 w-6 text-orange-400" />}
                                </button>
                            ))}
                        </div>
                        <button type="button" onClick={() => setPanel(null)} className="mt-4 w-full h-12 rounded-xl bg-gray-800 hover:bg-gray-700 text-white font-semibold">Close</button>
                    </div>
                </div>
            )}

            <KDSPanels
                mode={panel === 'station' ? null : panel}
                onClose={() => setPanel(null)}
                allDay={allDay}
                recall={recall.rows}
                recallLoading={recall.loading}
                onRecall={doRecall}
                scheduled={scheduled}
                settings={settings}
                onSettings={changeSettings}
            />
        </div>
    );
}

function HeaderButton({ onClick, icon: Icon, label, count }) {
    return (
        <Button onClick={onClick} className="h-11 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-200 font-semibold px-3" aria-label={label}>
            <Icon className="h-4 w-4 mr-1.5" />{label}
            {count > 0 && <span className="ml-1.5 bg-indigo-500 text-white rounded-full px-2 text-xs font-bold">{count}</span>}
        </Button>
    );
}

const CONN_STYLES = {
    live: { dot: 'bg-green-500', text: 'text-green-400', label: 'Live' },
    connecting: { dot: 'bg-amber-400 animate-pulse', text: 'text-amber-300', label: 'Connecting…' },
    reconnecting: { dot: 'bg-amber-400 animate-pulse', text: 'text-amber-300', label: 'Reconnecting…' },
    offline: { dot: 'bg-red-500 animate-pulse', text: 'text-red-400', label: 'Offline' },
};

function ConnectionStatus({ status, lastSyncAt, onRetry }) {
    const s = CONN_STYLES[status] || CONN_STYLES.connecting;
    const last = lastSyncAt
        ? new Date(lastSyncAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        : 'never';
    return (
        <button type="button" onClick={onRetry}
            className="h-11 flex items-center gap-2 bg-gray-800 rounded-xl px-3 text-sm font-semibold"
            title={`Last synced ${last} — tap to refresh now`}
            aria-label={`Connection: ${s.label}. Last synced ${last}. Tap to refresh now.`}>
            <span className={`w-2.5 h-2.5 rounded-full ${s.dot}`} />
            <span className={s.text}>{s.label}</span>
        </button>
    );
}

function LiveClock() {
    const [time, setTime] = useState(new Date());
    useEffect(() => {
        const t = setInterval(() => setTime(new Date()), 1000);
        return () => clearInterval(t);
    }, []);
    return (
        <div className="flex items-center gap-2 text-gray-300 bg-gray-800 rounded-xl px-3 h-11">
            <Clock className="h-4 w-4 text-gray-500" />
            <span className="font-mono font-semibold text-base tabular-nums">
                {time.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
            </span>
        </div>
    );
}
