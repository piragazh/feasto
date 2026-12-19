/**
 * reviews - every review write, and the public list of a restaurant's reviews.
 *
 * WHY
 *   Reviews used to be written straight to the Review table from the browser.
 *   Nothing checked that the order was the customer's, that it had been
 *   delivered or collected, or that it hadn't been reviewed already, and a
 *   restaurant manager's "reply" went through restaurantData, which let any
 *   field change - a manager could turn a 1-star into a 5-star or reject it.
 *   The restaurant's star rating was a number typed in by hand (4.5 by
 *   default), not worked out from the reviews. Under the UK DMCC Act 2024
 *   (in force 6 April 2025) a fake rating, or hiding negative reviews, is a
 *   banned practice. So:
 *     - only a customer can create a review, for their own finished order,
 *       once per order, within REVIEW_WINDOW_DAYS;
 *     - a restaurant may only reply, or report a review to MealDrop - never
 *       change the stars, the words or whether it shows;
 *     - only MealDrop (admin) approves, rejects or flags;
 *     - Restaurant.rating / review_count are recalculated from approved
 *       reviews after every change. Nobody types them in.
 *
 * ACTIONS
 *   public_list   { restaurant_id, limit? }            - PUBLIC: approved reviews, no emails
 *   eligibility   { order_ids: [] }                    - which of my orders I can still review
 *   my_reviews    { }                                  - my own reviews
 *   submit        { order_id, rating, review_text? }   - leave a review
 *   respond       { id, response }                     - restaurant reply ('' removes it)
 *   report        { id, reason }                       - restaurant asks MealDrop to look at it
 *   moderate      { id, status, reason? }              - admin: approved | rejected | flagged
 *   recompute     { restaurant_id? }                   - admin: recalculate ratings (all if none)
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

const REVIEW_WINDOW_DAYS = 14;
const DONE_STATUSES = ['delivered', 'collected'];
const MAX_TEXT = 1000;
const MAX_RESPONSE = 1000;
const PUBLIC_FIELDS = ['id', 'restaurant_id', 'rating', 'review_text', 'customer_name',
    'restaurant_response', 'response_date', 'created_date'];

const json = (body, status = 200) => Response.json(body, { status });
const lower = (s) => String(s || '').trim().toLowerCase();
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o && k in o).map(k => [k, o[k]]));

/** Plain text only: no control characters, trimmed, capped. */
function cleanText(v, max) {
    if (typeof v !== 'string') return '';
    // deno-lint-ignore no-control-regex
    return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
}

/** "Jane Smith" -> "Jane S." - a public review never shows a full name or email. */
function displayName(fullName, email) {
    const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
    if (parts.length === 1 && !parts[0].includes('@')) return parts[0];
    return 'Customer';
}

/** Words that a person should look at before the review goes up: links, emails, phone numbers. */
function needsLook(text) {
    if (!text) return false;
    return /(https?:\/\/|www\.|\.(com|co\.uk|net|org)\b)/i.test(text)
        || /[^\s@]+@[^\s@]+\.[^\s@]+/.test(text)
        || /(\+?\d[\d\s-]{8,}\d)/.test(text);
}

const isMine = (order, email) => !!email && (lower(order.customer_email) === email || lower(order.created_by) === email);

function reviewable(order, email, reviewedIds) {
    if (!order) return { ok: false, reason: 'Order not found' };
    if (!isMine(order, email)) return { ok: false, reason: 'This is not your order' };
    if (!DONE_STATUSES.includes(order.status)) return { ok: false, reason: 'You can review an order once it has been delivered or collected' };
    const placed = new Date(order.created_date).getTime();
    if (!Number.isFinite(placed) || Date.now() - placed > REVIEW_WINDOW_DAYS * 86400000) {
        return { ok: false, reason: `Orders can be reviewed for ${REVIEW_WINDOW_DAYS} days` };
    }
    if (reviewedIds.has(order.id)) return { ok: false, reason: 'You have already reviewed this order' };
    return { ok: true };
}

