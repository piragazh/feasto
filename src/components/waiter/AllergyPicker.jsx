import React from 'react';
import { ALLERGY_WORDS } from '@/lib/waiter-logic';
import { Chip } from './WaiterKit';

const say = (words) => words.charAt(0).toUpperCase() + words.slice(1);

/** What the guest can't have, in everyday words. value: { allergens, other } */
export default function AllergyPicker({ value, onChange, autoFocus = false }) {
    const { allergens, other } = value;
    const toggle = (id) => onChange({ ...value, allergens: allergens.includes(id) ? allergens.filter((a) => a !== id) : [...allergens, id] });
    return (
        <div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Allergies">
                {Object.entries(ALLERGY_WORDS).map(([id, words]) => <Chip key={id} danger on={allergens.includes(id)} onClick={() => toggle(id)}>{say(words)}</Chip>)}
            </div>
            <input value={other} onChange={(e) => onChange({ ...value, other: e.target.value })} maxLength={80} autoFocus={autoFocus} placeholder="Something else? Type it here" aria-label="Another allergy"
                className="mt-3 w-full h-14 rounded-2xl border-2 border-pos-line bg-pos-surface px-4 text-lg font-semibold text-pos-text placeholder:text-pos-muted focus:outline-none focus:border-red-700" />
        </div>
    );
}
