/**
 * Tile colours in the new POS design.
 *
 * Every item in a category shares one colour; a single item can have its own.
 * In order: the item's own POS tile colour, then the category's
 * (restaurant.category_colors), then an automatic one - so a menu is coloured
 * from the first day, before anyone has chosen anything.
 *
 * The colours themselves are the .pos-tint-* classes in src/index.css, which
 * follow light and dark.
 */
export const TILE_COLORS = ['red', 'orange', 'amber', 'green', 'teal', 'blue', 'purple', 'pink', 'grey'];

// First match wins, so "Burger Meals" is a burger and "Peri Peri Chicken" is peri.
const BY_NAME = [
    [/drink|juice|water|coffee|tea\b|beverage|beer|wine|spirit/i, 'blue'],
    [/shake|smoothie|dessert|ice cream|cake|sweet/i, 'pink'],
    [/peri|spicy|hot\b|grill/i, 'red'],
    [/pizza|pasta/i, 'purple'],
    [/burger/i, 'orange'],
    [/wrap|salad|veg|kebab/i, 'green'],
    [/side|fries|chips|dip|sauce|extra|snack|starter/i, 'amber'],
    [/chicken|wing|meal|box|bucket|rice|main/i, 'teal'],
];
const ROTATION = ['teal', 'amber', 'purple', 'green', 'orange', 'blue', 'red', 'pink'];

export function categoryColor(category, { categoryColors, categories } = {}) {
    const chosen = categoryColors?.[category];
    if (TILE_COLORS.includes(chosen)) return chosen;
    if (!category) return 'grey';
    const named = BY_NAME.find(([pattern]) => pattern.test(category));
    if (named) return named[1];
    const index = (categories || []).indexOf(category);
    return index < 0 ? 'grey' : ROTATION[index % ROTATION.length];
}

export function itemColor(item, options) {
    return TILE_COLORS.includes(item?.pos_tile_color) ? item.pos_tile_color : categoryColor(item?.category, options);
}

/** A table's tile, by state: free green, in use orange, booked blue, to clean amber. */
const TABLE_TINT = { available: 'green', occupied: 'orange', reserved: 'blue', needs_cleaning: 'amber' };
export const tableTint = (status, hasOrders = status === 'occupied') =>
    `pos-tint-${hasOrders ? 'orange' : TABLE_TINT[status] || 'grey'} pos-tile-tint border-transparent`;

/** Category colours after an edit: follows a rename; '' goes back to automatic. */
export function withCategoryColor(categoryColors, oldName, newName, color) {
    const next = { ...(categoryColors || {}) };
    const kept = color === undefined ? next[oldName] : color;
    delete next[oldName];
    if (kept) next[newName] = kept;
    return next;
}
