import React, { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Gift, Loader2, UserRound, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import { POS_TOUCH } from '@/lib/posDesign';
import { useMoney } from '@/lib/MoneyContext';

/**
 * Loyalty on the till (restaurants with Restaurant.loyalty_v2_enabled).
 *
 *  1. "Loyalty customer" -> type the customer's phone -> their points here and
 *     their platform-wide points, and the rewards they can have on this order.
 *  2. Choosing the customer puts their phone on the order, so it earns.
 *  3. "Apply" on a reward spends the points (server: posLoyalty) and hands back
 *     a one-use coupon for this customer, which the payment screen applies like
 *     any coupon. One reward per order: the coupon slot holds one.
 *
 * Loyalty never blocks a sale: any error just leaves the order without it.
 */
export default function POSLoyaltyPanel({ restaurantId, cartSubtotal, isDark, customer, onCustomerChange, onRewardApplied, couponActive, discountActive, isOffline }) {
    const { money } = useMoney();
    const [open, setOpen] = useState(false);
    const [phone, setPhone] = useState(customer?.phone || '');
    const [looking, setLooking] = useState(false);
    const [result, setResult] = useState(null);
    const [applying, setApplying] = useState(null);
    const [error, setError] = useState(null);

    const btn = isDark
        ? 'bg-white/5 hover:bg-white/10 border-white/[0.08] text-gray-300'
        : 'bg-gray-50 hover:bg-gray-100 border-gray-200 text-gray-700';
    const text = isDark ? 'text-white' : 'text-gray-900';
    const sub = isDark ? 'text-gray-400' : 'text-gray-600';

    const lookup = async () => {
        setLooking(true); setError(null);
        try {
            const res = await base44.functions.invoke('posLoyalty', { action: 'lookup', restaurant_id: restaurantId, phone, subtotal: cartSubtotal });
            const data = res?.data || {};
            if (data.error) throw new Error(data.error);
            if (data.enabled === false) throw new Error('Loyalty is not switched on for this restaurant');
            setResult(data);
            onCustomerChange({ phone: data.phone, points: data.available_points, is_new: data.is_new });
        } catch (e) {
            setError(e?.message || 'Could not find the customer');
        } finally {
            setLooking(false);
        }
    };

    const apply = async (reward) => {
        setApplying(reward.id); setError(null);
        try {
            const res = await base44.functions.invoke('posLoyalty', {
                action: 'redeem', restaurant_id: restaurantId, phone: result.phone, reward_id: reward.id, subtotal: cartSubtotal,
            });
            const data = res?.data || {};
            if (data.error) throw new Error(data.error);
            onRewardApplied({ coupon_code: data.coupon_code, discount_amount: data.discount_amount, loyalty: true, reward_name: data.reward_name });
            onCustomerChange({ phone: result.phone, points: data.points_left, is_new: false });
            toast.success(`${data.reward_name} applied`);
            setOpen(false);
        } catch (e) {
            setError(e?.message || 'Could not apply the reward');
        } finally {
            setApplying(null);
        }
    };

    const clear = () => { onCustomerChange(null); setResult(null); setPhone(''); };

    if (isOffline) return null;

    return (
        <>
            {customer ? (
                <div className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border ${btn}`}>
                    <div className="flex items-center gap-2 min-w-0">
                        <UserRound className="h-3.5 w-3.5 shrink-0 text-accent-400" />
                        <span className={`text-xs font-semibold truncate ${text}`}>…{String(customer.phone).slice(-4)}</span>
                        <span className={`text-xs ${sub}`}>{customer.is_new ? 'new - earns on this order' : `${customer.points} pts`}</span>
                    </div>
                    <div className="flex items-center gap-1">
                        <button onClick={() => { setOpen(true); }} className={`${POS_TOUCH.control} px-3 rounded-xl text-xs font-semibold text-accent-400`}>Rewards</button>
                        <button onClick={clear} className={`${POS_TOUCH.control} px-3 rounded-xl text-xs ${sub}`}>Remove</button>
                    </div>
                </div>
            ) : (
                <button
                    onClick={() => setOpen(true)}
                    className={`w-full flex items-center justify-center gap-2 ${POS_TOUCH.control} rounded-xl text-xs font-semibold border transition-colors ${btn}`}
                >
                    <Gift className="h-3.5 w-3.5" />
                    Loyalty customer
                </button>
            )}

            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className={`max-w-md rounded-2xl ${isDark ? 'bg-[#151720] border-white/[0.06] text-white' : ''}`}>
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2"><Gift className="h-4 w-4" /> Loyalty</DialogTitle>
                    </DialogHeader>

                    <div className="flex gap-2">
                        <input
                            type="tel" inputMode="tel" autoFocus value={phone}
                            onChange={(e) => setPhone(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter' && phone.trim()) lookup(); }}
                            placeholder="Customer's phone number"
                            className={`flex-1 ${POS_TOUCH.control} px-3 rounded-xl border text-sm ${isDark ? 'bg-black/30 border-white/10 text-white' : 'bg-white border-gray-300'}`}
                        />
                        <button
                            onClick={lookup} disabled={!phone.trim() || looking}
                            className={`${POS_TOUCH.control} px-4 rounded-xl text-sm font-semibold bg-accent-500 hover:bg-accent-400 text-white disabled:opacity-50`}
                        >
                            {looking ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Find'}
                        </button>
                    </div>

                    {error && (
                        <div className="flex items-center gap-2 text-xs text-red-400"><AlertCircle className="h-3.5 w-3.5" />{error}</div>
                    )}

                    {result && (
                        <div className="space-y-3">
                            <div className={`rounded-xl px-3 py-2 ${isDark ? 'bg-white/5' : 'bg-gray-50'}`}>
                                <p className={`text-sm font-semibold ${text}`}>
                                    {result.is_new ? 'New customer - this order starts their points' : `${result.available_points} points`}
                                </p>
                                {!result.is_new && (
                                    <p className={`text-xs ${sub}`}>{result.restaurant_points} here · {result.legacy_points} from before (used first)</p>
                                )}
                            </div>

                            {(couponActive || discountActive) && (
                                <p className={`text-xs ${sub}`}>A coupon or discount is already on this order - remove it to use a reward.</p>
                            )}

                            <div className="space-y-2 max-h-72 overflow-y-auto">
                                {(result.rewards || []).length === 0 && <p className={`text-xs ${sub}`}>No rewards set up yet.</p>}
                                {(result.rewards || []).map(r => (
                                    <div key={r.id} className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border ${isDark ? 'border-white/[0.08]' : 'border-gray-200'}`}>
                                        <div className="min-w-0">
                                            <p className={`text-sm font-medium truncate ${text}`}>{r.name}</p>
                                            <p className={`text-xs ${sub}`}>{r.points_required} pts · takes {money(r.value)} off</p>
                                        </div>
                                        <button
                                            onClick={() => apply(r)}
                                            disabled={!r.affordable || r.value <= 0 || couponActive || discountActive || !!applying}
                                            className={`${POS_TOUCH.control} px-4 rounded-xl text-xs font-semibold bg-accent-500 hover:bg-accent-400 text-white disabled:opacity-40`}
                                        >
                                            {applying === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Apply'}
                                        </button>
                                    </div>
                                ))}
                            </div>

                            <button onClick={() => setOpen(false)} className={`w-full ${POS_TOUCH.control} rounded-xl text-sm font-semibold border ${btn}`}>
                                Done
                            </button>
                        </div>
                    )}
                </DialogContent>
            </Dialog>
        </>
    );
}
