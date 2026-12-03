/**
 * loyaltyPrograms — a restaurant's stamp-card offers (loyalty plan phase 3),
 * managed from Restaurant Dashboard → Marketing → Loyalty.
 *
 *   { action: 'list', restaurant_id }
 *       The offers, with how many customers hold a card and how many rewards
 *       each has given, plus whether the new loyalty is switched on here.
 *   { action: 'save', restaurant_id, program }
 *       Create (no program.id) or update an offer. Fields are checked here.
 *   { action: 'archive', restaurant_id, program_id }
 *       Stops the offer (is_active false). Offers are never deleted, so the
 *       stamp history keeps pointing at something; cards keep their stamps and
 *       come back if the offer is switched on again.
 *
 * Staff only: a signed-in admin, or a manager of this restaurant. The table
 * itself is admin-only, so all access goes through here.
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

const TYPES = ['item_stamp', 'visit'];
const REWARDS = ['free_item', 'fixed_discount', 'percentage_discount'];
const ids = (a) => (Array.isArray(a) ? a.map(x => String(x || '').trim()).filter(Boolean).slice(0, 200) : []);

function clean(p) {
    const type = TYPES.includes(p.type) ? p.type : null;
    const reward_type = REWARDS.includes(p.reward_type) ? p.reward_type : null;
    const stamps_required = Math.floor(Number(p.stamps_required || 0));
    const reward_value = Math.max(0, Number(p.reward_value || 0));
    const name = String(p.name || '').trim().slice(0, 80);
    const errors = [];
    if (!name) errors.push('Give the offer a name');
    if (!type) errors.push('Choose item stamps or visits');
    if (!reward_type) errors.push('Choose the reward');
    if (stamps_required < 1 || stamps_required > 50) errors.push('Stamps needed must be between 1 and 50');
    const out = {
        name, type, reward_type, stamps_required, reward_value,
        description: String(p.description || '').trim().slice(0, 160),
        is_active: p.is_active !== false,
        starts_at: p.starts_at || null,
        ends_at: p.ends_at || null,
    };
    if (type === 'item_stamp') {
        out.qualifying_item_ids = ids(p.qualifying_item_ids);
        out.qualifying_categories = ids(p.qualifying_categories);
        if (!out.qualifying_item_ids.length && !out.qualifying_categories.length) errors.push('Pick the items (or categories) that earn a stamp');
    }
    if (type === 'visit') {
        out.min_spend = Math.max(0, Number(p.min_spend || 0));
        out.cooldown_hours = Math.min(168, Math.max(0, Number(p.cooldown_hours ?? 4)));
        out.reward_item_ids = ids(p.reward_item_ids);
        if (reward_type === 'free_item' && !out.reward_item_ids.length) errors.push('Pick the item(s) the visit reward makes free');
    }
    if (reward_type === 'percentage_discount' && (reward_value <= 0 || reward_value > 100)) errors.push('Percentage must be between 1 and 100');
    if (reward_type === 'fixed_discount' && reward_value <= 0) errors.push('Enter the amount off');
    return { out, errors };
}

Deno.serve(async (req) => {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 });
    try {
        const base44 = createClientFromRequest(req);
        const user = await base44.auth.me().catch(() => null);
        if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

        const body = await req.json().catch(() => ({}));
        const { action, restaurant_id } = body;
        if (!restaurant_id) return Response.json({ error: 'restaurant_id required' }, { status: 400 });
        const E = base44.asServiceRole.entities;

        if (user.role !== 'admin') {
            const managers = await E.RestaurantManager.filter({ user_email: user.email, is_active: true });
            if (!managers.some(m => m.restaurant_ids?.includes(restaurant_id))) {
                return Response.json({ error: 'Access denied to this restaurant' }, { status: 403 });
            }
        }
        const restaurant = (await E.Restaurant.filter({ id: restaurant_id }))?.[0];
        if (!restaurant) return Response.json({ error: 'Restaurant not found' }, { status: 404 });

        if (action === 'list') {
            const programs = (await E.LoyaltyProgram.filter({ restaurant_id })) || [];
            const cards = (await E.LoyaltyStampCard.filter({ restaurant_id }).catch(() => [])) || [];
            const list = programs.map(p => {
                const mine = cards.filter(c => c.program_id === p.id);
                return {
                    ...p,
                    customers: new Set(mine.map(c => c.loyalty_key)).size,
                    rewards_given: mine.reduce((s, c) => s + Math.max(0, Math.floor(Number(c.rewards_redeemed || 0))), 0),
                    ready_now: mine.filter(c => Number(c.stamps || 0) >= Number(p.stamps_required || 0)).length,
                };
            }).sort((a, b) => Number(b.is_active !== false) - Number(a.is_active !== false) || String(a.name).localeCompare(String(b.name)));
            return Response.json({ enabled: restaurant.loyalty_v2_enabled === true, programs: list });
        }

        if (action === 'save') {
            const { out, errors } = clean(body.program || {});
            if (errors.length) return Response.json({ error: errors.join('. ') }, { status: 400 });
            const id = body.program?.id;
            if (id) {
                const existing = (await E.LoyaltyProgram.filter({ id }))?.[0];
                if (!existing || existing.restaurant_id !== restaurant_id) return Response.json({ error: 'Offer not found' }, { status: 404 });
                // The kind of card can't change once customers hold stamps on it.
                if (existing.type !== out.type) {
                    const held = ((await E.LoyaltyStampCard.filter({ program_id: id }).catch(() => [])) || []).some(c => Number(c.stamps_earned || 0) > 0);
                    if (held) return Response.json({ error: 'Customers already have stamps on this offer - make a new offer instead of changing its kind' }, { status: 409 });
                }
                await E.LoyaltyProgram.update(id, out);
                return Response.json({ success: true, id });
            }
            const created = await E.LoyaltyProgram.create({ ...out, restaurant_id });
            return Response.json({ success: true, id: created.id });
        }

        if (action === 'archive') {
            const existing = (await E.LoyaltyProgram.filter({ id: body.program_id }))?.[0];
            if (!existing || existing.restaurant_id !== restaurant_id) return Response.json({ error: 'Offer not found' }, { status: 404 });
            await E.LoyaltyProgram.update(existing.id, { is_active: false });
            return Response.json({ success: true });
        }

        return Response.json({ error: 'Unknown action' }, { status: 400 });
    } catch (error) {
        console.error('[LOYALTY] loyaltyPrograms error:', error?.message || error);
        return Response.json({ error: error?.message || 'Could not load the offers' }, { status: 500 });
    }
});
