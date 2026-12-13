/**
 * Option groups that can actually be chosen from.
 *
 * A menu item can carry a group with no options in it - left behind when an
 * editor added a group and never filled it. Every ordering screen showed it:
 * a blank step in the stepped POS layout, an empty heading elsewhere. Worse,
 * choices are stored by group NAME, so an empty unnamed group shares its slot
 * with any other unnamed group - stepping through it in the fullscreen layout
 * wiped the choice made in the real one (Smash Box Meal lost its extra cheese,
 * and it was not charged).
 *
 * Groups with no options are left out everywhere a customer or cashier picks
 * options, and the server ignores them when checking required choices (a
 * "required" group with nothing in it could never be satisfied).
 */
export function usableOptionGroups(groups) {
    return (Array.isArray(groups) ? groups : []).filter(g => g && Array.isArray(g.options) && g.options.length > 0);
}

/** The item with only its usable groups - the same object when nothing changes. */
export function withUsableOptions(item) {
    if (!item || !Array.isArray(item.customization_options)) return item;
    const usable = usableOptionGroups(item.customization_options);
    return usable.length === item.customization_options.length ? item : { ...item, customization_options: usable };
}

/**
 * Group names that appear more than once among usable groups (a blank name
 * counts as one name). Two groups sharing a name share one slot for the
 * choice, so the menu editor refuses to save them.
 */
export function duplicateGroupNames(groups) {
    const seen = new Map();
    for (const g of usableOptionGroups(groups)) {
        const key = String(g.name || '').trim().replace(/\s*:+\s*$/, '').toLowerCase();
        seen.set(key, (seen.get(key) || 0) + 1);
    }
    return [...seen.entries()].filter(([, n]) => n > 1).map(([k]) => k || '(no name)');
}
