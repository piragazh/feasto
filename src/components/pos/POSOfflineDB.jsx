/**
 * POS Offline Database using IndexedDB
 * Handles offline order queuing, menu caching, and sync on reconnect.
 */

const DB_NAME = 'pos_offline_db';
const DB_VERSION = 4;
const STORES = {
    MENU_ITEMS: 'menu_items',
    PENDING_ORDERS: 'pending_orders',
    RESTAURANTS: 'restaurants',
    TABLES: 'tables',
    PENDING_STATUS_UPDATES: 'pending_status_updates',
    PENDING_TABLE_ORDERS: 'pending_table_orders',
    STAFF_PINS: 'staff_pins',
};

let dbInstance = null;

function openDB() {
    if (dbInstance) return Promise.resolve(dbInstance);
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);

        req.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(STORES.MENU_ITEMS)) {
                const store = db.createObjectStore(STORES.MENU_ITEMS, { keyPath: 'id' });
                store.createIndex('restaurant_id', 'restaurant_id', { unique: false });
            }
            if (!db.objectStoreNames.contains(STORES.PENDING_ORDERS)) {
                const store = db.createObjectStore(STORES.PENDING_ORDERS, { keyPath: 'offline_id' });
                store.createIndex('restaurant_id', 'restaurant_id', { unique: false });
                store.createIndex('synced', 'synced', { unique: false });
            }
            if (!db.objectStoreNames.contains(STORES.RESTAURANTS)) {
                db.createObjectStore(STORES.RESTAURANTS, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(STORES.TABLES)) {
                const store = db.createObjectStore(STORES.TABLES, { keyPath: 'id' });
                store.createIndex('restaurant_id', 'restaurant_id', { unique: false });
            }
            // v3: pending status updates
            if (!db.objectStoreNames.contains(STORES.PENDING_STATUS_UPDATES)) {
                const store = db.createObjectStore(STORES.PENDING_STATUS_UPDATES, { keyPath: 'offline_id' });
                store.createIndex('order_id', 'order_id', { unique: false });
                store.createIndex('synced', 'synced', { unique: false });
            }
            // v4: pending table orders (dine-in orders queued while offline)
            if (!db.objectStoreNames.contains(STORES.PENDING_TABLE_ORDERS)) {
                const store = db.createObjectStore(STORES.PENDING_TABLE_ORDERS, { keyPath: 'offline_id' });
                store.createIndex('restaurant_id', 'restaurant_id', { unique: false });
                store.createIndex('synced', 'synced', { unique: false });
            }
            // v4: staff PIN hashes for offline login
            if (!db.objectStoreNames.contains(STORES.STAFF_PINS)) {
                db.createObjectStore(STORES.STAFF_PINS, { keyPath: 'staff_id' });
            }
        };

        req.onsuccess = (e) => {
            dbInstance = e.target.result;
            resolve(dbInstance);
        };

        req.onerror = () => reject(req.error);
    });
}

// Generic helpers
function txStore(db, storeName, mode = 'readonly') {
    return db.transaction(storeName, mode).objectStore(storeName);
}

function promisify(req) {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

/** Write one record and wait until it is really on the device: a sale must survive the power going a second later. */
async function putForGood(storeName, record) {
    const db = await openDB();
    await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite', { durability: 'strict' });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
        tx.objectStore(storeName).put(record);
    });
    return record;
}

/** Change a record that is still there. */
async function patchKept(storeName, offline_id, change) {
    const db = await openDB();
    const store = txStore(db, storeName, 'readwrite');
    const record = await promisify(store.get(offline_id));
    if (record) await promisify(store.put({ ...record, ...change }));
}

/**
 * On its way right now, sent by the screen that took it (src/lib/tillFirst.js). The
 * sync leaves it alone until then: two requests at once would both find no such
 * order yet, and the sale would be counted - or the food made - twice.
 */
export const isSending = (record) => record?.sending_until > Date.now();

// ─── Menu Items ─────────────────────────────────────────────────────────────

export async function cacheMenuItems(restaurantId, items) {
    const db = await openDB();
    // Use a single transaction for the whole operation
    const tx = db.transaction(STORES.MENU_ITEMS, 'readwrite');
    const store = tx.objectStore(STORES.MENU_ITEMS);
    const index = store.index('restaurant_id');
    const keys = await promisify(index.getAllKeys(restaurantId));
    for (const k of keys) store.delete(k);
    for (const item of items) store.put({ ...item, restaurant_id: restaurantId });
    // Wait for transaction to complete
    await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
    });
}

