const BASE44_FILE = /^https:\/\/(?:base44\.app\/api\/apps\/\w+\/files\/mp\/public|media\.base44\.com\/images\/public|\w+\.supabase\.co\/storage\/v1\/object\/public\/base44-prod\/public)\/(\w+)\/([^/?#]+\.(?:png|jpe?g|webp))$/i;

/**
 * Ask the image host for a picture near the size it is shown at, in a modern format,
 * instead of the full upload. Hosts we don't recognise are returned unchanged.
 */
export function sizedImage(url, width) {
    if (!url || typeof url !== 'string') return url;

    // Our Cloudinary account: only plain uploads (/upload/v123/...), not ones already transformed
    if (/res\.cloudinary\.com\/dbbjc1cre\/image\/upload\/v\d+\//.test(url)) {
        return url.replace('/image/upload/', `/image/upload/f_auto,q_auto,c_limit,w_${width}/`);
    }
    // Pictures already sized by their host as c_thumb,w_1537,h_480
    const thumb = /\/c_thumb,w_(\d+),h_(\d+)\//.exec(url);
    if (thumb) {
        const w = Math.min(width, Number(thumb[1]));
        return url.replace(thumb[0], `/c_thumb,w_${w},h_${Math.round((w * thumb[2]) / thumb[1])}/`);
    }
    // Files uploaded through the app. Older ones sit on a slow store that phones can't cache;
    // the same files are on media.base44.com, which can also resize them.
    const file = BASE44_FILE.exec(url);
    if (file) {
        const [, app, name] = file;
        const full = `https://media.base44.com/images/public/${app}/${name}`;
        const size = `v1/fit/w_${width},h_${width},q_80`;
        // Photos become a JPEG: always small, whatever the browser says it accepts (the
        // service worker says nothing, and would be sent a large PNG).
        if (/(_generated_image\.png|\.jpe?g)$/i.test(name)) return `${full}/${size}/photo.jpg`;
        // Other PNGs may be see-through, so they keep their format. WebP uploads are small already.
        return /\.png$/i.test(name) ? `${full}/${size},enc_auto/${name}` : full;
    }
    if (url.startsWith('https://images.unsplash.com/')) {
        try {
            const u = new URL(url);
            u.searchParams.set('w', String(width));
            u.searchParams.set('auto', 'format');
            u.searchParams.set('q', '70');
            return u.toString();
        } catch { return url; }
    }
    return url;
}
