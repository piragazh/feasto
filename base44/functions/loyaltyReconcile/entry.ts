/**
 * loyaltyReconcile — nightly check that every stored balance agrees with its
 * history. READ-ONLY: it changes no balance, it only reports.
 *
 * The balance is still a stored number updated by each award, redemption and
 * correction; the history (LoyaltyTransaction) is the record. The loyalty plan
 * moves to "the balance is worked out from the history" only once this check has
 * been clean for a few weeks. Until then it shows where the two disagree, and
 * finds orders that earned more than once.
 *
 *   history = earned - redeemed - expired - reversed + adjusted (signed)
 *
 * Skipped: the old pooled balances (service account, "anonymous") and email
 * balances already merged into a phone - their history moved with them.
 *
 * Runs from the "Loyalty Nightly Balance Check" workflow (no user session) or
 * from Super Admin (admin only). The last report is saved in SystemSettings
 * under `loyalty_reconcile_last` for the admin screen.
 *
 * FIXING (admin only, never from the workflow):
 *   { "fix": true, "confirm": "YES" } sets each mismatched balance to what its
 *   history says. The history is the record: the mismatches found so far were
 *   writes that landed on the balance but not in the history (or the other way
 *   round) when a run was cut off part way. Each fix leaves a 0-point `adjusted`
 *   entry saying what the balance was, so the change is traceable without
 *   moving the history.
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

const POOL_KEYS = ['service+949a924c-c009-496c-9305-9354a07e4e6b@no-reply.base44.com', 'anonymous'];
const REPORT_KEY = 'loyalty_reconcile_last';

/** Signed effect of one history entry on the balance. */
function effect(t) {
    const p = Math.floor(Number(t.points || 0));
    switch (t.transaction_type) {
        case 'earned': return Math.abs(p);
        case 'redeemed': return -Math.abs(p);
        case 'expired': return -Math.abs(p);
        case 'reversed': return -Math.abs(p);
        case 'adjusted': return p;
        default: return 0;
    }
}

/** Signed effect of one history entry on a stamp card. */
function stampEffect(t) {
    const s = Math.floor(Number(t.stamps || 0));
    switch (t.transaction_type) {
        case 'stamp_earned': return Math.abs(s);
        case 'stamp_redeemed': return -Math.abs(s);
        case 'stamp_reversed': return -Math.abs(s);
        case 'stamp_adjusted': return s;
        default: return 0;
    }
}

