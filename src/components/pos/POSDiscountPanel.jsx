import React, { useEffect, useRef, useState } from 'react';
import { Tag, X, Percent, DollarSign, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import { getMoneyLimits, getRegion } from '@/lib/region';
import { useMoney } from '@/lib/MoneyContext';
import { usePosStaff } from '@/lib/PosStaffContext';
import { PERMISSIONS } from '@/lib/posPermissions';
import { approvalBy, cashierPercent, discountAmount, whoDecides } from '@/lib/till-discount';
import ManagerOverrideDialog from './ManagerOverrideDialog';

const REASON_CODES = [
    { value: 'staff_meal',                label: 'Staff Meal' },
    { value: 'customer_complaint',        label: 'Customer Complaint' },
    { value: 'loyalty_gesture',           label: 'Loyalty Gesture' },
    { value: 'promotional_event',         label: 'Promotional Event' },
    { value: 'pricing_error_correction',  label: 'Price Error Correction' },
    { value: 'manager_discretion',        label: 'Manager Discretion' },
    { value: 'other',                     label: 'Other' },
];

/**
 * Money off, given by the staff.
 *
 * Decided on this till, at once and with no internet (src/lib/till-discount.js): a small
 * one by the cashier alone, a bigger one with a manager's number and PIN. A reason is
 * always needed; who gave it and who approved it go with the sale.
 */
export default function POSDiscountPanel({
    cartSubtotal,
    discount,
    onApply,
    onRemove,
    restaurant,
    terminal,
    isDark,
    couponActive = false, // mutual exclusion: true when a coupon is already applied
}) {
    const { money, prefix, country } = useMoney();
    const { discountPicks, wholeMoney } = getRegion(country);
    const { activeStaffMember } = usePosStaff();
    const [type, setType] = useState('percentage');
    const [value, setValue] = useState('');
    const [reasonCode, setReasonCode] = useState('');
    const [open, setOpen] = useState(false);
    const [asking, setAsking] = useState(false);
    // The cloud may answer after this screen has moved on to another discount, or away.
    const now = useRef({});
    now.current.discount = discount;
    now.current.onRemove = onRemove;
    useEffect(() => { const here = now.current; here.shown = true; return () => { here.shown = false; }; }, []);

    const num = parseFloat(value) || 0;
    const tooMuch = type === 'percentage' ? (num > 100 ? 'A discount can\u2019t be more than 100%.' : null)
        : num > cartSubtotal ? `That is more than the bill (${money(cartSubtotal)}).` : null;
    const off = tooMuch ? 0 : discountAmount({ type, value: num }, cartSubtotal, restaurant);
    const alone = cashierPercent(restaurant);
    const cap = getMoneyLimits(restaurant).managerDiscountMax;
    const decides = whoDecides(off, cartSubtotal, restaurant, activeStaffMember);
    const needsManager = off > 0 && decides === 'manager';
    // Nothing to say to someone who may give any discount themselves.
    const rule = whoDecides(0.01, 0.01, restaurant, activeStaffMember) === 'own' ? null
        : whoDecides(0, cartSubtotal, restaurant, activeStaffMember) === 'manager' ? 'A manager approves every discount.'
        : `Up to ${alone}%${cartSubtotal * alone > cap * 100 ? `, and not more than ${prefix}${cap.toLocaleString('en-GB')},` : ''} needs no manager.`;
    const saying = type === 'percentage' ? `${num}% off (${money(off)})` : `${money(off)} off`;

    const close = () => { setOpen(false); setValue(''); setReasonCode(''); setAsking(false); };
    const give = (approval) => {
        onApply({ type, value: num, amount: off, reason_code: reasonCode, approval });
        close();
    };
    const handleApply = () => {
        if (!off || !reasonCode) return;
        if (needsManager) setAsking(true);
        else give(approvalBy(decides, activeStaffMember));
    };
    /** The cloud no longer accepts the PIN that approved it: changed, locked, or the person has left. */
    const takeBack = (at) => (manager) => {
        const waiting = now.current.shown && now.current.discount?.approval?.at === at;
        if (waiting) now.current.onRemove();
        toast.error(waiting
            ? `The discount was taken off: ${manager.name}\u2019s PIN is no longer right. Ask a manager again.`
            : `${manager.name}\u2019s PIN is no longer right, and it approved a discount just now. The sale is saved as it was paid.`, { duration: 12000 });
    };

    const inputCls = `w-full px-3 py-2 rounded-xl border text-sm font-medium outline-none transition-colors ${
        isDark
            ? 'bg-white/5 border-white/[0.08] text-white placeholder-gray-500 focus:border-accent-500/50'
            : 'bg-white border-gray-200 text-gray-900 placeholder-gray-400 focus:border-accent-400'
    }`;

    const typeBtnActive = 'bg-accent-500 text-white';
    const typeBtnInactive = isDark
        ? 'bg-white/5 hover:bg-white/10 text-gray-300 border border-white/[0.08]'
        : 'bg-gray-100 hover:bg-gray-200 text-gray-600 border border-gray-200';

    // NOTE: the dark background MUST be opaque, not a translucent bg-white/5.
    // Native <option> elements are drawn by the OS and inherit the select's
    // computed background-color; a near-transparent one leaves the popup list
    // with white text on a white system menu, making the reasons unreadable in
    // dark mode (light mode was fine because the fallback happened to match).
    const optionStyle = isDark ? { backgroundColor: '#1a1d27', color: '#ffffff' } : { backgroundColor: '#ffffff', color: '#111827' };

    const selectCls = `w-full px-3 py-2 rounded-xl border text-sm font-medium outline-none transition-colors appearance-none ${
        isDark
            ? 'bg-[#1a1d27] border-white/[0.12] text-white focus:border-accent-500/50'
            : 'bg-white border-gray-200 text-gray-900 focus:border-accent-400'
    }`;

    if (discount) {
        return (
            <div className={`flex items-center justify-between px-3 py-2 rounded-xl ${isDark ? 'bg-green-500/10 border border-green-500/30' : 'bg-green-50 border border-green-200'}`}>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                    <Tag className="h-3.5 w-3.5 text-green-500" />
                    <span className={`text-xs font-semibold ${isDark ? 'text-green-400' : 'text-green-700'}`}>
                        {discount.type === 'percentage' ? `${discount.value}% off` : `${money(discount.value)} off`}
                    </span>
                    <span className={`text-xs ${isDark ? 'text-green-300' : 'text-green-600'}`}>
                        −{money(discount.amount)}
                    </span>
                    {discount.reason_code && (
                        <span className={`text-xs italic ${isDark ? 'text-green-500' : 'text-green-500'}`}>
                            ({discount.reason_code.replace(/_/g, ' ')})
                        </span>
                    )}
                    {discount.approval?.kind === 'manager' && (
                        <span className={`basis-full text-xs font-semibold ${isDark ? 'text-green-300' : 'text-green-700'}`}>Approved by {discount.approval.staff_name}</span>
                    )}
                </div>
                <button onClick={onRemove} className="h-11 w-11 -my-2 -mr-3 flex-shrink-0 flex items-center justify-center text-red-400 hover:text-red-300 transition-colors" aria-label="Remove the discount">
                    <X className="h-4 w-4" />
                </button>
            </div>
        );
    }

    // Mutual exclusion: block discount entry when a coupon is applied
    if (couponActive) {
        return (
            <div className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs border ${isDark ? 'bg-white/5 border-white/[0.08] text-gray-500' : 'bg-gray-50 border-gray-200 text-gray-400'}`}>
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-accent-400" />
                <span>Coupon applied — remove it to add a manual discount</span>
            </div>
        );
    }

    if (!open) {
        return (
            <button
                onClick={() => setOpen(true)}
                className={`w-full flex items-center justify-center gap-2 h-11 rounded-xl text-xs font-semibold border transition-colors ${
                    isDark
                        ? 'bg-white/5 hover:bg-white/10 border-white/[0.08] text-gray-400 hover:text-accent-400'
                        : 'bg-gray-50 hover:bg-gray-100 border-gray-200 text-gray-500 hover:text-accent-500'
                }`}
            >
                <Tag className="h-3.5 w-3.5" />
                Add Discount
            </button>
        );
    }

    return (
        <div className={`rounded-xl border p-3 space-y-2 ${isDark ? 'bg-white/5 border-white/[0.08]' : 'bg-gray-50 border-gray-200'}`}>
            <div className="flex items-center justify-between mb-1">
                <span className={`text-xs font-semibold ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>Apply Discount</span>
                <button onClick={close} aria-label="Close" className={`${isDark ? 'text-gray-500 hover:text-gray-300' : 'text-gray-400 hover:text-gray-600'} transition-colors`}>
                    <X className="h-3.5 w-3.5" />
                </button>
            </div>

            {/* Type selector */}
            <div className="grid grid-cols-2 gap-1.5">
                <button
                    onClick={() => setType('percentage')}
                    className={`h-11 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${type === 'percentage' ? typeBtnActive : typeBtnInactive}`}
                >
                    <Percent className="h-3 w-3" /> Percentage
                </button>
                <button
                    onClick={() => setType('fixed')}
                    className={`h-11 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${type === 'fixed' ? typeBtnActive : typeBtnInactive}`}
                >
                    <DollarSign className="h-3 w-3" /> Fixed {prefix}
                </button>
            </div>

            {/* Quick picks */}
            {type === 'percentage' ? (
                <div className="grid grid-cols-4 gap-1">
                    {[5, 10, 15, 20].map(p => (
                        <button
                            key={p}
                            onClick={() => setValue(String(p))}
                            className={`h-11 rounded-xl text-xs font-bold transition-colors ${value === String(p) ? typeBtnActive : typeBtnInactive}`}
                        >
                            {p}%
                        </button>
                    ))}
                </div>
            ) : (
                <div className="grid grid-cols-4 gap-1">
                    {discountPicks.map(a => (
                        <button
                            key={a}
                            onClick={() => setValue(String(a))}
                            className={`h-11 rounded-xl text-xs font-bold transition-colors ${value === String(a) ? typeBtnActive : typeBtnInactive}`}
                        >
                            {prefix}{a}
                        </button>
                    ))}
                </div>
            )}

            {/* Amount input */}
            <div className="flex gap-1.5">
                <input
                    type="number"
                    min="0"
                    max={type === 'percentage' ? 100 : cartSubtotal}
                    step={type === 'percentage' || wholeMoney ? 1 : 0.01}
                    aria-label="How much off"
                    value={value}
                    onChange={e => setValue(e.target.value)}
                    placeholder={type === 'percentage' ? '% e.g. 15' : `${prefix} e.g. ${wholeMoney ? discountPicks[1] : '5.00'}`}
                    className={inputCls}
                />
            </div>
            {(tooMuch || rule) && (
                <p role={tooMuch ? 'alert' : undefined} className={`text-xs font-semibold ${tooMuch ? (isDark ? 'text-red-300' : 'text-red-700') : isDark ? 'text-gray-300' : 'text-gray-600'}`}>{tooMuch || rule}</p>
            )}

            {/* Reason (required) */}
            <div>
                <div className={`flex items-center gap-1 mb-1 text-xs font-semibold ${isDark ? 'text-gray-400' : 'text-gray-600'}`}>
                    <AlertCircle className="h-3 w-3 text-accent-400" />
                    Reason (required)
                </div>
                <select
                    aria-label="Reason for the discount"
                    value={reasonCode}
                    onChange={e => setReasonCode(e.target.value)}
                    className={selectCls}
                >
                    {/* Explicit colours on each option: without them Chrome falls
                        back to system menu colours, which clash in dark mode. */}
                    <option value="" style={optionStyle}>Select reason…</option>
                    {REASON_CODES.map(r => (
                        <option key={r.value} value={r.value} style={optionStyle}>{r.label}</option>
                    ))}
                </select>
            </div>

            <button
                onClick={handleApply}
                disabled={!off || !reasonCode}
                className="w-full h-11 bg-accent-500 hover:bg-accent-600 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold rounded-xl transition-colors"
            >
                {needsManager ? 'Ask a manager' : 'Apply Discount'}
            </button>
            {asking && <AskManager {...{ saying, off, restaurant, terminal, isDark, activeStaffMember, give, takeBack }} onClose={() => setAsking(false)} onLeft={close} />}
        </div>
    );
}

function AskManager({ saying, off, restaurant, terminal, isDark, activeStaffMember, give, takeBack, onClose, onLeft }) {
    // Made here, so that an answer which comes later is about this approval and no other.
    const [at] = useState(() => new Date().toISOString());
    return (
        <ManagerOverrideDialog
            open
            onTill="discount"
            permission={PERMISSIONS.DISCOUNT_OVER_LIMIT}
            permissionLabel={`give ${saying}`}
            restaurantId={restaurant?.id}
            actingStaff={activeStaffMember}
            context={`${activeStaffMember?.full_name || 'The till'} asked to give ${saying}`}
            amount={off}
            terminal={terminal}
            isDark={isDark}
            onDoubt={takeBack(at)}
            onAuthorized={(_override, manager) => give({ ...approvalBy('manager', manager), at, ...(navigator.onLine ? {} : { offline: true }) })}
            onClose={onClose}
            onLeft={onLeft}
        />
    );
}
