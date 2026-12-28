/**
 * driverAction — everything a driver does from the driver app, checked on the server
 *
 * The driver app used to write straight to the Driver and Order tables from the
 * phone. Nothing checked that the driver was who they said, that the order was
 * theirs, or that it was still free - two drivers could accept the same order,
 * and any signed-in account could mark any order delivered.
 *
 * Every action here:
 *   1. identifies the driver from the signed-in account (never from the request body)
 *   2. checks the order belongs to that driver / one of their restaurants
 *   3. checks the order is in the right state
 *   4. writes with the service role
 *
 * A JOB, step by step
 *   takeOrder        the driver has it; the kitchen is still cooking, the customer is told nothing
 *   pickUp           the food is in the bag: "out for delivery", and the customer is told
 *   completeDelivery handed over, or left at the door
 *   couldNotDeliver  the food comes back; the restaurant decides what happens next
 *   Every step can be sent twice (the phone sends again after a lost reply).
 *
 * AT WORK / FREE
 *   on_shift is what the driver chose. is_available ("can be given an order") follows from it:
 *   at work with nothing in the bag. Finishing a delivery used to switch a driver who had
 *   stopped work back on.
 *
 * ACTIONS (POST { action, ... })
 *   me                                  -> { driver } (null if this account is not a driver)
 *   setAvailability  { isAvailable }    -> { driver }
 *   updateLocation   { lat, lng }       -> { success }   also copied onto the driver's live orders
 *   takeOrder        { orderId }        -> { order, driver }
 *   putBack          { orderId }        -> { driver }   not collected yet: someone else can take it
 *   pickUp           { orderIds }       -> { done, refused, driver }
 *   completeDelivery { orderId, proofUrl?, how?, note?, at? } -> { order, driver, remaining }
 *   couldNotDeliver  { orderId, reason, note?, at? }          -> { driver, remaining }
 *   acceptOrder      { orderId }        -> { order, driver }   take + pick up in one (older app)
 *   messageRestaurant { orderId, message }  -> { message }   driver -> restaurant chat
 *   messageCustomer   { orderId, message }  -> { message }   driver -> customer chat
 *   restaurantMessages { orderId, read? }   -> { messages }  the driver <-> restaurant chat for one of their orders
 *   myRatings                               -> { ratings }   ratings left for this driver
 *   status                                  -> { online, active, availableIds }
 *                                              one cheap call for the Android app's background service
 */

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

// With a driver: taken but still at the shop, then on the road.
const JOB_STATUSES = ['preparing', 'out_for_delivery'];
// Most orders one driver can hold at once.
const MAX_JOBS = 6;
const HOW = ['handed', 'left'];

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
    Response.json({ success: false, error, ...extra }, { status });

/** The Driver row for the signed-in account. Email match is case-insensitive. */
async function findDriver(base44: any, user: any) {
    const Driver = base44.asServiceRole.entities.Driver;
    const wanted = String(user?.email || '').trim().toLowerCase();
    if (!wanted) return null;
    const mine = (rows: any[]) => (rows || []).find((d: any) => String(d.email || '').trim().toLowerCase() === wanted) || null;

    // The account remembers its driver record (set by the server only), so this is one
    // read. A record typed as "Sam@..." used to mean reading every driver, on every call.
    if (user.driver_record_id) {
        const hit = mine(await Driver.filter({ id: user.driver_record_id }).catch(() => []));
        if (hit) return hit;
    }
    const exact = mine(await Driver.filter({ email: user.email }).catch(() => []));
    return exact || mine(await Driver.list());
}

/** The order read rule trusts these two fields on the account. Only the server sets them. */
async function syncDriverAccess(base44: any, user: any, driver: any) {
    const want = { driver_record_id: driver?.id || null, driver_restaurant_ids: [...new Set((driver?.restaurant_ids || []) as string[])].sort() };
    const same = (user.driver_record_id || null) === want.driver_record_id
        && JSON.stringify([...(user.driver_restaurant_ids || [])].sort()) === JSON.stringify(want.driver_restaurant_ids);
    if (!same && user.id) await base44.asServiceRole.entities.User.update(user.id, want);
}

async function loadOrder(base44: any, orderId: string) {
    const found = await base44.asServiceRole.entities.Order.filter({ id: orderId });
    return found?.[0] || null;
}

