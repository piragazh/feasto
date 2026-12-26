import React from 'react';

const CHANNELS = [
    ['both', 'Online and in store'],
    ['online_only', 'Online only'],
    ['pos_only', 'In store only'],
];

/** Where the item can be ordered. */
export default function ChannelPicker({ value, onChange }) {
    return (
        <div role="radiogroup" aria-label="Where it sells" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {CHANNELS.map(([key, label]) => (
                <button key={key} type="button" role="radio" aria-checked={value === key} onClick={() => onChange(key)}
                    className={`h-11 px-3 rounded-lg border text-sm font-semibold transition-colors ${
                        value === key ? 'border-orange-700 bg-orange-50 text-orange-800 ring-1 ring-orange-700' : 'border-pos-line bg-white text-pos-text hover:bg-pos-ground'
                    }`}>
                    {label}
                </button>
            ))}
        </div>
    );
}
