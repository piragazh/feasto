import React, { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { getStaffSessionToken } from '@/lib/posStaffSession';
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from 'sonner';
import { Ban, Loader2 } from 'lucide-react';
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel,
    AlertDialogContent, AlertDialogDescription,
    AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useMoney } from '@/lib/MoneyContext';
import { usePosV2 } from '@/lib/PosDesignContext';
import { usePosStaff } from '@/lib/PosStaffContext';
import { staffErrorMessage } from '@/lib/function-errors';
import { moneyToGiveBack } from '@/lib/pos-cash-logic';
import { isUnpaid } from '@/lib/pos-table-logic';
import { changePendingTableOrder } from './POSOfflineDB';
import { printKitchenNotice } from '@/lib/printUtils';
import { sayMissedTickets } from '@/lib/missedTickets';

const REASON_CODES = [
    { value: 'customer_changed_mind', label: 'Customer changed mind' },
    { value: 'item_unavailable', label: 'Item unavailable' },
    { value: 'duplicate_order', label: 'Duplicate order' },
    { value: 'payment_issue', label: 'Payment issue' },
    { value: 'operator_error', label: 'Operator error' },
    { value: 'restaurant_closed', label: 'Restaurant closed' },
    { value: 'manager_discretion', label: 'Manager discretion' },
    { value: 'other', label: 'Other' },
];