async function liveOrdersOf(base44: any, driverId: string) {
    const rows = await base44.asServiceRole.entities.Order.filter({
        driver_id: driverId,
        status: 'out_for_delivery',
    });
    return rows || [];
}

/** Everything this driver has: taken and still at the shop, or in the bag. */
async function jobsOf(base44: any, driverId: string) {
    const rows = await base44.asServiceRole.entities.Order.filter({ driver_id: driverId, status: { $in: JOB_STATUSES } });
    return rows || [];
}

/** What the driver's record should say now, worked out from the orders themselves. */
async function settleDriver(base44: any, driver: any, extra: Record<string, unknown> = {}) {
    const Driver = base44.asServiceRole.entities.Driver;
    const jobs = await jobsOf(base44, driver.id);
    const fresh = (await Driver.filter({ id: driver.id }))?.[0] || driver;
    const first = jobs.find((o: any) => o.status === 'out_for_delivery') || jobs[0];
    const updated = await Driver.update(driver.id, {
        current_order_id: first?.id || null,
        is_available: jobs.length === 0 && fresh.on_shift !== false,
        ...(extra.delivered ? { total_deliveries: (fresh.total_deliveries || 0) + 1 } : {}),
    });
    return { driver: updated, jobs };
}

/** A driver's first name: what a customer reading the order may see. */
const firstName = (driver: any) => String(driver?.full_name || '').trim().split(/\s+/)[0] || 'Driver';
/** Who wrote and about which order, kept with the message: the shop's alert shows it without looking anything up. */
const signed = (driver: any, order: any) => ({ driver_name: firstName(driver), order_label: order.order_number || `#${String(order.id).slice(-6).toUpperCase()}` });

/** When it really happened: a phone with no signal sends it later. Never the future, never older than half a day. */
function happenedAt(at: unknown) {
    const t = typeof at === 'string' ? new Date(at).getTime() : NaN;
    const now = Date.now();
    return new Date(Number.isFinite(t) && t <= now && now - t < 12 * 3600e3 ? t : now).toISOString();
}

// How long until the drop, e.g. "20-30 min": what the tracking page and the customer's text
// show. (It used to be saved as a raw date, and they showed "2026-12-28T17:31:42.320Z".)
// Straight-line distance, city speeds. The same sums as assignOrderDriver.
const SPEED_KMH: Record<string, number> = { bike: 15, scooter: 25, car: 25 };
function kmBetween(a: any, b: any) {
    const rad = (d: number) => (d * Math.PI) / 180;
    const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
}
function etaText(restaurant: any, order: any, vehicle: string, dropsBefore: number) {
    const c = order?.delivery_coordinates;
    const known = [restaurant?.latitude, restaurant?.longitude, c?.lat, c?.lng].every(Number.isFinite);
    const km = Math.max(2, known ? kmBetween({ lat: restaurant.latitude, lng: restaurant.longitude }, c) : 4) * 1.3;
    const low = Math.max(10, Math.round((km / (SPEED_KMH[vehicle] || 15) * 60 + 4 + 6 * dropsBefore) / 5) * 5);
    return `${low}-${low + 10} min`;
}

// Cash taken on completion - server copy of cashSettledOnCompletion in
// src/lib/kds-board.js. A cash order (collection / cash on delivery) is paid
// when it is handed over; completing it must record that, or every finished
// cash order reads as unpaid. Table orders are settled on the Tables screen.
function cashSettledOnCompletion(order: any, newStatus: string) {
  if (!['collected', 'delivered', 'completed'].includes(newStatus)) return {};
  if (order?.payment_method !== 'cash' || order?.order_type === 'dine_in') return {};
  if (order.payment_status && order.payment_status !== 'pending_payment') return {};
  // When, too: it decides which cash drawer the money is counted in (posCashSession).
  return { payment_status: 'payment_confirmed', payment_confirmed_at: new Date().toISOString() };
}

