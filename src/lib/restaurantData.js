/**
 * Browser side of the restaurantData function (base44/functions/restaurantData).
 *
 * Menu items, coupons, staff and pay rates are written through the server,
 * which checks that the signed-in account manages that restaurant. Writing
 * them straight to the entity is refused once their access rules are locked -
 * so every screen goes through these helpers rather than base44.entities.
 *
 * Staff records come back WITHOUT pin / pin_hash / pin_salt; `has_pin` says
 * whether a PIN is set. A `pin` sent in a staff write is hashed on the server.
 */
import { base44 } from '@/api/base44Client';
import { staffErrorMessage } from '@/lib/function-errors';

async function call(payload) {
    try {
        const res = await base44.functions.invoke('restaurantData', payload);
        const data = res?.data ?? res;
        if (data?.error) throw new Error(data.error);
        return data;
    } catch (e) {
        // The server's own words ("You do not manage this restaurant",
        // "PIN must be 4 digits"), not "Request failed with status code 403".
        const err = new Error(staffErrorMessage(e, 'Could not save that change'));
        err.cause = e;
        throw err;
    }
}

export const createRecord = async (entity, data) => (await call({ action: 'write', entity, op: 'create', data })).record;
export const updateRecord = async (entity, id, data) => (await call({ action: 'write', entity, op: 'update', id, data })).record;
export const deleteRecord = async (entity, id) => call({ action: 'write', entity, op: 'delete', id });
export const bulkCreateRecords = async (entity, items) => (await call({ action: 'write', entity, op: 'bulkCreate', items })).records;

/** Item numbers for many menu items at once: [{ id, menu_item_no }]. All of them, or none if one is refused. */
export const numberMenu = async (restaurantId, numbers) => call({ action: 'number_menu', restaurant_id: restaurantId, numbers });

/** Staff of a restaurant, without PIN data. */
export const listStaff = async (restaurantId, { activeOnly = false } = {}) =>
    (await call({ action: 'list_staff', restaurant_id: restaurantId, active_only: activeOnly })).staff || [];

/** The signed-in account's own staff records (matched on its email). */
export const myStaffRecords = async () => (await call({ action: 'my_staff' })).staff || [];

/** What MealDrop charges this restaurant (its managers and admins). */
export const commissionTerms = async (restaurantId) =>
    (await call({ action: 'commission_terms', restaurant_id: restaurantId })).terms;

export const listPayRates = async (restaurantId) =>
    (await call({ action: 'list_pay_rates', restaurant_id: restaurantId })).rates || [];

/** A restaurant's coupons (managers), optionally with the platform-wide ones. */
export const listCoupons = async (restaurantId, { includeGlobal = false } = {}) =>
    (await call({ action: 'list_coupons', restaurant_id: restaurantId, include_global: includeGlobal })).coupons || [];

/** Public: the coupon(s) with exactly this code - for the checkout. No account needed. */
export const lookupCouponByCode = async (code) =>
    (await call({ action: 'lookup_coupon', code })).coupons || [];

/** Public: specific coupons by id - for a screen's coupon advert. */
export const lookupCouponsByIds = async (ids) =>
    (await call({ action: 'lookup_coupon', ids })).coupons || [];

/** The till's customer lookup (phone orders). */
export const findCustomers = async (restaurantId, { phone, limit } = {}) =>
    (await call({ action: 'find_customers', restaurant_id: restaurantId, phone, limit })).customers || [];

/** Wake the function when a till or kitchen screen opens, so the first bump isn't slow. */
export const warmRestaurantData = () => { base44.functions.invoke('restaurantData', { warmup: true }).catch(() => {}); };

/** Count a download of a file MealDrop shared with restaurants. Never throws. */
export const countSharedFileDownload = (id) => { call({ action: 'count_shared_file_download', id }).catch(() => {}); };
