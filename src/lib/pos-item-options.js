/**
 * Choosing an item's options at the till - the rules behind the new design's
 * options panel (POSItemOptionsPanel). Pure, so they are unit tested.
 *
 * Same rules and same cart line as the classic sheet (POSItemCustomization):
 * the kitchen ticket, the receipt and editing a line later all read the fields
 * built by confirmItem, whichever layout rang the item in.
 *
 * A selection is { picks, mealPicks, isMeal }. picks / mealPicks are keyed by
 * group NAME: a label for a single choice, a list of labels for a multiple.
 */
import { optionPrice } from './item-pricing';
import { usableOptionGroups } from './option-groups';

const groupsOf = (item) => usableOptionGroups(item?.customization_options);
const mealUpgradeOf = (item) => groupsOf(item).find(g => g.type === 'meal_upgrade');
const labelsOf = (value) => (Array.isArray(value) ? value : value ? [value] : []);

export const isMealOption = (opt) => String(opt?.label || '').toLowerCase().includes('meal');

/** The option a meal-upgrade group is charged at: the meal, or on its own. */
export function mealUpgradeOption(group, isMeal) {
    return group.options.find(o => String(o.label || '').toLowerCase().includes(isMeal ? 'meal' : 'own'))
        || (isMeal ? group.options[1] : group.options[0]);
}

/** A group's heading: no trailing colon, never blank. */
export function groupTitle(group) {
    if (group?.type === 'meal_upgrade') return 'Make it a meal?';
    return String(group?.name || '').replace(/\s*:+\s*$/, '').trim() || 'Options';
}

/** Groups to show now, in menu order. Meal choices follow the meal question. */
export function visibleGroups(item, isMeal) {
    return groupsOf(item).flatMap(group => {
        const own = { group, meal: false };
        if (group.type !== 'meal_upgrade' || !isMeal) return [own];
        return [own, ...usableOptionGroups(group.meal_customizations).map(sub => ({ group: sub, meal: true }))];
    });
}

/** Labels chosen in a group. */
export function chosenLabels(selection, { group, meal }) {
    if (group.type === 'meal_upgrade') return labelsOf(mealUpgradeOption(group, selection.isMeal)?.label);
    return labelsOf((meal ? selection.mealPicks : selection.picks)[group.name]);
}

/** Keep only choices the item still offers (a line edited after a menu change). */
function keepKnown(picks, groups) {
    const out = {};
    for (const group of groups) {
        const value = picks?.[group.name];
        const known = labelsOf(value).filter(label => group.options.some(o => o.label === label));
        if (known.length) out[group.name] = Array.isArray(value) ? known : known[0];
    }
    return out;
}

export function startSelection(item, { customizations, mealCustomizations, isMeal } = {}) {
    const upgrade = mealUpgradeOf(item);
    const meal = !!isMeal && !!upgrade;
    return {
        picks: keepKnown(customizations, groupsOf(item).filter(g => g.type !== 'meal_upgrade')),
        mealPicks: meal ? keepKnown(mealCustomizations, usableOptionGroups(upgrade.meal_customizations)) : {},
        isMeal: meal,
    };
}

/** Tap a choice. Returns { selection } or { limit } when the group is full. */
export function toggleChoice(selection, { group, meal }, opt) {
    if (group.type === 'meal_upgrade') {
        const isMeal = isMealOption(opt);
        return { selection: { ...selection, isMeal, mealPicks: isMeal ? selection.mealPicks : {} } };
    }
    const key = meal ? 'mealPicks' : 'picks';
    const current = selection[key][group.name];
    let next;
    if (group.type === 'single') {
        // A required choice is swapped, never emptied; an optional one can be.
        next = current === opt.label && !group.required ? undefined : opt.label;
    } else {
        const list = labelsOf(current);
        if (list.includes(opt.label)) next = list.filter(label => label !== opt.label);
        else if (group.max_quantity && list.length >= group.max_quantity) return { limit: group.max_quantity };
        else next = [...list, opt.label];
        if (!next.length) next = undefined;
    }
    const picks = { ...selection[key], [group.name]: next };
    if (next === undefined) delete picks[group.name];
    return { selection: { ...selection, [key]: picks } };
}

