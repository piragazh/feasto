import React, { useEffect, useState } from 'react';
import { UtensilsCrossed } from 'lucide-react';
import { iconGlyph } from '@/lib/iconGlyph';
import { menuThumb } from '@/lib/menuImages';

/**
 * A category's menu icon in the colour around it (new POS design). The icon's
 * white drawing is lifted off its background; a picture that is not a flat
 * icon is shown as it is. Decorative: the name is always beside it.
 */
export default function POSCategoryIcon({ image, className = 'w-8 h-8' }) {
    const [glyph, setGlyph] = useState(undefined);
    const url = image ? menuThumb(image) : '';

    useEffect(() => {
        let live = true;
        setGlyph(undefined);
        if (url) iconGlyph(url).then(png => { if (live) setGlyph(png); });
        return () => { live = false; };
    }, [url]);

    if (!url) return <UtensilsCrossed className={`${className} pos-tile-ink p-[12%]`} aria-hidden="true" />;
    if (glyph === undefined) return <span className={`${className} block`} aria-hidden="true" />;
    if (!glyph) return <img src={url} alt="" className={`${className} object-cover rounded-xl`} />;
    const mask = `url(${glyph}) center / contain no-repeat`;
    return <span aria-hidden="true" className={`${className} block pos-tile-dot`} style={{ mask, WebkitMask: mask }} />;
}
