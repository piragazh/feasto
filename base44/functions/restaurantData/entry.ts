/**
 * restaurantData - every browser write to a restaurant's menu, coupons, staff
 * and pay rates, and the staff list without PIN data.
 *
 * WHY
 *   MenuItem, Coupon, StaffMember and StaffPayRate had no data-access rules,
 *   which on Base44 means anyone - signed in or not - could read and change
 *   them directly: set a menu price to 0, create a 100% coupon, make
 *   themselves a manager-role staff member, or read every staff PIN hash
 *   (a 4-digit PIN falls to 10,000 guesses offline). The rules can't express
 *   "managers of THIS restaurant", so the writes come here instead, where the
 *   caller's RestaurantManager record is checked (that table is admin-write
 *   only, so nobody can grant themselves a restaurant). Once this is live the
 *   four tables are locked to admins for writes, and StaffMember / StaffPayRate
 *   for reads too.
 *
 * WHO
 *   An admin: any restaurant. Anyone else: only restaurants listed on their
 *   own active RestaurantManager record. A global coupon (no restaurant) is
 *   admin-only.
 *
 * PINS
 *   A PIN sent with a staff record is hashed here (salted PBKDF2, the same as
 *   posVerifyStaffPin) and never stored as text. The POS staff editor used to
 *   save it in the legacy plaintext field until that person's first sign-in.
 *   Staff records go back to the browser WITHOUT pin, pin_hash or pin_salt;
 *   has_pin says whether one is set.
 *
 * ACTIONS
 *   list_staff      { restaurant_id, active_only? }
 *   my_staff        { }                       - the caller's own staff records (by email)
 *   list_pay_rates  { restaurant_id }
 *   write           { entity, op, id?, data?, items? }
 *                   entity: MenuItem | Coupon | StaffMember | StaffPayRate
 *                   op:     create | update | delete | bulkCreate (MenuItem only)
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

const PBKDF2_ITERATIONS = 100000;   // must match posVerifyStaffPin

const OPS = {
    MenuItem:     ['create', 'update', 'delete', 'bulkCreate'],
    Coupon:       ['create', 'update', 'delete'],
    StaffMember:  ['create', 'update', 'delete'],
    StaffPayRate: ['create', 'update', 'delete'],
};
// Never taken from the browser.
const SYSTEM_FIELDS = ['id', 'created_date', 'updated_date', 'created_by', 'created_by_id', 'is_sample'];
const STAFF_SECRET_FIELDS = ['pin', 'pin_hash', 'pin_salt', 'pin_failed_attempts', 'pin_locked_until', 'has_pin'];
const MAX_BULK = 500;

function toHex(buf) {
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}
function randomSalt() {
    return toHex(crypto.getRandomValues(new Uint8Array(16)));
}
async function hashPin(pin, salt) {
    const key = await crypto.subtle.importKey(
        'raw', new TextEncoder().encode(String(pin)), { name: 'PBKDF2' }, false, ['deriveBits'],
    );
    const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
        key, 256,
    );
    return toHex(bits);
}

/** A staff record as the browser may see it. */
function safeStaff(s) {
    if (!s) return s;
    const { pin, pin_hash, pin_salt, pin_failed_attempts, pin_locked_until, ...rest } = s;
    return { ...rest, has_pin: !!(pin_hash || pin), locked: !!(pin_locked_until && new Date(pin_locked_until) > new Date()) };
}

function clean(entity, data) {
    const out = {};
    for (const [k, v] of Object.entries(data && typeof data === 'object' ? data : {})) {
        if (SYSTEM_FIELDS.includes(k)) continue;
        if (entity === 'StaffMember' && STAFF_SECRET_FIELDS.includes(k)) continue;
        out[k] = v;
    }
    return out;
}

/** The PIN part of a staff write: '' or absent = leave as it is. */
async function pinFields(rawPin) {
    if (rawPin === undefined || rawPin === null || rawPin === '') return { ok: true, fields: {} };
    const pin = String(rawPin);
    if (!/^\d{4}$/.test(pin)) return { ok: false, error: 'PIN must be 4 digits' };
    const salt = randomSalt();
    return {
        ok: true,
        fields: { pin_hash: await hashPin(pin, salt), pin_salt: salt, pin: null, pin_failed_attempts: 0, pin_locked_until: null },
    };
}

const deny = (msg = 'You do not manage this restaurant') => Response.json({ error: msg }, { status: 403 });

