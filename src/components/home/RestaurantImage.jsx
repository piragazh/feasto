import React, { useState } from 'react';
import { sizedImage } from '@/lib/image-size';

const FALLBACK = 'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=600';

/**
 * A card photo at the size it is shown. `priority` is for the first card only; the rest
 * wait until they are near the screen. If the resized copy fails, the original is used.
 */
export default function RestaurantImage({ restaurant, priority = false, className = '', sizes = '(min-width: 1152px) 368px, (min-width: 768px) 50vw, 100vw' }) {
    const [stage, setStage] = useState(0);
    const url = stage === 2 ? FALLBACK : restaurant.image_url || FALLBACK;
    const small = sizedImage(url, 480);
    const resized = stage !== 1 && small !== url;
    const loading = priority ? { fetchpriority: 'high' } : { loading: 'lazy' };
    return (
        <img
            {...loading}
            decoding="async"
            sizes={resized ? sizes : undefined}
            srcSet={resized ? `${small} 480w, ${sizedImage(url, 800)} 800w` : undefined}
            src={resized ? small : url}
            alt=""
            onError={() => setStage((s) => Math.min(s + 1, 2))}
            className={className}
        />
    );
}
