/**
 * src/lib/kds-settings.js
 * Settings for ONE kitchen screen, kept on the device.
 *
 * Each screen in a kitchen can want different things (the pass wants the Ready
 * column, the fryer doesn't), so these live in the device's storage rather than
 * on the restaurant. Storage can be missing or blocked in some WebViews: every
 * read and write is guarded and falls back to the defaults.
 */

export const KDS_DEFAULTS = {
    warnMins: 8,          // ticket turns amber
    lateMins: 15,         // ticket turns red
    scheduledLeadMins: 20, // a pre-order reaches the kitchen this long before it is due
    remindMins: 3,        // re-alert while a New ticket waits this long unstarted (0 = off)
    showReady: true,      // show the Ready column on this screen
    sound: true,
    stationId: '',        // which kitchen station this screen is ('' = all stations / expo)
};

const LIMITS = {
    warnMins: [1, 120],
    lateMins: [2, 180],
    scheduledLeadMins: [0, 180],
    remindMins: [0, 30],
};

const KEY = (restaurantId) => `mealdrop.kds.settings.${restaurantId || 'default'}`;

/** Clamp and type-check, so a hand-edited or old value can't break the screen. */
export function normaliseSettings(raw = {}) {
    const s = { ...KDS_DEFAULTS };
    for (const [k, [min, max]] of Object.entries(LIMITS)) {
        const n = Number(raw?.[k]);
        if (Number.isFinite(n)) s[k] = Math.min(max, Math.max(min, Math.round(n)));
    }
    if (typeof raw?.showReady === 'boolean') s.showReady = raw.showReady;
    if (typeof raw?.sound === 'boolean') s.sound = raw.sound;
    if (typeof raw?.stationId === 'string') s.stationId = raw.stationId.slice(0, 40);
    if (s.lateMins <= s.warnMins) s.lateMins = s.warnMins + 1;
    return s;
}

export function loadSettings(restaurantId) {
    try {
        const raw = window.localStorage.getItem(KEY(restaurantId));
        return normaliseSettings(raw ? JSON.parse(raw) : {});
    } catch {
        return { ...KDS_DEFAULTS };
    }
}

export function saveSettings(restaurantId, settings) {
    try { window.localStorage.setItem(KEY(restaurantId), JSON.stringify(normaliseSettings(settings))); } catch { /* storage unavailable */ }
}

// ── Lines a cook has ticked off on this screen ─────────────────────────────
// Per device on purpose: it's a cook's working mark ("done the fries"), not a
// change to the order. Kept for 12 hours, then dropped.

const DONE_KEY = 'mealdrop.kds.done';
const DONE_TTL = 12 * 60 * 60 * 1000;

export function loadDoneLines() {
    try {
        const raw = JSON.parse(window.localStorage.getItem(DONE_KEY) || '{}');
        const now = Date.now();
        return Object.fromEntries(Object.entries(raw).filter(([, t]) => now - Number(t) < DONE_TTL));
    } catch {
        return {};
    }
}

export function saveDoneLines(map) {
    try { window.localStorage.setItem(DONE_KEY, JSON.stringify(map)); } catch { /* storage unavailable */ }
}
