import { restaurantOpenNow } from './restaurant-open.js';

const toRad = (deg) => (deg * Math.PI) / 180;

export function milesBetween(a, b) {
    const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 3959 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

const canOrderToday = ({ open, opensAt }) => open || opensAt !== null;
const cuisines = (r) => (r.cuisine_types?.length ? r.cuisine_types : r.cuisine_type ? [r.cuisine_type] : []);

/** The home page list: matching shops, then by the chosen order. Shops done for the
 * day go last; one that opens later today keeps its place, since customers can order ahead. */
export function homeList(restaurants, { search = '', cuisine = '', sortBy = 'rating', location = null, menuItems = [], now = new Date() } = {}) {
    const q = search.trim().toLowerCase();
    const withDish = new Set(q.length >= 2
        ? menuItems.filter((i) => i.name?.toLowerCase().includes(q)).map((i) => i.restaurant_id)
        : []);
    const by = {
        rating: (a, b) => (b.rating || 0) - (a.rating || 0),
        delivery_fee: (a, b) => (a.delivery_fee || 0) - (b.delivery_fee || 0),
        distance: (a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity) || 0,
    }[sortBy] || (() => 0);

    return restaurants
        .filter((r) => (!cuisine || cuisines(r).includes(cuisine))
            && (!q || r.name?.toLowerCase().includes(q) || cuisines(r).some((c) => c.toLowerCase().includes(q)) || withDish.has(r.id)))
        .map((r) => ({
            ...r,
            today: canOrderToday(restaurantOpenNow(r, now)),
            distance: location && r.latitude && r.longitude ? milesBetween(location, { lat: r.latitude, lng: r.longitude }) : null,
        }))
        .sort((a, b) => Number(b.today) - Number(a.today) || by(a, b));
}