/**
 * Choosing with the keyboard. Which choice is marked when a question opens: the
 * one picked, else the first where an answer is needed. An optional question
 * opens with nothing marked (-1), so Enter goes past it.
 */
export function startMark(selection, entry) {
    const [picked] = chosenLabels(selection, entry);
    const at = entry.group.options.findIndex(o => o.label === picked);
    return at >= 0 ? at : entry.group.required ? 0 : -1;
}

/** Take a choice, never drop it: pressing Enter on one already picked keeps it. */
export function takeChoice(selection, entry, index) {
    const opt = entry.group.options[index];
    if (!opt || chosenLabels(selection, entry).includes(opt.label)) return { selection };
    return toggleChoice(selection, entry, opt);
}

/**
 * Where an arrow key moves the mark. places: [{ top, left }], the choices as they
 * are laid out. Up and Down go by row; with one row they go along it.
 */
export function moveMark(key, at, places, lowest = 0) {
    const last = places.length - 1;
    const keep = (n) => Math.min(Math.max(n, lowest), last);
    if (at < 0) return key === 'ArrowRight' || key === 'ArrowDown' ? 0 : at;
    if (key === 'ArrowRight') return keep(at + 1);
    if (key === 'ArrowLeft') return keep(at - 1);
    const down = key === 'ArrowDown';
    const here = places[at];
    const tops = [...new Set(places.map(p => p.top))].sort((a, b) => a - b);
    if (tops.length === 1) return keep(at + (down ? 1 : -1));
    const row = tops[tops.indexOf(here.top) + (down ? 1 : -1)];
    if (row === undefined) return down ? at : keep(lowest < 0 ? -1 : at);
    let best = at;
    let gap = Infinity;
    places.forEach((p, i) => { const d = Math.abs(p.left - here.left); if (p.top === row && d < gap) { best = i; gap = d; } });
    return best;
}

/** Price of one, with its options, in pounds to the penny. */
export function selectionPrice(item, selection) {
    const base = Number(item?.pos_price != null ? item.pos_price : item?.price) || 0;
    const extras = visibleGroups(item, selection.isMeal).reduce((sum, entry) => {
        const chosen = chosenLabels(selection, entry);
        return sum + chosen.reduce((s, label) => s + optionPrice(entry.group.options.find(o => o.label === label)), 0);
    }, 0);
    return Math.round((base + extras) * 100) / 100;
}

/** The first required group still to choose, or null when complete. */
export function firstMissing(item, selection) {
    return visibleGroups(item, selection.isMeal)
        .find(entry => entry.group.required && chosenLabels(selection, entry).length === 0) || null;
}

/** What the main button says while a choice is missing: "Choose a drink". */
export function missingPrompt({ group }) {
    const title = groupTitle(group);
    if (title === 'Options') return 'Choose an option';
    return /^choose\b/i.test(title) ? title.replace(/\s*\(max.*\)$/i, '') : `Choose ${title}`;
}

/** Choices in one line, for the panel header. "On its own" is not worth saying. */
export function selectionSummary(item, selection) {
    return visibleGroups(item, selection.isMeal)
        .filter(({ group }) => group.type !== 'meal_upgrade' || selection.isMeal)
        .flatMap(entry => chosenLabels(selection, entry)).map(label => label.trim()).join(', ');
}

/** The cart line - the same shape the classic sheet hands over. */
export function confirmItem(item, selection, note) {
    const price = selectionPrice(item, selection);
    return {
        ...item,
        price,
        // The cart prefers pos_price, so it has to move with price.
        pos_price: item?.pos_price != null ? price : undefined,
        customizations: selection.isMeal ? { ...selection.picks, ...selection.mealPicks } : selection.picks,
        mealCustomizations: selection.isMeal ? { ...selection.mealPicks } : null,
        specialInstructions: String(note || '').trim(),
        isMeal: selection.isMeal,
    };
}
