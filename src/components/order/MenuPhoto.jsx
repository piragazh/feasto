import React, { useState } from 'react';
import { sizedImage } from '@/lib/image-size';

/**
 * A menu picture on the ordering site, at about the size it is shown (the uploads are
 * 1-2 MB each, too slow for a phone). If the small copy fails, the original is tried once;
 * if that fails too, `fallback` is shown.
 */
export default function MenuPhoto({ url, width = 640, alt = '', fallback = null, loading = 'lazy', ...rest }) {
    const [failed, setFailed] = useState([]);
    const src = [...new Set([sizedImage(url, width), url])].find((u) => u && !failed.includes(u));
    if (!src) return fallback;
    return <img {...rest} src={src} alt={alt} loading={loading} decoding="async" onError={() => setFailed((f) => [...f, src])} />;
}
