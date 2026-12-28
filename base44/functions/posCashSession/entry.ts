/**
 * posCashSession — cash drawer shifts: open, move cash, blind count, sign off
 *
 * WHY SERVER-SIDE
 *   The expected figure is computed here and NEVER returned before the count is
 *   submitted. A blind count only works if the person counting cannot see the
 *   target - otherwise a short drawer gets "counted" up to match, and a variance
 *   report becomes a report of how well staff can hide shortfalls.
 *
 *   The till also cannot supply its own expected figure or cash-sales total:
 *   both are derived from the order records, so neither can be massaged.
 *
 * ACTIONS
 *   status    → the open session for a till, WITHOUT any expected figure
 *   open      → start a shift with a counted float
 *   movement  → paid in / paid out, with a mandatory reason
 *   close     → submit the blind count; returns expected + variance
 *   sign_off  → a manager accepts an out-of-tolerance variance, with a note
 *
 * SYNC RULE: cashTakenForOrder / paidAt / expectedCash / countsAsRevenue mirror
 * src/lib/pos-cash-logic.js and pos-money-logic.js. Keep them in step.
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

// Sign-off tolerance and the float bound are per country (region-limits below):
// UK £5 / £5000 (as before, matches needsSignOff() default), Sri Lanka Rs 500 / Rs 500,000.
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;

// ── Mirrors of the tested logic ────────────────────────────────────────────
const REVENUE_STATUSES = ['confirmed', 'preparing', 'ready_for_collection', 'out_for_delivery', 'delivered', 'collected'];
// Refunded in full at the till: the sale counts, and its refund is taken off below.
const countsAsRevenue = (o) => REVENUE_STATUSES.includes(o?.status) || (o?.status === 'refunded' && o.refunds?.length > 0);
const isUnpaid = (o) => !o?.payment_status || o.payment_status === 'pending_payment' || o.payment_status === 'failed_payment';
// notPaidYet mirrors src/lib/pos-table-logic.js: a table's bill, a phone order to be paid when it is
// handed over (pay_on), or an online / kiosk / QR cash order not handed over yet.
const HANDED_OVER = ['collected', 'delivered'];
function notPaidYet(order) {
    if (!order || !isUnpaid(order) || ['cancelled', 'refunded', 'refund_requested'].includes(order.status)) return false;
    if (order.order_type === 'dine_in' || order.pay_on) return true;
    return !!order.order_source && order.order_source !== 'pos' && !HANDED_OVER.includes(order.status);
}

function cashTakenForOrder(order) {
    if (!order || !countsAsRevenue(order)) return { cash: 0, legacy_split: false };
    // Not cash until it is paid: its 'cash' only says how it will be, or is the field's default.
    if (notPaidYet(order)) return { cash: 0, legacy_split: false };
    if (order.cash_amount !== undefined && order.cash_amount !== null) {
        return { cash: r2(order.cash_amount), legacy_split: false };
    }
    if (order.payment_method !== 'cash') return { cash: 0, legacy_split: false };
    const looksSplit = /\bcard\s*:\s*(?:£|Rs\b)/i.test(String(order.notes || ''));
    if (looksSplit) return { cash: 0, legacy_split: true };
    return { cash: r2(Number(order.total || 0) + Number(order.tip_amount || 0) + Number(order.service_charge || 0)), legacy_split: false };
}

// A table pays after it orders, and an online cash order when it is handed over,
// often in a later session: the payment time decides.
function paidAt(order) {
    return order?.payment_confirmed_at
        || (order?.offline_created && order.offline_created_at) || order?.created_date || null;
}

function expectedCash({ openingFloat = 0, orders = [], movements = [], refunds = [] }) {
    let sales = 0, legacySplitCount = 0;
    for (const o of orders) {
        const { cash, legacy_split } = cashTakenForOrder(o);
        sales += cash;
        if (legacy_split) legacySplitCount += 1;
    }
    const cashRefunds = refunds.reduce((s, r) => s + Number(r?.cash || 0), 0);
    let paidIn = 0, paidOut = 0;
    for (const m of movements) {
        const a = Math.abs(Number(m?.amount || 0));
        if (m?.type === 'paid_in') paidIn += a;
        else if (m?.type === 'paid_out') paidOut += a;
    }
    return {
        expected: r2(Number(openingFloat || 0) + sales - cashRefunds + paidIn - paidOut),
        cashSales: r2(sales), cashRefunds: r2(cashRefunds), paidIn: r2(paidIn), paidOut: r2(paidOut), legacySplitCount,
    };
}

async function verifyStaffSession(token, restaurantId) {
    try {
        if (!token || typeof token !== 'string') return null;
        const secret = Deno.env.get('STAFF_SESSION_SECRET');
        if (!secret) return null;
        const [body, sig] = token.split('.');
        if (!body || !sig) return null;
        const key = await crypto.subtle.importKey(
            'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
        );
        const expected = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
        const hex = Array.from(new Uint8Array(expected)).map(b => b.toString(16).padStart(2, '0')).join('');
        if (hex.length !== sig.length) return null;
        let diff = 0;
        for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ sig.charCodeAt(i);
        if (diff !== 0) return null;
        const payload = JSON.parse(atob(body));
        if (payload.exp && new Date(payload.exp) < new Date()) return null;
        if (restaurantId && payload.restaurant_id !== restaurantId) return null;
        return payload;
    } catch { return null; }
}

// Mirrors DEFAULT_ROLE_PERMISSIONS in src/lib/posPermissions.js
const DEFAULT_ROLE_PERMISSIONS = {
    waiter: ['order.create', 'table.move'],
    cashier: ['order.create', 'payment.take', 'order.edit', 'discount.apply', 'coupon.apply', 'drawer.no_sale', 'table.move'],
    kitchen_staff: [],
    manager: ['order.create', 'order.edit', 'order.void', 'payment.take', 'payment.refund', 'discount.apply',
        'discount.over_limit', 'coupon.apply', 'drawer.no_sale', 'table.move', 'table.merge', 'reports.view',
        'eod.run', 'staff.manage', 'settings.manage'],
};
function roleHas(rolePermissions, role, permission) {
    const map = rolePermissions && Object.keys(rolePermissions).length ? rolePermissions : DEFAULT_ROLE_PERMISSIONS;
    return Array.isArray(map[role]) && map[role].includes(permission);
}

/** A session as the till may see it WHILE OPEN - with no expected figure. */
function blindView(s) {
    const { expected_cash, cash_sales, cash_refunds, variance, paid_in, paid_out, ...rest } = s;
    return rest;
}