Deno.serve(async (req) => {
    if (req.method !== 'POST') {
        return Response.json({ error: 'POST only' }, { status: 405 });
    }

    try {
        const base44 = createClientFromRequest(req);

        let user = null;
        try { user = await base44.auth.me(); } catch { user = null; }
        if (!user?.email) return fail(401, 'Unauthorized');

        let body: any = {};
        try { body = await req.json(); } catch { body = {}; }
        const action = String(body?.action || '');

        let driver = await findDriver(base44, user);

        // Self-heal: current_order_id can be left behind by an order that was cancelled
        // or voided elsewhere, which would leave the driver looking busy for ever (and
        // never offered work again). Put right from the orders themselves.
        if (driver && action === 'me' && (driver.current_order_id || (driver.on_shift === true && driver.is_available !== true))) {
            try {
                const live = await jobsOf(base44, driver.id);
                if (live.length === 0) {
                    driver = await base44.asServiceRole.entities.Driver.update(driver.id, {
                        current_order_id: null,
                        ...(driver.on_shift === true ? { is_available: true } : {}),
                    });
                }
            } catch (e) {
                console.warn('[DRIVER] stale current_order_id check failed:', e);
            }
        }

        // ── me ────────────────────────────────────────────────────────────────
        if (action === 'me') {
            // Before the app reads any order: a driver added a minute ago saw an empty list.
            await syncDriverAccess(base44, user, driver).catch((e: unknown) => console.warn('[DRIVER] access not updated:', e));
            return Response.json({ success: true, driver: driver || null });
        }

        if (!driver) {
            return fail(403, 'Your account is not registered as a driver');
        }

        const Driver = base44.asServiceRole.entities.Driver;
        const Order = base44.asServiceRole.entities.Order;

        // ── status ────────────────────────────────────────────────────────────
        // Polled by the Android app: is the driver online, how many orders are they
        // carrying, and which orders are waiting for a driver at their restaurants.
        if (action === 'status') {
            const online = driver.is_available === true;
            const live = await jobsOf(base44, driver.id);

            let availableIds: string[] = [];
            if (online && live.length === 0 && driver.restaurant_ids?.length) {
                const lists = await Promise.all(driver.restaurant_ids.map((rid: string) =>
                    Order.filter({ restaurant_id: rid, status: 'preparing', order_type: 'delivery' }).catch(() => [])));
                availableIds = lists.flat().filter((o: any) => !o.driver_id).map((o: any) => o.id);
            }

            return Response.json({
                success: true,
                online,
                active: live.length,
                availableIds,
                driverName: driver.full_name || '',
            });
        }

        // ── setAvailability ───────────────────────────────────────────────────
        if (action === 'setAvailability') {
            if (typeof body.isAvailable !== 'boolean') {
                return fail(400, 'isAvailable must be true or false');
            }
            // Stopping work with food in the bag is fine: what is taken is still delivered.
            await Driver.update(driver.id, { on_shift: body.isAvailable });
            const { driver: updated } = await settleDriver(base44, driver);
            return Response.json({ success: true, driver: updated });
        }

        // ── updateLocation ────────────────────────────────────────────────────
        if (action === 'updateLocation') {
            const lat = Number(body.lat);
            const lng = Number(body.lng);
            if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
                return fail(400, 'A valid lat and lng are required');
            }
            const loc = { lat, lng };
            await Driver.update(driver.id, { current_location: loc, location_at: new Date().toISOString() });

            // Copy onto the orders this driver is carrying, so the restaurant and
            // the customer see the same position.
            const live = await liveOrdersOf(base44, driver.id);
            for (const o of live) {
                await Order.update(o.id, { driver_location: loc })
                    .catch((e: unknown) => console.warn(`[DRIVER] location copy failed for order ${o.id}:`, e));
            }
            return Response.json({ success: true });
        }

        // ── takeOrder / putBack / pickUp ──────────────────────────────────────
        /** Give one waiting order to this driver, or say why not. */
        const take = async (orderId: string) => {
            if (!orderId) return { error: fail(400, 'orderId is required') };
            const order = await loadOrder(base44, orderId);
            if (!order) return { error: fail(404, 'Order not found') };
            if (!driver.restaurant_ids?.includes(order.restaurant_id)) {
                console.error(`[DRIVER] ${user.email} tried to take order ${orderId} of restaurant ${order.restaurant_id}`);
                return { error: fail(403, 'This order is not from one of your restaurants') };
            }
            if (order.driver_id === driver.id && JOB_STATUSES.includes(order.status)) return { order };   // sent twice
            if (order.driver_id) return { error: fail(409, 'Another driver has already taken this order', { code: 'ORDER_TAKEN' }) };
            // A table's order and a collection are "preparing" too, and used to be offered as deliveries.
            if (order.status !== 'preparing' || (order.order_type || 'delivery') !== 'delivery') {
                return { error: fail(409, 'This order is no longer available', { code: 'ORDER_NOT_AVAILABLE' }) };
            }
            if (driver.is_available !== true && driver.on_shift !== true) return { error: fail(400, 'Start work before taking orders') };
            const jobs = await jobsOf(base44, driver.id);
            if (jobs.some((o: any) => o.status === 'out_for_delivery')) return { error: fail(400, 'Finish your deliveries before taking another order') };
            if (jobs.length >= MAX_JOBS) return { error: fail(400, `You already have ${jobs.length} orders. Deliver those first.`) };

            // Only if it is STILL free: the database checks and writes in one step. Reading,
            // writing and reading back let two drivers both be told the order was theirs.
            await Order.updateMany({ id: orderId, driver_id: null, status: 'preparing' }, {
                $set: { driver_id: driver.id, driver_name: firstName(driver), driver_accepted_at: new Date().toISOString() },
            });
            const now = await loadOrder(base44, orderId);
            if (now?.driver_id !== driver.id) {
                console.warn(`[DRIVER] ${user.email} was too late for order ${orderId}`);
                return { error: fail(409, 'Another driver has already taken this order', { code: 'ORDER_TAKEN' }) };
            }
            return { order: now };
        };

        /** The food is in the bag. `before`: drops this driver makes first. */
        const collect = async (order: any, restaurant: any, before: number, at: unknown) => Order.update(order.id, {
            status: 'out_for_delivery',
            driver_name: firstName(driver),
            picked_up_at: happenedAt(at),
            estimated_delivery: etaText(restaurant, order, driver.vehicle_type, before),
            status_history: [
                ...(order.status_history || []),
                { status: 'out_for_delivery', timestamp: happenedAt(at), note: `${firstName(driver)} has collected your order` },
            ],
        });

        if (action === 'takeOrder' || action === 'acceptOrder') {
            const result = await take(String(body.orderId || ''));
            if (result.error) return result.error;
            let order = result.order;
            if (action === 'acceptOrder' && order.status === 'preparing') {
                const restaurant = (await base44.asServiceRole.entities.Restaurant.filter({ id: order.restaurant_id }))?.[0];
                order = await collect(order, restaurant, 0, null);
            }
            const settled = await settleDriver(base44, driver);
            console.log(`[DRIVER] ✓ ${user.email} took order ${order.id}`);
            return Response.json({ success: true, order, driver: settled.driver });
        }

        if (action === 'putBack') {
            const order = await loadOrder(base44, String(body.orderId || ''));
            if (!order) return fail(404, 'Order not found');
            if (order.driver_id === driver.id) {
                if (order.status === 'out_for_delivery') return fail(409, 'You have already collected this order. Tell the shop if you can\u2019t deliver it.');
                if (order.status === 'preparing') await Order.update(order.id, { driver_id: null, driver_name: null, driver_accepted_at: null });
            }
            const settled = await settleDriver(base44, driver);
            return Response.json({ success: true, driver: settled.driver });
        }

        if (action === 'pickUp') {
            const ids = [...new Set((Array.isArray(body.orderIds) ? body.orderIds : [body.orderId]).filter((x: unknown) => typeof x === 'string' && x))] as string[];
            if (ids.length === 0) return fail(400, 'orderIds is required');
            const done: string[] = [];
            const refused: { orderId: string; error: string }[] = [];
            let restaurant: any = null;
            for (const id of ids.slice(0, MAX_JOBS)) {
                const order = await loadOrder(base44, id);
                if (!order || order.driver_id !== driver.id) { refused.push({ orderId: id, error: 'This order is not yours any more' }); continue; }
                if (order.status === 'preparing') {
                    if (restaurant?.id !== order.restaurant_id) restaurant = (await base44.asServiceRole.entities.Restaurant.filter({ id: order.restaurant_id }))?.[0];
                    await collect(order, restaurant, done.length, body.at);
                } else if (order.status !== 'out_for_delivery') {
                    refused.push({ orderId: id, error: order.status === 'cancelled' ? 'This order was cancelled' : `This order is already ${String(order.status).replace(/_/g, ' ')}` });
                    continue;
                }
                done.push(id);
            }
            const settled = await settleDriver(base44, driver);
            if (done.length === 0) return fail(409, refused[0]?.error || 'Nothing to collect', { code: 'NOT_YOURS', refused });
            console.log(`[DRIVER] ✓ ${user.email} collected ${done.join(',')}`);
            return Response.json({ success: true, done, refused, driver: settled.driver });
        }

        // ── completeDelivery ──────────────────────────────────────────────────
        if (action === 'completeDelivery') {
            const orderId = String(body.orderId || '');
            if (!orderId) return fail(400, 'orderId is required');

            const order = await loadOrder(base44, orderId);
            if (!order) return fail(404, 'Order not found');

            if (order.driver_id !== driver.id) {
                console.error(`[DRIVER] ${user.email} tried to complete order ${orderId} assigned to ${order.driver_id}`);
                return fail(403, 'This order is not assigned to you');
            }
            if (order.status === 'delivered') {
                // The shop marked it first: keep the driver's photo of where it was left.
                if (!order.proof_of_delivery && typeof body.proofUrl === 'string' && /^https:\/\//.test(body.proofUrl)) {
                    await Order.update(orderId, { proof_of_delivery: body.proofUrl.slice(0, 2000), delivered_how: 'left' }).catch(() => {});
                }
                // Already done (double tap, or a retry after a dropped connection).
                return Response.json({ success: true, order, driver, remaining: (await jobsOf(base44, driver.id)).length, alreadyDelivered: true });
            }
            if (!JOB_STATUSES.includes(order.status)) {
                return fail(409, order.status === 'cancelled' ? 'This order was cancelled by the shop' : `This order cannot be marked delivered (it is ${order.status})`);
            }

            const proofUrl = typeof body.proofUrl === 'string' && /^https:\/\//.test(body.proofUrl)
                ? body.proofUrl.slice(0, 2000)
                : null;

            const nowIso = happenedAt(body.at);
            const how = HOW.includes(body.how) ? body.how : null;
            const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
            const cash = cashSettledOnCompletion(order, 'delivered');
            const updatedOrder = await Order.update(orderId, {
                status: 'delivered',
                actual_delivery_time: nowIso,
                // Cash on delivery: the driver has taken the money.
                ...cash,
                ...(Object.keys(cash).length ? { payment_confirmed_by: `Driver: ${driver.full_name}` } : {}),
                ...(proofUrl ? { proof_of_delivery: proofUrl } : {}),
                ...(how ? { delivered_how: how } : {}),
                ...(note ? { delivery_note: note } : {}),
                ...(order.delivery_problem ? { delivery_problem: null } : {}),
                status_history: [
                    ...(order.status_history || []),
                    { status: 'delivered', timestamp: nowIso, note: 'Order delivered successfully' },
                ],
            });

            // The driver is only free once nothing else is in the bag.
            const settled = await settleDriver(base44, driver, { delivered: true }).catch((e: unknown) => {
                console.error(`[DRIVER] driver update failed after delivering ${orderId}:`, e);
                return { driver, jobs: [] as any[] };
            });
            const remaining = settled.jobs.filter((o: any) => o.id !== orderId);

            // The customer notification is sent by the "Send Order Status
            // Notifications" workflow when the order status changes.

            console.log(`[DRIVER] ✓ ${user.email} delivered order ${orderId} (${remaining.length} left)`);
            return Response.json({ success: true, order: updatedOrder, driver: settled.driver, remaining: remaining.length });
        }

        // ── couldNotDeliver ───────────────────────────────────────────────────
        // The food goes back to the shop. The order keeps its status: refunding, sending it
        // again or closing it is the restaurant's decision, and it is asked on Live Orders.
        if (action === 'couldNotDeliver') {
            const orderId = String(body.orderId || '');
            const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 120) : '';
            const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
            if (!orderId || !reason) return fail(400, 'Say what went wrong');
            const order = await loadOrder(base44, orderId);
            if (!order) return fail(404, 'Order not found');
            const reported = order.delivery_problem?.driver_id === driver.id && !order.driver_id;      // sent twice
            if (!reported) {
                if (order.driver_id !== driver.id) return fail(403, 'This order is not assigned to you');
                if (!JOB_STATUSES.includes(order.status)) return fail(409, `This order is already ${String(order.status).replace(/_/g, ' ')}`);
                await Order.update(orderId, {
                    driver_id: null,
                    driver_location: null,
                    delivery_problem: { reason, note, at: happenedAt(body.at), driver_id: driver.id, driver_name: driver.full_name || '' },
                });
                await base44.asServiceRole.entities.DriverMessage.create({
                    order_id: orderId, driver_id: driver.id, restaurant_id: order.restaurant_id,
                    sender_type: 'driver', message: `Could not deliver: ${reason}${note ? `. ${note}` : ''}. The food is coming back.`, is_read: false,
                    kind: 'not_delivered', ...signed(driver, order),
                }).catch((e: unknown) => console.warn('[DRIVER] problem message failed:', e));
                console.log(`[DRIVER] ${user.email} could not deliver ${orderId}: ${reason}`);
            }
            const settled = await settleDriver(base44, driver);
            return Response.json({ success: true, driver: settled.driver, remaining: settled.jobs.length });
        }

        // ── messageRestaurant / messageCustomer ───────────────────────────────
        if (action === 'messageRestaurant' || action === 'messageCustomer') {
            const orderId = String(body.orderId || '');
            const text = typeof body.message === 'string' ? body.message.trim().slice(0, 1000) : '';
            if (!orderId) return fail(400, 'orderId is required');
            if (!text) return fail(400, 'Type a message first');

            const order = await loadOrder(base44, orderId);
            if (!order) return fail(404, 'Order not found');
            if (order.driver_id !== driver.id) {
                console.error(`[DRIVER] ${user.email} tried to message on order ${orderId} assigned to ${order.driver_id}`);
                return fail(403, 'This order is not assigned to you');
            }
            if (![...JOB_STATUSES, 'delivered'].includes(order.status)) {
                return fail(409, 'Messages are closed for this order');
            }

            if (action === 'messageRestaurant') {
                const created = await base44.asServiceRole.entities.DriverMessage.create({
                    order_id: orderId,
                    driver_id: driver.id,
                    restaurant_id: order.restaurant_id,
                    sender_type: 'driver',
                    message: text,
                    is_read: false,
                    kind: 'message',
                    ...signed(driver, order),
                });
                return Response.json({ success: true, message: created });
            }

            // The customer chat only knows two sides (customer / restaurant), so the
            // driver's message appears on the restaurant side. sent_by_driver_id
            // records that it was really the driver, and which one.
            const created = await base44.asServiceRole.entities.Message.create({
                order_id: orderId,
                restaurant_id: order.restaurant_id,
                sender_type: 'restaurant',
                sent_by_driver_id: driver.id,
                message: text,
                is_read: false,
            });
            return Response.json({ success: true, message: created });
        }

        // ── restaurantMessages ────────────────────────────────────────────────
        if (action === 'restaurantMessages') {
            const orderId = String(body.orderId || '');
            if (!orderId) return fail(400, 'orderId is required');
            const rows = await base44.asServiceRole.entities.DriverMessage.filter({
                order_id: orderId,
                driver_id: driver.id,
            }, 'created_date');
            if (body.read === true) {
                const unread = (rows || []).filter((m: any) => m.sender_type === 'restaurant' && !m.is_read);
                await Promise.all(unread.map((m: any) => base44.asServiceRole.entities.DriverMessage.update(m.id, { is_read: true }).catch(() => {})));
            }
            return Response.json({ success: true, messages: rows || [] });
        }

        // ── myRatings ─────────────────────────────────────────────────────────
        if (action === 'myRatings') {
            const rows = await base44.asServiceRole.entities.DriverRating.filter({ driver_id: driver.id });
            return Response.json({ success: true, ratings: rows || [] });
        }

        return fail(400, `Unknown action: ${action || '(none)'}`);

    } catch (error) {
        console.error('[driverAction] Unhandled error:', error);
        return fail(500, 'Something went wrong. Please try again.');
    }
});
