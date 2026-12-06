import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

Deno.serve(async (req) => {
    try {
        const base44 = createClientFromRequest(req);
        
        // Get all restaurants
        const restaurants = await base44.asServiceRole.entities.Restaurant.list();
        const now = new Date();
        // Trading hours are the restaurant's local time. The server runs in UTC, which was an
        // hour out all summer (BST) and 5h30 out for Sri Lanka.
        const ZONES = { GB: 'Europe/London', LK: 'Asia/Colombo' };
        const localNow = (country) => {
            const tz = ZONES[String(country || '').trim().toUpperCase()] || 'Europe/London';
            const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
                timeZone: tz, weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
            }).formatToParts(now).map((p) => [p.type, p.value]));
            return { day: String(parts.weekday).toLowerCase(), time: `${parts.hour}:${parts.minute}` };
        };
        
        const alerts = [];
        
        for (const restaurant of restaurants) {
            const { day: currentDay, time: currentTime } = localNow(restaurant.country);
            // Check if restaurant should be accepting orders now
            const deliveryHours = restaurant.delivery_hours?.[currentDay];
            if (!deliveryHours || deliveryHours.closed) continue;
            
            // Check if within delivery hours
            const isWithinHours = currentTime >= deliveryHours.open && currentTime <= deliveryHours.close;
            if (!isWithinHours) continue;
            
            // Check last dashboard activity (we'll track this via a LastActivity entity)
            const activities = await base44.asServiceRole.entities.DashboardActivity.filter({
                restaurant_id: restaurant.id
            }, '-updated_date', 1);
            
            const lastActivity = activities?.[0];
            const lastActivityTime = lastActivity ? new Date(lastActivity.updated_date) : null;
            const minutesSinceActivity = lastActivityTime 
                ? (now.getTime() - lastActivityTime.getTime()) / (1000 * 60)
                : 999;
            
            // If no activity in last 30 minutes during trading hours, send alert
            if (minutesSinceActivity > 30 && restaurant.alert_phone) {
                // At most one reminder per hour per restaurant (this runs every 15 minutes)
                const lastAlert = (await base44.asServiceRole.entities.SmsLog.filter(
                    { restaurant_id: restaurant.id, type: 'dashboard_offline' }, '-created_date', 1,
                ).catch(() => []))[0];
                if (lastAlert && now.getTime() - new Date(lastAlert.created_date).getTime() < 60 * 60 * 1000) continue;
                try {
                    await base44.asServiceRole.functions.invoke('sendSMS', {
                        to: restaurant.alert_phone,
                        message: `⚠️ ${restaurant.name}: Your restaurant dashboard appears to be closed. Please open it to accept orders. Trading hours are active until ${deliveryHours.close}.`,
                        restaurantId: restaurant.id,
                        restaurantName: restaurant.name,
                        smsType: 'dashboard_offline',
                        // A scheduled run has no signed-in user: present the server key
                        aiCoreKey: Deno.env.get('AI_CORE_API_KEY'),
                    });
                    
                    alerts.push({
                        restaurant: restaurant.name,
                        phone: restaurant.alert_phone,
                        lastActivity: lastActivityTime,
                        minutesSinceActivity: Math.round(minutesSinceActivity)
                    });
                } catch (smsError) {
                    console.error(`Failed to send SMS to ${restaurant.name}:`, smsError);
                }
            }
        }
        
        return Response.json({
            success: true,
            checked: restaurants.length,
            alertsSent: alerts.length,
            alerts,
            timestamp: now.toISOString()
        });
    } catch (error) {
        console.error('Dashboard activity check failed:', error);
        return Response.json({ error: error.message }, { status: 500 });
    }
});