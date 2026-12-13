import React, { createContext, useContext, useMemo } from 'react';

/**
 * Who is signed in on this till, for any POS component that needs to check a
 * permission (No Sale, taking payment, moving or merging tables) without the
 * staff member being threaded through every prop in between.
 *
 * Provided once by POSDashboard. Outside a POS (the KDS page, the waiter app)
 * there is no provider: activeStaffMember is null, which usePermissionGate
 * treats as "no staff set up" - the same behaviour those screens had before.
 */
const PosStaffContext = createContext({ activeStaffMember: null, restaurant: null, terminal: 1 });

export function PosStaffProvider({ activeStaffMember = null, restaurant = null, terminal = 1, children }) {
    const value = useMemo(() => ({ activeStaffMember, restaurant, terminal }), [activeStaffMember, restaurant, terminal]);
    return <PosStaffContext.Provider value={value}>{children}</PosStaffContext.Provider>;
}

export function usePosStaff() {
    return useContext(PosStaffContext);
}