async function audit(base44, entry) {
    try { await base44.asServiceRole.entities.PosAuditLog.create(entry); }
    catch (e) { console.warn('[CASH] audit write failed:', e?.message); }
}

// region-limits:start
// SYNC RULE: server copy of the money limits in src/lib/region.js
// (managerDiscountMax, largeRefundFlag, aiCashLimit, loyaltySpendPerPoint,
// cashSignOffTolerance, cashMaxFloat) and the money prefix ("£" / "Rs "). Every copy must be identical to
// scripts/region-limits.snippet.js; scripts/check-region.mjs enforces it.
// No country, an unknown one, no restaurant or a failed lookup = the UK limits.
const REGION_LIMITS = {
    GB: { managerDiscountMax: 20, largeRefundFlag: 30, prefix: '£', aiCashLimit: 50, loyaltySpendPerPoint: 1, cashSignOffTolerance: 5, cashMaxFloat: 5000 },
    LK: { managerDiscountMax: 5000, largeRefundFlag: 10000, prefix: 'Rs ', aiCashLimit: 10000, loyaltySpendPerPoint: 100, cashSignOffTolerance: 500, cashMaxFloat: 500000 },
};
function regionLimits(restaurant) {
    const c = typeof restaurant?.country === 'string' ? restaurant.country.trim().toUpperCase() : '';
    return REGION_LIMITS[c] || REGION_LIMITS.GB;
}
async function restaurantForRegion(base44, restaurantId) {
    try {
        if (!restaurantId) return null;
        return (await base44.asServiceRole.entities.Restaurant.filter({ id: restaurantId }))?.[0] || null;
    } catch (_) {
        return null;
    }
}
// region-limits:end

