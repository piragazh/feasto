import React from 'react';
import EditorItemCard from './menu-editor/EditorItemCard';

/** One category's items on the menu page. */
export default function MenuItemsGrid({ items, selectedItems, copiedCustomizations, title = 'Menu items', hint, ...actions }) {
    if (items.length === 0) return null;
    return (
        <section aria-label={title}>
            <h3 className="flex items-baseline gap-2 text-base font-bold text-pos-text">
                <span className="inline-block first-letter:uppercase">{title}</span>
                <span className="text-sm font-medium text-pos-muted tabular-nums">{items.length}</span>
            </h3>
            {hint && <p className="text-sm text-pos-muted mt-0.5">{hint}</p>}
            <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-3 mt-3">
                {items.map(item => (
                    <EditorItemCard key={item.id} item={item} selected={selectedItems.includes(item.id)} canPaste={!!copiedCustomizations} {...actions} />
                ))}
            </div>
        </section>
    );
}
