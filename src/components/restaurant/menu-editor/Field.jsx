import React, { useId } from 'react';
import { Label } from '@/components/ui/label';

/** A labelled field. `children` is a function that receives the id for the input. */
export default function Field({ label, hint, required, optional, className = '', children }) {
    const id = useId();
    return (
        <div className={className}>
            <Label htmlFor={id} className="block text-sm font-semibold text-pos-text mb-1.5">
                {label}
                {required && <span className="text-red-600" aria-hidden="true"> *</span>}
                {optional && <span className="font-normal text-pos-muted"> (optional)</span>}
            </Label>
            {children(id)}
            {hint && <p className="text-xs text-pos-muted mt-1.5 leading-relaxed">{hint}</p>}
        </div>
    );
}
