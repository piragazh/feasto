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
 *   list_coupons    { restaurant_id, include_global? }  - a restaurant's coupons (and platform ones)
 *   find_customers  { restaurant_id, phone?, limit? }   - the till's phone-order customer lookup
 *   lookup_coupon   { code } or { ids: [] }             - PUBLIC (guest checkout, screens): only the
 *                   coupons asked for, by exact code or id, never a list
 *   write           { entity, op, id?, data?, items? }
 *                   entity: MenuItem | Coupon | StaffMember | StaffPayRate | Order | RestaurantTable | Customer
 *                           | Promotion | MealDeal | DeliveryZone
 *                           | NotificationTemplate | RestaurantMessage (update/delete)
 *                           | Screen | MediaFile | PromotionalContent | MediaWallContent | MediaWallPlaylist
 *                           | LayoutTemplate | WidgetConfiguration | WidgetLayout
 *   count_shared_file_download { id }  - a restaurant opened a shared file
 *   table_info      { restaurant_id, table_id }  - public: a QR table's number and state
 *   sync_my_access  {}                 - copy my manager/driver access onto my account
 *   sync_access     { email }          - admin: the same for another account
 *                   op:     create | update | delete | bulkCreate (MenuItem, Screen)
 *                   Order: update only (orders are created by the order functions)
 *
 * Stage 3 (orders, tables, customers, coupon reads): every browser write to an
 * order, a table or a customer comes here too, so those tables can refuse
 * direct writes from anyone but an admin.
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

const PBKDF2_ITERATIONS = 100000;   // must match posVerifyStaffPin

const OPS = {
    MenuItem:        ['create', 'update', 'delete', 'bulkCreate'],
    Coupon:          ['create', 'update', 'delete'],
    StaffMember:     ['create', 'update', 'delete'],
    StaffPayRate:    ['create', 'update', 'delete'],
    Order:           ['update'],
    RestaurantTable: ['create', 'update', 'delete'],
    Customer:        ['create', 'update'],
    // Money set by the restaurant: discounts, bundle prices and delivery fees.
    Promotion:       ['create', 'update', 'delete'],
    MealDeal:        ['create', 'update', 'delete'],
    DeliveryZone:    ['create', 'update', 'delete'],
    // A restaurant's own message templates and its copy of platform messages
    // (read / delete). Review replies go through the reviews function, which
    // only lets a restaurant change its reply - never the stars, words or status.
    NotificationTemplate: ['create', 'update', 'delete'],
    RestaurantMessage:    ['update', 'delete'],
    // Screen Studio: a restaurant's own screens, media, ads, playlists,
    // templates and widgets. Platform templates (no restaurant) stay admin-only.
    Screen:               ['create', 'update', 'delete', 'bulkCreate'],
    MediaFile:            ['create', 'update', 'delete'],
    PromotionalContent:   ['create', 'update', 'delete'],
    MediaWallContent:     ['create', 'update', 'delete'],
    MediaWallPlaylist:    ['create', 'update', 'delete'],
    LayoutTemplate:       ['create', 'update', 'delete'],
    WidgetConfiguration:  ['create', 'update', 'delete'],
    WidgetLayout:         ['create', 'update', 'delete'],
};
// What a public coupon lookup may return: enough for the checkout's own checks
// and a screen's coupon advert, nothing about who used it.
const PUBLIC_COUPON_FIELDS = ['id', 'code', 'description', 'restaurant_id', 'discount_type', 'discount_value',
    'free_item_name', 'minimum_order', 'max_discount', 'valid_from', 'valid_until', 'expires_at', 'usage_limit',
    'usage_count', 'per_customer_limit', 'stackable', 'is_active', 'loyalty_owner'];
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o && k in o).map(k => [k, o[k]]));
// Never taken from the browser.
const SYSTEM_FIELDS = ['id', 'created_date', 'updated_date', 'created_by', 'created_by_id', 'is_sample'];
const STAFF_SECRET_FIELDS = ['pin', 'pin_hash', 'pin_salt', 'pin_failed_attempts', 'pin_locked_until', 'has_pin'];
const MAX_BULK = 500;

