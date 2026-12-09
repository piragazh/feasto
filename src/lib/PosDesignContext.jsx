import React, { createContext, useContext } from 'react';

/**
 * Is the new POS design on for this till? (src/lib/posDesignV2.js)
 *
 * POSDashboard provides it once; any POS screen or dialog reads it with
 * usePosV2() instead of having the flag threaded through every prop list.
 * Dialogs are portalled to <body> but stay inside the React tree, so they see
 * it too. Outside the POS (or with no provider) it is false: the classic look.
 */
const PosDesignContext = createContext(false);

export function PosDesignProvider({ v2, children }) {
    return <PosDesignContext.Provider value={!!v2}>{children}</PosDesignContext.Provider>;
}

export function usePosV2() {
    return useContext(PosDesignContext);
}
