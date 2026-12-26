import React, { useId } from 'react';
import { Switch } from '@/components/ui/switch';

/** A switch with its label (and what it does) on the left. The whole row can be tapped. */
export default function ToggleRow({ label, hint, checked, onChange }) {
    const id = useId();
    return (
        <div className="flex items-center justify-between gap-4 min-h-[44px]">
            <label htmlFor={id} className="flex-1 min-w-0 cursor-pointer py-1">
                <span className="block text-sm font-semibold text-pos-text">{label}</span>
                {hint && <span className="block text-xs text-pos-muted mt-0.5 leading-relaxed">{hint}</span>}
            </label>
            <Switch id={id} checked={checked} onCheckedChange={onChange} />
        </div>
    );
}
