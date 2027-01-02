import React from 'react';
import { Check, ShoppingBag } from 'lucide-react';

/** "Parcel ticket": this order also prints at the parcel counter (src/lib/printer-routing.js). */
export default function ParcelTick({ on, onChange, v2 = false, isDark = false, block = false, disabled = false }) {
    const look = v2
        ? (on ? 'border-accent-500 bg-accent-500/15 text-pos-text' : 'border-pos-line bg-pos-surface text-pos-text hover:border-accent-500/60')
        : on ? 'border-accent-500 bg-accent-500/15' : isDark ? 'border-white/[0.12] bg-white/5' : 'border-gray-300 bg-white';
    return (
        <button type="button" role="checkbox" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}
            className={`${block ? 'w-full' : ''} h-14 pl-3 pr-4 rounded-2xl border-2 flex items-center gap-3 text-left disabled:opacity-40 ${look} ${v2 ? '' : isDark ? 'text-white' : 'text-gray-900'}`}>
            <span aria-hidden="true" className={`h-8 w-8 flex-shrink-0 rounded-xl border-2 flex items-center justify-center ${on ? 'bg-accent-700 border-accent-700 text-white' : v2 ? 'border-pos-muted' : 'border-gray-400'}`}>
                {on && <Check className="h-5 w-5" strokeWidth={3} />}
            </span>
            <span className="text-base font-extrabold leading-tight">Parcel ticket</span>
            <ShoppingBag className="h-5 w-5 ml-auto flex-shrink-0 opacity-70" aria-hidden="true" />
        </button>
    );
}
