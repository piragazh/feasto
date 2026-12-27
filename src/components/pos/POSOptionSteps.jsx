import React from 'react';
import { chosenLabels, groupTitle } from '@/lib/pos-item-options';
import { POS_FOCUS } from '@/lib/posDesign';

/** The item's questions in order, with what was picked: see the build so far, tap to go back to one. */
export default function POSOptionSteps({ groups, selection, current, onStep }) {
    return (
        <nav aria-label="Questions" className="flex-shrink-0 flex gap-2 px-4 pt-3 overflow-x-auto [scrollbar-width:none]">
            {groups.map((entry, index) => {
                const picked = chosenLabels(selection, entry).join(', ');
                const on = index === current;
                return (
                    <button key={`${entry.meal}-${entry.group.name}-${index}`} type="button" aria-current={on ? 'step' : undefined} onClick={() => onStep(index)}
                        aria-label={`Question ${index + 1}, ${groupTitle(entry.group)}: ${picked || 'nothing chosen'}`}
                        className={`${POS_FOCUS} h-14 px-3.5 flex-shrink-0 max-w-[200px] rounded-xl text-left transition-colors ${on ? 'bg-pos-text text-pos-surface' : 'bg-pos-ground text-pos-text hover:bg-pos-line'}`}>
                        <span className="block text-sm font-bold leading-tight truncate">{groupTitle(entry.group)}</span>
                        <span className="block text-sm font-medium leading-tight truncate opacity-80">{picked || (entry.group.required ? 'Choose' : 'Optional')}</span>
                    </button>
                );
            })}
        </nav>
    );
}