export async function getCachedMenuItems(restaurantId) {
    const db = await openDB();
    const store = txStore(db, STORES.MENU_ITEMS);
    const index = store.index('restaurant_id');
    return promisify(index.getAll(restaurantId));
}

// ─── Restaurants ─────────────────────────────────────────────────────────────

export async function cacheRestaurant(restaurant) {
    const db = await openDB();
    const store = txStore(db, STORES.RESTAURANTS, 'readwrite');
    return promisify(store.put(restaurant));
}

export async function getCachedRestaurant(restaurantId) {
    const db = await openDB();
    const store = txStore(db, STORES.RESTAURANTS);
    return promisify(store.get(restaurantId));
}

// ─── Notes kept on this device ───────────────────────────────────────────────
// Small records that aren't restaurants (the till's start copy, open tables),
// in the same store under a "note:" id.

export async function saveDeviceNote(name, value) {
    const db = await openDB();
    return promisify(txStore(db, STORES.RESTAURANTS, 'readwrite').put({ id: `note:${name}`, value }));
}

export async function readDeviceNote(name) {
    const db = await openDB();
    return (await promisify(txStore(db, STORES.RESTAURANTS).get(`note:${name}`)))?.value ?? null;
}

export async function deleteDeviceNote(name) {
    const db = await openDB();
    return promisify(txStore(db, STORES.RESTAURANTS, 'readwrite').delete(`note:${name}`));
}

// The tables' open orders, so a till opened in an outage can still take payment
// for a table. Polled every few seconds: written only when something changed.
let lastOpenOrders = '';
export async function cacheOpenTableOrders(restaurantId, orders) {
    const text = JSON.stringify([restaurantId, orders]);
    if (text === lastOpenOrders) return;
    lastOpenOrders = text;
    await saveDeviceNote(`open_orders:${restaurantId}`, orders);
}
export const getCachedOpenTableOrders = async (restaurantId) => (await readDeviceNote(`open_orders:${restaurantId}`)) || [];

// ─── Tables ──────────────────────────────────────────────────────────────────

export async function cacheTables(restaurantId, tables) {
    const db = await openDB();
    const tx = db.transaction(STORES.TABLES, 'readwrite');
    const store = tx.objectStore(STORES.TABLES);
    const index = store.index('restaurant_id');
    const keys = await promisify(index.getAllKeys(restaurantId));
    for (const k of keys) store.delete(k);
    for (const table of tables) store.put({ ...table, restaurant_id: restaurantId });
    await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
    });
}

export async function getCachedTables(restaurantId) {
    const db = await openDB();
    const store = txStore(db, STORES.TABLES);
    const index = store.index('restaurant_id');
    return promisify(index.getAll(restaurantId));
}

// Saved sales come back sorted by their random key. They are sent in the order
// they were taken, so the kitchen and every list get them in that order.
const oldestFirst = (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at);

// ─── Pending Orders ──────────────────────────────────────────────────────────

