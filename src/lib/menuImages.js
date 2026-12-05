/**
 * Menu pictures on POS / kiosk tiles.
 *
 * menuThumb(url) adds the ?md_thumb=1 marker. The service worker (/sw.js)
 * strips it before downloading, shrinks the picture once to a small WebP and
 * keeps it on the device, so tiles load instantly from then on. Without a
 * service worker the marker is just an ignored query parameter.
 *
 * precacheMenuImages(urls) asks the service worker to download a whole menu's
 * pictures in the background, so every category is ready before it is opened.
 */

export function menuThumb(url) {
    if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return url;
    try {
        const u = new URL(url);
        u.searchParams.set('md_thumb', '1');
        return u.toString();
    } catch {
        return url;
    }
}

let lastSignature = '';

export function precacheMenuImages(urls) {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const list = [...new Set((urls || []).filter(Boolean))].sort();
    const signature = list.join('|');
    if (!list.length || signature === lastSignature) return;
    const send = (worker) => {
        if (!worker) return;
        worker.postMessage({ type: 'PRECACHE_IMAGES', urls: list });
        lastSignature = signature;
    };
    if (navigator.serviceWorker.controller) send(navigator.serviceWorker.controller);
    else navigator.serviceWorker.ready.then((reg) => send(reg.active)).catch(() => {});
}
