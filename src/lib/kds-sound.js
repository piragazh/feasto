/**
 * src/lib/kds-sound.js
 * Kitchen display alerts, made with Web Audio so there are no files to load.
 *
 * Browsers - and the Android WebView - keep audio locked until someone touches
 * the screen. A kitchen tablet left on overnight is never touched before the
 * first order, so the first order arrived in silence. `unlock()` is called on
 * every touch, and `isLocked()` lets the screen ask for one tap up front.
 */

let ctx = null;

function context() {
    if (typeof window === 'undefined') return null;
    if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        try { ctx = new AC(); } catch { return null; }
    }
    return ctx;
}

export function unlock() {
    const c = context();
    if (c && c.state === 'suspended') c.resume?.().catch(() => {});
}

export function isLocked() {
    const c = context();
    return !!c && c.state !== 'running';
}

function tones(list) {
    const c = context();
    if (!c) return;
    if (c.state === 'suspended') c.resume?.().catch(() => {});
    let t = c.currentTime + 0.02;
    for (const [freq, dur, gap = 0.05, vol = 0.3] of list) {
        try {
            const osc = c.createOscillator();
            const gain = c.createGain();
            osc.connect(gain);
            gain.connect(c.destination);
            osc.frequency.value = freq;
            gain.gain.setValueAtTime(vol, t);
            gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
            osc.start(t);
            osc.stop(t + dur);
        } catch { /* audio not available */ }
        t += dur + gap;
    }
}

export const SOUNDS = {
    /** A new ticket: the original three rising tones. */
    newOrder: () => tones([[880, 0.3, 0.12], [990, 0.3, 0.12], [1100, 0.3]]),
    /** A ticket waiting too long: one soft tone. */
    reminder: () => tones([[660, 0.35, 0, 0.2]]),
    /** An order changed while on the board. */
    updated: () => tones([[1100, 0.2, 0.08], [880, 0.25]]),
    /** An order cancelled while on the board - low and repeated, so it is not mistaken for a new one. */
    cancelled: () => tones([[330, 0.4, 0.1, 0.4], [330, 0.4, 0.1, 0.4], [262, 0.6, 0, 0.4]]),
};
