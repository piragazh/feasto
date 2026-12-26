import React from 'react';
import { toast } from 'sonner';
import { SELECT } from './fieldStyles';

/** Fills a group with every item of a category, or with a saved template. Replaces its choices. */
export default function LoadOptions({ categories, menuItems, templates, onLoad }) {
    const fromCategory = (name) => {
        const options = menuItems.filter(item => item.category === name).map(item => ({ label: item.name, price: 0 }));
        onLoad(options);
        toast.success(`Loaded ${options.length} items from ${name}`);
    };
    const fromTemplate = (name) => {
        const template = templates.find(t => t.name === name);
        if (!template) return;
        onLoad(template.options.map(o => ({ ...o })));
        toast.success(`Loaded template: ${template.name}`);
    };
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select aria-label="Fill choices from a category" value="" onChange={(e) => e.target.value && fromCategory(e.target.value)} className={SELECT}>
                <option value="">Fill from a category…</option>
                {categories.map(cat => <option key={cat} value={cat}>{cat}</option>)}
            </select>
            <select aria-label="Fill choices from a template" value="" onChange={(e) => e.target.value && fromTemplate(e.target.value)} className={SELECT}>
                <option value="">Fill from a template…</option>
                {templates.map(t => <option key={t.name} value={t.name}>{t.name}</option>)}
            </select>
        </div>
    );
}
