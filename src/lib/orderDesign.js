/**
 * The online ordering site in the new design: colour tiles, as on the POS and kiosk.
 *
 * Each restaurant switches it on with its menu layout ("Colour tiles" in
 * Profile settings, menu_layout = 'tiles'). A link with ?design=tiles shows it
 * before anyone switches it on, and ?design=classic shows the old look again;
 * neither changes what other customers see.
 *
 * The item options here use the ordering site's own shape (ItemCustomizationModal):
 *   customizations[group] = 'Spicy' | ['Cheese', 'Mayo']
 *   customizations[`${group}_meal_customizations`] = { Drink: 'Pepsi', Dips: ['BBQ'] }
 *   itemQuantities[`${group}_${label}`] / [`${group}_meal_${sub}_${label}`] = how many
 */
export const TILES = 'tiles';

const PREVIEW_KEY = 'mealdrop.order.design';

function sessionStore() {
    try { return typeof window !== 'undefined' ? window.sessionStorage : null; } catch { return null; }
}

/**
 * Is the new design on for this visit? search is location.search. A ?design=
 * preview is remembered for the browser tab, so it carries on to the checkout.
 */
export function tilesDesignOn(restaurant, search = '', store = sessionStore()) {
    let asked = '';
    try { asked = new URLSearchParams(search).get('design') || ''; } catch { asked = ''; }
    if (asked === TILES || asked === 'classic') {
        try { store?.setItem(PREVIEW_KEY, asked); } catch { /* private mode */ }
    } else {
        try { asked = store?.getItem(PREVIEW_KEY) || ''; } catch { asked = ''; }
    }
    if (asked === TILES) return true;
    if (asked === 'classic') return false;
    return restaurant?.menu_layout === TILES;
}

/**
 * The colour of main buttons: the restaurant's brand colour when text on it is
 * readable (4.5:1), else the POS's dark orange. As CSS variables.
 */
export function orderAccentVars(brand, contrast) {
    const ok = brand?.primary && brand?.onPrimary && contrast(brand.primary, brand.onPrimary) >= 4.5;
    return { '--order-accent': ok ? brand.primary : '#C2410C', '--order-on-accent': ok ? brand.onPrimary : '#ffffff' };
}

const empty = (v) => !v || (Array.isArray(v) && v.length === 0);

/**
 * The first required question still unanswered, or null. The same rules as the
 * classic modal's add button: a meal's own questions count only once Meal is chosen.
 */
export function missingChoice(item, customizations = {}) {
    for (const group of item?.customization_options || []) {
        if (group.required && empty(customizations[group.name])) return { name: group.name, meal: false };
        if (group.type === 'meal_upgrade' && customizations[group.name] === 'Meal') {
            const meal = customizations[`${group.name}_meal_customizations`] || {};
            for (const sub of group.meal_customizations || []) {
                if (sub.required && empty(meal[sub.name])) return { name: sub.name, meal: true };
            }
        }
    }
    return null;
}

/** What the add button says while a question is unanswered. */
export function missingLabel(missing) {
    if (!missing) return '';
    const name = questionName({ name: missing.name });
    if (!name || name === 'Options') return 'Choose an option';
    if (/^(choose|pick|select)\b/i.test(name)) return name.charAt(0).toUpperCase() + name.slice(1);
    return `Choose ${name.charAt(0).toLowerCase()}${name.slice(1)}`;
}

/** A question's name as shown: "Tower Burger:" becomes "Make it a meal?", "Drink:" becomes "Drink". */
export function questionName(group) {
    if (group?.type === 'meal_upgrade') return 'Make it a meal?';
    return String(group?.name || '').replace(/\s*:+\s*$/, '').trim() || 'Options';
}

/** One line for a basket: "Spicy, Meal, Pepsi 330ml, 2× BBQ dip". */
export function choicesText(customizations, itemQuantities = {}) {
    if (!customizations || typeof customizations !== 'object') return '';
    const out = [];
    const add = (label, key) => {
        const text = String(label ?? '').trim();
        if (!text) return;
        const n = Number(itemQuantities?.[key]) || 0;
        out.push(n > 1 ? `${n}× ${text}` : text);
    };
    for (const [group, value] of Object.entries(customizations)) {
        if (group.endsWith('_meal_customizations')) continue;
        if (Array.isArray(value)) value.forEach(v => add(v, `${group}_${v}`));
        else if (value && typeof value === 'object') { if ('selection' in value) add(value.selection, ''); }
        else add(value, '');
        const meal = customizations[`${group}_meal_customizations`];
        if (meal && typeof meal === 'object') {
            for (const [sub, picked] of Object.entries(meal)) {
                if (Array.isArray(picked)) picked.forEach(v => add(v, `${group}_meal_${sub}_${v}`));
                else add(picked, '');
            }
        }
    }
    return out.join(', ');
}

/**
 * Change how many of one choice in a "pick several" question. path: [group] or
 * [`${group}_meal_customizations`, sub]; prefix: the itemQuantities key before the
 * label. The question's limit (max_quantity, else 10) counts every choice in it.
 * Returns the new { customizations, itemQuantities }, or null when over the limit.
 */
export function stepChoice({ customizations, itemQuantities }, { path, prefix, label, delta, max }) {
    const key = `${prefix}${label}`;
    const now = Number(itemQuantities[key]) || 0;
    const next = Math.max(0, now + delta);
    const limit = Number(max) > 0 ? Number(max) : 10;
    if (delta > 0) {
        const total = Object.keys(itemQuantities).filter(k => k.startsWith(prefix)).reduce((s, k) => s + (Number(itemQuantities[k]) || 0), 0);
        if (total >= limit) return null;
    }
    const quantities = { ...itemQuantities, [key]: next };
    const read = path.length === 1 ? customizations[path[0]] : customizations[path[0]]?.[path[1]];
    const list = Array.isArray(read) ? read : [];
    const picked = next > 0 ? (list.includes(label) ? list : [...list, label]) : list.filter(l => l !== label);
    const custom = path.length === 1
        ? { ...customizations, [path[0]]: picked }
        : { ...customizations, [path[0]]: { ...(customizations[path[0]] || {}), [path[1]]: picked } };
    return { customizations: custom, itemQuantities: quantities };
}