/** Restaurant.rating and review_count, from its approved reviews only. */
async function recompute(db, restaurantId) {
    if (!restaurantId) return null;
    const rows = (await db.Review.filter({ restaurant_id: restaurantId, moderation_status: 'approved' }, '-created_date', 5000)) || [];
    const stars = rows.map(r => Number(r.rating)).filter(n => n >= 1 && n <= 5);
    const review_count = stars.length;
    const rating = review_count ? Math.round((stars.reduce((a, b) => a + b, 0) / review_count) * 10) / 10 : null;
    await db.Restaurant.update(restaurantId, { rating, review_count });
    return { restaurant_id: restaurantId, rating, review_count };
}

Deno.serve(async (req) => {
    if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
    try {
        const base44 = createClientFromRequest(req);
        const body = await req.json().catch(() => ({}));
        const { action } = body || {};
        const db = base44.asServiceRole.entities;

        // ── public ───────────────────────────────────────────────────────────
        if (action === 'public_list') {
            const rid = typeof body.restaurant_id === 'string' ? body.restaurant_id : '';
            if (!rid) return json({ reviews: [] });
            const limit = Math.min(Math.max(Number(body.limit) || 50, 1), 100);
            const rows = (await db.Review.filter({ restaurant_id: rid, moderation_status: 'approved' }, '-created_date', limit)) || [];
            return json({ reviews: rows.map(r => pick(r, PUBLIC_FIELDS)) });
        }

        const user = await base44.auth.me().catch(() => null);
        if (!user) return json({ error: 'Please sign in' }, 401);
        const email = lower(user.email);
        const isAdmin = user.role === 'admin';

        const myReviews = async () => {
            const a = (await db.Review.filter({ customer_email: email }, '-created_date', 500)) || [];
            const b = user.email && user.email !== email ? ((await db.Review.filter({ customer_email: user.email }, '-created_date', 500)) || []) : [];
            const c = (await db.Review.filter({ created_by: user.email }, '-created_date', 500).catch(() => [])) || [];
            const seen = new Map();
            for (const r of [...a, ...b, ...c]) seen.set(r.id, r);
            return [...seen.values()];
        };

        // ── customer ─────────────────────────────────────────────────────────
        if (action === 'my_reviews') {
            return json({ reviews: (await myReviews()).map(r => pick(r, [...PUBLIC_FIELDS, 'order_id', 'moderation_status'])) });
        }

        if (action === 'eligibility') {
            const ids = Array.isArray(body.order_ids) ? body.order_ids.filter(x => typeof x === 'string').slice(0, 100) : [];
            if (!ids.length) return json({ reviewable: [] });
            const reviewed = new Set((await myReviews()).map(r => r.order_id).filter(Boolean));
            const orders = await Promise.all(ids.map(id => db.Order.filter({ id }).then(r => r?.[0]).catch(() => null)));
            return json({ reviewable: orders.filter(o => o && reviewable(o, email, reviewed).ok).map(o => o.id) });
        }

        if (action === 'submit') {
            const orderId = typeof body.order_id === 'string' ? body.order_id : '';
            const rating = Number(body.rating);
            if (!orderId) return json({ error: 'order_id is required' }, 400);
            if (!Number.isInteger(rating) || rating < 1 || rating > 5) return json({ error: 'Please choose 1 to 5 stars' }, 400);
            const text = cleanText(body.review_text, MAX_TEXT);

            const order = (await db.Order.filter({ id: orderId }))?.[0];
            // Any earlier review of this order, by anyone, blocks a second one.
            const already = (await db.Review.filter({ order_id: orderId }))?.length > 0;
            const check = reviewable(order, email, new Set(already ? [orderId] : []));
            if (!check.ok) return json({ error: check.reason }, order ? 409 : 404);

            const status = needsLook(text) ? 'pending' : 'approved';
            const created = await db.Review.create({
                order_id: order.id,
                restaurant_id: order.restaurant_id,
                rating,
                review_text: text,
                customer_name: displayName(user.full_name, user.email),
                customer_email: email,
                moderation_status: status,
            });
            // Two taps at once: keep the first review, remove the second.
            const dupes = ((await db.Review.filter({ order_id: order.id })) || [])
                .sort((x, y) => String(x.created_date).localeCompare(String(y.created_date)) || String(x.id).localeCompare(String(y.id)));
            if (dupes.length > 1 && dupes[0].id !== created.id) {
                await db.Review.delete(created.id).catch(() => {});
                return json({ error: 'You have already reviewed this order' }, 409);
            }
            if (status === 'approved') await recompute(db, order.restaurant_id).catch(e => console.error('[reviews] recompute', e?.message));

            const restaurant = (await db.Restaurant.filter({ id: order.restaurant_id }))?.[0];
            return json({
                review: pick(created, [...PUBLIC_FIELDS, 'order_id', 'moderation_status']),
                pending: status === 'pending',
                // Offered to EVERY reviewer, whatever the stars (Google bans asking only happy customers).
                google_review_url: restaurant?.google_review_url || null,
                restaurant_name: restaurant?.name || null,
            });
        }

        // ── restaurant / admin ───────────────────────────────────────────────
        let scope = null; // null = every restaurant (admin)
        if (!isAdmin) {
            const managers = await db.RestaurantManager.filter({ user_email: user.email, is_active: true });
            scope = new Set((managers || []).flatMap(m => m.restaurant_ids || []));
        }
        const may = (rid) => !!rid && (scope === null || scope.has(rid));
        const load = async () => {
            const id = typeof body.id === 'string' ? body.id : '';
            return id ? (await db.Review.filter({ id }))?.[0] || null : null;
        };

        if (action === 'respond') {
            const review = await load();
            if (!review) return json({ error: 'Review not found' }, 404);
            if (!may(review.restaurant_id)) return json({ error: 'You do not manage this restaurant' }, 403);
            const response = cleanText(body.response, MAX_RESPONSE);
            const updated = await db.Review.update(review.id, {
                restaurant_response: response || null,
                response_date: response ? new Date().toISOString() : null,
            });
            return json({ review: updated });
        }

        if (action === 'report') {
            const review = await load();
            if (!review) return json({ error: 'Review not found' }, 404);
            if (!may(review.restaurant_id)) return json({ error: 'You do not manage this restaurant' }, 403);
            const reason = cleanText(body.reason, 500);
            if (!reason) return json({ error: 'Please say why' }, 400);
            // The review stays up while MealDrop looks at it: a restaurant can't hide it.
            const updated = await db.Review.update(review.id, {
                flagged_reason: `Reported by restaurant (${user.email}): ${reason}`,
                moderated_date: new Date().toISOString(),
            });
            return json({ review: updated });
        }

        if (!isAdmin) return json({ error: 'Admins only' }, 403);

        if (action === 'moderate') {
            const review = await load();
            if (!review) return json({ error: 'Review not found' }, 404);
            const status = body.status;
            if (!['approved', 'rejected', 'flagged'].includes(status)) return json({ error: 'Unknown status' }, 400);
            const reason = cleanText(body.reason, 500);
            if (status !== 'approved' && !reason) return json({ error: 'Please give a reason' }, 400);
            const updated = await db.Review.update(review.id, {
                moderation_status: status,
                rejection_reason: status === 'rejected' ? reason : null,
                flagged_reason: status === 'flagged' ? reason : (status === 'approved' ? null : review.flagged_reason || null),
                moderated_by: user.email,
                moderated_date: new Date().toISOString(),
            });
            const rating = await recompute(db, review.restaurant_id);
            return json({ review: updated, rating });
        }

        if (action === 'recompute') {
            const rid = typeof body.restaurant_id === 'string' ? body.restaurant_id : '';
            const ids = rid ? [rid] : ((await db.Restaurant.list(null, 1000)) || []).map(r => r.id);
            const results = [];
            for (const id of ids) results.push(await recompute(db, id));
            return json({ results });
        }

        return json({ error: `Unknown action: ${action}` }, 400);
    } catch (error) {
        console.error('[reviews] error:', error?.message || error);
        return json({ error: 'Could not save that. Please try again.' }, 500);
    }
});
