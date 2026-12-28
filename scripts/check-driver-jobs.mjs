#!/usr/bin/env node
/**
 * check-driver-jobs.mjs - a driver's jobs, through the REAL server functions against an
 * in-memory database whose reads and writes take time, so two phones can overlap.
 *
 * 28 Dec 2026: two drivers could both be told an order was theirs; table orders were
 * handed out as deliveries; finishing a delivery put a driver who had stopped work back
 * on; and a removed driver kept reading the shop's waiting orders.
 */
import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const handlers = {}; let loading;
globalThis.Deno = { env: { get: () => undefined }, serve: (h) => { handlers[loading] = h; } };
for (const fn of ['driverAction', 'assignOrderDriver', 'manageDrivers', 'updateOrderStatus', 'getOrderDriver', 'auditLog']) {
    loading = fn;
    const out = path.join(os.tmpdir(), `${fn}-${process.pid}.mjs`);
    await build({ entryPoints: [path.join(root, `base44/functions/${fn}/entry.ts`)], bundle: true, format: 'esm', platform: 'node', logLevel: 'error', outfile: out,
        plugins: [{ name: 'fake', setup(b) { b.onResolve({ filter: /^npm:/ }, () => ({ path: 'sdk', namespace: 'fake' })); b.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: 'export const createClientFromRequest = (req) => globalThis.__client(req);' })); } }] });
    await import(pathToFileURL(out).href);
    fs.rmSync(out, { force: true });
}
const results = [];
const ck = (name, ok, extra = '') => { results.push(!!ok); if (!ok || process.argv.includes('-v')) say(`  ${ok ? '✓' : '✗ WRONG'}  ${name}${ok ? '' : `  ${JSON.stringify(extra)}`}`); };
const say = console.log; console.log = console.warn = console.error = () => {};

let db, slow;
const wait = (ms) => (ms ? new Promise((r) => setTimeout(r, ms)) : null);
const fits = (v, q) => (q && typeof q === 'object' && !Array.isArray(q) ? Object.entries(q).every(([op, x]) => (op === '$in' ? x.includes(v) : op === '$ne' ? (v ?? null) !== x : op === '$elemMatch' ? (v || []).includes(x.$eq) : true)) : (v ?? null) === (q ?? null));
const hits = (n, q) => (db[n] ||= []).filter((r) => Object.entries(q).every(([k, v]) => fits(r[k], v)));
const table = (n) => ({
    filter: async (q = {}) => { await wait(slow.read); return structuredClone(hits(n, q)); },
    list: async () => { db.listed = (db.listed || 0) + 1; return structuredClone(db[n] || []); },
    create: async (d) => { const r = { id: `${n}${(db[n] ||= []).length + 1}`, ...structuredClone(d) }; db[n].push(r); return structuredClone(r); },
    update: async (id, d) => { await wait(slow.write); const r = db[n].find((x) => x.id === id); Object.assign(r, structuredClone(d)); return structuredClone(r); },
    updateMany: async (q, { $set }) => { await wait(slow.write); const r = hits(n, q); r.forEach((x) => Object.assign(x, structuredClone($set))); return { updated: r.length }; },
    delete: async (id) => { db[n] = db[n].filter((x) => x.id !== id); },
});
const entities = new Proxy({}, { get: (_, n) => table(n) });
const call = async (fn, body, email) => { const req = new Request('http://x', { method: 'POST', body: JSON.stringify(body) }); req.email = email; const r = await handlers[fn](req); return { http: r.status, ...(await r.json()) }; };
globalThis.__client = (req) => {
    const u = req.email ? db.User.find((x) => x.email === req.email) || { id: 'x', email: req.email, role: 'user' } : null;
    const functions = { invoke: async (fn, body) => { if (!handlers[fn]) return { data: {} }; const { http, ...data } = await call(fn, body, req.email); if (http >= 400) throw Object.assign(new Error('refused'), { data }); return { data }; } };
    return { auth: { me: async () => u }, entities, asServiceRole: { entities, functions }, functions };
};
const reset = (...orders) => {
    slow = { read: 0, write: 0 };
    db = {
        Restaurant: [{ id: 'r1', name: 'Shop', latitude: 51.5, longitude: 0.3 }], RestaurantManager: [{ user_email: 'boss@x.com', is_active: true, restaurant_ids: ['r1'] }],
        User: ['a', 'b', 'c'].map((x) => ({ id: `u${x}`, email: `${x}@x.com`, role: 'user' })),
        Driver: ['a', 'b'].map((x) => ({ id: `d${x}`, email: `${x}@x.com`, full_name: `Driver ${x}`, restaurant_ids: ['r1'], is_available: true, on_shift: true, vehicle_type: 'car', total_deliveries: 0 })),
        Order: orders.map((o, i) => ({ id: `o${i + 1}`, restaurant_id: 'r1', status: 'preparing', order_type: 'delivery', driver_id: null, total: 10, payment_method: 'cash', payment_status: 'pending_payment', status_history: [], ...o })),
        DriverMessage: [], DashboardActivity: [], DriverRating: [],
    };
};
const D = (x) => db.Driver.find((d) => d.id === `d${x}`), O = (n) => db.Order.find((o) => o.id === `o${n}`);
const act = (who, action, extra = {}) => call('driverAction', { action, ...extra }, `${who}@x.com`);