// SYNC RULE: identical to src/lib/item-number.js (15 = 015, P5 = p-5).
const numberKey = (value) => String(value ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^0+(?=.)/, '');
/** An item number is typed at the till to ring the item in, so two items can't share one. */
async function itemNumberProblem(db, number, restaurantId, id) {
    const key = numberKey(number);
    if (!key) return null;
    const other = ((await db.MenuItem.filter({ restaurant_id: restaurantId })) || []).find((i) => i.id !== id && numberKey(i.menu_item_no) === key);
    return other ? { error: `${other.name} already has the number ${other.menu_item_no}. Give this item another one.`, status: 409 } : null;
}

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

/**
 * A staff number is what people type to sign in, so it is theirs alone, and only
 * digits: the sign-in pad has nothing else. Two people with one number meant the
 * second was signed in as the first, and their sales and voids went to them.
 * Trims it in place. Returns what is wrong, or null.
 */
async function staffNumberProblem(db, data, restaurantId, existing) {
    if (!('staff_number' in data)) return null;
    data.staff_number = String(data.staff_number ?? '').trim();
    const number = data.staff_number;
    if (!number || number === String(existing?.staff_number ?? '').trim()) return null;
    if (!/^\d{3,6}$/.test(number)) return { status: 400, error: 'A staff number is 3 to 6 digits: staff type it on a number pad.' };
    const others = (await db.StaffMember.filter({ restaurant_id: restaurantId }) || []).filter((s) => s.id !== existing?.id);
    const holder = others.find((s) => String(s.staff_number ?? '').trim() === number);
    if (!holder) return null;
    const taken = new Set(others.map((s) => String(s.staff_number ?? '').trim()));
    let free = Number(number) + 1;
    while (taken.has(String(free).padStart(number.length, '0'))) free += 1;
    return { status: 409, error: `Number ${number} is already ${holder.full_name || "someone else's"}${holder.full_name ? "'s" : ''}. Choose another, for example ${String(free).padStart(number.length, '0')}.` };
}

/** Managers approve voids, discounts and refunds with their PIN. One without a PIN could be signed in as by anybody. */
const managerNeedsPin = (after) => after.role === 'manager' && after.is_active !== false && !after.pin_hash && !after.pin;
const MANAGER_PIN_ERROR = 'A manager needs a 4-digit PIN: it is what approves voids and refunds. Add one and save again.';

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

// ── Paid orders ───────────────────────────────────────────────────────────────
// Setting an order to 'cancelled' or 'refunded' does not move any money, but three
// cancel buttons and Order History's refund did exactly that, so customers were told
// they had been refunded and never were. Every order change made in a browser comes
// through here, so this is where a paid order is sent the proper way instead:
// rejectOrderWithRefund and approveRefund, which refund through Stripe.
const paidThroughStripe = (o) => ['card', 'apple_pay', 'google_pay'].includes(o?.payment_method)
    && String(o?.payment_intent_id || '').startsWith('pi_');
// What payouts and commission are worked out from: set at checkout, then only by the
// server's own refund and edit functions.
const ORDER_MONEY = ['total', 'subtotal', 'discount', 'delivery_fee', 'small_order_surcharge', 'payment_method',
    'payment_intent_id', 'order_source', 'refund_paid_by', 'stripe_fee', 'kiosk_scan_to_pay', 'platform_commission_amount', 'restaurant_earnings'];
const same = (a, b) => (a ?? null) === (b ?? null) || (typeof a === 'number' && Math.abs(a - Number(b)) < 0.005);