export default function VoidOrderDialog({ order, open, onClose, onUpdate, isDark = true, overrideToken, restaurant = null }) {
    const { money } = useMoney();
    const v2 = usePosV2();
    const { activeStaffMember } = usePosStaff();
    const [reasonCode, setReasonCode] = useState('');
    const [reasonNote, setReasonNote] = useState('');
    const [isVoiding, setIsVoiding] = useState(false);
    const back = moneyToGiveBack(order);
    const giveBack = [
        back.cash > 0 && `Give ${money(back.cash)} back in cash.`,
        back.card > 0 && `Refund ${money(back.card)} on your card machine.`,
    ].filter(Boolean).join(' ');
    const refundedOnline = !giveBack && ['card', 'apple_pay', 'google_pay'].includes(order?.payment_method) && !isUnpaid(order || {});

    // A kitchen that works from paper has the ticket already, and would cook it.
    const tellKitchen = () => printKitchenNotice(order, restaurant, 'CANCELLED')
        .then((r) => sayMissedTickets(r, { order: { ...order, ticket_banner: 'CANCELLED' }, restaurant, channel: 'pos_order' }));

    const handleVoid = async () => {
        if (!reasonCode) {
            toast.error('Please select a reason');
            return;
        }
        setIsVoiding(true);
        try {
            if (order.kept_on_till) {
                // Not sent yet. The void goes with it, so the reports still show it and who did it.
                await changePendingTableOrder(order.offline_id, { void: { reason_code: reasonCode, reason_note: reasonNote || undefined, at: new Date().toISOString(), staff_id: activeStaffMember?.id, staff_session: getStaffSessionToken(order.restaurant_id) } });
                toast.success('Order voided. It will show in the reports once the till has synced.');
                tellKitchen();
                setReasonCode('');
                setReasonNote('');
                onUpdate?.();
                onClose();
                return;
            }
            // Send the staff session so the server can establish who is voiding,
            // and the override token if a manager authorised it. The server makes
            // the decision - the UI gate is only a convenience.
            const result = await base44.functions.invoke('posVoidOrder', {
                order_id: order.id,
                reason_code: reasonCode,
                reason_note: reasonNote || undefined,
                staff_session: getStaffSessionToken(order.restaurant_id),
                override: overrideToken || undefined,
            });
            if (result?.data?.success) {
                const d = result.data;
                if (d.refund_error) toast.warning(d.refund_error, { duration: 10000 });
                else if (d.refunded) toast.success('Order voided. The customer has been refunded.');
                else if (giveBack) toast.warning(`Order voided. ${giveBack}`, { duration: 15000 });
                else if (d.refund_on_card_machine) toast.warning('Order voided. Refund the customer on your card machine.', { duration: 15000 });
                else toast.success('Order voided');
                tellKitchen();
                setReasonCode('');
                setReasonNote('');
                onUpdate?.();
                onClose();
            } else {
                toast.error(result?.data?.error || 'Failed to void order');
            }
        } catch (e) {
            toast.error(staffErrorMessage(e, 'The order could not be voided. Check the connection and try again.'));
        } finally {
            setIsVoiding(false);
        }
    };

    const selectCls = isDark
        ? 'w-full h-10 px-3 rounded-xl border bg-[#1a1d27] border-white/[0.08] text-white text-sm'
        : 'w-full h-10 px-3 rounded-xl border bg-white border-gray-200 text-gray-900 text-sm';
    const labelCls = isDark ? 'text-white' : 'text-gray-900';

    return (
        <AlertDialog open={open} onOpenChange={(v) => { if (!v) { setReasonCode(''); setReasonNote(''); onClose(); } }}>
            <AlertDialogContent className={v2 ? 'pos-sheet bg-pos-surface border-pos-line text-pos-text p-6 sm:max-w-lg' : isDark ? 'bg-[#151720] border-white/[0.08] text-white' : 'bg-white border-gray-200 text-gray-900'}>
                <AlertDialogHeader>
                    <AlertDialogTitle className="flex items-center gap-2">
                        <Ban className="h-5 w-5 text-red-500" />
                        Void Order
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                        Voiding {order?.kept_on_till ? <strong>an order not sent yet</strong> : <>order <strong>#{order?.order_number || order?.id?.slice(0, 8)}</strong></>} ({money((order?.total || 0))}).
                        {giveBack && (
                            <span className={`block mt-3 rounded-xl px-4 py-3 text-base font-bold ${v2 ? 'pos-tone-warning' : 'bg-amber-500/15 text-amber-500 border border-amber-500/40'}`}>
                                This order is paid. {giveBack}
                            </span>
                        )}
                        {refundedOnline && (
                            <span className="block mt-3 font-semibold">Paid online: the refund goes back to the customer&apos;s card by itself.</span>
                        )}
                    </AlertDialogDescription>
                </AlertDialogHeader>

                <div className="space-y-3 py-2">
                    {v2 ? (
                        <div role="radiogroup" aria-label="Reason">
                            <p className="text-sm font-bold text-pos-muted mb-2">Reason *</p>
                            <div className="grid grid-cols-2 gap-2">
                                {REASON_CODES.map(r => (
                                    <button key={r.value} type="button" role="radio" aria-checked={reasonCode === r.value}
                                        onClick={() => setReasonCode(r.value)}
                                        className={`h-12 px-3 rounded-xl border-2 text-sm font-bold text-left transition-colors ${
                                            reasonCode === r.value ? 'border-red-600 bg-red-600/10 text-pos-text' : 'border-pos-line bg-pos-surface text-pos-text hover:border-red-600/50'}`}>
                                        {r.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    ) : (
                    <div>
                        <Label className={`${labelCls} mb-1.5`}>Reason *</Label>
                        <select
                            value={reasonCode}
                            onChange={(e) => setReasonCode(e.target.value)}
                            className={selectCls}
                        >
                            <option value="">Select a reason...</option>
                            {REASON_CODES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                        </select>
                    </div>
                    )}
                    <div>
                        <Label className={`${labelCls} mb-1.5`}>Note (optional)</Label>
                        <Textarea
                            value={reasonNote}
                            onChange={(e) => setReasonNote(e.target.value)}
                            placeholder="Additional details..."
                            className={v2 ? 'bg-pos-ground border-pos-line text-pos-text text-base' : isDark ? 'bg-[#1a1d27] border-white/[0.08] text-white' : 'bg-white border-gray-200 text-gray-900'}
                            rows={2}
                        />
                    </div>
                </div>

                <AlertDialogFooter>
                    <AlertDialogCancel className={v2 ? 'pos-sheet-cta px-6 bg-pos-ground hover:bg-pos-line text-pos-text border-pos-line' : isDark ? 'bg-white/5 text-white border-white/[0.08]' : ''}>
                        Cancel
                    </AlertDialogCancel>
                    <AlertDialogAction
                        onClick={(e) => { e.preventDefault(); handleVoid(); }}
                        disabled={!reasonCode || isVoiding}
                        className={`bg-red-600 hover:bg-red-700 text-white disabled:opacity-50 ${v2 ? 'pos-sheet-cta px-6' : ''}`}
                    >
                        {isVoiding ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Ban className="h-4 w-4 mr-1" />}
                        Void Order
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}