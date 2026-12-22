/**
 * notifyDispatch — the ONE place order notifications are decided (Phase 1, 6 Dec 2026)
 * ==================================================================================
 * Runs from two Order workflows - nothing else, and never from the browser:
 *   create  ("Notify on Order Create")          -> new-order alert to the restaurant,
 *                                                  "order received" to the customer
 *   update  ("Send Order Status Notifications") -> customer status update + in-app history
 *
 * It only DECIDES. Sending, provider fallback, duplicate guards and logging stay in:
 *   sendWhatsAppOrder     restaurant WhatsApp alert   (Meta alerts number -> Twilio WA)
 *   sendWhatsAppCustomer  customer WhatsApp           (Meta templates -> Twilio WA)
 *   sendSMS               any SMS                     (httpSMS -> Twilio)
 *   sendNotificationFromTemplate  status wording + the restaurant's per-status toggles
 * All are called with the server key (AI_CORE_API_KEY).
 *
 * Rules
 *   - POS / offline-sync ('pos') and Uber Eats / marketplace ('third_party') orders: nothing.
 *     The restaurant already has them; marketplace customers belong to the marketplace.
 *   - Kiosk ('kiosk') and table QR ('qr') orders: no restaurant alert (WhatsApp or SMS). The customer
 *     is in the shop and staff see the order on the till / dashboard (owner decision, 22 Dec 2026).
 *   - Restaurant alert: only for an order waiting to be accepted (status 'pending'), when it is
 *     created pending or later moves into pending. WhatsApp if whatsapp_alerts_enabled, else SMS
 *     if sms_alerts_enabled.
 *   - Customer "order received": same moment, same channel rule as the 'confirmed' update
 *     (WhatsApp wins over SMS). Replaces the browser's "ORDER CONFIRMED" text, which was sent
 *     before the restaurant had accepted.
 *   - Customer status update: any other status change, via sendNotificationFromTemplate.
 *   - Data comes from the Order record, never from the workflow payload.
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

const LOG = '[notifyDispatch]';
const KEY = () => Deno.env.get('AI_CORE_API_KEY');
const SILENT_SOURCES = ['pos', 'third_party'];
// In-shop orders: no alert to the restaurant's phone. Keep in step with sendWhatsAppOrder.
const NO_RESTAURANT_ALERT_SOURCES = ['kiosk', 'qr'];

const IN_APP = {
    confirmed: { title: 'Order Confirmed', message: 'Your order has been confirmed and is being prepared!', type: 'order_confirmed' },
    preparing: { title: 'Preparing Your Order', message: 'The kitchen is preparing your delicious food!', type: 'order_confirmed' },
    out_for_delivery: { title: 'Out for Delivery', message: 'Your order is on the way! Track your driver in real-time.', type: 'out_for_delivery' },
    ready_for_collection: { title: 'Ready for Collection', message: 'Your order is ready! Come pick it up.', type: 'order_confirmed' },
    delivered: { title: 'Order Delivered', message: 'Your order has been delivered. Enjoy your meal!', type: 'delivered' },
    collected: { title: 'Order Collected', message: 'Thank you for collecting your order!', type: 'delivered' },
    cancelled: { title: 'Order Cancelled', message: 'Your order has been cancelled.', type: 'order_cancelled' },
};

function money(amount, restaurant) {
    const c = String(restaurant?.country || '').trim().toUpperCase();
    const n = Number(amount) || 0;
    if (c === 'LK') return `Rs ${n.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    return `£${n.toFixed(2)}`;
}
function orderLabel(order) {
    return order.order_number || `#${String(order.id).slice(-6)}`;
}
async function call(base44, fn, payload) {
    try {
        const res = await base44.asServiceRole.functions.invoke(fn, { ...payload, aiCoreKey: KEY() });
        return res?.data ?? res;
    } catch (e) {
        console.error(`${LOG} ${fn} failed:`, e?.message || e);
        return { error: e?.message || String(e) };
    }
}

// ── Restaurant: new order waiting to be accepted ───────────────────────────
async function alertRestaurant(base44, order, restaurant) {
    if (NO_RESTAURANT_ALERT_SOURCES.includes(order.order_source)) return { skipped: `${order.order_source} order` };
    if (!restaurant?.alert_phone) return { skipped: 'no alert phone' };
    if (restaurant.whatsapp_alerts_enabled) {
        return { whatsapp: await call(base44, 'sendWhatsAppOrder', { order_id: order.id }) };
    }
    if (restaurant.sms_alerts_enabled) {
        const items = (order.items || []).slice(0, 3).map((i) => `${i.quantity}x ${i.name}`).join('\n');
        const more = (order.items || []).length > 3 ? `\n+${order.items.length - 3} more items` : '';
        const message = `🔔 NEW ORDER - ${orderLabel(order)}\n\n${restaurant.name}\n\n${items}${more}\n\nTotal: ${money(order.total, restaurant)}\nType: ${order.order_type}\nPayment: ${order.payment_method}\n\nCheck dashboard to accept!`;
        return { sms: await call(base44, 'sendSMS', {
            to: restaurant.alert_phone, message, orderId: order.id,
            restaurantId: restaurant.id, restaurantName: restaurant.name, smsType: 'restaurant_alert',
        }) };
    }
    return { skipped: 'restaurant alerts off' };
}

// ── Customer: "we've received your order" ──────────────────────────────────
async function customerReceived(base44, order, restaurant) {
    if (!order.phone) return { skipped: 'no customer phone' };
    // Ordered in a chat on the restaurant's own WhatsApp number: that chat gets its updates
    // (whatsappOrderNotify), so no second message from the MealDrop number.
    if (order.ai_channel === 'whatsapp') return { skipped: 'whatsapp chat order' };
    const wa = restaurant.whatsapp_notification_settings || {};
    const sms = restaurant.sms_notification_settings || {};
    const label = orderLabel(order);
    if (wa.enabled && wa.confirmed) {
        return { whatsapp: await call(base44, 'sendWhatsAppCustomer', {
            to: order.phone, orderId: order.id, restaurantId: restaurant.id, restaurantName: restaurant.name,
            status: 'received', orderNumber: label,
            message: `${restaurant.name}: we've received your order ${label}. We'll message you as soon as it's confirmed.`,
        }) };
    }
    if (sms.enabled && sms.confirmed) {
        return { sms: await call(base44, 'sendSMS', {
            to: order.phone, orderId: order.id, restaurantId: restaurant.id, restaurantName: restaurant.name,
            smsType: 'customer_notification',
            message: `${restaurant.name}: we've received your order ${label} (total ${money(order.total, restaurant)}). We'll text you as soon as it's confirmed.`,
        }) };
    }
    return { skipped: 'customer updates off' };
}

// ── Customer: status update (wording + toggles live in sendNotificationFromTemplate) ──
async function customerStatus(base44, order) {
    if (!order.phone) return { skipped: 'no customer phone' };
    return call(base44, 'sendNotificationFromTemplate', {
        restaurantId: order.restaurant_id, orderId: order.id, newStatus: order.status,
        rejectionReason: order.rejection_reason || null,
    });
}

// ── In-app history (was sendNotification) ──────────────────────────────────
async function inApp(base44, order) {
    const n = IN_APP[order.status];
    const email = order.created_by && order.created_by !== 'anonymous' ? order.created_by : order.guest_email;
    if (!n || !email) return;
    await base44.asServiceRole.entities.Notification.create({
        user_email: email, title: n.title, message: n.message, type: n.type, order_id: order.id, is_read: false,
    }).catch((e) => console.error(`${LOG} in-app notification failed:`, e?.message));
}

Deno.serve(async (req) => {
    try {
        const base44 = createClientFromRequest(req);
        const body = await req.json().catch(() => ({}));

        // Workflows send either { event: { type, entity_id }, data, old_data } (older) or
        // { event_type, entity_id, data, old_data } (newer).
        const type = body.event?.type || body.event_type || body.type || null;
        const orderId = body.event?.entity_id || body.entity_id || body.data?.id || null;
        if (!orderId || !['create', 'update'].includes(type)) {
            console.warn(`${LOG} skipped: type=${type} orderId=${orderId}`);
            return Response.json({ skipped: true, reason: 'not an Order create/update event' });
        }

        // Fresh copy from the database; the payload is only used for the old status.
        const order = (await base44.asServiceRole.entities.Order.filter({ id: orderId }))?.[0];
        if (!order) return Response.json({ skipped: true, reason: 'order not found' });

        // Workflows pass old_status as an arg ("${ .trigger.old_data.status }"); older payloads carry old_data.
        const rawOld = body.old_status ?? body.old_data?.status ?? null;
        const oldStatus = type === 'update' && rawOld && rawOld !== 'null' ? rawOld : null;
        if (type === 'update' && oldStatus !== null && oldStatus === order.status) {
            return Response.json({ skipped: true, reason: 'status unchanged' });
        }
        if (SILENT_SOURCES.includes(order.order_source)) {
            return Response.json({ skipped: true, reason: `${order.order_source} order` });
        }

        const restaurant = (await base44.asServiceRole.entities.Restaurant.filter({ id: order.restaurant_id }))?.[0];
        if (!restaurant) return Response.json({ skipped: true, reason: 'restaurant not found' });

        const out = { order: order.id, event: type, status: order.status };

        if (order.status === 'pending') {
            // New order to accept (created pending, or e.g. payment confirmed -> pending)
            if (type === 'create' || oldStatus !== 'pending') {
                out.restaurant = await alertRestaurant(base44, order, restaurant);
                out.customer = await customerReceived(base44, order, restaurant);
            }
        } else if (IN_APP[order.status]) {
            out.customer = await customerStatus(base44, order);
            if (type === 'update') await inApp(base44, order);
        }

        console.log(`${LOG} ${JSON.stringify(out).slice(0, 600)}`);
        return Response.json({ success: true, ...out });
    } catch (e) {
        console.error(`${LOG} error:`, e?.message || e);
        return Response.json({ error: e?.message || 'notifyDispatch failed' }, { status: 500 });
    }
});
