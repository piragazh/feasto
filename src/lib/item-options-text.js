/** What was chosen with an item ("Large, Cheese, Onion"), in one line, for a bill on the screen. */
export function optionsText(customizations) {
    if (!customizations || typeof customizations !== 'object') return '';
    return Object.values(customizations).flat().filter(v => v !== null && v !== undefined && v !== '' && typeof v !== 'object').join(', ');
}
