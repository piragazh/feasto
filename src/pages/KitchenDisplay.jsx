import React, { useState, useEffect, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import KitchenDisplaySystem from '@/components/kds/KitchenDisplaySystem';
import { UtensilsCrossed, LogOut, RefreshCw } from 'lucide-react';
import { myStaffRecords } from '@/lib/restaurantData';
import { syncMyAccessOnce } from '@/lib/staffAccess';

// The screen a kitchen tablet opens on. It must get itself to a working board
// with nobody touching it: not signed in -> the login page -> straight back
// here; signed in -> the right restaurant, remembered in the address so a
// reload (or the Android app's start URL) lands on the same board.

const LAST_KEY = 'mealdrop.kds.restaurant';
const RETRY_MS = 10000;

const isAuthError = (e) => {
    const s = Number(e?.status ?? e?.response?.status ?? e?.originalError?.response?.status);
    return s === 401 || s === 403;
};

/** Come back to exactly this address - restaurant and all - after logging in. */
const toLogin = () => base44.auth.redirectToLogin(window.location.href);

function remember(id) {
    try { localStorage.setItem(LAST_KEY, id); } catch { /* storage unavailable */ }
    try {
        const url = new URL(window.location.href);
        if (url.searchParams.get('restaurant_id') !== id) {
            url.searchParams.delete('restaurantId');
            url.searchParams.set('restaurant_id', id);
            window.history.replaceState(window.history.state, '', url.toString());
        }
    } catch { /* address bar unavailable */ }
}

export default function KitchenDisplay() {
    // Keep this account's restaurant access list (used by the order access rule) up to date.
    useEffect(() => { syncMyAccessOnce(); }, []);
    const [restaurant, setRestaurant] = useState(null);
    const [state, setState] = useState('loading'); // loading | ready | no_access | offline

    const load = useCallback(async () => {
        setState(s => (s === 'ready' ? s : 'loading'));
        try {
            const signedIn = await base44.auth.isAuthenticated().catch(() => false);
            if (!signedIn) { toLogin(); return; }

            let user;
            try {
                user = await base44.auth.me();
            } catch (e) {
                if (isAuthError(e)) { toLogin(); return; }
                throw e;
            }
            if (!user) { toLogin(); return; }

            const params = new URLSearchParams(window.location.search);
            let stored = null;
            try { stored = localStorage.getItem(LAST_KEY); } catch { /* storage unavailable */ }
            const candidates = [params.get('restaurant_id') || params.get('restaurantId'), stored].filter(Boolean);

            // Restaurants this account can run, so a remembered id from another
            // account on the same tablet is never used.
            let allowed = null;
            if (user.role !== 'admin') {
                const managers = await base44.entities.RestaurantManager.filter({ user_email: user.email, is_active: true }).catch(() => []);
                allowed = managers.flatMap(m => m.restaurant_ids || []);
                if (allowed.length === 0) {
                    const staff = await myStaffRecords().catch(() => []);
                    allowed = staff.map(s => s.restaurant_id).filter(Boolean);
                }
                // No manager or staff record (an owner, say): leave it to the
                // restaurant's own access rules, as this page always did.
                if (allowed.length === 0) allowed = null;
            }

            let restaurantId = candidates.find(id => !allowed || allowed.includes(id));
            if (!restaurantId) {
                if (allowed) restaurantId = allowed[0];
                else restaurantId = (await base44.entities.Restaurant.list())?.[0]?.id;
            }
            if (!restaurantId) { setState('no_access'); return; }

            const rows = await base44.entities.Restaurant.filter({ id: restaurantId });
            if (!rows?.length) { setState('no_access'); return; }
            remember(restaurantId);
            setRestaurant(rows[0]);
            setState('ready');
        } catch (e) {
            if (isAuthError(e)) { toLogin(); return; }
            // No connection (tablet booting before the Wi-Fi is up, a router
            // restart): keep trying on our own rather than sit on an error.
            console.error('[KDS] load failed', e);
            setState('offline');
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    useEffect(() => {
        if (state !== 'offline') return undefined;
        const t = setTimeout(load, RETRY_MS);
        window.addEventListener('online', load);
        return () => { clearTimeout(t); window.removeEventListener('online', load); };
    }, [state, load]);

    if (state === 'ready' && restaurant) return <KitchenDisplaySystem restaurant={restaurant} />;

    if (state === 'loading') {
        return (
            <Screen>
                <div className="w-16 h-16 border-4 border-orange-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
                <p className="text-gray-400 text-lg">Loading Kitchen Display…</p>
            </Screen>
        );
    }

    if (state === 'offline') {
        return (
            <Screen>
                <RefreshCw className="h-14 w-14 text-amber-400 mx-auto mb-4 animate-spin" />
                <p className="text-white text-xl font-semibold">Can't reach MealDrop</p>
                <p className="text-gray-400 mt-1">Check the Wi-Fi. Trying again automatically…</p>
                <button type="button" onClick={load} className="mt-6 h-11 px-6 rounded-xl bg-gray-800 hover:bg-gray-700 text-white font-semibold">
                    Try now
                </button>
            </Screen>
        );
    }

    return (
        <Screen>
            <UtensilsCrossed className="h-16 w-16 text-gray-600 mx-auto mb-4" />
            <p className="text-white text-xl font-semibold">This account isn't linked to a restaurant</p>
            <p className="text-gray-400 mt-1">Sign in with the restaurant's kitchen or manager account.</p>
            <button type="button" onClick={() => base44.auth.logout(window.location.href)}
                className="mt-6 h-11 px-6 rounded-xl bg-orange-500 hover:bg-orange-400 text-white font-semibold inline-flex items-center gap-2">
                <LogOut className="h-4 w-4" /> Sign in with another account
            </button>
        </Screen>
    );
}

function Screen({ children }) {
    return (
        <div className="h-full min-h-screen bg-gray-950 flex items-center justify-center p-6">
            <div className="text-center">{children}</div>
        </div>
    );
}
