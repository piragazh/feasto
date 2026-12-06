import { createClientFromRequest } from 'npm:@base44/sdk@0.8.6';
import twilio from 'npm:twilio@4.10.0';

Deno.serve(async (req) => {
    try {
        // Verify Twilio webhook signature
        const url = `https://${req.headers.get('host')}${new URL(req.url).pathname}`;
        const body = await req.text();
        const signature = req.headers.get('X-Twilio-Signature') || '';

        const authToken = Deno.env.get('TWILIO_AUTH_TOKEN');
        if (!authToken) {
            return Response.json({ error: 'Twilio not configured' }, { status: 500 });
        }

        // Verify Twilio signature - must pass parsed params object, not raw string
        const parsedParams = Object.fromEntries(new URLSearchParams(body));
        const isValidRequest = twilio.validateRequest(authToken, signature, url, parsedParams);
        if (!isValidRequest) {
            console.warn('Invalid Twilio signature attempt');
            return new Response('Unauthorized', { status: 403 });
        }

        // Initialize base44 client after signature validation
        const base44 = createClientFromRequest(req);

        const params = new URLSearchParams(body);
        let incomingMessage = params.get('Body')?.trim().toLowerCase() || '';
        const fromPhone = params.get('From') || ''; // e.g. "whatsapp:+447..."

        // Parse the action from the message
        let action = null;
        if (incomingMessage.includes('accept') || incomingMessage === 'yes' || incomingMessage === '1') {
            action = 'confirmed';
        } else if (incomingMessage.includes('reject') || incomingMessage === 'no' || incomingMessage === '2') {
            action = 'cancelled';
        }

        if (!action) {
            // Unrecognised reply - send help message
            const accountSid = Deno.env.get('TWILIO_ACCOUNT_SID');
            const authToken2 = Deno.env.get('TWILIO_AUTH_TOKEN');
            const twilioPhoneNumber = Deno.env.get('TWILIO_PHONE_NUMBER');
            if (accountSid && authToken2 && twilioPhoneNumber) {
                const client2 = twilio(accountSid, authToken2);
                await client2.messages.create({
                    from: `whatsapp:${twilioPhoneNumber}`,
                    to: fromPhone,
                    body: `Reply *ACCEPT* to confirm an order or *REJECT* to decline it.`
                });
            }
            return new Response('OK', { status: 200 });
        }

        // Strip "whatsapp:" prefix and normalize
        let senderPhone = fromPhone.replace('whatsapp:', '');
        // Convert +447... to 07... for matching against alert_phone
        const senderPhoneUK = senderPhone.startsWith('+44') ? '0' + senderPhone.slice(3) : senderPhone;

        // Find the restaurant whose alert_phone matches sender
        let allRestaurants = [];
        try {
            allRestaurants = await base44.asServiceRole.entities.Restaurant.list();
        } catch (error) {
            console.error('Failed to fetch restaurants:', error);
            return new Response('OK', { status: 200 });
        }

        // One phone can be the alert phone of several restaurants: keep them all.
        const mine = allRestaurants.filter(r =>
            r.alert_phone && r.whatsapp_alerts_enabled && // Check WhatsApp is enabled
            (r.alert_phone === senderPhoneUK || r.alert_phone === senderPhone || r.alert_phone.replace(/\s/g, '') === senderPhoneUK.replace(/\s/g, ''))
        );
        const restaurant = mine[0] || null;

        if (!restaurant) {
            console.log('No restaurant found or WhatsApp disabled for phone:', senderPhone);
            return new Response('OK', { status: 200 });
        }

        // Find the most recent pending order for this restaurant
        let pendingOrders = [];
        try {
            for (const r of mine) {
                pendingOrders.push(...await base44.asServiceRole.entities.Order.filter({ restaurant_id: r.id, status: 'pending' }));
            }
        } catch (error) {
            console.error('Failed to fetch pending orders:', error);
            return new Response('OK', { status: 200 });
        }

        if (!pendingOrders?.length) {
            // No pending orders
            const accountSid = Deno.env.get('TWILIO_ACCOUNT_SID');
            const authToken2 = Deno.env.get('TWILIO_AUTH_TOKEN');
            const twilioPhoneNumber = Deno.env.get('TWILIO_PHONE_NUMBER');
            if (accountSid && authToken2 && twilioPhoneNumber) {
                const client2 = twilio(accountSid, authToken2);
                await client2.messages.create({
                    from: `whatsapp:${twilioPhoneNumber}`,
                    to: fromPhone,
                    body: `No pending orders found to ${action === 'confirmed' ? 'accept' : 'reject'}.`
                });
            }
            return new Response('OK', { status: 200 });
        }

        // Sort by created_date descending - take the most recent pending order
        pendingOrders.sort((a, b) => new Date(b.created_date) - new Date(a.created_date));
        const order = pendingOrders[0];

        // Same path as the dashboard (audit log; a rejected card order is refunded). The
        // customer's update goes out from the status-change workflow (notifyDispatch).
        try {
            const res = await base44.asServiceRole.functions.invoke(
                action === 'confirmed' ? 'updateOrderStatus' : 'rejectOrderWithRefund',
                action === 'confirmed'
                    ? { order_id: order.id, new_status: 'confirmed', aiCoreKey: Deno.env.get('AI_CORE_API_KEY'), actor: `WhatsApp (Twilio) ${senderPhone}` }
                    : { order_id: order.id, rejection_reason: 'Rejected via WhatsApp', aiCoreKey: Deno.env.get('AI_CORE_API_KEY'), actor: `WhatsApp (Twilio) ${senderPhone}` },
            );
            const data = res?.data ?? res;
            if (data?.error || data?.success === false) throw new Error(data?.error || 'failed');
        } catch (e) {
            console.error('[handleWhatsAppReply] status change failed:', e?.message);
            return new Response('OK', { status: 200 });
        }

        // Store the reply for the message log
        await base44.asServiceRole.entities.Message.create({
            order_id: order.id,
            restaurant_id: order.restaurant_id,
            sender_type: 'restaurant',
            message: `Restaurant ${action === 'confirmed' ? 'ACCEPTED' : 'REJECTED'} order via WhatsApp`,
            is_read: false
        });

        // (Customer update: sent by the status-change workflow, not here.)

        // Send confirmation back to the restaurant
        const accountSid = Deno.env.get('TWILIO_ACCOUNT_SID');
        const authToken3 = Deno.env.get('TWILIO_AUTH_TOKEN');
        const twilioPhoneNumber = Deno.env.get('TWILIO_PHONE_NUMBER');

        if (accountSid && authToken3 && twilioPhoneNumber) {
            const client = twilio(accountSid, authToken3);
            const orderLabel = order.order_number || order.id.slice(-6);
            const emoji = action === 'confirmed' ? '✅' : '❌';
            await client.messages.create({
                from: `whatsapp:${twilioPhoneNumber}`,
                to: fromPhone,
                body: `${emoji} Order #${orderLabel} has been ${action === 'confirmed' ? 'ACCEPTED' : 'REJECTED'} successfully.`
            });
        }

        return new Response('OK', { status: 200 });
    } catch (error) {
        console.error('WhatsApp webhook error:', error);
        // Always return 200 to acknowledge to Twilio
        return new Response('OK', { status: 200 });
    }
});