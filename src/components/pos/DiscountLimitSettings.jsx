import React, { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Tag } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { moneyPrefix } from '@/lib/MoneyContext';
import { getMoneyLimits } from '@/lib/region';
import { saveRestaurantSettings } from '@/lib/restaurantSettings';
import { staffErrorMessage } from '@/lib/function-errors';
import { cashierPercent } from '@/lib/till-discount';

const LIMITS = [0, 5, 10, 15, 20, 25];

/** How much a cashier may take off a bill without a manager (src/lib/till-discount.js). */
export default function DiscountLimitSettings({ restaurantId, restaurant, onSaved }) {
    const queryClient = useQueryClient();
    const [limit, setLimit] = useState(() => cashierPercent(restaurant));
    const [busy, setBusy] = useState(false);
    useEffect(() => { setLimit(cashierPercent(restaurant)); }, [restaurant?.cashier_discount_percent]); // eslint-disable-line react-hooks/exhaustive-deps
    const cap = `${moneyPrefix(restaurant?.country)}${getMoneyLimits(restaurant).managerDiscountMax.toLocaleString('en-GB')}`;

    const save = async (n) => {
        setBusy(true);
        try {
            await saveRestaurantSettings(restaurantId, { cashier_discount_percent: n });
            setLimit(n);
            onSaved?.({ cashier_discount_percent: n });
            queryClient.invalidateQueries({ queryKey: ['restaurant', restaurantId] });
            toast.success(n ? `Cashiers can give up to ${n}% without a manager` : 'A manager is always asked');
        } catch (e) {
            toast.error('Not saved: ' + staffErrorMessage(e, 'try again'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2"><Tag className="h-5 w-5" /> Discounts</CardTitle>
                <CardDescription>How much may a cashier take off a bill without a manager? Above this the till asks for a manager&rsquo;s staff number and PIN. It works with no internet too.</CardDescription>
            </CardHeader>
            <CardContent>
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Discount without a manager">
                    {[...new Set([...LIMITS, limit])].sort((a, b) => a - b).map((n) => (
                        <button key={n} type="button" aria-pressed={limit === n} disabled={busy} onClick={() => save(n)}
                            className={`min-w-[72px] h-12 px-4 rounded-xl border text-base font-bold disabled:opacity-50 ${limit === n ? 'bg-green-700 text-white border-green-700' : ''}`}>{n ? `${n}%` : 'Always ask a manager'}</button>
                    ))}
                </div>
                <p className="mt-3 text-sm text-gray-600">{limit ? `Never more than ${cap} without a manager, however big the bill. ` : ''}A manager who is signed in can give any discount. Each one is recorded, with who gave it, who approved it and why.</p>
            </CardContent>
        </Card>
    );
}
