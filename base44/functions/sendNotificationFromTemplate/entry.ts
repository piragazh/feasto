/**
 * sendNotificationFromTemplate — Customer-facing order status notification orchestrator
 * =================================================================================================
 * Called by updateOrderStatus / rejectOrderWithRefund after a successful status change.
 *
 * - Reads the restaurant's per-status SMS + WhatsApp toggles.
 * - 'cancelled' always sends when the master channel toggle is on (no per-status toggle needed).
 * - Resolves the customer phone from the order (covers guests AND registered users who entered a phone).
 * - Text lookup: per-restaurant NotificationTemplate (restaurant dashboard editor) -> Super Admin
 *   MessageTemplate restaurant override -> MessageTemplate platform default -> built-in default.
 * - WhatsApp uses approved Twilio Content Templates (via sendWhatsAppCustomer) — the template_text is
 *   passed only as a free-form fallback body.
 * - All dispatches are fire-and-forget; a notification failure never blocks the status update.
 */

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

const STATUS_MESSAGES = {
  confirmed: 'Your order has been confirmed and is being prepared!',
  preparing: 'The kitchen is preparing your order now.',
  out_for_delivery: 'Your order is out for delivery!',
  delivered: 'Your order has been delivered. Enjoy your meal!',
  ready_for_collection: 'Your order is ready for collection!',
  collected: 'Thank you for collecting your order!',
  cancelled: 'Your order has been cancelled.',
};