Deno.serve(async (req) => {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 });
    try {
        const base44 = createClientFromRequest(req);
        const user = await base44.auth.me().catch(() => null);
        if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

        const body = await req.json().catch(() => ({}));
        const { action } = body || {};
        const db = base44.asServiceRole.entities;

        // Restaurants this caller may change. null = all (admin).
        let scope = null;
        if (user.role !== 'admin') {
            const managers = await db.RestaurantManager.filter({ user_email: user.email, is_active: true });
            scope = new Set((managers || []).flatMap(m => m.restaurant_ids || []));
        }
        const may = (rid) => !!rid && (scope === null || scope.has(rid));

        // ── reads ────────────────────────────────────────────────────────────
        if (action === 'list_staff') {
            const { restaurant_id, active_only } = body;
            if (!may(restaurant_id)) return deny();
            const q = { restaurant_id };
            if (active_only) q.is_active = true;
            const rows = await db.StaffMember.filter(q);
            return Response.json({ staff: (rows || []).map(safeStaff) });
        }

        if (action === 'my_staff') {
            // The caller's own staff records, matched on their sign-in email
            // (the KDS uses this to pick up who is signed in at a station).
            const rows = user.email ? await db.StaffMember.filter({ email: user.email, is_active: true }) : [];
            return Response.json({ staff: (rows || []).map(safeStaff) });
        }

        if (action === 'list_pay_rates') {
            const { restaurant_id } = body;
            if (!may(restaurant_id)) return deny();
            return Response.json({ rates: (await db.StaffPayRate.filter({ restaurant_id })) || [] });
        }

        // ── writes ───────────────────────────────────────────────────────────
        if (action !== 'write') return Response.json({ error: `Unknown action: ${action}` }, { status: 400 });

        const { entity, op, id } = body;
        if (!OPS[entity] || !OPS[entity].includes(op)) {
            return Response.json({ error: `Not allowed: ${op} on ${entity}` }, { status: 400 });
        }
        const table = db[entity];
        // A coupon with no restaurant applies everywhere: platform (admin) only.
        const mayRecord = (rid) => (entity === 'Coupon' && !rid) ? scope === null : may(rid);
        const out = (rec) => (entity === 'StaffMember' ? safeStaff(rec) : rec);

        if (op === 'bulkCreate') {
            const items = Array.isArray(body.items) ? body.items : [];
            if (!items.length) return Response.json({ error: 'Nothing to create' }, { status: 400 });
            if (items.length > MAX_BULK) return Response.json({ error: `At most ${MAX_BULK} items at a time` }, { status: 400 });
            const rows = items.map(it => clean(entity, it));
            if (rows.some(r => !mayRecord(r.restaurant_id))) return deny();
            const created = await table.bulkCreate(rows);
            return Response.json({ records: created || [], count: rows.length });
        }

        if (op === 'create') {
            const data = clean(entity, body.data);
            if (!mayRecord(data.restaurant_id)) return deny();
            if (entity === 'StaffMember') {
                const p = await pinFields(body.data?.pin);
                if (!p.ok) return Response.json({ error: p.error }, { status: 400 });
                Object.assign(data, p.fields);
            }
            const created = await table.create(data);
            return Response.json({ record: out(created) });
        }

        // update / delete: the record's own restaurant decides
        if (!id) return Response.json({ error: 'id is required' }, { status: 400 });
        const existing = (await table.filter({ id }))?.[0];
        if (!existing) return Response.json({ error: 'Not found' }, { status: 404 });
        if (!mayRecord(existing.restaurant_id)) return deny();

        if (op === 'delete') {
            await table.delete(id);
            return Response.json({ deleted: true, id });
        }

        const data = clean(entity, body.data);
        // Moving a record to another restaurant needs access to that one too.
        if ('restaurant_id' in data && data.restaurant_id !== existing.restaurant_id && !mayRecord(data.restaurant_id)) {
            return deny('You do not manage the restaurant you are moving this to');
        }
        if (entity === 'StaffMember') {
            const p = await pinFields(body.data?.pin);
            if (!p.ok) return Response.json({ error: p.error }, { status: 400 });
            Object.assign(data, p.fields);
        }
        const updated = await table.update(id, data);
        return Response.json({ record: out(updated) });
    } catch (error) {
        console.error('[restaurantData] error:', error?.message || error);
        return Response.json({ error: 'Could not save that change. Please try again.' }, { status: 500 });
    }
});
