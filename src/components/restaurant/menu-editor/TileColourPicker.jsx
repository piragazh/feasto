import React from 'react';
import { Check } from 'lucide-react';

const COLOURS = [
    ['red', 'bg-red-500'], ['orange', 'bg-orange-500'], ['amber', 'bg-amber-500'], ['green', 'bg-green-500'],
    ['teal', 'bg-teal-500'], ['blue', 'bg-blue-500'], ['purple', 'bg-purple-500'], ['pink', 'bg-pink-500'],
];

/** The item's colour on the till. "none" follows the category's colour. */
export default function TileColourPicker({ value, onChange }) {
    return (
        <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="POS tile colour">
            <button type="button" role="radio" aria-checked={value === 'none'} onClick={() => onChange('none')}
                className={`h-11 px-4 rounded-lg border text-sm font-semibold ${value === 'none' ? 'border-orange-700 bg-orange-50 text-orange-800 ring-1 ring-orange-700' : 'border-pos-line text-pos-text hover:bg-pos-ground'}`}>
                Same as category
            </button>
            {COLOURS.map(([colour, cls]) => (
                <button key={colour} type="button" role="radio" aria-checked={value === colour} aria-label={colour} title={colour} onClick={() => onChange(colour)}
                    className={`h-11 w-11 rounded-lg flex items-center justify-center ${cls} ${value === colour ? 'ring-2 ring-offset-2 ring-pos-text' : ''}`}>
                    {value === colour && <Check className="h-5 w-5 text-white" />}
                </button>
            ))}
        </div>
    );
}