Deno.serve(async (req) => {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 });

    try {
        const base44 = createClientFromRequest(req);
        const user = await base44.auth.me();
        if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

        const body = await req.json();
        const { action, restaurant_id, terminal, staff_session } = body;
        if (!restaurant_id || !action) {
            return Response.json({ error: 'restaurant_id and action are required' }, { status: 400 });
        }
        const term = Number.isInteger(Number(terminal)) && Number(terminal) > 0 ? Number(terminal) : 1;

        // ── Tenant check ─────────────────────────────────────────────────────
        if (user.role !== 'admin') {
            const managers = await base44.asServiceRole.entities.RestaurantManager.filter({
                user_email: user.email, is_active: true,
            });
            if (!managers.some(m => m.restaurant_ids?.includes(restaurant_id))) {
                return Response.json({ error: 'Access denied' }, { status: 403 });
            }
        }

        const staff = await verifyStaffSession(staff_session, restaurant_id);
        const who = {
            staff_id: staff?.staff_id,
            staff_name: staff?.staff_name || 'Unattributed',
        };

        // Till limits and money text in this restaurant's currency (UK unchanged).
        const lim = regionLimits(await restaurantForRegion(base44, restaurant_id));
        const SIGN_OFF_TOLERANCE = lim.cashSignOffTolerance; // a variance above this needs a manager
        const MAX_FLOAT = lim.cashMaxFloat;                   // sanity bound on a float or movement
        const P = lim.prefix;

        const findOpen = async () => {
            const rows = await base44.asServiceRole.entities.CashSession.filter({
                restaurant_id, terminal: term, status: 'open',
            });
            return rows?.[0] || null;
        };

        // ── status ───────────────────────────────────────────────────────────
        if (action === 'status') {
            const open = await findOpen();
            // Counts still waiting for a manager, on any till here - for whoever may
            // sign them off. They used to be on screen only until the person who
            // counted left it, so the manager who had to sign never saw them.
            let awaiting = [];
            const restaurants = staff ? await base44.asServiceRole.entities.Restaurant.filter({ id: restaurant_id }) : [];
            if (staff && roleHas(restaurants?.[0]?.role_permissions, staff.role, 'eod.run')) {
                awaiting = (await base44.asServiceRole.entities.CashSession.filter({ restaurant_id, status: 'closed', needs_sign_off: true }, '-closed_at', 10) || [])
                    .map(c => ({ id: c.id, terminal: c.terminal, closed_at: c.closed_at, closed_by_name: c.closed_by_name, own: !!c.closed_by_staff_id && c.closed_by_staff_id === staff.staff_id,
                        counted_cash: c.counted_cash, expected_cash: c.expected_cash, variance: c.variance }));
            }
            return Response.json({ session: open ? blindView(open) : null, awaiting_sign_off: awaiting });
        }

        // ── open ─────────────────────────────────────────────────────────────
        if (action === 'open') {
            if (await findOpen()) {
                return Response.json({ error: `Till ${term} already has an open cash session. Close it first.` }, { status: 409 });
            }
            const float = Number(body.opening_float);
            if (!Number.isFinite(float) || float < 0 || float > MAX_FLOAT) {
                return Response.json({ error: 'Enter the float you counted into the drawer' }, { status: 400 });
            }
            const session = await base44.asServiceRole.entities.CashSession.create({
                restaurant_id, terminal: term, status: 'open',
                opened_at: new Date().toISOString(),
                opened_by_staff_id: who.staff_id, opened_by_name: who.staff_name,
                opening_float: r2(float),
                movements: [],
            });
            await audit(base44, {
                restaurant_id, action: 'cash.open', outcome: 'allowed', ...who,
                amount: r2(float), terminal: String(term), detail: `Opened till ${term} with a ${P}${r2(float).toFixed(2)} float`,
            });
            return Response.json({ session: blindView(session) });
        }

        // ── movement ─────────────────────────────────────────────────────────
        if (action === 'movement') {
            const open = await findOpen();
            if (!open) return Response.json({ error: `No open cash session on till ${term}` }, { status: 409 });
            const { type, reason } = body;
            const amount = Number(body.amount);
            if (!['paid_in', 'paid_out'].includes(type)) {
                return Response.json({ error: 'type must be paid_in or paid_out' }, { status: 400 });
            }
            if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_FLOAT) {
                return Response.json({ error: 'Enter an amount' }, { status: 400 });
            }
            // A paid-out with no reason is precisely what a variance report
            // exists to surface - so the reason is mandatory, not optional.
            if (!reason || !String(reason).trim()) {
                return Response.json({ error: 'A reason is required for every cash movement' }, { status: 400 });
            }
            const entry = {
                type, amount: r2(amount), reason: String(reason).trim().slice(0, 200),
                staff_id: who.staff_id, staff_name: who.staff_name, at: new Date().toISOString(),
            };
            const updated = await base44.asServiceRole.entities.CashSession.update(open.id, {
                movements: [...(open.movements || []), entry],
            });
            await audit(base44, {
                restaurant_id, action: `cash.${type}`, outcome: 'allowed', ...who,
                amount: r2(amount), reason: entry.reason, terminal: String(term),
                detail: `${type === 'paid_in' ? 'Paid in' : 'Paid out'} ${P}${r2(amount).toFixed(2)}: ${entry.reason}`,
            });
            return Response.json({ session: blindView(updated) });
        }

        // ── close ────────────────────────────────────────────────────────────
        if (action === 'close') {
            const open = await findOpen();
            if (!open) return Response.json({ error: `No open cash session on till ${term}` }, { status: 409 });
            const counted = Number(body.counted_cash);
            if (!Number.isFinite(counted) || counted < 0 || counted > MAX_FLOAT * 4) {
                return Response.json({ error: 'Enter the total you counted' }, { status: 400 });
            }

            // Orders taken on THIS till during THIS session. Date is filtered here
            // rather than in the query: server-side created_date range operators
            // silently match nothing on this platform, which would report every
            // drawer as expecting only its float - an apparent huge overage.
            const closedAt = new Date();
            const openedAt = new Date(open.opened_at);
            const recent = await base44.asServiceRole.entities.Order.filter(
                { restaurant_id }, '-created_date', 3000,
            );
            // Single-till shops predate the terminal field; treat an unstamped
            // order as belonging to till 1.
            const thisDrawer = (at, terminal) => {
                const t = at ? new Date(at) : null;
                if (!t || t < openedAt || t > closedAt) return false;
                return (Number.isInteger(Number(terminal)) && Number(terminal) > 0 ? Number(terminal) : 1) === term;
            };
            const inSession = recent.filter(o => thisDrawer(paidAt(o), o.terminal));
            // Refunds given from this drawer, however old the sale (posRefund).
            const refunded = await base44.asServiceRole.entities.Order.filter(
                { restaurant_id, till_refunded: true }, '-last_refund_at', 500,
            );
            const refunds = (refunded || []).filter(countsAsRevenue).flatMap(o => o.refunds || []).filter(r => thisDrawer(r?.at, r?.terminal));

            const calc = expectedCash({
                openingFloat: open.opening_float,
                orders: inSession,
                movements: open.movements || [],
                refunds,
            });
            const variance = r2(counted - calc.expected);
            const needsSignOff = Math.abs(variance) > SIGN_OFF_TOLERANCE;

            const closed = await base44.asServiceRole.entities.CashSession.update(open.id, {
                status: 'closed',
                closed_at: closedAt.toISOString(),
                closed_by_staff_id: who.staff_id, closed_by_name: who.staff_name,
                counted_cash: r2(counted),
                counted_denominations: body.counted_denominations || undefined,
                expected_cash: calc.expected,
                cash_sales: calc.cashSales,
                cash_refunds: calc.cashRefunds,
                paid_in: calc.paidIn,
                paid_out: calc.paidOut,
                variance,
                legacy_split_count: calc.legacySplitCount,
                needs_sign_off: needsSignOff,
            });

            await audit(base44, {
                restaurant_id, action: 'cash.close',
                outcome: needsSignOff ? 'denied' : 'allowed',
                ...who, amount: variance, terminal: String(term),
                detail: [
                    `Counted ${P}${r2(counted).toFixed(2)}, expected ${P}${calc.expected.toFixed(2)}`,
                    `${variance < 0 ? 'SHORT' : variance > 0 ? 'OVER' : 'exact'} ${P}${Math.abs(variance).toFixed(2)}`,
                    `${inSession.length} orders`,
                    calc.cashRefunds ? `${P}${calc.cashRefunds.toFixed(2)} refunded in cash` : null,
                    calc.legacySplitCount ? `${calc.legacySplitCount} legacy split(s) not counted` : null,
                    needsSignOff ? 'needs manager sign-off' : null,
                ].filter(Boolean).join(' · '),
            });

            // Only NOW is the expected figure revealed.
            return Response.json({ session: closed, needs_sign_off: needsSignOff });
        }

        // ── sign_off ─────────────────────────────────────────────────────────
        if (action === 'sign_off') {
            const { session_id, note } = body;
            if (!session_id) return Response.json({ error: 'session_id required' }, { status: 400 });
            const rows = await base44.asServiceRole.entities.CashSession.filter({ id: session_id, restaurant_id });
            const s = rows?.[0];
            if (!s) return Response.json({ error: 'Session not found' }, { status: 404 });
            if (s.status !== 'closed') return Response.json({ error: 'Close the session before signing it off' }, { status: 409 });

            const restaurants = await base44.asServiceRole.entities.Restaurant.filter({ id: restaurant_id });
            const holds = (role) => roleHas(restaurants?.[0]?.role_permissions, role, 'eod.run');
            const counter = s.closed_by_staff_id || null;
            // Who is signing: a manager's own number and PIN given on this screen
            // (posAuthorizeAction, which has checked their role), else whoever is
            // signed in. A drawer counted with nobody signed in belongs to the
            // account holder: a shop without staff has no other manager to ask.
            const given = await verifyStaffSession(body.override, restaurant_id);
            const byOverride = given?.kind === 'override' && given.permission === 'eod.run' && given.approver_id;
            let signer = null;
            if (byOverride) signer = { id: given.approver_id, name: given.approver_name };
            else if (staff && staff.kind !== 'override' && holds(staff.role)) signer = { id: staff.staff_id, name: staff.staff_name };
            else if (!staff && !counter) signer = { id: undefined, name: user.full_name || user.email };
            if (!signer) {
                return Response.json({
                    error: 'A manager must sign off this variance.',
                    requires_override: true, permission: 'eod.run',
                }, { status: 403 });
            }
            // Someone must not be able to sign off a variance on their own count.
            if (counter && counter === signer.id) {
                return Response.json({
                    error: 'A different manager must sign off a variance on your own count.',
                }, { status: 403 });
            }
            if (!note || !String(note).trim()) {
                return Response.json({ error: 'Explain the variance before signing it off' }, { status: 400 });
            }
            const signed = await base44.asServiceRole.entities.CashSession.update(s.id, {
                needs_sign_off: false,
                signed_off_by_staff_id: signer.id,
                signed_off_by_name: signer.name,
                sign_off_note: String(note).trim().slice(0, 500),
                signed_off_at: new Date().toISOString(),
            });
            await audit(base44, {
                restaurant_id, action: 'cash.sign_off', outcome: 'allowed', ...who,
                ...(byOverride ? { authorised_by_staff_id: signer.id, authorised_by_name: signer.name } : {}),
                amount: s.variance, terminal: String(s.terminal),
                detail: `Signed off ${P}${Number(s.variance || 0).toFixed(2)} variance: ${String(note).trim().slice(0, 200)}`,
            });
            return Response.json({ session: signed });
        }

        // ── no_sale ──────────────────────────────────────────────────────────
        // The drawer opened without a sale. Recorded here, server-side, because
        // the audit log only accepts service-role writes - the till used to write
        // a DashboardActivity row whose fields the schema silently dropped, so no
        // No Sale was ever on record. Also the permission check: a staff member
        // without drawer.no_sale needs a manager override (posAuthorizeAction,
        // which records the overridden event itself - so it is not logged twice).
        if (action === 'no_sale') {
            const restaurants = await base44.asServiceRole.entities.Restaurant.filter({ id: restaurant_id });
            if (staff && !roleHas(restaurants?.[0]?.role_permissions, staff.role, 'drawer.no_sale')) {
                const ovr = await verifyStaffSession(body.override, restaurant_id);
                const validOverride = ovr && ovr.kind === 'override' && ovr.permission === 'drawer.no_sale';
                if (!validOverride) {
                    await audit(base44, {
                        restaurant_id, action: 'drawer.no_sale', outcome: 'denied', ...who,
                        staff_role: staff.role, terminal: String(term),
                        detail: 'Tried to open the drawer without a sale, without permission or a manager override',
                    });
                    return Response.json({
                        error: 'You are not permitted to open the drawer without a sale. Ask a manager to authorise it.',
                        requires_override: true, permission: 'drawer.no_sale',
                    }, { status: 403 });
                }
                return Response.json({ recorded: true, overridden: true });
            }
            const reason = String(body.reason || '').trim().slice(0, 200);
            await audit(base44, {
                restaurant_id, action: 'drawer.no_sale', outcome: 'allowed', ...who,
                staff_role: staff?.role, terminal: String(term),
                reason: reason || undefined,
                detail: staff ? 'Drawer opened without a sale' : 'Drawer opened without a sale - no staff signed in, unattributed',
            });
            return Response.json({ recorded: true });
        }

        return Response.json({ error: `Unknown action: ${action}` }, { status: 400 });
    } catch (error) {
        console.error('[CASH] error:', error?.message || error);
        return Response.json({ error: 'Cash session operation failed' }, { status: 500 });
    }
});