// ── Two drivers, one order ───────────────────────────────────────────────────
for (const action of ['takeOrder', 'acceptOrder']) {
    let both = 0, none = 0, wrong = 0;
    for (let gap = 0; gap <= 60; gap += 3) {
        reset({}); slow = { read: 5, write: 9 };
        const [ra, rb] = await Promise.all([act('a', action, { orderId: 'o1' }), wait(gap || 1).then(() => act('b', action, { orderId: 'o1' }))]);
        const winners = [ra.success && 'da', rb.success && 'db'].filter(Boolean);
        if (winners.length === 2) both++; if (!winners.length) none++; if (winners.length === 1 && O(1).driver_id !== winners[0]) wrong++;
        if (winners.length === 1 && !D(winners[0] === 'da' ? 'b' : 'a').is_available) wrong++;
    }
    ck(`REGRESSION GUARD: ${action} - at any timing exactly one driver gets the order`, !both && !none && !wrong, { both, none, wrong });
}
{
    let bad = 0;
    for (let gap = 0; gap <= 80; gap += 4) {
        reset({}); slow = { read: 4, write: 8 };
        const [m, d] = await Promise.all([call('assignOrderDriver', { orderId: 'o1', driverId: 'db', restaurantId: 'r1' }, 'boss@x.com'), wait(gap || 1).then(() => act('a', 'takeOrder', { orderId: 'o1' }))]);
        if (!!m.success === !!d.success || O(1).driver_id !== (m.success ? 'db' : 'da')) bad++;
    }
    ck('the shop giving it to one driver while another takes it: one of them', bad === 0, bad);
}
// ── What can be delivered ────────────────────────────────────────────────────
for (const order_type of ['dine_in', 'collection', 'takeaway']) {
    reset({ order_type }); const t = await act('a', 'takeOrder', { orderId: 'o1' }), m = await call('assignOrderDriver', { orderId: 'o1', driverId: 'da', restaurantId: 'r1' }, 'boss@x.com'), s = await act('a', 'status');
    ck(`a ${order_type} order is never a delivery`, t.http === 409 && m.http === 400 && s.availableIds.length === 0 && O(1).status === 'preparing', { t, m, s });
}
reset({ restaurant_id: 'r2' }); ck('nor another restaurant\'s order', (await act('a', 'takeOrder', { orderId: 'o1' })).http === 403);
reset({}); D('a').on_shift = D('a').is_available = false; ck('nor to a driver who is not at work', (await act('a', 'takeOrder', { orderId: 'o1' })).http === 400 && !O(1).driver_id);
reset({}); ck('nor for an account that is not a driver', (await act('c', 'takeOrder', { orderId: 'o1' })).http === 403);

