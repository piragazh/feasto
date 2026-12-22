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
    // Files uploaded through the app
    const file = /^https:\/\/(?:base44\.app\/api\/apps\/\w+\/files\/mp\/public|media\.base44\.com\/images\/public)\/(\w+)\/([^/?#]+\.(?:png|jpe?g|webp))$/i.exec(url);
    if (file) {
        return `https://media.base44.com/images/public/${file[1]}/${file[2]}/v1/fit/w_${width},h_${width},q_80,enc_auto/${file[2]}`;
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
