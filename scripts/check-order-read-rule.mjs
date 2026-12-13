#!/usr/bin/env node
/**
 * check-order-read-rule.mjs - evaluates the exact Order / RestaurantTable read rules from
 * order-read-lock.mjs against each kind of person, before they go live.
 *
 * The platform resolves a missing user value to null. Its docs say a null then matches
 * records whose field is also empty; to be safe every case is checked under that reading
 * AND under "null matches nothing", and must come out the same.
 */
import { ORDER_READ, TABLE_READ } from './order-read-lock.mjs';

const get = (rec, key) => (key.startsWith('data.') ? rec.data[key.slice(5)] : rec[key]);
const isEmpty = (v) => v === null || v === undefined;
function resolve(v, user) {
    if (typeof v !== 'string') return v;
    const m = /^\{\{user\.(data\.)?([a-z_]+)\}\}$/.exec(v);
    if (!m) return v;
    const val = m[1] ? user?.data?.[m[2]] : user?.[m[2]];
    return val === undefined ? null : val;
}
function test(rule, rec, user, nullMode) {
    if ('$or' in rule) return rule.$or.some(r => test(r, rec, user, nullMode));
    if ('$and' in rule) return rule.$and.every(r => test(r, rec, user, nullMode));
    if ('user_condition' in rule) return Object.entries(rule.user_condition).every(([k, v]) => user?.[k] === v);
    return Object.entries(rule).every(([key, cond]) => {
        const field = get(rec, key);
        if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
            if ('$ne' in cond) return isEmpty(cond.$ne) ? !isEmpty(field) : field !== cond.$ne;
            if ('$in' in cond) {
                const list = resolve(cond.$in, user);
                if (list === null) return nullMode === 'empty-matches-empty' ? isEmpty(field) : false;
                return Array.isArray(list) && list.includes(field);
            }
            throw new Error('unsupported ' + JSON.stringify(cond));
        }
        // A literal null in the rule means "field is empty"; only a user value that
        // resolved to null follows the two readings above.
        if (cond === null) return isEmpty(field);
        const want = resolve(cond, user);
        if (want === null) return nullMode === 'empty-matches-empty' ? isEmpty(field) : false;
        return field === want;
    });
}

const order = (o) => ({ id: o.id, created_by_id: o.created_by_id ?? 'svc-1', data: o });
const ORDERS = [
    order({ id: 'online', restaurant_id: 'r1', customer_email: 'amy@x.test', status: 'preparing' }),
    order({ id: 'walkin', restaurant_id: 'r1', customer_email: null, status: 'completed' }),
    order({ id: 'walkin2', restaurant_id: 'r1', status: 'preparing' }),
    order({ id: 'other', restaurant_id: 'r2', customer_email: 'bob@x.test', status: 'preparing' }),
    order({ id: 'mine-driving', restaurant_id: 'r2', customer_email: 'cat@x.test', status: 'out_for_delivery', driver_id: 'd1' }),
    order({ id: 'noid', restaurant_id: null, customer_email: null, status: 'pending', created_by_id: null }),
];
const TABLES = [{ id: 't1', data: { restaurant_id: 'r1' } }, { id: 't2', data: { restaurant_id: 'r2' } }, { id: 't0', data: { restaurant_id: null } }];

const PEOPLE = {
    anonymous: [null, [], []],
    admin: [{ id: 'a', email: 'owner@md.test', role: 'admin', data: {} }, ORDERS.map(o => o.id), TABLES.map(t => t.id)],
    'manager of r1': [{ id: 'm', email: 'mgr@r1.test', role: 'user', data: { restaurant_ids: ['r1'] } }, ['online', 'walkin', 'walkin2'], ['t1']],
    'manager not yet synced': [{ id: 'm2', email: 'new@r1.test', role: 'user', data: {} }, [], []],
    'manager with empty list': [{ id: 'm3', email: 'gone@r1.test', role: 'user', data: { restaurant_ids: [] } }, [], []],
    'customer amy': [{ id: 'c', email: 'amy@x.test', role: 'user', data: {} }, ['online'], []],
    'customer with no orders': [{ id: 'z', email: 'zed@x.test', role: 'user', data: {} }, [], []],
    'driver d1 (r2)': [{ id: 'd', email: 'drv@x.test', role: 'user', data: { driver_record_id: 'd1', driver_restaurant_ids: ['r2'] } }, ['other', 'mine-driving'], []],
    'service account itself': [{ id: 'svc-1', email: 'svc@x.test', role: 'user', data: {} }, ['online', 'walkin', 'walkin2', 'other', 'mine-driving'], []],
};

let bad = 0, total = 0;
for (const mode of ['empty-matches-empty', 'null-matches-nothing']) {
    for (const [who, [user, wantOrders, wantTables]] of Object.entries(PEOPLE)) {
        if (who === 'service account itself') continue; // service-role calls skip rules entirely
        const gotO = ORDERS.filter(o => test(ORDER_READ, o, user, mode)).map(o => o.id);
        const gotT = TABLES.filter(t => test(TABLE_READ, t, user, mode)).map(t => t.id);
        const ok = gotO.join() === wantOrders.join() && gotT.join() === wantTables.join();
        total++; if (!ok) bad++;
        console.log(`  ${ok ? '✓' : '✗'}  [${mode}] ${who}: orders ${gotO.join(',') || '-'} | tables ${gotT.join(',') || '-'}${ok ? '' : `  (expected ${wantOrders.join(',') || '-'} | ${wantTables.join(',') || '-'})`}`);
    }
}
console.log(`\n  ${total - bad}/${total} correct`);
process.exit(bad ? 1 : 0);
