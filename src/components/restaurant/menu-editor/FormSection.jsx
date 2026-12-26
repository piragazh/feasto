import React from 'react';

/** One titled part of the menu item form. `id` is what the section list scrolls to. */
export default function FormSection({ id, title, hint, action, children }) {
    return (
        <section id={id} data-form-section={id} aria-labelledby={`${id}-title`} className="scroll-mt-4 py-6 first:pt-2 border-b border-pos-line last:border-b-0">
            <div className="flex items-start justify-between gap-4 mb-4">
                <div className="min-w-0">
                    <h3 id={`${id}-title`} className="text-base font-bold text-pos-text">{title}</h3>
                    {hint && <p className="text-sm text-pos-muted mt-0.5">{hint}</p>}
                </div>
                {action && <div className="flex-shrink-0">{action}</div>}
            </div>
            <div className="space-y-5">{children}</div>
        </section>
    );
}