// ── Taken, collected, delivered ──────────────────────────────────────────────
reset({ delivery_coordinates: { lat: 51.52, lng: 0.3 } }, {});
await act('a', 'takeOrder', { orderId: 'o1' });
ck('taken: still being prepared, the customer is told nothing', O(1).status === 'preparing' && O(1).status_history.length === 0 && O(1).driver_name === 'Driver' && !D('a').is_available);
ck('sent twice, taken once', (await act('a', 'takeOrder', { orderId: 'o1' })).success);
let r = await act('b', 'pickUp', { orderIds: ['o1'] }); ck('nobody else can collect it', r.http === 409 && O(1).status === 'preparing', r);
r = await act('b', 'completeDelivery', { orderId: 'o1' }); ck('or finish it', r.http === 403, r);
r = await act('b', 'couldNotDeliver', { orderId: 'o1', reason: 'x' }); ck('or send it back', r.http === 403, r);
await act('a', 'takeOrder', { orderId: 'o2' }); r = await act('a', 'pickUp', { orderIds: ['o1', 'o2'] });
ck('collected together', r.done.length === 2 && O(1).status === 'out_for_delivery' && O(1).picked_up_at, r);
ck('the customer reads minutes, never a raw date', [O(1), O(2)].every((o) => /^\d+-\d+ min$/.test(o.estimated_delivery)), O(1).estimated_delivery);
await act('a', 'pickUp', { orderIds: ['o1', 'o2'] }); ck('sent twice, one entry in the history', O(1).status_history.length === 1);
ck('no more orders while on the road', (db.Order.push({ ...structuredClone(O(1)), id: 'o3', driver_id: null, status: 'preparing' }), (await act('a', 'takeOrder', { orderId: 'o3' })).http === 400));
const at = new Date(Date.now() - 20 * 60000).toISOString();
r = await act('a', 'completeDelivery', { orderId: 'o1', at, how: 'left', note: 'Porch', proofUrl: 'https://f/x.jpg' });
ck('delivered at the time the driver pressed it, not when the signal came back', O(1).actual_delivery_time === at && O(1).delivered_how === 'left' && O(1).proof_of_delivery && r.remaining === 1, O(1));
ck('the cash is marked as taken, and by whom', O(1).payment_status === 'payment_confirmed' && O(1).payment_confirmed_by === 'Driver: Driver a');
ck('still busy with one in the bag', D('a').is_available === false && D('a').current_order_id === 'o2');
await act('a', 'completeDelivery', { orderId: 'o1', at }); ck('sent twice, counted once', D('a').total_deliveries === 1);
await act('a', 'completeDelivery', { orderId: 'o2', at: '2031-01-01T00:00:00Z' }); ck('a phone with a wrong clock is not believed', Math.abs(new Date(O(2).actual_delivery_time) - Date.now()) < 5000, O(2).actual_delivery_time);
ck('free again after the last one', D('a').is_available === true && D('a').current_order_id === null && D('a').total_deliveries === 2);

// ── At work or not ───────────────────────────────────────────────────────────
for (const [how, end] of [['the driver', () => act('a', 'completeDelivery', { orderId: 'o1' })], ['the shop', () => call('updateOrderStatus', { order_id: 'o1', new_status: 'delivered' }, 'boss@x.com')], ['the shop (release)', () => call('manageDrivers', { action: 'releaseDriver', restaurantId: 'r1', orderId: 'o1' }, 'boss@x.com')]]) {
    reset({}); await act('a', 'takeOrder', { orderId: 'o1' }); await act('a', 'pickUp', { orderIds: ['o1'] }); await act('a', 'setAvailability', { isAvailable: false });
    if (how === 'the shop (release)') O(1).status = 'cancelled';
    await end(); ck(`REGRESSION GUARD: stopped work stays stopped when ${how} finishes the order`, D('a').is_available === false && D('a').current_order_id === null, D('a'));
}
reset({}); await act('a', 'takeOrder', { orderId: 'o1' }); await act('a', 'setAvailability', { isAvailable: true }); ck('going online with an order does not look free', D('a').is_available === false);
reset({ status: 'cancelled', driver_id: 'da' }); Object.assign(D('a'), { is_available: false, current_order_id: 'o1' }); await act('a', 'me'); ck('an order voided at the till frees its driver when the app looks', D('a').is_available === true && D('a').current_order_id === null, D('a'));

// ── Back to the shop ─────────────────────────────────────────────────────────
reset({}); await act('a', 'takeOrder', { orderId: 'o1' }); await act('a', 'putBack', { orderId: 'o1' }); ck('given back before collecting: free for someone else', O(1).driver_id === null && D('a').is_available === true && (await act('b', 'takeOrder', { orderId: 'o1' })).success);
await act('b', 'pickUp', { orderIds: ['o1'] }); ck('not after collecting', (await act('b', 'putBack', { orderId: 'o1' })).http === 409 && O(1).driver_id === 'db');
r = await act('b', 'couldNotDeliver', { orderId: 'o1', reason: 'Nobody answers' });
ck('could not deliver: the shop is told, the driver is free, the customer hears nothing new', O(1).status === 'out_for_delivery' && O(1).driver_id === null && O(1).delivery_problem.reason === 'Nobody answers' && db.DriverMessage.length === 1 && D('b').is_available && O(1).status_history.length === 1, O(1));
ck('the shop\'s alert knows who and which order', db.DriverMessage[0].driver_name && !/ /.test(db.DriverMessage[0].driver_name) && db.DriverMessage[0].order_label && db.DriverMessage[0].kind === 'not_delivered', db.DriverMessage[0]);
await act('b', 'couldNotDeliver', { orderId: 'o1', reason: 'Nobody answers' }); ck('sent twice, told once', db.DriverMessage.length === 1);
r = await call('assignOrderDriver', { orderId: 'o1', driverId: 'da', restaurantId: 'r1' }, 'boss@x.com'); ck('the shop can send it out again', r.success && O(1).delivery_problem === null && O(1).driver_id === 'da', r);
ck('an assignment is on record', db.DashboardActivity.length === 1 && db.DashboardActivity[0].resource_id === 'o1', db.DashboardActivity);
ck('the customer reads a first name only', !JSON.stringify(O(1).status_history).includes('Driver a'), O(1).status_history);

