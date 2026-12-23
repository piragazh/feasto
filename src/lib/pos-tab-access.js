/**
 * Which POS screens the signed-in staff member may open.
 *
 * Every role used to see every tab - a waiter could open Reports, End of Day,
 * Staff management and Settings, including the Permissions page itself. The
 * rules below hide a screen unless the role holds one of the listed
 * permissions (restaurant.role_permissions, or the defaults).
 *
 * No staff signed in means the restaurant has no staff set up (the staff login
 * screen is mandatory once it does), so the owner keeps the full till - the
 * same as before staff existed.
 *
 * This is the screen layer. Money actions are still checked by the server from
 * the signed staff session (void, discount, edit, coupon, No Sale).
 */
import { PERMISSIONS as P, roleHasPermission } from './posPermissions';

// Tab id -> any ONE of these permissions opens it. [] = everyone.
export const TAB_PERMISSIONS = {
    'order-entry': [P.ORDER_CREATE],
    queue:         [],
    messages:      [P.ORDER_CREATE],
    tables:        [P.ORDER_CREATE],
    waitlist:      [P.ORDER_CREATE],
    payment:       [P.PAYMENT_TAKE],
    kitchen:       [],
    history:       [P.ORDER_CREATE],
    reports:       [P.REPORTS_VIEW],
    // End of Day holds the cash drawer too: opening a float and paid in/out
    // belong to whoever takes payment; the Z-report itself needs eod.run.
    eod:           [P.EOD_RUN, P.PAYMENT_TAKE],
    // Staff holds the time clock, which everyone uses; managing the team
    // inside it needs staff.manage (see canUse below).
    staff:         [],
    settings:      [P.SETTINGS_MANAGE],
};

export const ALL_TABS = Object.keys(TAB_PERMISSIONS);

/** May this staff member do this? No staff = owner mode = yes. */
export function canUse(staff, rolePermissions, permission) {
    if (!staff) return true;
    return roleHasPermission(rolePermissions, staff.role, permission);
}

/** The set of tab ids this staff member may open. */
export function allowedTabs(staff, rolePermissions) {
    const out = new Set();
    for (const [tab, perms] of Object.entries(TAB_PERMISSIONS)) {
        if (!staff || perms.length === 0 || perms.some(p => canUse(staff, rolePermissions, p))) out.add(tab);
    }
    return out;
}

// Where someone lands when the screen they were on is not theirs: a cashier
// or waiter on Sales, kitchen staff on the kitchen display.
const LANDING_ORDER = ['order-entry', 'kitchen', 'queue', 'staff'];

export function landingTab(allowed) {
    return LANDING_ORDER.find(t => allowed.has(t)) || [...allowed][0] || 'queue';
}