/** null = go ahead with the ordinary update; otherwise the finished Response. */
async function paidOrderChange(base44, order, data, user) {
    const stripePaid = paidThroughStripe(order);
    if (!stripePaid && String(order.order_source || 'online') !== 'online') return null;

    const changed = ORDER_MONEY.filter((f) => f in data && !same(order[f], data[f]));
    if (changed.length) {
        console.error(`[SECURITY] ${user?.email} tried to change ${changed.join(', ')} on order ${order.id}`);
        return Response.json({ error: "An online order's price and payment details can't be changed." }, { status: 403 });
    }
    if (!stripePaid) return null;

    const to = data.status;
    const via = async (fn, body) => {
        try {
            const res = await base44.asServiceRole.functions.invoke(fn, { ...body, aiCoreKey: Deno.env.get('AI_CORE_API_KEY'), actor: user?.email });
            return res?.data || {};
        } catch (e) {
            const d = e?.data ?? e?.response?.data ?? {};
            return { failed: true, error: d.message || d.error || 'The refund could not be made. Please try again.' };
        }
    };
    const finish = async (r) => {
        if (r.failed || r.success === false) return Response.json({ error: r.error || r.message || 'The refund could not be made. Please try again.' }, { status: 502 });
        const record = (await base44.asServiceRole.entities.Order.filter({ id: order.id }))?.[0];
        return Response.json({ record, refunded: r.refunded === true });
    };
    if (to === 'cancelled' && order.status !== 'cancelled') {
        return finish(await via('rejectOrderWithRefund', { order_id: order.id, rejection_reason: String(data.rejection_reason || 'Cancelled by the restaurant') }));
    }
    if (to === 'refunded' && order.status !== 'refunded') {
        return finish(await via('approveRefund', { order_id: order.id, refund: { amount: data.refund_amount ?? order.total, items: data.refunded_items, reason: data.refund_reason } }));
    }
    if (['refunded', 'cancelled'].includes(order.status) && to && to !== order.status) {
        return Response.json({ error: `This order's card payment has already gone back to the customer, so it can't be reopened.` }, { status: 409 });
    }
    if (('payment_status' in data && !same(order.payment_status, data.payment_status))
        || ('refund_amount' in data && !same(order.refund_amount, data.refund_amount))) {
        return Response.json({ error: "A card order's payment details can't be changed." }, { status: 403 });
    }
    return null;
}

/**
 * Who marked an order refunded, or undid it. Orders paid by card online are recorded by
 * approveRefund; this covers the rest (cash, card machine), where only the status changes.
 */
async function recordRefundChange(base44, before, data, user) {
    const refunded = data.status === 'refunded' && before.status !== 'refunded';
    const undone = before.status === 'refunded' && !!data.status && data.status !== 'refunded';
    if (!refunded && !undone) return;
    const amount = Number((refunded ? data.refund_amount : before.refund_amount) ?? before.total) || 0;
    try {
        await base44.asServiceRole.entities.PosAuditLog.create({
            restaurant_id: before.restaurant_id,
            action: refunded ? 'order.refund' : 'order.refund_undone',
            outcome: 'allowed',
            staff_name: user?.email,
            order_id: before.id,
            amount,
            reason: String((refunded && data.refund_reason) || '').slice(0, 500) || undefined,
            detail: [
                `Order #${String(before.id).slice(-6)}`,
                `Paid by ${String(before.payment_method || 'unknown').replace(/_/g, ' ')}`,
                refunded ? 'To be paid back by the restaurant' : 'Refund undone',
            ].join(' · '),
        });
    } catch (e) {
        // The order is already saved: never report that as failed because of the record.
        console.warn('[AUDIT] Could not save the refund record:', e?.message);
    }
}

/** A phone number as orders may hold it: 07700…, +447700…, 447700… (UK and Sri Lanka). */
function phoneSpellings(raw) {
    const digits = String(raw).replace(/\D/g, '').replace(/^00/, '');
    const local = /^(44|94)\d{9,10}$/.test(digits) ? digits.slice(2) : digits.replace(/^0/, '');
    return [...new Set([String(raw).trim(), digits, `0${local}`, ...['44', '94'].flatMap((cc) => [`+${cc}${local}`, `${cc}${local}`])])];
}

const deny = (msg = 'You do not manage this restaurant') => Response.json({ error: msg }, { status: 403 });

