import React from 'react';
import { Label } from '@/components/ui/label';
import { categoryColor } from '@/lib/posTileColors';

const SWATCHES = [
    ['red', 'bg-red-500'], ['orange', 'bg-orange-500'], ['amber', 'bg-amber-500'], ['green', 'bg-green-500'],
    ['teal', 'bg-teal-500'], ['blue', 'bg-blue-500'], ['purple', 'bg-purple-500'], ['pink', 'bg-pink-500'], ['grey', 'bg-gray-400'],
];

/** The colour every item in a category takes on the till's new design. */
export default function CategoryColorPicker({ value, onChange, category }) {
    return (
        <div>
            <Label>POS tile colour</Label>
            <div className="flex flex-wrap items-center gap-2 mt-1.5" role="radiogroup" aria-label="POS tile colour for this category">
                <button type="button" role="radio" aria-checked={!value} onClick={() => onChange('')}
                    className={`h-9 px-3 rounded-lg border text-sm font-medium ${!value ? 'ring-2 ring-offset-2 ring-gray-900 border-gray-300' : 'border-gray-300 text-gray-600'}`}>
                    Automatic
                </button>
                {SWATCHES.map(([color, cls]) => (
                    <button key={color} type="button" role="radio" aria-checked={value === color} aria-label={color} title={color} onClick={() => onChange(color)}
                        className={`h-9 w-9 rounded-lg ${cls} ${value === color ? 'ring-2 ring-offset-2 ring-gray-900' : ''}`} />
                ))}
            </div>
            <p className="text-xs text-gray-500 mt-1.5">
                Every item in this category uses this colour on tills with the new POS design.
                {!value && category?.trim() ? ` Automatic picks ${categoryColor(category)} here.` : ''} You can still give a single item its own colour.
            </p>
        </div>
    );
}
