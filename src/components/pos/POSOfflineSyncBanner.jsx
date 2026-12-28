import React, { useState, useEffect, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { getAllPendingUnsynced, markOrderSynced, markOrderSyncFailed, getAllPendingStatusUpdates, markStatusUpdateSynced, getLastCachedAt, getAllPendingTableOrders, getPendingPhoneOrders, markTableOrderSynced, markTableOrderSyncFailed, getRetryablePendingOrders, getRetryableTableOrders, getStuckOrders, getStuckTableOrders, resetOrderSyncAttempts, resetTableOrderSyncAttempts, discardPendingOrder, discardPendingTableOrder, MAX_SYNC_ATTEMPTS, getStuckSettlements, markSettlementFailed, resetSettlementSyncAttempts, discardPendingSettlement, getPendingSettlements, getTableChanges, dropTableChange, setSending } from './POSOfflineDB';
import { checkBackendReachable } from '@/lib/networkStatus';
import { SAVE_TIMEOUT_MS, isConnectionProblem, withTimeout } from '@/lib/tillOffline';
import { sendSettlement } from '@/lib/settleTable';
import { onTillTables, refreshTillTables } from '@/lib/tillTables';
import { OPEN_TABLE_STATUSES, RELEASING_TABLE_STATUSES, canClearTable, isOpenTableOrder, tableLabel } from '@/lib/pos-table-logic';
import { WifiOff, RefreshCw, AlertTriangle, X } from 'lucide-react';
import { toast } from 'sonner';
import POSConfirmDialog from './POSConfirmDialog';
import { useMoney } from '@/lib/MoneyContext';
import { updateRecord } from '@/lib/restaurantData';
import { staffErrorMessage } from '@/lib/function-errors';

// Shared sync state so header indicator and banner stay in sync
const listeners = new Set();
let sharedState = { isOnline: navigator.onLine, pendingCount: 0, stuckCount: 0, isSyncing: false, lastSynced: null };

function notifyListeners() {
    listeners.forEach(fn => fn({ ...sharedState }));
}

function updateShared(patch) {
    sharedState = { ...sharedState, ...patch };
    notifyListeners();
}

/** Shared 'x mins ago' formatter for the cached-menu timestamp. */
export function formatCachedAt(iso) {
    if (!iso) return '';
    const diffMin = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
    if (diffMin < 1) return 'just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    const h = Math.floor(diffMin / 60);
    if (h < 24) return `${h}h ago`;
    return `${Math.floor(h / 24)}d ago`;
}

export function useOfflineSyncState() {
    const [state, setState] = useState({ ...sharedState });
    useEffect(() => {
        listeners.add(setState);
        setState({ ...sharedState });
        return () => listeners.delete(setState);
    }, []);
    return state;
}

// ── Reachability heartbeat ─────────────────────────────────────────────
// navigator.onLine only reports whether a network interface is up — it stays
// true when the restaurant's router is fine but the ISP is down. A single
// shared heartbeat actually probes the backend so the indicator staff see
// reflects reality. Runs once globally, not per component instance.
let heartbeatTimer = null;
let heartbeatSubscribers = 0;

async function runHeartbeat() {
    const reachable = await checkBackendReachable();
    if (reachable !== sharedState.isOnline) {
        updateShared({ isOnline: reachable });
    }
}

function startHeartbeat() {
    heartbeatSubscribers++;
    if (heartbeatTimer) return;
    runHeartbeat();
    // 20s is frequent enough to catch an outage within a service beat without
    // adding meaningful load.
    heartbeatTimer = setInterval(runHeartbeat, 20000);
}

function stopHeartbeat() {
    heartbeatSubscribers = Math.max(0, heartbeatSubscribers - 1);
    if (heartbeatSubscribers === 0 && heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
    }
}

// Exponential backoff between automatic sync attempts while a failure persists,
// so an outage doesn't mean hammering the backend every few seconds.
let consecutiveSyncFailures = 0;
let nextSyncAllowedAt = 0;

function backoffDelayMs(failures) {
    // 3s, 6s, 12s, 24s, 48s, capped at 60s
    return Math.min(3000 * Math.pow(2, Math.max(0, failures - 1)), 60000);
}

/** What is still on this till: shown in the top bar, and what makes it sync. */
export async function refreshPending(restaurantId) {
    const mine = (rows) => (restaurantId ? rows.filter(o => o.restaurant_id === restaurantId) : rows).length;
    const work = mine(await getAllPendingUnsynced()) + (await getAllPendingStatusUpdates()).length + mine(await getAllPendingTableOrders());
    const stuck = [...(await getStuckOrders(restaurantId)), ...(await getStuckTableOrders(restaurantId)), ...(await getStuckSettlements(restaurantId))];
    // Seated or cleaned tables are counted only when nothing else is waiting:
    // "6 to sync" should be the six orders staff remember taking.
    const pendingCount = work || (restaurantId ? Object.keys(await getTableChanges(restaurantId)).length : 0);
    updateShared({ pendingCount, stuckCount: stuck.length });
}

/** A connection that is up but going nowhere must not hold the whole sync. Every call here is safe to repeat. */
const send = (name, payload) => withTimeout(base44.functions.invoke(name, payload), SAVE_TIMEOUT_MS);

/**
 * Send a table order taken with no connection. One voided before it was ever sent
 * is still created and then voided, so the owner's reports show it and who did it.
 */
async function sendTableOrder(record) {
    // offline_id is forwarded as the idempotency key (see posCreateOrder), so a
    // retry returns the existing order instead of creating a duplicate.
    const { synced: _s, syncStatus: _ss, syncError: _se, syncAttempts: _sa, sending_until: _su, created_at, void: voided, ...orderData } = record;
    const result = await send('posCreateOrder', { ...orderData, offline_created_at: created_at });
    const order = result?.data?.order;
    if (!order) throw new Error(result?.data?.error || 'Unknown error');
    if (!voided) {
        try {
            await updateRecord('RestaurantTable', record.table_id, { status: 'occupied', current_order_id: order.id });
        } catch (e) {
            if (isConnectionProblem(e)) throw e;   // the next try finds the order and does this again
            console.warn('[OFFLINE-SYNC] order sent, table not marked:', e?.message);
        }
        return;
    }
    if (order.status === 'cancelled') return;   // voided by an earlier try whose answer was lost
    const res = await send('posVoidOrder', {
        order_id: order.id, reason_code: voided.reason_code, reason_note: voided.reason_note || undefined,
        staff_session: voided.staff_session, offline_staff_id: voided.staff_id || undefined, voided_at: voided.at,
    });
    if (!res?.data?.success && !res?.data?.already_voided) throw new Error(res?.data?.error || 'The void was not saved');
}

/** Send a table seated, cleaned or freed with no connection. False = not yet. */
async function sendTableChange(restaurantId, tableId, { at, ...patch }) {
    const [orders, payments] = await Promise.all([getAllPendingTableOrders(), getPendingSettlements(restaurantId)]);
    if (orders.some(o => o.table_id === tableId) || payments.some(p => p.settlement.table_id === tableId || p.settlement.table_ids?.includes(tableId))) return false;
    // The order itself, once sent, says which order holds the table.
    if (String(patch.current_order_id || '').startsWith('offline_')) delete patch.current_order_id;
    if (RELEASING_TABLE_STATUSES.includes(patch.status)) {
        const open = await base44.entities.Order.filter({ restaurant_id: restaurantId, table_id: tableId, order_type: 'dine_in', status: { $in: OPEN_TABLE_STATUSES } });
        // Someone has put a new bill on it since: the table is theirs now.
        if (!canClearTable((open || []).filter(isOpenTableOrder)).allowed) { await dropTableChange(restaurantId, tableId, at); return true; }
    }
    await updateRecord('RestaurantTable', tableId, patch);
    await dropTableChange(restaurantId, tableId, at);
    return true;
}

let syncPromise = null;

export async function triggerSync(restaurantId, { manual = false } = {}) {
    if (syncPromise) return syncPromise;
    // Respect backoff for automatic syncs; a manual "Sync Now" always runs.
    if (!manual && Date.now() < nextSyncAllowedAt) return null;
    syncPromise = (async () => {
        updateShared({ isSyncing: true });
        setSending(true);
        let synced = 0;
        let failed = 0;
        // The connection went again: stop and try later. Only an answer that says no
        // counts against an order - five short drops used to park it for a manager.
        let cut = false;
        const refused = (error) => { if (isConnectionProblem(error)) { cut = true; return false; } failed++; return true; };
        try {
            // 1. Sync pending orders (only those still within their retry budget)
            const pending = await getRetryablePendingOrders();
            const forRestaurant = restaurantId
                ? pending.filter(o => o.restaurant_id === restaurantId)
                : pending;

            for (const order of forRestaurant) {
                if (cut) break;
                try {
                    // NOTE: offline_id MUST be forwarded to the server — it is the
                    // idempotency key that stops a retried sync from creating a
                    // duplicate order (syncOfflineOrder looks up existing orders
                    // by offline_id before creating). Only strip local-only
                    // bookkeeping fields.
                    const { synced: _s, syncStatus: _ss, syncError: _se, syncAttempts: _sa, ...orderData } = order;
                    const offline_id = order.offline_id;
                    // Route through syncOfflineOrder for re-validation
                    const syncResult = await send('syncOfflineOrder', orderData);
                    
                    // ✨ NEW: Handle explicit sync outcomes
                    if (syncResult.data?.order) {
                        // SYNC_ACCEPTED or SYNC_ACCEPTED_NEEDS_REVIEW
                        await markOrderSynced(offline_id);
                        synced++;
                        const outcome = syncResult.data.needs_review ? 'FLAGGED' : 'ACCEPTED';
                        console.log(`[OFFLINE-SYNC-BANNER] Order ${syncResult.data.order.id} synced (${outcome}). Reason: ${syncResult.data.validation_notes || 'none'}`);
                    } else {
                        // SYNC_REJECTED
                        const rejectReason = syncResult.data?.error || 'Unknown error';
                        await markOrderSyncFailed(offline_id, rejectReason);
                        failed++;
                        console.warn(`[OFFLINE-SYNC-BANNER] Order ${offline_id} sync rejected: ${rejectReason}`);
                    }
                } catch (error) {
                    console.error(`[OFFLINE-SYNC-BANNER] Sync error for order ${order.offline_id}:`, error.message);
                    if (refused(error)) await markOrderSyncFailed(order.offline_id, staffErrorMessage(error, 'The sale could not be sent'));
                }
            }

            // 2. Table orders, before the payments: a bill can only be paid once its
            // orders are there.
            const tableOrders = await getRetryableTableOrders();
            const tableOrdersForRestaurant = restaurantId
                ? tableOrders.filter(o => o.restaurant_id === restaurantId)
                : tableOrders;
            for (const tOrder of tableOrdersForRestaurant) {
                if (cut) break;
                try {
                    await sendTableOrder(tOrder);
                    await markTableOrderSynced(tOrder.offline_id);
                    synced++;
                } catch (error) {
                    if (refused(error)) await markTableOrderSyncFailed(tOrder.offline_id, staffErrorMessage(error, 'The order could not be sent'));
                }
            }

            // 3. Table payments, and status updates
            const notSent = new Set([...await getAllPendingTableOrders(), ...await getPendingPhoneOrders()].map(o => o.offline_id));
            const statusUpdates = await getAllPendingStatusUpdates();
            for (const update of statusUpdates) {
                if (cut) break;
                // A table bill paid while offline: send the whole payment.
                if (update.settlement) {
                    if (restaurantId && update.restaurant_id !== restaurantId) continue;
                    if ((update.syncAttempts || 0) >= MAX_SYNC_ATTEMPTS) continue;   // waiting for a manager
                    if (update.settlement.order_ids?.some(id => notSent.has(id))) continue;   // its order goes first
                    try {
                        await sendSettlement(update.settlement);
                        await markStatusUpdateSynced(update.offline_id);
                        synced++;
                    } catch (error) {
                        if (refused(error)) await markSettlementFailed(update.offline_id, error.message);
                    }
                    continue;
                }
                try {
                    await updateRecord('Order', update.order_id, { status: update.status });
                    await markStatusUpdateSynced(update.offline_id);
                    synced++;
                } catch (error) {
                    refused(error);
                }
            }

            // 4. Tables seated, cleaned or freed while offline
            if (restaurantId) {
                for (const [tableId, change] of Object.entries(await getTableChanges(restaurantId))) {
                    if (cut) break;
                    try {
                        await sendTableChange(restaurantId, tableId, change);
                    } catch (error) {
                        // Refused (the table was deleted, say): staff can set it again on the floor.
                        if (refused(error)) await dropTableChange(restaurantId, tableId, change.at);
                    }
                }
            }

            if (synced > 0) {
                toast.success(`${synced} offline change${synced > 1 ? 's' : ''} synced`);
                updateShared({ lastSynced: new Date() });
            }
            if (failed > 0) {
                toast.error(`${failed} update${failed > 1 ? 's' : ''} failed to sync`);
            }
            // Track consecutive failure rounds for backoff. A round that synced
            // something is treated as progress and resets the delay.
            if (synced > 0 || (failed === 0 && !cut)) {
                consecutiveSyncFailures = 0;
                nextSyncAllowedAt = 0;
            } else {
                consecutiveSyncFailures++;
                nextSyncAllowedAt = Date.now() + backoffDelayMs(consecutiveSyncFailures);
            }
        } catch {
            consecutiveSyncFailures++;
            nextSyncAllowedAt = Date.now() + backoffDelayMs(consecutiveSyncFailures);
            toast.error('Sync failed — will retry automatically');
        } finally {
            setSending(false);
            await refreshTillTables();
            await refreshPending(restaurantId).catch(() => {});
            updateShared({ isSyncing: false });
            syncPromise = null;
        }
    })();
    return syncPromise;
}

/**
 * Watch the connection, and send what this till holds as soon as it is back.
 * Used once, by the POS itself: this lived in the banner, which is only on the
 * Sales screen, so a till left on Tables stayed "offline" and sent nothing.
 */
export function useTillSync(restaurantId) {
    const { isOnline } = useOfflineSyncState();

    useEffect(() => {
        if (!restaurantId) return undefined;
        // Browser events give us an instant signal; the heartbeat catches the
        // "router up, internet down" case that those events never fire for.
        const onOffline = () => updateShared({ isOnline: false });
        const count = () => { refreshPending(restaurantId).catch(() => {}); };
        window.addEventListener('online', runHeartbeat);
        window.addEventListener('offline', onOffline);
        const stopWatching = onTillTables(count);
        startHeartbeat();
        return () => {
            window.removeEventListener('online', runHeartbeat);
            window.removeEventListener('offline', onOffline);
            stopWatching();
            stopHeartbeat();
        };
    }, [restaurantId]);

    useEffect(() => {
        if (!restaurantId) return undefined;
        // Asked again every few seconds while something is waiting: one try that
        // failed used to be the last until staff noticed. triggerSync spaces them out.
        const check = async () => {
            await refreshPending(restaurantId).catch(() => {});
            if (sharedState.isOnline && sharedState.pendingCount > sharedState.stuckCount) triggerSync(restaurantId);
        };
        let first;
        if (isOnline) {
            // Just back: start afresh, a moment later so the network is stable.
            consecutiveSyncFailures = 0;
            nextSyncAllowedAt = 0;
            first = setTimeout(check, 1500);
        } else {
            check();
        }
        const interval = setInterval(check, 8000);
        return () => { clearTimeout(first); clearInterval(interval); };
    }, [restaurantId, isOnline]);
}

export default function POSOfflineSyncBanner({ restaurantId, onForceRefresh }) {
    const { money } = useMoney();
    const { isOnline, pendingCount, stuckCount, isSyncing, lastSynced } = useOfflineSyncState();
    const [dismissed, setDismissed] = useState(false);
    const [showStuck, setShowStuck] = useState(false);
    const [stuckOrders, setStuckOrders] = useState([]);
    const [pendingDiscard, setPendingDiscard] = useState(null);
    const lastCached = getLastCachedAt(restaurantId, 'menu_items');

    const refreshCount = useCallback(() => refreshPending(restaurantId), [restaurantId]);

    const openStuckReview = useCallback(async () => {
        const orders = await getStuckOrders(restaurantId);
        const tables = await getStuckTableOrders(restaurantId);
        const payments = await getStuckSettlements(restaurantId);
        setStuckOrders([
            ...payments.map(o => ({ ...o, _kind: 'payment' })),
            ...orders.map(o => ({ ...o, _kind: 'order' })),
            ...tables.map(o => ({ ...o, _kind: 'table' })),
        ]);
        setShowStuck(true);
    }, [restaurantId]);

    useEffect(() => { if (!isOnline) setDismissed(false); }, [isOnline]);

    // Format last cached time
    const formatCachedAt = (iso) => {
        if (!iso) return null;
        const d = new Date(iso);
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    };

    const formatTime = (d) => (d ? new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null);

    // Stuck orders always take priority — they need a human decision and will not
    // resolve on their own.
    const stuckBanner = stuckCount > 0 ? (
        <div className="flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-medium mb-2 border bg-red-500/15 border-red-500/40 text-red-200">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="flex-1 text-xs leading-tight">
                <strong>{stuckCount} order{stuckCount > 1 ? 's' : ''} could not be synced</strong> after {MAX_SYNC_ATTEMPTS} attempts — needs review
            </span>
            <button
                onClick={openStuckReview}
                className="bg-red-500/25 hover:bg-red-500/40 border border-red-500/40 px-3 py-1 rounded-xl text-xs font-bold transition-colors"
            >
                Review
            </button>
        </div>
    ) : null;

    const stuckDialog = showStuck ? (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4" onClick={() => setShowStuck(false)}>
            <div className="bg-gray-900 border border-gray-700 rounded-2xl max-w-2xl w-full max-h-[80dvh] overflow-auto p-5" onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between mb-1">
                    <h3 className="text-lg font-bold text-white flex items-center gap-2">
                        <AlertTriangle className="h-5 w-5 text-red-400" />Orders needing review
                    </h3>
                    <button onClick={() => setShowStuck(false)} className="text-gray-400 hover:text-white"><X className="h-5 w-5" /></button>
                </div>
                <p className="text-xs text-gray-400 mb-4">
                    These orders failed to sync {MAX_SYNC_ATTEMPTS} times and are no longer retried automatically.
                    They are still stored safely on this device. Retry once the problem is fixed, or discard if
                    the order has already been re-entered.
                </p>
                <div className="space-y-2">
                    {stuckOrders.length === 0 && <p className="text-sm text-gray-400">Nothing to review.</p>}
                    {stuckOrders.map(o => (
                        <div key={o.offline_id} className="border border-gray-700 rounded-xl p-3 bg-gray-800/60">
                            <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                    <p className="text-sm font-semibold text-white">
                                        {money(Number(o.total || 0))}
                                        <span className="text-gray-400 font-normal"> · {o._kind === 'payment' ? 'table payment' : `${o.items?.length || 0} item${(o.items?.length || 0) === 1 ? '' : 's'}`}</span>
                                        {o._kind !== 'order' && o.table_number && (
                                            <span className="text-gray-400 font-normal"> · {tableLabel(o.table_number)}</span>
                                        )}
                                    </p>
                                    <p className="text-[11px] text-gray-500 mt-0.5">
                                        Taken {formatTime(o.created_at)} · {o.syncAttempts || 0} attempts
                                    </p>
                                    {o.syncError && (
                                        <p className="text-[11px] text-red-300 mt-1 font-mono break-all">{o.syncError}</p>
                                    )}
                                </div>
                                <div className="flex flex-col gap-1.5 shrink-0">
                                    <button
                                        onClick={async () => {
                                            if (o._kind === 'payment') await resetSettlementSyncAttempts(o.offline_id);
                                            else if (o._kind === 'table') await resetTableOrderSyncAttempts(o.offline_id);
                                            else await resetOrderSyncAttempts(o.offline_id);
                                            await refreshCount();
                                            await openStuckReview();
                                            triggerSync(restaurantId, { manual: true });
                                            toast.success('Retrying order…');
                                        }}
                                        className="bg-blue-500/20 hover:bg-blue-500/30 border border-blue-500/30 text-blue-200 px-3 py-1 rounded-xl text-xs font-bold"
                                    >
                                        Retry
                                    </button>
                                    <button
                                        onClick={async () => {
                                            // Themed dialog rather than window.confirm(): some kiosk /
                                            // fullscreen browser setups suppress native dialogs, which
                                            // would make confirm() return false and the discard appear
                                            // to do nothing.
                                            setPendingDiscard(o);
                                        }}
                                        className="bg-gray-700 hover:bg-red-600/40 border border-gray-600 text-gray-300 px-3 py-1 rounded-xl text-xs font-bold"
                                    >
                                        Discard
                                    </button>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    ) : null;

    const discardDialog = pendingDiscard ? (
        <POSConfirmDialog
            title={pendingDiscard._kind === 'payment' ? 'Discard this payment?' : 'Discard this order?'}
            message={pendingDiscard._kind === 'payment'
                ? `This ${money(Number(pendingDiscard.total || 0))} table payment will be removed from this device and never recorded. The table's bill will show as unpaid again. This cannot be undone.`
                : `This ${money(Number(pendingDiscard.total || 0))} order will be permanently deleted from this device and never synced. This cannot be undone.`}
            confirmLabel="Discard"
            onCancel={() => setPendingDiscard(null)}
            onConfirm={async () => {
                const o = pendingDiscard;
                setPendingDiscard(null);
                if (o._kind === 'payment') { await discardPendingSettlement(o.offline_id); }
                else if (o._kind === 'table') await discardPendingTableOrder(o.offline_id);
                else await discardPendingOrder(o.offline_id);
                await refreshTillTables();
                await refreshCount();
                await openStuckReview();
                toast.success(o._kind === 'payment' ? 'Payment discarded' : 'Order discarded');
            }}
            isDark
        />
    ) : null;

    // Only show banner if offline, syncing, or there are pending items
    if (isOnline && pendingCount === 0 && !isSyncing) {
        // The "menu cached / last synced" indicator deliberately does NOT render
        // here any more - it is a passive status readout, and a full-width strip
        // above the menu grid cost real POS screen space on every order. It now
        // sits in the top bar next to the clock (see POSDashboard). Only
        // actionable states (offline, pending sync, stuck orders) get a banner.
        return <>{stuckBanner}{stuckDialog}{discardDialog}</>;
    }
    if (dismissed && isOnline && pendingCount === 0) return <>{stuckBanner}{stuckDialog}{discardDialog}</>;

    // Escalate visual urgency once the offline backlog gets large — during a rush
    // staff need to notice they're accumulating a big unsynced queue.
    const backlogHeavy = pendingCount >= 20;

    return (
        <>
        {stuckBanner}
        <div className={`flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-medium mb-3 border transition-all ${
            !isOnline
                ? backlogHeavy
                    ? 'bg-red-500/20 border-red-500/50 text-red-200 animate-pulse'
                    : 'bg-red-500/10 border-red-500/30 text-red-300'
                : isSyncing
                    ? 'bg-blue-500/10 border-blue-500/30 text-blue-300'
                    : backlogHeavy
                        ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                        : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
        }`}>
            {!isOnline ? (
                <WifiOff className="h-4 w-4 shrink-0" />
            ) : isSyncing ? (
                <RefreshCw className="h-4 w-4 shrink-0 animate-spin" />
            ) : (
                <AlertTriangle className="h-4 w-4 shrink-0" />
            )}

            <span className="flex-1 text-xs leading-tight">
                {!isOnline
                    ? `Offline mode — ${pendingCount > 0 ? `${pendingCount} change${pendingCount > 1 ? 's' : ''} queued` : 'orders will be saved locally'}`
                    : isSyncing
                        ? 'Syncing offline changes to server...'
                        : `${pendingCount} offline change${pendingCount > 1 ? 's' : ''} pending sync`
                }
                {backlogHeavy && !isSyncing && (
                    <strong className="block mt-0.5">Large backlog — check the connection when you get a moment.</strong>
                )}
                {lastSynced && !isSyncing && (
                    <span className="block opacity-70 mt-0.5">Last synced {formatTime(lastSynced)}</span>
                )}
            </span>

            {isOnline && !isSyncing && pendingCount > 0 && (
                <button
                    onClick={() => triggerSync(restaurantId, { manual: true })}
                    className="flex items-center gap-1.5 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/30 px-3 py-1 rounded-xl text-xs font-bold transition-colors"
                >
                    <RefreshCw className="h-3 w-3" />
                    Sync Now
                </button>
            )}

            {isOnline && pendingCount === 0 && !isSyncing && (
                <button onClick={() => setDismissed(true)} className="opacity-60 hover:opacity-100 transition-opacity">
                    <X className="h-3.5 w-3.5" />
                </button>
            )}
        </div>
        {stuckDialog}
        {discardDialog}
        </>
    );
}