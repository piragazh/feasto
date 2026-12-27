/**
 * When a sale was made. An order kept on a till with no connection is created
 * on the server when it syncs, which can be hours later or the next day - so
 * created_date is when it arrived, not when it was taken.
 *
 * On its own, with no imports: the kitchen board's rules use it too.
 */
export const saleTime = (order) => (order?.offline_created && order.offline_created_at) || order?.created_date || null;
