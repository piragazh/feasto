import React, { useState, useEffect, useRef, useCallback } from 'react';
import { ACTIVE_STATUSES, KIOSK_ACTIVE_STATUSES, isOnKitchenBoard, statusUpdateFor, mergeBoardSnapshot, byPlacedTime } from '@/lib/kds-board';
import { base44 } from '@/api/base44Client';
import { toast } from 'sonner';
import KDSColumn from '@/components/kds/KDSColumn';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { UtensilsCrossed, Volume2, VolumeX, Maximize, RefreshCw, Clock, LogOut } from 'lucide-react';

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

export default function KitchenDisplaySystem({ restaurant }) {
    const [orders, setOrders] = useState([]);
    // The current board, readable synchronously. A setState updater is not
    // guaranteed to run immediately in React 18, so a flag set INSIDE one cannot
    // be trusted straight afterwards - this is read instead.
    const ordersRef = useRef([]);
    useEffect(() => { ordersRef.current = orders; }, [orders]);
    const [soundEnabled, setSoundEnabled] = useState(true);
    const soundEnabledRef = useRef(true);
    useEffect(() => { soundEnabledRef.current = soundEnabled; }, [soundEnabled]);
    const [tick, setTick] = useState(0); // forces re-render every 30s for timer updates
    const audioCtxRef = useRef(null);

    // Connection state
    const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
    const [sync, setSync] = useState({ ok: null, at: 0 }); // last fetch result, last time we heard from the server
    const [subKey, setSubKey] = useState(0);               // bump to re-join the live feed
    const fetchSeqRef = useRef(0);
    const lastFetchAtRef = useRef(0);
    const syncOkRef = useRef(null);
    const loadedRef = useRef(false);                       // no beep for the first load
    const touchedRef = useRef(new Map());                  // order id -> when a live event changed it
    const lastResyncRef = useRef(0);

    // Get display status for kiosk orders
    const getDisplayStatus = (order) => {
        if (order.order_source === 'kiosk') {
            return order.order_status || order.status;
        }
        return order.status;
    };

    // Live clock tick every 30 seconds to update timers
    useEffect(() => {
        const interval = setInterval(() => setTick(t => t + 1), 30000);
        return () => clearInterval(interval);
    }, []);

    const playNewOrderSound = useCallback(() => {
        if (!soundEnabledRef.current) return;
        try {
            if (!audioCtxRef.current) audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)();
            const ctx = audioCtxRef.current;
            // A context created before anyone touched the screen starts
            // suspended on Android; resume() is a no-op once it is running.
            ctx.resume?.().catch(() => {});
            // Three-tone beep
            [0, 150, 300].forEach((delay, i) => {
                setTimeout(() => {
                    const osc = ctx.createOscillator();
                    const gain = ctx.createGain();
                    osc.connect(gain);
                    gain.connect(ctx.destination);
                    osc.frequency.value = 880 + i * 110;
                    gain.gain.setValueAtTime(0.3, ctx.currentTime);
                    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
                    osc.start(ctx.currentTime);
                    osc.stop(ctx.currentTime + 0.3);
                }, delay);
            });
        } catch (e) { /* audio not available */ }
    }, []);

    // The live feed carries every restaurant's order events, so this can run
    // often: only re-render when the status would actually change.
    const lastHeardRef = useRef(0);
    const markHeard = useCallback(() => {
        const now = Date.now();
        if (syncOkRef.current === true && now - lastHeardRef.current < 5000) return;
        lastHeardRef.current = now;
        syncOkRef.current = true;
        setSync({ ok: true, at: now });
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
            const { board, arrived } = mergeBoardSnapshot(ordersRef.current, [...legacy, ...kiosk], touched);
            ordersRef.current = board;
            setOrders(board);
            // Found orders the live feed missed: announce them like any new order.
            if (loadedRef.current && arrived.length > 0) playNewOrderSound();
            loadedRef.current = true;
            markHeard();
        } catch (e) {
            if (seq !== fetchSeqRef.current) return;
            console.error('KDS fetch error', e);
            syncOkRef.current = false;
            setSync(s => ({ ok: false, at: s.at }));
        }
    }, [restaurant.id, playNewOrderSound, markHeard]);

    // Re-join the live feed and catch up on anything missed while away.
    const resync = useCallback(() => {
        const now = Date.now();
        if (now - lastResyncRef.current < 2000) return; // 'online' and 'visible' often fire together
        lastResyncRef.current = now;
        setSubKey(k => k + 1);
        fetchOrders();
    }, [fetchOrders]);

    // Initial load (and a fresh board, with no beep, if the restaurant changes)
    useEffect(() => {
        loadedRef.current = false;
        touchedRef.current.clear();
        ordersRef.current = [];
        setOrders([]);
        fetchOrders();
    }, [restaurant.id]);

    // Real-time subscription
    useEffect(() => {
        const applyEvent = (event) => {
            if (event.type === 'delete') {
                // Delete events may carry no data - removing an id that is not on
                // this board is harmless.
                touchedRef.current.set(event.id, Date.now());
                const next = ordersRef.current.filter(o => o.id !== event.id);
                ordersRef.current = next;
                setOrders(next);
                return;
            }
            if (event.data?.restaurant_id !== restaurant.id) return;
            touchedRef.current.set(event.id, Date.now());

            // Create and update are handled the same way, so an order the safety
            // fetch already put on the board is replaced, never shown twice.
            const onBoard = isOnKitchenBoard(event.data);
            const arrived = onBoard && !ordersRef.current.some(o => o.id === event.id);
            const next = ordersRef.current.filter(o => o.id !== event.id);
            // Completed, cancelled - or still awaiting payment - off the board.
            if (onBoard) { next.push(event.data); next.sort(byPlacedTime); }
            ordersRef.current = next;
            setOrders(next);
            // A kiosk order joins the board by UPDATE when it is paid at the till,
            // so the sound plays on arrival, not only on create - otherwise a
            // paid order appears in silence, easy for a busy kitchen to miss.
            if (arrived) playNewOrderSound();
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
    }, [restaurant.id, subKey, playNewOrderSound, markHeard, fetchOrders]);

    // Safety-net polling, and spotting a tablet that has just woken up
    useEffect(() => {
        let lastCheck = Date.now();
        const check = () => {
            const now = Date.now();
            const slept = now - lastCheck > WAKE_GAP_MS;
            lastCheck = now;
            if (slept) { resync(); return; }
            const every = syncOkRef.current === false ? RETRY_MS : POLL_MS;
            if (now - lastFetchAtRef.current >= every) fetchOrders();
        };
        const t = setInterval(check, CHECK_MS);
        return () => clearInterval(t);
    }, [fetchOrders, resync]);

    // Network and screen events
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

    const connStatus = !online ? 'offline'
        : sync.ok === false ? 'reconnecting'
        : sync.at && Date.now() - sync.at < STALE_MS ? 'live'
        : sync.at ? 'reconnecting'
        : 'connecting';

    const updateOrderStatus = async (orderId, newStatus) => {
        const order = orders.find(o => o.id === orderId);
        if (!order) return;

        // A dine-in bill is settled at the table, not here. Completing an unpaid
        // table order from the KDS would close it, free the table and leave the
        // food paid for by nobody - see the same guard in POSOrderQueue.
        const unpaidDineIn = order.order_type === 'dine_in'
            && (!order.payment_status || order.payment_status === 'pending_payment');
        if (['collected', 'delivered'].includes(newStatus) && unpaidDineIn) {
            toast.error(`Table ${order.table_number || ''} hasn't paid yet — settle the bill on the POS first`.replace('  ', ' '));
            return;
        }

        // Kiosk orders use order_status field
        if (order.order_source === 'kiosk') {
            // Block prep if awaiting payment
            if (newStatus === 'preparing' && order.payment_status === 'pending_payment') {
                return;
            }
            // Write BOTH status fields. Writing only order_status left the till
            // showing a finished kiosk order in Confirmed forever.
            await base44.entities.Order.update(orderId, statusUpdateFor(order, { order_status: newStatus }));
        } else {
            // Legacy orders use status field
            await base44.entities.Order.update(orderId, { status: newStatus });
        }

        // Free the table when a dine-in order finishes here. Completing an order
        // from the KDS otherwise leaves the table 'occupied' with a stale
        // current_order_id, so the floor plan shows a full restaurant. The table
        // goes to 'needs_cleaning' (matching POSTablesView) rather than straight
        // to available, so staff still confirm it has been reset.
        const TERMINAL = ['collected', 'delivered'];
        if (order.table_id && order.order_type === 'dine_in' && TERMINAL.includes(newStatus)) {
            try {
                const tables = await base44.entities.RestaurantTable.filter({ id: order.table_id });
                const table = tables?.[0];
                // Only release if this order still owns the table - another order
                // may have been started on it since.
                if (table && (!table.current_order_id || table.current_order_id === order.id)) {
                    await base44.entities.RestaurantTable.update(table.id, {
                        status: 'needs_cleaning',
                        current_order_id: null,
                    });
                }
            } catch (e) {
                console.warn('[KDS] Could not release table:', e?.message || e);
            }
        }
        // Real-time subscription handles the UI update
    };

    // Filter by kiosk or legacy status
    const pendingOrders = orders.filter(o => {
        const status = getDisplayStatus(o);
        return ['pending', 'confirmed', 'new'].includes(status);
    });
    const preparingOrders = orders.filter(o => {
        const status = getDisplayStatus(o);
        return status === 'preparing';
    });
    const readyOrders = orders.filter(o => {
        const status = getDisplayStatus(o);
        return ['ready_for_collection', 'out_for_delivery', 'ready'].includes(status);
    });

    const urgentCount = orders.filter(o => {
        const mins = Math.floor((Date.now() - new Date(o.created_date).getTime()) / 60000);
        return mins >= 15 && !['ready_for_collection', 'out_for_delivery'].includes(o.status);
    }).length;

    return (
        <div className="min-h-screen bg-gray-950 flex flex-col select-none" style={{ fontFamily: "'Inter', sans-serif" }}>
            {/* Top Bar */}
            <div className="bg-gray-900 border-b border-gray-800 px-4 py-3 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-orange-500 rounded-xl flex items-center justify-center">
                        <UtensilsCrossed className="h-5 w-5 text-white" />
                    </div>
                    <div>
                        <h1 className="text-white font-bold text-lg leading-none">{restaurant.name}</h1>
                        <p className="text-gray-500 text-xs mt-0.5">Kitchen Display System</p>
                    </div>
                </div>

                {/* Counters */}
                <div className="flex items-center gap-3">
                    <div className="flex items-center gap-2">
                        <Badge className="bg-yellow-500/20 text-yellow-400 border border-yellow-500/30 text-sm px-3 py-1">
                            🟡 {pendingOrders.length} New
                        </Badge>
                        <Badge className="bg-blue-500/20 text-blue-400 border border-blue-500/30 text-sm px-3 py-1">
                            🔵 {preparingOrders.length} Preparing
                        </Badge>
                        <Badge className="bg-green-500/20 text-green-400 border border-green-500/30 text-sm px-3 py-1">
                            🟢 {readyOrders.length} Ready
                        </Badge>
                        {urgentCount > 0 && (
                            <Badge className="bg-red-500 text-white animate-pulse text-sm px-3 py-1">
                                🔥 {urgentCount} Urgent
                            </Badge>
                        )}
                    </div>

                    {/* Connection */}
                    <ConnectionStatus status={connStatus} lastSyncAt={sync.at} onRetry={resync} />

                    {/* Live Clock */}
                    <LiveClock />

                    {/* Controls */}
                    <div className="flex items-center gap-1 ml-2">
                        <Button variant="ghost" size="icon" onClick={() => setSoundEnabled(s => !s)} aria-label={soundEnabled ? 'Mute new-order sound' : 'Unmute new-order sound'}
                            className="pos-icon-btn text-gray-400 hover:text-white" title={soundEnabled ? 'Mute' : 'Unmute'}>
                            {soundEnabled ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => { lastResyncRef.current = 0; resync(); }} aria-label="Refresh orders"
                            className="pos-icon-btn text-gray-400 hover:text-white" title="Refresh">
                            <RefreshCw className="h-5 w-5" />
                        </Button>
                        <Button variant="ghost" size="icon"
                            onClick={() => document.documentElement.requestFullscreen?.()} aria-label="Full screen"
                            className="pos-icon-btn text-gray-400 hover:text-white" title="Fullscreen">
                            <Maximize className="h-5 w-5" />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => base44.auth.logout()} aria-label="Sign out"
                            className="pos-icon-btn text-gray-400 hover:text-red-400" title="Sign out">
                            <LogOut className="h-5 w-5" />
                        </Button>
                    </div>
                </div>
            </div>

            {/* A board that may be out of date must say so - the kitchen would
                otherwise trust an empty New column during a dead connection. */}
            {(connStatus === 'offline' || connStatus === 'reconnecting') && (
                <div role="status" className={`shrink-0 px-4 py-2 text-sm font-semibold text-center ${connStatus === 'offline' ? 'bg-red-600 text-white' : 'bg-amber-500 text-gray-950'}`}>
                    {connStatus === 'offline'
                        ? 'No internet — new orders will not appear until the connection is back'
                        : 'Connection problem — reconnecting… New orders may be delayed'}
                </div>
            )}

            {/* Board — 3 columns */}
            <div className="flex-1 grid grid-cols-3 gap-0 overflow-hidden min-h-0">
                <KDSColumn
                    title="New Orders"
                    emoji="🟡"
                    color="yellow"
                    orders={pendingOrders}
                    onAction={(id) => updateOrderStatus(id, 'preparing')}
                    actionLabel="Start Preparing"
                    actionColor="blue"
                    tick={tick}
                />
                <KDSColumn
                    title="Preparing"
                    emoji="🔵"
                    color="blue"
                    orders={preparingOrders}
                    onAction={(id) => {
                        const order = orders.find(o => o.id === id);
                        updateOrderStatus(id, order?.order_type === 'delivery' ? 'out_for_delivery' : 'ready_for_collection');
                    }}
                    actionLabel="Mark Ready"
                    actionColor="green"
                    tick={tick}
                />
                {/* Ready orders need a completion action, otherwise they accumulate
                    in this column for the whole service and the board becomes
                    unreadable. Delivery completes as 'delivered', everything else
                    as 'collected' - both terminal, so the order leaves the KDS. */}
                <KDSColumn
                    title="Ready"
                    emoji="🟢"
                    color="green"
                    orders={readyOrders}
                    onAction={(id) => {
                        const order = orders.find(o => o.id === id);
                        updateOrderStatus(id, order?.order_type === 'delivery' ? 'delivered' : 'collected');
                    }}
                    actionLabel="Complete"
                    actionColor="green"
                    tick={tick}
                    isReady
                />
            </div>
        </div>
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
        <div className="flex items-center gap-2 text-gray-300 bg-gray-800 rounded-xl px-3 py-1.5">
            <Clock className="h-4 w-4 text-gray-500" />
            <span className="font-mono font-semibold text-base tabular-nums">
                {time.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
        </div>
    );
}
