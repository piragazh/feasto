/**
 * This till's next order number (pos-order-number.js), for a counter sale and for
 * an order sent to a table alike.
 *
 * Table orders used to be numbered by the server while the till counted its own
 * sales: a table took P-003 from the server, and the next counter sale was P-003
 * as well, in the same kitchen (live test at PK STORE, 28 Dec 2026).
 */
import { base44 } from '@/api/base44Client';
import { getRestaurantTimeZone } from '@/lib/region';
import { nextTillNumber, seedTillNumber } from '@/lib/pos-order-number';

const seeded = new Map();   // till -> promise, once per till per session
const till = (restaurant, restaurantId, terminal) => ({ restaurantId, terminal, timeZone: getRestaurantTimeZone(restaurant) });

/** Top the count up from the day's saved orders. Call when the till opens; never throws. */
export function readyTillNumbers({ restaurant, restaurantId, terminal }) {
    if (!restaurantId) return Promise.resolve();
    const key = `${restaurantId}:${terminal ?? 1}`;
    if (!seeded.has(key)) {
        seeded.set(key, base44.entities.Order.filter({ restaurant_id: restaurantId, order_source: 'pos' }, '-created_date', 100)
            .then((orders) => { seedTillNumber({ ...till(restaurant, restaurantId, terminal), orders }); })
            .catch(() => { seeded.delete(key); }));
    }
    return seeded.get(key);
}

/** Orders just read from the server: keeps the count above another device set up as this same till. */
export const noteTillNumbers = ({ restaurant, restaurantId, terminal, orders }) => { if (restaurantId && orders?.length) seedTillNumber({ ...till(restaurant, restaurantId, terminal), orders }); };

/** The next number, straight away: the receipt prints as the money is taken. */
export const takeTillNumber = ({ restaurant, restaurantId, terminal }) => nextTillNumber(till(restaurant, restaurantId, terminal));
