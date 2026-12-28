import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import { playAlert } from '@/lib/posSound';
import { tableLabel } from '@/lib/pos-table-logic';

const SHOWN_MS = 90000;
const FRESH_MS = 5 * 60 * 1000;

/**
 * Tells the till that a table wants its bill, whichever screen is open: the
 * waiter's phone marks the table, and a cashier on the sales screen would not see
 * the Tables screen change. Any change to a table also shows on the open screen at
 * once. Listens only, so a till nobody uses this way asks the server for nothing.
 */
export default function BillCalls({ restaurantId, onOpen }) {
    const open = useRef(onOpen);
    open.current = onOpen;
    const qc = useQueryClient();
    useEffect(() => {
        if (!restaurantId) return undefined;
        const told = new Map();
        let timer;
        const showTables = () => { clearTimeout(timer); timer = setTimeout(() => qc.invalidateQueries({ queryKey: ['pos-tables', restaurantId] }), 300); };
        const stop = base44.entities.RestaurantTable.subscribe(({ data: table, id } = {}) => {
            const key = table?.id || id;
            if (!key || table?.restaurant_id !== restaurantId) return;
            showTables();
            const at = table.bill_requested_at || '';
            if (told.get(key) === at) return;
            told.set(key, at);
            if (!at) { toast.dismiss(`bill:${key}`); return; }
            if (Date.now() - Date.parse(at) > FRESH_MS) return;
            playAlert();
            toast.info(`${tableLabel(table.table_number)} wants the bill`, { id: `bill:${key}`, duration: SHOWN_MS, action: { label: 'Open Tables', onClick: () => open.current?.() } });
        });
        return () => { clearTimeout(timer); stop?.(); };
    }, [restaurantId, qc]);
    return null;
}
