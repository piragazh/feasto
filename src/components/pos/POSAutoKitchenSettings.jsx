import React, { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChefHat, Info } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { saveRestaurantSettings } from '@/lib/restaurantSettings';
import { staffErrorMessage } from '@/lib/function-errors';
import { AUTO_MINUTES, autoMinutes } from '@/lib/auto-kitchen';
import { hasKitchenPrinter } from '@/lib/printUtils';
import POSSettingSwitch from './POSSettingSwitch';

/** No kitchen screen: orders finish by themselves after a set time (src/lib/auto-kitchen.js). */
export default function POSAutoKitchenSettings({ restaurantId, restaurant, onSaved }) {
    const queryClient = useQueryClient();
    const [minutes, setMinutes] = useState(() => autoMinutes(restaurant));
    const [busy, setBusy] = useState(false);
    useEffect(() => { setMinutes(autoMinutes(restaurant)); }, [restaurant?.kitchen_auto_minutes]); // eslint-disable-line react-hooks/exhaustive-deps

    const save = async (n) => {
        setBusy(true);
        try {
            const res = await saveRestaurantSettings(restaurantId, { kitchen_auto_minutes: n });
            if (res?.stripped_fields?.includes('kitchen_auto_minutes')) throw new Error('the server does not know this setting yet. Try again in a few minutes');
            setMinutes(n);
            onSaved?.({ kitchen_auto_minutes: n });
            queryClient.invalidateQueries({ queryKey: ['restaurant', restaurantId] });
            toast.success(n ? `Orders finish by themselves after ${n} minutes` : 'Orders are finished by hand');
        } catch (e) {
            toast.error('Not saved: ' + staffErrorMessage(e, 'try again'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2"><ChefHat className="h-5 w-5" /> Kitchen without a screen</CardTitle>
                <CardDescription>For a shop that does not use the kitchen display. An order counts as cooking as soon as it is rung up, and is finished by itself when its time is over. Nobody has to tap it.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                <POSSettingSwitch id="auto-kitchen" title="Finish orders by themselves" checked={minutes > 0} disabled={busy}
                    onChange={(on) => save(on ? 30 : 0)} hint="Switch this off when the shop gets a kitchen screen." />
                {minutes > 0 && (<>
                    <div>
                        <p className="text-sm font-bold text-gray-900 mb-2">Finished after</p>
                        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Finished after">
                            {[...new Set([...AUTO_MINUTES, minutes])].sort((a, b) => a - b).map((n) => (
                                <button key={n} type="button" aria-pressed={minutes === n} disabled={busy} onClick={() => save(n)}
                                    className={`min-w-[88px] h-12 px-4 rounded-xl border text-base font-bold disabled:opacity-50 ${minutes === n ? 'bg-green-700 text-white border-green-700' : ''}`}>{n} min</button>
                            ))}
                        </div>
                    </div>
                    <ul className="text-sm text-gray-700 space-y-1 list-disc pl-5">
                        <li><strong>Counter sale:</strong> completed.</li>
                        <li><strong>Table:</strong> served. The bill stays open until it is paid.</li>
                        <li><strong>Phone order to pay later:</strong> ready, until the customer has paid.</li>
                        <li><strong>Delivery:</strong> food ready. Send it out from the Orders board.</li>
                        <li><strong>Website, WhatsApp and delivery apps:</strong> by hand as before, because those customers get a message when their food is ready.</li>
                    </ul>
                    {!hasKitchenPrinter(restaurant) && (
                        <p role="status" className="flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                            <Info className="h-5 w-5 flex-shrink-0" />
                            <span>No kitchen printer is set up, so nothing tells the kitchen about a table&rsquo;s order. Add one under Printing, with the role <strong>Kitchen</strong> and <strong>POS Orders</strong> switched on.</span>
                        </p>
                    )}
                </>)}
            </CardContent>
        </Card>
    );
}