const sameList = (a, b) => {
    const x = [...new Set(a || [])].sort(), y = [...new Set(b || [])].sort();
    return x.length === y.length && x.every((v, i) => v === y[i]);
};

/** Copy an account's restaurants (active manager records) and driver record onto its user. */
async function syncAccess(db, u) {
    // Emails are compared without case (records were typed by hand: "Piragazh@…" vs "piragazh@…").
    // Both tables are small (one row per manager / driver), so read them whole.
    const me = String(u.email || '').trim().toLowerCase();
    if (!me) return { synced: false, reason: 'no email' };
    const same = (e) => String(e || '').trim().toLowerCase() === me;
    const managers = ((await db.RestaurantManager.filter({}).catch(() => [])) || []).filter(m => same(m.user_email));
    const restaurant_ids = [...new Set(managers.filter(m => m.is_active !== false).flatMap(m => m.restaurant_ids || []))].sort();
    const d = ((await db.Driver.filter({}).catch(() => [])) || []).find(x => same(x.email)) || null;
    const want = { restaurant_ids, driver_record_id: d ? d.id : null, driver_restaurant_ids: d ? [...new Set(d.restaurant_ids || [])].sort() : [] };
    const changed = !sameList(u.restaurant_ids, want.restaurant_ids) || (u.driver_record_id || null) !== want.driver_record_id
        || !sameList(u.driver_restaurant_ids, want.driver_restaurant_ids);
    if (changed) await db.User.update(u.id, want);
    return { synced: true, changed, ...want };
}