// region-money:start
// SYNC RULE: server copy of formatMoney (src/lib/money.js). Every copy must be
// identical to scripts/region-money.snippet.js; scripts/check-region.mjs
// enforces it and compares the answers with money.js. GB text is exactly the
// old `£${x.toFixed(2)}`; other countries: "Rs 1,250.00".
const REGION_MONEY = { GB: { symbol: '£', locale: 'en-GB', decimals: 2 }, LK: { symbol: 'Rs', locale: 'en-LK', decimals: 2 } };
function regionMoney(amount, restaurantOrCountry) {
    const raw = typeof restaurantOrCountry === 'string' ? restaurantOrCountry : restaurantOrCountry?.country;
    const c = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    const r = REGION_MONEY[c] || REGION_MONEY.GB;
    if (r === REGION_MONEY.GB) return amount === null || amount === undefined ? '£' : `£${amount.toFixed(2)}`;
    if (amount === null || amount === undefined) return r.symbol;
    const n = Number(amount);
    const text = Number.isFinite(n) ? n.toLocaleString(r.locale, { minimumFractionDigits: r.decimals, maximumFractionDigits: r.decimals }) : String(amount);
    return `${r.symbol} ${text}`;
}
// region-money:end

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'POST only' }), { status: 400 });
  }

  try {
    const base44 = createClientFromRequest(req);
    const { restaurantId, orderId, newStatus, rejectionReason, aiCoreKey } = await req.json();

    // Server-only (6 Dec 2026). Called by notifyDispatch with the server key. It used to take
    // the customer's phone from the request body with no check, so anyone could aim it at any
    // number - now the phone and order details come from the Order record.
    const expected = Deno.env.get('AI_CORE_API_KEY');
    let keyOk = false;
    if (expected && typeof aiCoreKey === 'string' && aiCoreKey.length === expected.length) {
      let diff = 0;
      for (let i = 0; i < expected.length; i++) diff |= aiCoreKey.charCodeAt(i) ^ expected.charCodeAt(i);
      keyOk = diff === 0;
    }
    if (!keyOk) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
    }

    if (!restaurantId || !orderId || !newStatus) {
      return new Response(JSON.stringify({ error: 'Missing required fields' }), { status: 400 });
    }
    const order = (await base44.asServiceRole.entities.Order.filter({ id: orderId }).catch(() => []))?.[0];
    if (!order || order.restaurant_id !== restaurantId) {
      return new Response(JSON.stringify({ error: 'Order not found' }), { status: 404 });
    }
    const orderData = {
      order_number: order.order_number,
      phone: order.phone,
      guest_phone: order.phone,
      guest_name: order.guest_name,
      guest_email: order.guest_email,
      delivery_address: order.delivery_address,
      estimated_delivery: order.estimated_delivery,
      items: order.items,
      total: order.total,
      rejection_reason: order.rejection_reason,
    };

    let restaurant = null;
    try {
      const restaurants = await base44.asServiceRole.entities.Restaurant.filter({ id: restaurantId });
      restaurant = restaurants?.[0] || null;
    } catch (e) {
      // Invalid id format or query error — treat as not found
      console.warn('[STATUS-NOTIFY] Restaurant lookup failed:', e?.message);
    }
    if (!restaurant) {
      return new Response(JSON.stringify({ error: 'Restaurant not found' }), { status: 404 });
    }

    const smsSettings = restaurant.sms_notification_settings || {};
    const waSettings = restaurant.whatsapp_notification_settings || {};
    const isCancellation = newStatus === 'cancelled';

    const smsEnabled = !!smsSettings.enabled && (isCancellation || !!smsSettings[newStatus]);
    const waEnabled = !!waSettings.enabled && (isCancellation || !!waSettings[newStatus]);

    if (!smsEnabled && !waEnabled) {
      return new Response(
        JSON.stringify({ success: true, skipped: true, reason: 'Status not enabled for notifications' }),
        { status: 200 }
      );
    }

    const customerPhone = orderData.phone || orderData.guest_phone;
    if (!customerPhone) {
      return new Response(
        JSON.stringify({ success: true, skipped: true, reason: 'No customer phone on order' }),
        { status: 200 }
      );
    }

    // Load per-restaurant templates for this status (best-effort)
    const templates = await base44.asServiceRole.entities.NotificationTemplate.filter({
      restaurant_id: restaurantId,
      status: newStatus,
    }).catch(() => []);

    const variables = {
      // The short number the customer already has, never the whole internal id.
      order_number: orderData.order_number || String(orderId).slice(-6),
      restaurant_name: restaurant.name,
      eta: orderData.estimated_delivery || 'Soon',
      delivery_address: orderData.delivery_address || '',
      customer_name: orderData.guest_name || 'Customer',
      items_count: String((orderData.items || []).length),
      total: `${regionMoney((Number(orderData.total) || 0), restaurant)}`,
      reason: rejectionReason || orderData.rejection_reason || orderData.cancellation_reason || 'please contact the restaurant',
    };

    // Super Admin message wording (MessageTemplate) - best-effort
    const platformTexts = await base44.asServiceRole.entities.MessageTemplate.filter({ key: `order_${newStatus}` }).catch(() => []);
    const platformText = (channel) => {
      const live = platformTexts.filter((r) => r.is_active !== false);
      const tries = [
        (r) => r.restaurant_id === restaurantId && r.channel === channel,
        (r) => r.restaurant_id === restaurantId && r.channel === 'any',
        (r) => !r.restaurant_id && r.channel === channel,
        (r) => !r.restaurant_id && r.channel === 'any',
      ];
      for (const t of tries) { const hit = live.find(t); if (hit) return hit.body; }
      return null;
    };

    const substitute = (text) => {
      let out = text;
      for (const [k, v] of Object.entries(variables)) {
        out = out.replace(new RegExp(`{${k}}`, 'g'), String(v));
      }
      return out;
    };
    const resolveText = (channel, legacy) => {
      if (legacy?.template_text) return substitute(legacy.template_text);
      const platform = platformText(channel);
      return platform ? substitute(platform) : null;
    };

    const orderLabel = orderData.order_number || `#${String(orderId).slice(-6)}`;
    const fallbackMsg = `${restaurant.name}: ${STATUS_MESSAGES[newStatus] || 'Your order has been updated.'} (Order ${orderLabel})`;

    // ── SMS ───────────────────────────────────────────────────────────────────
    // WhatsApp takes priority: one update per status, on one channel (the rule the
    // dashboard used to apply before it stopped sending its own copy).
    if (smsEnabled && !waEnabled) {
      try {
        const smsTemplate = templates.find((t) => t.channel === 'sms');
        const message = resolveText('sms', smsTemplate) || fallbackMsg;
        base44.functions
          .invoke('sendSMS', {
            to: customerPhone,
            message,
            orderId,
            restaurantId,
            restaurantName: restaurant.name,
            smsType: 'customer_notification',
            aiCoreKey: Deno.env.get('AI_CORE_API_KEY'),   // server-to-server: senders no longer trust any signed-in user
          })
          .catch((e) => console.warn('[STATUS-NOTIFY] SMS failed:', e?.message));
      } catch (e) {
        console.warn('[STATUS-NOTIFY] SMS dispatch error:', e?.message);
      }
    }

    // ── WhatsApp ──────────────────────────────────────────────────────────────
    // An order placed from a chat on the restaurant's OWN WhatsApp number already gets
    // its updates there (whatsappOrderNotify). Sending the Twilio copy as well would
    // message the customer twice, from two different numbers.
    let waViaOwnNumber = false;
    if (waEnabled) {
      try {
        const linked = await base44.asServiceRole.entities.WaConversation.filter({ order_id: orderId });
        if (linked.length) {
          const ch = await base44.asServiceRole.entities.WhatsAppChannel.filter({ id: linked[0].channel_id });
          waViaOwnNumber = ch[0]?.status === 'connected';
        }
      } catch (e) {
        console.warn('[STATUS-NOTIFY] WhatsApp channel lookup failed:', e?.message);
      }
    }
    if (waEnabled && !waViaOwnNumber) {
      try {
        const waTemplate = templates.find((t) => t.channel === 'whatsapp');
        const message = resolveText('whatsapp', waTemplate) || fallbackMsg;
        base44.functions
          .invoke('sendWhatsAppCustomer', {
            to: customerPhone,
            message,
            orderId,
            restaurantId,
            restaurantName: restaurant.name,
            status: newStatus,
            orderNumber: orderLabel,
            rejectionReason: isCancellation ? (rejectionReason || 'No reason provided') : undefined,
            aiCoreKey: Deno.env.get('AI_CORE_API_KEY'),
          })
          .catch((e) => console.warn('[STATUS-NOTIFY] WhatsApp failed:', e?.message));
      } catch (e) {
        console.warn('[STATUS-NOTIFY] WhatsApp dispatch error:', e?.message);
      }
    }

    return new Response(
      JSON.stringify({ success: true, sms: smsEnabled, whatsapp: waEnabled && !waViaOwnNumber, whatsapp_own_number: waViaOwnNumber }),
      { status: 200 }
    );
  } catch (error) {
    console.error('[STATUS-NOTIFY] Error:', error.message);
    return new Response(JSON.stringify({ error: error.message, success: false }), { status: 500 });
  }
});