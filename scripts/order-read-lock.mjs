#!/usr/bin/env node
/**
 * order-read-lock.mjs - switch the Order / RestaurantTable READ rules on or off.
 *
 *   node scripts/order-read-lock.mjs --show    print the current read rules
 *   node scripts/order-read-lock.mjs --apply   lock reads (live as soon as the entity syncs)
 *   node scripts/order-read-lock.mjs --undo    open reads again (writes stay admin-only)
 *
 * Who can read once locked:
 *   Order:           admins; staff of the order's restaurant (user.restaurant_ids);
 *                    the customer (order customer_email = account email, or the creator);
 *                    the assigned driver; drivers of that restaurant for unassigned
 *                    'preparing' orders (to accept them).
 *   RestaurantTable: admins; staff of that restaurant.
 *   Guests use the guestOrders function (texted code); the QR page uses restaurantData table_info.
 *
 * user.restaurant_ids / driver_record_id / driver_restaurant_ids are locked User fields that
 * only the server sets (restaurantData sync_my_access / sync_access), so nobody can add a
 * restaurant to their own list. Every branch also requires its field to be non-empty, because
 * an empty user value would otherwise match records whose field is empty (e.g. walk-in orders
 * with no customer email, for a visitor with no email).
 */
import fs from 'node:fs';

const ADMIN = { user_condition: { role: 'admin' } };
const set = (field, value) => ({ $and: [{ [field]: value }, { [field]: { $ne: null } }] });

export const ORDER_READ = {
    $or: [
        ADMIN,
        set('data.restaurant_id', { $in: '{{user.data.restaurant_ids}}' }),
        set('data.customer_email', '{{user.email}}'),
        set('created_by_id', '{{user.id}}'),
        set('data.driver_id', '{{user.data.driver_record_id}}'),
        { $and: [
            { 'data.restaurant_id': { $in: '{{user.data.driver_restaurant_ids}}' } },
            { 'data.restaurant_id': { $ne: null } },
            { 'data.status': 'preparing' },
            { 'data.driver_id': null },
        ] },
    ],
};
export const TABLE_READ = { $or: [ADMIN, set('data.restaurant_id', { $in: '{{user.data.restaurant_ids}}' })] };

const FILES = { Order: ['base44/entities/Order.jsonc', ORDER_READ], RestaurantTable: ['base44/entities/RestaurantTable.jsonc', TABLE_READ] };
const mode = process.argv[2] || '--show';
if (import.meta.url === `file://${process.argv[1]}`) {
    for (const [name, [file, rule]] of Object.entries(FILES)) {
        const j = JSON.parse(fs.readFileSync(file, 'utf8'));
        j.rls = j.rls || {};
        if (mode === '--apply') j.rls.read = rule;
        else if (mode === '--undo') delete j.rls.read;
        else if (mode !== '--show') { console.error('use --show, --apply or --undo'); process.exit(1); }
        // Writes must stay admin-only whatever happens to reads.
        for (const op of ['create', 'update', 'delete']) {
            if (JSON.stringify(j.rls[op]) !== JSON.stringify(ADMIN)) { console.error(`${name}.${op} is not admin-only - stopping`); process.exit(1); }
        }
        if (mode !== '--show') fs.writeFileSync(file, JSON.stringify(j, null, 2) + '\n');
        console.log(`${name}: read ${j.rls.read ? 'LOCKED' : 'open'}${mode === '--show' && j.rls.read ? ' ' + JSON.stringify(j.rls.read) : ''}`);
    }
}