Deno.serve(async (req) => {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 });
    try {
        const base44 = createClientFromRequest(req);
        let caller = 'workflow';
        let isAdmin = false;
        try {
            const user = await base44.auth.me();
            if (!user || user.role !== 'admin') return Response.json({ error: 'Admin only' }, { status: 403 });
            caller = user.email;
            isAdmin = true;
        } catch (_) {
            // No session: the nightly workflow. Read-only, so safe to allow.
        }
        const body = await req.json().catch(() => ({}));
        const fix = body.fix === true;
        if (fix && (!isAdmin || body.confirm !== 'YES')) {
            return Response.json({ error: 'Fixing needs an admin and confirm:"YES"' }, { status: 403 });
        }

        const E = base44.asServiceRole.entities;
        const balances = (await E.LoyaltyPoints.filter({}, '-created_date', 10000)) || [];
        const restaurantBalances = (await E.LoyaltyBalance.filter({}, '-created_date', 20000).catch(() => [])) || [];
        const history = (await E.LoyaltyTransaction.filter({}, 'created_date', 50000)) || [];
        const stampCards = (await E.LoyaltyStampCard.filter({}, '-created_date', 20000).catch(() => [])) || [];

        // History per balance: the platform-wide (legacy) balance is keyed by the
        // customer alone; a restaurant balance on the new module by customer +
        // restaurant (scope_id).
        const scopeOf = (t) => (t.scope_id && t.scope_id !== 'legacy_platform' ? t.scope_id : '');
        const byKey = new Map();
        const earnedByOrder = new Map();
        const stampsByCard = new Map();
        for (const t of history) {
            if (String(t.transaction_type || '').startsWith('stamp_')) {
                const sid = `${t.user_email}|${t.program_id}`;
                stampsByCard.set(sid, (stampsByCard.get(sid) || 0) + stampEffect(t));
                continue;
            }
            const id = `${t.user_email}|${scopeOf(t)}`;
            byKey.set(id, (byKey.get(id) || 0) + effect(t));
            if (t.transaction_type === 'earned' && t.order_id && !POOL_KEYS.includes(t.user_email)) {
                const list = earnedByOrder.get(t.order_id) || [];
                list.push(t);
                earnedByOrder.set(t.order_id, list);
            }
        }

        const mismatches = [];
        let checked = 0;
        for (const b of balances) {
            if (POOL_KEYS.includes(b.user_email) || b.merged_into) continue;
            checked++;
            const stored = Math.floor(Number(b.total_points || 0));
            const fromHistory = byKey.get(`${b.user_email}|`) || 0;
            if (stored !== fromHistory) {
                mismatches.push({ id: b.id, store: 'LoyaltyPoints', key: b.user_email, scope: 'legacy_platform', stored, history: fromHistory, difference: stored - fromHistory });
            }
        }
        for (const b of restaurantBalances) {
            checked++;
            const stored = Math.floor(Number(b.total_points || 0));
            const fromHistory = byKey.get(`${b.loyalty_key}|${b.restaurant_id}`) || 0;
            if (stored !== fromHistory) {
                mismatches.push({ id: b.id, store: 'LoyaltyBalance', key: b.loyalty_key, scope: b.restaurant_id, stored, history: fromHistory, difference: stored - fromHistory });
            }
        }
        // Stamp cards: the stamps on the card against the stamp history. A second
        // card for the same customer and offer (two first orders at once) counts
        // as stored stamps too, and is emptied by Fix.
        const cardGroups = new Map();
        for (const c of stampCards) {
            const sid = `${c.loyalty_key}|${c.program_id}`;
            const g = cardGroups.get(sid) || [];
            g.push(c);
            cardGroups.set(sid, g);
        }
        for (const [sid, group] of cardGroups) {
            checked++;
            const stored = group.reduce((s, c) => s + Math.floor(Number(c.stamps || 0)), 0);
            const fromHistory = stampsByCard.get(sid) || 0;
            if (stored !== fromHistory || group.slice(1).some(c => Number(c.stamps || 0) !== 0)) {
                const [key, program] = sid.split('|');
                mismatches.push({ id: group[0].id, extra_ids: group.slice(1).map(c => c.id), store: 'LoyaltyStampCard', unit: 'stamps', key, scope: group[0].restaurant_id, program_id: program, stored, history: fromHistory, difference: stored - fromHistory });
            }
        }
        mismatches.sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference));

        const duplicateOrders = [];
        for (const [orderId, list] of earnedByOrder) {
            if (list.length > 1) {
                duplicateOrders.push({
                    order_id: orderId, key: list[0].user_email, entries: list.length,
                    extra_points: list.slice(1).reduce((s, t) => s + Math.abs(Math.floor(Number(t.points || 0))), 0),
                });
            }
        }
        duplicateOrders.sort((a, b) => b.extra_points - a.extra_points);

        let fixed = 0;
        if (fix) {
            for (const m of mismatches) {
                try {
                    if (m.store === 'LoyaltyStampCard') {
                        await E.LoyaltyStampCard.update(m.id, { stamps: Math.max(0, m.history) });
                        for (const extra of m.extra_ids || []) await E.LoyaltyStampCard.update(extra, { stamps: 0 });
                        await E.LoyaltyTransaction.create({
                            user_email: m.key, transaction_type: 'stamp_adjusted', points: 0, stamps: 0, program_id: m.program_id,
                            source: 'admin', scope_id: m.scope,
                            description: `Stamp card corrected to match its history: was ${m.stored}, now ${Math.max(0, m.history)} (by ${caller})`,
                        });
                        fixed++;
                        continue;
                    }
                    await E[m.store].update(m.id, { total_points: Math.max(0, m.history) });
                    await E.LoyaltyTransaction.create({
                        user_email: m.key, transaction_type: 'adjusted', points: 0, source: 'admin', scope_id: m.scope,
                        description: `Balance corrected to match its history: was ${m.stored}, now ${Math.max(0, m.history)} (by ${caller})`,
                    });
                    fixed++;
                } catch (e) {
                    console.error(`[RECONCILE] could not fix ${m.key}: ${e?.message}`);
                }
            }
            if (fixed === mismatches.length) mismatches.length = 0;
        }

        const report = {
            ran_at: new Date().toISOString(),
            fixed,
            ran_by: caller,
            balances_checked: checked,
            mismatches: mismatches.length,
            points_out: mismatches.filter(m => m.unit !== 'stamps').reduce((s, m) => s + Math.abs(m.difference), 0),
            stamps_out: mismatches.filter(m => m.unit === 'stamps').reduce((s, m) => s + Math.abs(m.difference), 0),
            duplicate_orders: duplicateOrders.length,
            duplicate_points: duplicateOrders.reduce((s, d) => s + d.extra_points, 0),
            top_mismatches: mismatches.slice(0, 25).map(({ id, store, extra_ids, ...m }) => m),
            top_duplicates: duplicateOrders.slice(0, 25),
            clean: mismatches.length === 0 && duplicateOrders.length === 0,
        };

        try {
            const row = (await E.SystemSettings.filter({ setting_key: REPORT_KEY }))?.[0];
            const value = JSON.stringify(report);
            if (row) await E.SystemSettings.update(row.id, { setting_value: value });
            else await E.SystemSettings.create({ setting_key: REPORT_KEY, setting_value: value });
        } catch (e) {
            console.error('[RECONCILE] could not save the report:', e?.message);
        }

        console.log(`[RECONCILE] ${checked} balances: ${mismatches.length} mismatches (${report.points_out} pts), ${duplicateOrders.length} orders earned twice (${report.duplicate_points} pts)`);
        return Response.json(report);
    } catch (error) {
        console.error('[RECONCILE] error:', error?.message || error);
        return Response.json({ error: error?.message || 'Reconcile failed' }, { status: 500 });
    }
});