// ── The driver asks the shop ─────────────────────────────────────────────────
reset({}, {}); await act('a', 'takeOrder', { orderId: 'o1' }); await act('a', 'messageRestaurant', { orderId: 'o1', message: 'No answer at the door' });
ck('a question carries the driver\'s first name and the order\'s number', db.DriverMessage[0].driver_name === 'Driver' && db.DriverMessage[0].order_label === '#O1' && db.DriverMessage[0].kind === 'message' && db.DriverMessage[0].is_read === false, db.DriverMessage[0]);
db.DriverMessage.push({ id: 'other', order_id: 'o2', restaurant_id: 'r1', driver_id: 'da', sender_type: 'driver', is_read: false }, { id: 'reply', order_id: 'o1', restaurant_id: 'r1', driver_id: 'da', sender_type: 'restaurant', is_read: false });
ck('another shop cannot mark it as read', (await call('manageDrivers', { action: 'readMessages', restaurantId: 'r1', orderId: 'o1' }, 'c@x.com')).http === 403 && db.DriverMessage[0].is_read === false);
r = await call('manageDrivers', { action: 'readMessages', restaurantId: 'r1', orderId: 'o1' }, 'boss@x.com');
ck('"Seen" marks that order\'s questions only, never the shop\'s own answers', r.read === 1 && db.DriverMessage.map((m) => m.is_read).join() === 'true,false,false', db.DriverMessage);
await act('a', 'messageRestaurant', { orderId: 'o1', message: 'Still nobody' }); r = await call('manageDrivers', { action: 'sendMessage', restaurantId: 'r1', driverId: 'da', orderId: 'o1', message: 'Leave it at the door' }, 'boss@x.com');
ck('an answer also stops the ringing, and reaches the driver unread', r.success && db.DriverMessage.filter((m) => m.order_id === 'o1' && m.sender_type === 'driver').every((m) => m.is_read) && db.DriverMessage.at(-1).is_read === false, db.DriverMessage);

// ── Who may see what ─────────────────────────────────────────────────────────
reset({}); await act('a', 'me'); ck('opening the app gives the account its orders', db.User[0].driver_record_id === 'da' && db.User[0].driver_restaurant_ids.join() === 'r1');
db.listed = 0; await act('a', 'status'); ck('finding the driver does not read every driver', db.listed === 0);
r = await call('manageDrivers', { action: 'removeDriver', restaurantId: 'r1', driverId: 'da' }, 'boss@x.com');
ck('REGRESSION GUARD: a removed driver loses the shop\'s orders at once', r.success && db.User[0].driver_restaurant_ids.length === 0 && D('a')?.restaurant_ids.length === 0, { r, u: db.User[0] });
r = await call('manageDrivers', { action: 'addDriver', restaurantId: 'r1', data: { email: 'A@x.com', full_name: 'Driver a', phone: '1' } }, 'boss@x.com'); ck('added back: same record, access again', r.created === false && D('a').restaurant_ids.join() === 'r1' && db.User[0].driver_restaurant_ids.join() === 'r1', r);
reset({ status: 'out_for_delivery', driver_id: 'da' }); Object.assign(D('a'), { current_location: { lat: 51.4, lng: 0.2 }, location_at: new Date(Date.now() - 3 * 3600e3).toISOString() });
r = await call('getOrderDriver', { orderId: 'o1' }); ck('REGRESSION GUARD: an old position is not shown to the customer as live', r.driver.current_location === null, r);
await act('a', 'updateLocation', { lat: 51.41, lng: 0.21 }); r = await call('getOrderDriver', { orderId: 'o1' }); ck('a new one is', r.driver.current_location.lat === 51.41, r);
reset({}); await act('a', 'takeOrder', { orderId: 'o1' }); r = await call('manageDrivers', { action: 'updateDriver', restaurantId: 'r1', driverId: 'da', data: { phone: '0123', is_available: true } }, 'boss@x.com'); ck('changing a phone number does not free a driver who has an order', D('a').is_available === false && D('a').phone === '0123', D('a'));

const bad = results.filter((x) => !x).length;
say(`${bad ? '\n' : ''}  driver jobs: ${results.length - bad}/${results.length} correct`);
process.exit(bad ? 1 : 0);
