import { useState } from 'react';
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import { openCashDrawer } from '@/lib/printUtils';
import { PERMISSIONS } from '@/lib/posPermissions';
import usePermissionGate from '@/lib/usePermissionGate';
import { usePosStaff } from '@/lib/PosStaffContext';
import { getStaffSessionToken } from '@/lib/posStaffSession';
import { staffErrorMessage } from '@/lib/function-errors';

/**
 * Open the cash drawer without a sale - the one way every "No Sale" button on
 * the till does it (the cart's No Sale and the header's drawer button).
 *
 *  1. Permission: a role without drawer.no_sale gets the manager override.
 *  2. Record: posCashSession records it in the POS audit log, against the
 *     signed-in staff member (and the authorising manager on an override).
 *  3. Then the drawer opens.
 *
 * Only a REFUSAL stops the drawer (the server said this person may not). Any
 * other failure - offline, the function asleep or not yet updated - still opens
 * it and says it could not be recorded: a drawer that will not open mid-service
 * is worse than one missing log line, and the cashier is told plainly.
 */
export default function useNoSale(restaurant) {
    const { activeStaffMember, terminal } = usePosStaff();
    const { guard, overrideDialog } = usePermissionGate({ restaurant, activeStaffMember, terminal });
    const [loading, setLoading] = useState(false);

    const openAndRecord = async (overrideToken) => {
        setLoading(true);
        try {
            let recorded = true;
            try {
                await base44.functions.invoke('posCashSession', {
                    action: 'no_sale',
                    restaurant_id: restaurant?.id,
                    terminal: terminal || 1,
                    staff_session: getStaffSessionToken(restaurant?.id),
                    override: overrideToken || undefined,
                });
            } catch (e) {
                const status = e?.response?.status || e?.status;
                if (status === 403) {
                    toast.error(staffErrorMessage(e, 'You are not permitted to open the drawer without a sale.'));
                    return false;
                }
                recorded = false;
            }
            await openCashDrawer(restaurant);
            if (recorded) toast.success('Cash drawer opened (No Sale recorded)');
            else toast.warning('Cash drawer opened, but this No Sale could not be recorded (no connection).', { duration: 6000 });
            return true;
        } catch (e) {
            // QZ Tray's own message is a paragraph about certificates and site settings.
            console.warn('[NO-SALE] drawer:', e?.message || e);
            toast.error('The drawer did not open: its printer is not answering. Check the printer, or use the key.', { duration: 6000 });
            return false;
        } finally {
            setLoading(false);
        }
    };

    /** Ask for the No Sale; runs straight away when the role allows it. */
    const requestNoSale = () => guard(
        PERMISSIONS.DRAWER_NO_SALE,
        (overrideToken) => { openAndRecord(overrideToken); },
        { label: 'open the drawer without a sale' },
    );

    return { requestNoSale, overrideDialog, loading };
}
