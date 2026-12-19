/**
 * Browser side of the reviews function (base44/functions/reviews).
 *
 * The Review table only takes writes from admins, so every screen leaves,
 * replies to, reports and moderates reviews through these helpers. The
 * restaurant's star rating is recalculated on the server after each change.
 */
import { base44 } from '@/api/base44Client';

export const REVIEW_WINDOW_DAYS = 14;
const DONE = ['delivered', 'collected'];

async function call(payload) {
    let data;
    try {
        const res = await base44.functions.invoke('reviews', payload);
        data = res?.data ?? res;
    } catch (e) {
        const msg = e?.response?.data?.error || e?.data?.error || e?.message;
        throw new Error(msg && !/status code/i.test(msg) ? msg : 'Something went wrong. Please try again.');
    }
    if (data?.error) throw new Error(data.error);
    return data;
}

/** Can this order be offered a Review button (the server checks again)? */
export function canReview(order, myReviews = []) {
    if (!order || !DONE.includes(order.status)) return false;
    const placed = new Date(order.created_date).getTime();
    if (!Number.isFinite(placed) || Date.now() - placed > REVIEW_WINDOW_DAYS * 86400000) return false;
    return !myReviews.some(r => r.order_id === order.id);
}

export const publicReviews = async (restaurantId, limit = 50) =>
    (await call({ action: 'public_list', restaurant_id: restaurantId, limit })).reviews || [];
export const myReviews = async () => (await call({ action: 'my_reviews' })).reviews || [];
export const submitReview = (orderId, rating, reviewText) =>
    call({ action: 'submit', order_id: orderId, rating, review_text: reviewText });
export const respondToReview = async (id, response) => (await call({ action: 'respond', id, response })).review;
export const reportReview = async (id, reason) => (await call({ action: 'report', id, reason })).review;
export const moderateReview = (id, status, reason) => call({ action: 'moderate', id, status, reason });
export const recomputeRatings = (restaurantId) => call({ action: 'recompute', restaurant_id: restaurantId });
