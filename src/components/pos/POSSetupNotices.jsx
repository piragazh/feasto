import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { Banknote, Users, KeyRound, X } from 'lucide-react';
import { getStaffSessionToken } from '@/lib/posStaffSession';

const WEAK_PINS = new Set(['0000', '1111', '1234', '4321', '9999', '1212', '2580']);

/**
 * Set-up gaps the till should point out, found in the 12 Dec 2026 check of the
 * live POS: no staff (everyone works as "manager", so no permissions and voids
 * logged as unattributed), the cash drawer never opened (no float, no blind
 * count, no end-of-day variance), and the kiosk's admin PIN left at a default.
 *
 * Each notice says what it costs and has one button to the screen that fixes
 * it. "Not now" hides it for this session on this till only. `allowed`: the
 * screens this person may open - a waiter was asked to open the drawer, and the
 * button did nothing, because End of Day is not theirs.
 */
export default function POSSetupNotices({ restaurant, terminal = 1, staffCount = 0, onGo, allowed = null, isDark = true }) {
    const restaurantId = restaurant?.id;
    const dismissKey = (k) => `pos_notice_dismissed:${restaurantId}:${k}`;
    const [dismissed, setDismissed] = useState(() => {
        const out = {};
        for (const k of ['drawer', 'staff', 'pin']) { try { out[k] = sessionStorage.getItem(dismissKey(k)) === '1'; } catch { out[k] = false; } }
        return out;
    });
    const dismiss = (k) => { try { sessionStorage.setItem(dismissKey(k), '1'); } catch { /* ignore */ } setDismissed(d => ({ ...d, [k]: true })); };

    // Same query (and key) as the cash drawer on End of day, so the two agree.
    const { data, isSuccess } = useQuery({
        queryKey: ['cash-session', restaurantId, terminal],
        queryFn: async () => {
            const res = await base44.functions.invoke('posCashSession', {
                action: 'status', restaurant_id: restaurantId, terminal, staff_session: getStaffSessionToken(restaurantId),
            });
            const d = res?.data ?? res;
            if (d?.error) throw new Error(d.error);
            return d;
        },
        enabled: !!restaurantId && !dismissed.drawer && (!allowed || allowed.has('eod')),
        staleTime: 5 * 60000,
        refetchInterval: 5 * 60000,
    });

    const pin = String(restaurant?.kiosk_config?.admin_pin || '');
    const may = (tab) => !allowed || allowed.has(tab);
    const notices = [];
    if (isSuccess && !data?.session && !dismissed.drawer && may('eod')) notices.push({
        k: 'drawer', icon: Banknote, go: 'eod', action: 'Open drawer',
        text: `Till ${terminal}'s cash drawer isn't open. Count the float in so end of day can check the cash against sales.`,
    });
    if (staffCount === 0 && !dismissed.staff) notices.push({
        k: 'staff', icon: Users, go: 'staff', action: 'Add staff',
        text: 'No staff are set up, so everyone uses the till as manager: no PIN login, no permissions, and voids and discounts aren’t recorded against a person.',
    });
    if (WEAK_PINS.has(pin) && !dismissed.pin) notices.push({
        k: 'pin', icon: KeyRound, go: null, action: null,
        text: 'The kiosk admin PIN is still a default - anyone who guesses it can close the kiosk or change its settings. Change it in the Restaurant Dashboard, Kiosk settings.',
    });
    if (notices.length === 0) return null;

    return (
        <div className="space-y-2 mb-3" role="status">
            {notices.map(n => (
                <div key={n.k} className={`flex items-center gap-3 rounded-xl border px-3 py-2 ${isDark ? 'border-amber-500/40 bg-amber-500/10 text-amber-100' : 'border-amber-300 bg-amber-50 text-amber-900'}`}>
                    <n.icon className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                    <p className="flex-1 text-sm font-semibold">{n.text}</p>
                    {n.action && <button type="button" onClick={() => onGo?.(n.go)} className="h-11 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-amber-950 text-sm font-extrabold flex-shrink-0">{n.action}</button>}
                    <button type="button" onClick={() => dismiss(n.k)} aria-label="Not now" title="Not now (this session)" className="h-11 w-11 rounded-xl flex items-center justify-center hover:bg-black/10 flex-shrink-0"><X className="h-4 w-4" /></button>
                </div>
            ))}
        </div>
    );
}