/** A fresh idempotency key for one sale (see POSPayment saleIdRef). */
export function newOfflineId() {
    try {
        if (globalThis.crypto?.randomUUID) return `offline_${globalThis.crypto.randomUUID()}`;
    } catch { /* fall through */ }
    return `offline_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

export async function savePendingOrder(orderData) {
    // Keep the key the sale was first sent with: if that attempt did reach the
    // server, the sync then finds the order instead of creating it again.
    const offline_id = orderData?.offline_id || newOfflineId();
    const record = {
        ...orderData,
        offline_id,
        synced: false,
        syncStatus: 'pending', // ✨ NEW: 'pending' | 'synced' | 'failed'
        syncError: null, // ✨ NEW: error message if failed
        syncAttempts: 0, // ✨ NEW: retry count
        created_at: new Date().toISOString(),
    };
    return putForGood(STORES.PENDING_ORDERS, record);
}

export async function getPendingOrders(restaurantId) {
    const db = await openDB();
    const store = txStore(db, STORES.PENDING_ORDERS);
    const index = store.index('restaurant_id');
    const all = await promisify(index.getAll(restaurantId));
    return all.filter(o => !o.synced);
}

/**
 * The cloud has it, so the till's copy goes. Every sale passes through here now, not
 * only those of an outage: kept for ever, a busy till would read thousands of old
 * sales every few seconds to count the ones still waiting.
 */
export const markOrderSynced = (offline_id) => discardPendingOrder(offline_id);

/** Its own try got no answer: the sync may have it, now or from `until`. */
export const releasePendingOrder = (offline_id, until = null) => patchKept(STORES.PENDING_ORDERS, offline_id, { sending_until: until });

// ✨ NEW: Mark sync failure with error details
export async function markOrderSyncFailed(offline_id, errorMessage) {
    const db = await openDB();
    const store = txStore(db, STORES.PENDING_ORDERS, 'readwrite');
    const record = await promisify(store.get(offline_id));
    if (record) {
        await promisify(store.put({
            ...record,
            syncStatus: 'failed',
            syncError: errorMessage,
            syncAttempts: (record.syncAttempts || 0) + 1,
        }));
    }
}

export async function getAllPendingUnsynced() {
    const db = await openDB();
    const store = txStore(db, STORES.PENDING_ORDERS);
    const all = await promisify(store.getAll());
    return all.filter(o => !o.synced).sort(oldestFirst);
}

/**
 * After this many failed attempts an order stops being retried automatically
 * and is surfaced to a manager for a decision instead. Without a cap, an order
 * the server permanently rejects (e.g. failed revalidation) would be retried on
 * every sync cycle forever, re-toasting an error each time during service.
 */
export const MAX_SYNC_ATTEMPTS = 5;

/** Orders still worth retrying automatically. */
export async function getRetryablePendingOrders() {
    const all = await getAllPendingUnsynced();
    return all.filter(o => (o.syncAttempts || 0) < MAX_SYNC_ATTEMPTS && !isSending(o));
}

/** Phone orders kept here that are still to be paid for when they are handed over (pay_on). */
export const getPendingPhoneOrders = async () => (await getAllPendingUnsynced()).filter(o => o.pay_on);

/** Orders that have exhausted their retries and need a manager decision. */
export async function getStuckOrders(restaurantId) {
    const all = await getAllPendingUnsynced();
    const stuck = all.filter(o => (o.syncAttempts || 0) >= MAX_SYNC_ATTEMPTS);
    return restaurantId ? stuck.filter(o => o.restaurant_id === restaurantId) : stuck;
}

export async function getRetryableTableOrders() {
    const all = await getAllPendingTableOrders();
    return all.filter(o => (o.syncAttempts || 0) < MAX_SYNC_ATTEMPTS && !isSending(o));
}

/** The same for an order on a table. */
export const releasePendingTableOrder = (offline_id, until = null) => patchKept(STORES.PENDING_TABLE_ORDERS, offline_id, { sending_until: until });

export async function getStuckTableOrders(restaurantId) {
    const all = await getAllPendingTableOrders();
    const stuck = all.filter(o => (o.syncAttempts || 0) >= MAX_SYNC_ATTEMPTS);
    return restaurantId ? stuck.filter(o => o.restaurant_id === restaurantId) : stuck;
}

/** Reset the attempt counter so a stuck order is retried again (manager action). */
export async function resetOrderSyncAttempts(offline_id) {
    const db = await openDB();
    const store = txStore(db, STORES.PENDING_ORDERS, 'readwrite');
    const record = await promisify(store.get(offline_id));
    if (record) {
        await promisify(store.put({ ...record, syncAttempts: 0, syncStatus: 'pending', syncError: null }));
    }
}

export async function resetTableOrderSyncAttempts(offline_id) {
    const db = await openDB();
    const store = txStore(db, STORES.PENDING_TABLE_ORDERS, 'readwrite');
    const record = await promisify(store.get(offline_id));
    if (record) {
        await promisify(store.put({ ...record, syncAttempts: 0, syncStatus: 'pending', syncError: null }));
    }
}

/**
 * Permanently drop a stuck order from the queue (manager action, e.g. the order
 * was re-entered manually). Kept deliberately explicit — nothing discards
 * order data automatically.
 */
export async function discardPendingOrder(offline_id) {
    const db = await openDB();
    const store = txStore(db, STORES.PENDING_ORDERS, 'readwrite');
    await promisify(store.delete(offline_id));
}

export async function discardPendingTableOrder(offline_id) {
    const db = await openDB();
    const store = txStore(db, STORES.PENDING_TABLE_ORDERS, 'readwrite');
    await promisify(store.delete(offline_id));
}

export async function getPendingOrderCount(restaurantId) {
    const pending = await getPendingOrders(restaurantId);
    return pending.length;
}

// ─── Pending Status Updates ──────────────────────────────────────────────────

export async function savePendingStatusUpdate(orderId, status) {
    const db = await openDB();
    const store = txStore(db, STORES.PENDING_STATUS_UPDATES, 'readwrite');
    const offline_id = `status_${orderId}_${Date.now()}`;
    const record = { offline_id, order_id: orderId, status, synced: false, created_at: new Date().toISOString() };
    await promisify(store.put(record));
    return record;
}

export async function getAllPendingStatusUpdates() {
    const db = await openDB();
    const store = txStore(db, STORES.PENDING_STATUS_UPDATES);
    const all = await promisify(store.getAll());
    return all.filter(r => !r.synced);
}

/** Sent, so the till's copy goes (see markOrderSynced). */
export const markStatusUpdateSynced = (offline_id) => discardPendingSettlement(offline_id);

// ─── Pending table payments ──────────────────────────────────────────────────
// A table bill paid while the connection was down (src/lib/settleTable.js). Kept
// in the status-updates store, which they replace for tables, with the whole
// payment under `settlement`: a bare "delivered" lost how the bill was paid.

export async function savePendingSettlement(settlement, { total, tableNumber, sendingUntil = null } = {}) {
    const record = {
        offline_id: settlement.settlement_id,
        order_id: settlement.order_ids?.[0],
        restaurant_id: settlement.restaurant_id,
        settlement,
        total,
        table_number: tableNumber,
        sending_until: sendingUntil,
        synced: false,
        syncStatus: 'pending',
        syncError: null,
        syncAttempts: 0,
        created_at: new Date().toISOString(),
    };
    return putForGood(STORES.PENDING_STATUS_UPDATES, record);
}

export async function getPendingSettlements(restaurantId) {
    const all = (await getAllPendingStatusUpdates()).filter(r => r.settlement);
    return restaurantId ? all.filter(r => r.restaurant_id === restaurantId) : all;
}

/** Payments the server keeps refusing (the bill changed, already paid): a manager decides. */
export async function getStuckSettlements(restaurantId) {
    return (await getPendingSettlements(restaurantId)).filter(r => (r.syncAttempts || 0) >= MAX_SYNC_ATTEMPTS);
}

async function patchSettlement(offline_id, change) {
    const db = await openDB();
    const store = txStore(db, STORES.PENDING_STATUS_UPDATES, 'readwrite');
    const record = await promisify(store.get(offline_id));
    if (record) await promisify(store.put({ ...record, ...change(record) }));
}

export const markSettlementFailed = (offline_id, errorMessage) =>
    patchSettlement(offline_id, r => ({ syncStatus: 'failed', syncError: errorMessage, syncAttempts: (r.syncAttempts || 0) + 1 }));

export const releasePendingSettlement = (offline_id, until = null) => patchKept(STORES.PENDING_STATUS_UPDATES, offline_id, { sending_until: until });

/** The server's answer was no, and trying again will not change it: straight to a manager. */
export const refusePendingSettlement = (offline_id, errorMessage) =>
    patchKept(STORES.PENDING_STATUS_UPDATES, offline_id, { sending_until: null, syncStatus: 'failed', syncError: errorMessage, syncAttempts: MAX_SYNC_ATTEMPTS });

export const resetSettlementSyncAttempts = (offline_id) =>
    patchSettlement(offline_id, () => ({ syncStatus: 'pending', syncError: null, syncAttempts: 0 }));

export async function discardPendingSettlement(offline_id) {
    const db = await openDB();
    const store = txStore(db, STORES.PENDING_STATUS_UPDATES, 'readwrite');
    await promisify(store.delete(offline_id));
}

// ─── Cache metadata ──────────────────────────────────────────────────────────

const META_KEY = 'pos_cache_meta';

export function getCacheMeta() {
    try { return JSON.parse(localStorage.getItem(META_KEY) || '{}'); } catch { return {}; }
}

export function setCacheMeta(restaurantId, key, value) {
    const meta = getCacheMeta();
    if (!meta[restaurantId]) meta[restaurantId] = {};
    meta[restaurantId][key] = value;
    localStorage.setItem(META_KEY, JSON.stringify(meta));
}

export function getLastCachedAt(restaurantId, key) {
    return getCacheMeta()?.[restaurantId]?.[key] || null;
}

// ─── Pending Table Orders (offline dine-in) ──────────────────────────────────

export async function savePendingTableOrder(orderData, tableId, tableNumber) {
    // The id the order was first sent with, like a counter sale: if that attempt did
    // reach the server, the sync finds it instead of sending the food twice.
    const offline_id = orderData?.offline_id || newOfflineId();
    const record = {
        ...orderData,
        offline_id,
        table_id: tableId,
        table_number: tableNumber,
        synced: false,
        syncStatus: 'pending',
        syncError: null,
        syncAttempts: 0,
        created_at: new Date().toISOString(),
    };
    return putForGood(STORES.PENDING_TABLE_ORDERS, record);
}

export async function getAllPendingTableOrders() {
    const db = await openDB();
    const store = txStore(db, STORES.PENDING_TABLE_ORDERS);
    const all = await promisify(store.getAll());
    return all.filter(o => !o.synced).sort(oldestFirst);
}

let sending = false;
/** Set while a sync is running: an order on its way must not be changed here as well. */
export const setSending = (on) => { sending = on; };

/** Change an order before it has been sent: its items, its table, or that it was voided. */
export async function changePendingTableOrder(offline_id, change) {
    const gone = 'This order is being sent now. Try again in a moment.';
    if (sending) throw new Error(gone);
    const db = await openDB();
    const store = txStore(db, STORES.PENDING_TABLE_ORDERS, 'readwrite');
    const record = await promisify(store.get(offline_id));
    if (!record || record.synced || isSending(record)) throw new Error(gone);
    await promisify(store.put({ ...record, ...change }));
}

// ─── Tables changed with no connection ───────────────────────────────────────
// Seated, to clean, free: { [table id]: { the fields, at } }, newest wins. Read
// over the server's list until it has been sent.

const tableNote = (restaurantId) => `table_changes:${restaurantId}`;
let tableQueue = Promise.resolve();   // one at a time: each reads the note, then writes it
const editTableChanges = (restaurantId, edit) => {
    const run = tableQueue.then(async () => {
        const changes = { ...(await readDeviceNote(tableNote(restaurantId))) };
        edit(changes);
        if (Object.keys(changes).length) await saveDeviceNote(tableNote(restaurantId), changes);
        else await deleteDeviceNote(tableNote(restaurantId));
    });
    tableQueue = run.catch(() => {});
    return run;
};

export const getTableChanges = async (restaurantId) => (await readDeviceNote(tableNote(restaurantId))) || {};
export const keepTableChange = (restaurantId, tableId, patch) =>
    editTableChanges(restaurantId, (all) => { all[tableId] = { ...all[tableId], ...patch, at: `${Date.now()}-${Math.random()}` }; });
/** Sent, or overtaken. `at`: only if it has not changed again since it was read. */
export const dropTableChange = (restaurantId, tableId, at) =>
    editTableChanges(restaurantId, (all) => { if (!at || all[tableId]?.at === at) delete all[tableId]; });

/** The cloud has it, so the till's copy goes (see markOrderSynced). */
export const markTableOrderSynced = (offline_id) => discardPendingTableOrder(offline_id);

export async function markTableOrderSyncFailed(offline_id, errorMessage) {
    const db = await openDB();
    const store = txStore(db, STORES.PENDING_TABLE_ORDERS, 'readwrite');
    const record = await promisify(store.get(offline_id));
    if (record) {
        await promisify(store.put({
            ...record,
            syncStatus: 'failed',
            syncError: errorMessage,
            syncAttempts: (record.syncAttempts || 0) + 1,
        }));
    }
}

// ─── Staff PIN Cache (offline login) ─────────────────────────────────────────

export async function cacheStaffPin(staffId, restaurantId, pinHash, staffInfo) {
    const db = await openDB();
    const store = txStore(db, STORES.STAFF_PINS, 'readwrite');
    const record = {
        staff_id: staffId,
        restaurant_id: restaurantId,
        pin_hash: pinHash,
        staff_info: staffInfo,
        cached_at: new Date().toISOString(),
    };
    await promisify(store.put(record));
    return record;
}

/** A PIN the server no longer accepts. */
export async function forgetStaffPin(staffId) {
    const db = await openDB();
    await promisify(txStore(db, STORES.STAFF_PINS, 'readwrite').delete(staffId));
}

export async function getCachedStaffPin(staffId) {
    const db = await openDB();
    const store = txStore(db, STORES.STAFF_PINS);
    return promisify(store.get(staffId));
}