import React, { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Percent } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { saveRestaurantSettings } from '@/lib/restaurantSettings';
import { updateRecord } from '@/lib/restaurantData';
import { staffErrorMessage } from '@/lib/function-errors';
import { inTableOrder } from '@/lib/pos-table-logic';
import { MAX_SERVICE_CHARGE, chargeRate, percentText } from '@/lib/service-charge';

const RATES = [5, 10, 12.5, 15];

/**
 * The service charge: the shop's rate, and the tables it is added at. On the till's
 * Settings and beside the tables in the Restaurant Dashboard.
 */
export default function ServiceChargeSettings({ restaurantId, restaurant, onSaved }) {
    const queryClient = useQueryClient();
    const [rate, setRate] = useState(() => chargeRate(restaurant?.service_charge_percent));
    const [typed, setTyped] = useState('');
    const [busy, setBusy] = useState(null);
    useEffect(() => { setRate(chargeRate(restaurant?.service_charge_percent)); }, [restaurant?.service_charge_percent]);
    const { data: tables = [], refetch } = useQuery({
        queryKey: ['service-charge-tables', restaurantId],
        queryFn: () => base44.entities.RestaurantTable.filter({ restaurant_id: restaurantId }),
        enabled: !!restaurantId,
    });
    const shown = inTableOrder(tables.filter((t) => t.is_active !== false));
    const on = shown.filter((t) => t.service_charge === true);

    const run = async (key, save, done) => {
        setBusy(key);
        try {
            await save();
            toast.success(done);
        } catch (e) {
            toast.error('Not saved: ' + staffErrorMessage(e, 'try again'));
        } finally {
            setBusy(null);
        }
    };
    const saveRate = (n) => run('rate', async () => {
        await saveRestaurantSettings(restaurantId, { service_charge_percent: n });
        setRate(n); setTyped('');
        onSaved?.({ service_charge_percent: n });
        queryClient.invalidateQueries({ queryKey: ['restaurant', restaurantId] });
    }, n ? `Service charge is ${percentText(n)}` : 'Service charge is off at every table without its own rate');
    const saveTable = (table, patch, done) => run(table.id, async () => {
        await updateRecord('RestaurantTable', table.id, patch);
        await refetch();
        for (const key of ['pos-tables', 'restaurant-tables']) queryClient.invalidateQueries({ queryKey: [key, restaurantId] });
    }, done);
    const own = chargeRate(typed);
    const chip = 'min-w-[72px] h-12 px-4 rounded-xl border text-base font-bold disabled:opacity-50';
    const chosen = 'bg-green-700 text-white border-green-700';

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2"><Percent className="h-5 w-5" /> Service charge</CardTitle>
                <CardDescription>Added to dine-in bills at the tables you choose, on the food after any discount. Never on takeaway or delivery. It has its own line at End of day, apart from sales.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
                <section>
                    <h4 className="text-sm font-bold mb-2">1. How much?</h4>
                    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Service charge rate">
                        {[0, ...RATES, ...(rate && !RATES.includes(rate) ? [rate] : [])].map((n) => (
                            <button key={n} type="button" aria-pressed={rate === n} disabled={!!busy} onClick={() => saveRate(n)} className={`${chip} ${rate === n ? chosen : ''}`}>{n ? percentText(n) : 'None'}</button>
                        ))}
                        <span className="flex items-center gap-2">
                            <input inputMode="decimal" value={typed} onChange={(e) => setTyped(e.target.value.replace(/[^\d.]/g, '').slice(0, 5))} placeholder="Other %" aria-label="Another rate"
                                className="h-12 w-28 px-3 rounded-xl border bg-transparent text-base font-semibold" />
                            {typed && <button type="button" disabled={!own || !!busy} onClick={() => saveRate(own)} className={`${chip} ${chosen}`}>Save</button>}
                        </span>
                    </div>
                    {typed && !own && <p className="mt-2 text-sm font-semibold text-red-600">Type a number up to {MAX_SERVICE_CHARGE}.</p>}
                </section>
                <section>
                    <h4 className="text-sm font-bold mb-1">2. Which tables?</h4>
                    <p className="text-sm text-gray-500 mb-2">{on.length ? `On at ${on.length} of ${shown.length} tables.` : 'Not on at any table yet, so nothing is added.'} Tell guests before they order: put it on the menu or a sign at these tables.</p>
                    {shown.length === 0 && <p className="text-sm text-gray-500">No tables yet. Add them in Restaurant Dashboard → POS Configuration → Table Layout.</p>}
                    <ul className="divide-y border rounded-xl">
                        {shown.map((t) => {
                            const active = t.service_charge === true;
                            const its = chargeRate(t.service_charge_percent);
                            return (
                                <li key={t.id} data-charge-table={t.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2 min-h-[60px]">
                                    <span className="text-base font-bold">{t.table_number}{t.location && <span className="ml-2 text-sm font-medium text-gray-500">{t.location}</span>}</span>
                                    <span className="flex items-center gap-3">
                                        {active && (
                                            <select aria-label={`Rate at ${t.table_number}`} value={its || ''} disabled={!!busy} className="h-11 px-2 rounded-xl border bg-transparent text-sm font-semibold"
                                                onChange={(e) => saveTable(t, { service_charge_percent: Number(e.target.value) || null }, `${t.table_number} saved`)}>
                                                <option value="">{rate ? `Shop rate, ${percentText(rate)}` : 'Shop rate, none set'}</option>
                                                {[...new Set([...RATES, 20, ...(its ? [its] : [])])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{percentText(n)}</option>)}
                                            </select>
                                        )}
                                        <Switch checked={active} disabled={!!busy || (!rate && !active)} aria-label={`Service charge at ${t.table_number}`}
                                            onCheckedChange={(v) => saveTable(t, { service_charge: v }, v ? `${t.table_number} has a service charge` : `${t.table_number} has no service charge`)} />
                                    </span>
                                </li>
                            );
                        })}
                    </ul>
                    {!rate && shown.length > 0 && <p className="mt-2 text-sm font-semibold text-amber-700">Choose the rate first.</p>}
                </section>
            </CardContent>
        </Card>
    );
}
