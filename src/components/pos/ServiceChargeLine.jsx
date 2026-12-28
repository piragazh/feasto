import React, { useState } from 'react';
import { Percent } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useMoney } from '@/lib/MoneyContext';
import { usePosV2 } from '@/lib/PosDesignContext';
import { usePosStaff } from '@/lib/PosStaffContext';
import usePermissionGate from '@/lib/usePermissionGate';
import { PERMISSIONS } from '@/lib/posPermissions';
import { percentText } from '@/lib/service-charge';
import { POS_FOCUS } from '@/lib/posDesign';
import { PosButton } from './POSUIKit';

const REASONS = ['Guest asked for it', 'Problem with the food', 'Problem with the service', 'Wrong table', 'Regular guest', 'Other'];

/**
 * The service charge on a table's bill, on the payment screen. Taking it off needs
 * someone who may go over the discount limit, and a reason; the server checks both.
 */
export default function ServiceChargeLine({ percent, amount, off, onChange, disabled, restaurant, orderId, terminal, isDark = true, text = 'text-pos-text', muted = 'text-pos-muted' }) {
    const { money } = useMoney();
    const v2 = usePosV2();
    const { activeStaffMember } = usePosStaff();
    const { guard, overrideDialog } = usePermissionGate({ restaurant, activeStaffMember, terminal });
    const [asking, setAsking] = useState(false);
    const takeOff = (reason) => {
        setAsking(false);
        guard(PERMISSIONS.DISCOUNT_OVER_LIMIT, (override) => onChange({ reason, override }), { label: 'take the service charge off', orderId, amount });
    };
    return (
        <>
            <div data-service-charge="" className="flex items-center justify-between gap-3">
                <span className={`${text} text-base font-bold`}>
                    Service charge {percentText(percent)}
                    {off && <span className={`${muted} block text-sm font-semibold`}>Taken off: {off.reason}</span>}
                </span>
                <span className="flex items-center gap-2">
                    <button type="button" disabled={disabled} onClick={() => (off ? onChange(null) : setAsking(true))}
                        className={`${POS_FOCUS} ${muted} h-11 px-3 rounded-xl text-sm font-bold underline underline-offset-4 disabled:opacity-40`}>{off ? 'Put back' : 'Take off'}</button>
                    <span className={`${text} text-base font-extrabold tabular-nums ${off ? 'line-through opacity-60' : ''}`}>{money(amount)}</span>
                </span>
            </div>
            <Dialog open={asking} onOpenChange={setAsking}>
                <DialogContent data-pos-v2={v2 ? undefined : (isDark ? 'dark' : 'light')} className="pos-sheet bg-pos-surface border-pos-line text-pos-text max-w-lg p-6">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2 text-xl font-extrabold"><Percent className="h-5 w-5" aria-hidden="true" />Take off the service charge?</DialogTitle>
                        <DialogDescription className="text-base font-medium text-pos-muted">The bill goes down by {money(amount)}. Why? It is recorded for the owner.</DialogDescription>
                    </DialogHeader>
                    <div className="grid grid-cols-2 gap-2">
                        {REASONS.map((r) => <PosButton key={r} variant="secondary" size="lg" onClick={() => takeOff(r)}>{r}</PosButton>)}
                    </div>
                    <PosButton variant="soft" size="lg" block onClick={() => setAsking(false)}>Keep the charge</PosButton>
                </DialogContent>
            </Dialog>
            {overrideDialog}
        </>
    );
}