Deno.serve(async (req) => {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 });
    try {
        const base44 = createClientFromRequest(req);
        const body = await req.json().catch(() => ({}));
        const { action } = body || {};
        const db = base44.asServiceRole.entities;

        // Wake the function (the till calls this when it opens) - nothing else.
        if (body?.warmup) return Response.json({ ok: true });

        // ── public: one coupon by its exact code, or the coupons a screen shows ──
        // Guests check out without signing in, so this needs no account. It only
        // ever answers for codes or ids the caller already has - the Coupon table
        // itself is closed to browsers, so nobody can list every code.
        if (action === 'lookup_coupon') {
            if (typeof body.code === 'string' && body.code.trim()) {
                const code = body.code.trim().toUpperCase().slice(0, 64);
                const rows = await db.Coupon.filter({ code });
                return Response.json({ coupons: (rows || []).slice(0, 5).map(c => pick(c, PUBLIC_COUPON_FIELDS)) });
            }
            const ids = Array.isArray(body.ids) ? body.ids.filter(x => typeof x === 'string').slice(0, 20) : [];
            if (!ids.length) return Response.json({ coupons: [] });
            const found = await Promise.all(ids.map(id => db.Coupon.filter({ id }).then(r => r?.[0]).catch(() => null)));
            return Response.json({ coupons: found.filter(Boolean).map(c => pick(c, PUBLIC_COUPON_FIELDS)) });
        }

        // ── public: the table a QR code points at (table number and state only) ──
        // The QR ordering page is used without an account, and the table list is
        // closed to browsers, so it asks here.
        if (action === 'table_info') {
            const rid = typeof body.restaurant_id === 'string' ? body.restaurant_id : '';
            const tid = typeof body.table_id === 'string' ? body.table_id : '';
            if (!rid || !tid) return Response.json({ table: null });
            const t = (await db.RestaurantTable.filter({ id: tid, restaurant_id: rid }))?.[0];
            if (!t || t.is_active === false) return Response.json({ table: null });
            return Response.json({ table: { id: t.id, restaurant_id: t.restaurant_id, table_number: t.table_number, status: t.status, is_active: t.is_active !== false,
                // so the QR page can say it before the guest orders
                service_charge: t.service_charge === true, service_charge_percent: t.service_charge_percent ?? null } });
        }

        const user = await base44.auth.me().catch(() => null);
        if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

        // ── the account's own restaurant / driver access list ────────────────
        // Order and table read rules trust user.restaurant_ids, driver_record_id and
        // driver_restaurant_ids. Users cannot edit those fields; only this does,
        // copying them from the admin-managed RestaurantManager and Driver records.
        if (action === 'sync_my_access') {
            return Response.json(await syncAccess(db, user));
        }
        if (action === 'sync_access') {
            if (user.role !== 'admin') return deny('Admins only');
            const email = typeof body.email === 'string' ? body.email.trim() : '';
            if (!email) return Response.json({ error: 'email is required' }, { status: 400 });
            const target = (await db.User.filter({ email }))?.[0] || (await db.User.filter({ email: email.toLowerCase() }))?.[0];
            // (A driver/manager record typed with capitals still finds the lowercase account.)
            if (!target) return Response.json({ synced: false, reason: 'no account yet' });
            return Response.json(await syncAccess(db, target));
        }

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

        // The shop's own commission terms. Not on the public shop record, so its
        // managers read them here.
        if (action === 'commission_terms') {
            const { restaurant_id } = body;
            if (!may(restaurant_id)) return deny();
            const r = (await db.Restaurant.filter({ id: restaurant_id }))?.[0];
            if (!r) return Response.json({ error: 'Not found' }, { status: 404 });
            return Response.json({ terms: {
                commission_rate: r.commission_rate ?? 15,
                commission_type: r.commission_type || 'percentage',
                fixed_commission_amount: r.fixed_commission_amount ?? null,
            } });
        }

        if (action === 'list_pay_rates') {
            const { restaurant_id } = body;
            if (!may(restaurant_id)) return deny();
            return Response.json({ rates: (await db.StaffPayRate.filter({ restaurant_id })) || [] });
        }

        // A restaurant opened a file MealDrop shared with every restaurant:
        // count the download. The only change a restaurant may make to it.
        if (action === 'count_shared_file_download') {
            const row = typeof body.id === 'string' ? (await db.SharedFile.filter({ id: body.id }))?.[0] : null;
            if (!row) return Response.json({ error: 'Not found' }, { status: 404 });
            await db.SharedFile.update(row.id, { download_count: Number(row.download_count || 0) + 1 });
            return Response.json({ ok: true });
        }

        if (action === 'list_coupons') {
            const { restaurant_id, include_global } = body;
            if (!may(restaurant_id)) return deny();
            const own = (await db.Coupon.filter({ restaurant_id })) || [];
            const global = include_global ? ((await db.Coupon.filter({ restaurant_id: null })) || []) : [];
            return Response.json({ coupons: [...own, ...global] });
        }

        if (action === 'find_customers') {
            const { restaurant_id, phone } = body;
            if (!may(restaurant_id)) return deny();
            const limit = Math.min(Math.max(Number(body.limit) || 500, 1), 500);
            const q = { restaurant_id };
            if (typeof phone === 'string' && phone.trim()) q.phone_number = phone.trim();
            const rows = await db.Customer.filter(q, '-created_date', limit);
            // One person was looked up: say how many orders they have had. Nothing ever
            // counted them on the customer record, so the till said "0" for everybody.
            if (q.phone_number && rows?.length) {
                const orders = await db.Order.filter({ restaurant_id, phone: { $in: phoneSpellings(q.phone_number) } }, '-created_date', 500).catch(() => null);
                if (orders) rows[0].order_count = orders.filter((o) => !['cancelled', 'refunded', 'pending'].includes(o.status)).length;
            }
            return Response.json({ customers: rows || [] });
        }

        // Numbers for many items at once (Menu, Number the menu).
        if (action === 'number_menu') {
            const { restaurant_id } = body;
            if (!restaurant_id || !may(restaurant_id)) return deny();
            const asked = Array.isArray(body.numbers) ? body.numbers : [];
            if (!asked.length || asked.length > MAX_BULK) return Response.json({ error: `Send 1 to ${MAX_BULK} numbers` }, { status: 400 });
            const items = (await db.MenuItem.filter({ restaurant_id })) || [];
            const next = new Map(items.map((i) => [i.id, i.menu_item_no]));
            for (const { id, menu_item_no } of asked) {
                if (!next.has(id)) return Response.json({ error: 'The menu has changed. Open this again.' }, { status: 409 });
                next.set(id, String(menu_item_no ?? '').trim().slice(0, 12));
            }
            const owner = new Map();
            for (const item of items) {
                const key = numberKey(next.get(item.id));
                if (key && owner.has(key)) return Response.json({ error: `${owner.get(key)} and ${item.name} would both be ${next.get(item.id)}. Give one of them another number.` }, { status: 409 });
                if (key) owner.set(key, item.name);
            }
            const changed = items.filter((i) => (i.menu_item_no || '') !== (next.get(i.id) || ''));
            // A few at a time: a whole menu in one go would be turned away.
            for (let at = 0; at < changed.length; at += 5) {
                await Promise.all(changed.slice(at, at + 5).map((i) => db.MenuItem.update(i.id, { menu_item_no: next.get(i.id) || null })));
            }
            return Response.json({ changed: changed.length });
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
                const wrong = await staffNumberProblem(db, data, data.restaurant_id, null);
                if (wrong) return Response.json({ error: wrong.error }, { status: wrong.status });
                if (managerNeedsPin(data)) return Response.json({ error: MANAGER_PIN_ERROR }, { status: 400 });
            }
            if (entity === 'MenuItem') {
                const clash = await itemNumberProblem(db, data.menu_item_no, data.restaurant_id, null);
                if (clash) return Response.json({ error: clash.error }, { status: clash.status });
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
        if (entity === 'MenuItem' && 'menu_item_no' in data && numberKey(data.menu_item_no) !== numberKey(existing.menu_item_no)) {
            const clash = await itemNumberProblem(db, data.menu_item_no, data.restaurant_id || existing.restaurant_id, id);
            if (clash) return Response.json({ error: clash.error }, { status: clash.status });
        }
        if (entity === 'StaffMember') {
            const p = await pinFields(body.data?.pin);
            if (!p.ok) return Response.json({ error: p.error }, { status: 400 });
            Object.assign(data, p.fields);
            const wrong = await staffNumberProblem(db, data, data.restaurant_id || existing.restaurant_id, existing);
            if (wrong) return Response.json({ error: wrong.error }, { status: wrong.status });
            if (managerNeedsPin({ ...existing, ...data })) return Response.json({ error: MANAGER_PIN_ERROR }, { status: 400 });
        }
        // Refunds given at the till, and what is owed on a phone order, are written by the
        // till's own functions (posRefund, posSettleTable), which check who and how much.
        if (entity === 'Order') {
            for (const f of ['refunds', 'till_refunded', 'last_refund_at', 'pay_on']) delete data[f];
            if (existing.refunds?.length) {
                delete data.refund_amount;
                if (data.status && data.status !== existing.status && (existing.status === 'refunded' || ['refunded', 'cancelled'].includes(data.status))) {
                    return Response.json({ error: existing.status === 'refunded'
                        ? 'This order was refunded at the till and the money has been given back, so it can not be reopened.'
                        : 'Part of this order was refunded at the till. Refund the rest there: History, then Refund.' }, { status: 409 });
                }
            }
        }
        if (entity === 'Order') {
            const handled = await paidOrderChange(base44, existing, data, user);
            if (handled) return handled;
        }
        // Cash taken as the order is handed over: when decides which drawer it is counted
        // in (posCashSession). This server's clock, never the till's.
        if (entity === 'Order') {
            delete data.payment_confirmed_at;
            if (data.payment_status === 'payment_confirmed' && existing.payment_status !== 'payment_confirmed' && existing.payment_method === 'cash') data.payment_confirmed_at = new Date().toISOString();
        }
        const updated = await table.update(id, data);
        if (entity === 'Order') await recordRefundChange(base44, existing, data, user);
        return Response.json({ record: out(updated) });
    } catch (error) {
        console.error('[restaurantData] error:', error?.message || error);
        return Response.json({ error: 'Could not save that change. Please try again.' }, { status: 500 });
    }
});
