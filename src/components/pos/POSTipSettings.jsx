import React, { useEffect, useState } from 'react';
import { saveRestaurantSettings } from '@/lib/restaurantSettings';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { HandCoins } from 'lucide-react';
import { toast } from 'sonner';
import { staffErrorMessage } from '@/lib/function-errors';

/**
 * When the payment screen asks for a tip. It asked on every dine-in sale with no
 * way to turn it off. Saved on the restaurant, so every till follows it.
 */
export default function POSTipSettings({ restaurantId, restaurant }) {
    const [dineIn, setDineIn] = useState(restaurant?.tips_enabled !== false);
    const [takeaway, setTakeaway] = useState(restaurant?.tips_on_takeaway === true);
    const [saving, setSaving] = useState(false);
    useEffect(() => { setDineIn(restaurant?.tips_enabled !== false); }, [restaurant?.tips_enabled]);
    useEffect(() => { setTakeaway(restaurant?.tips_on_takeaway === true); }, [restaurant?.tips_on_takeaway]);

    const save = async (change, set, value) => {
        set(value);
        setSaving(true);
        try {
            await saveRestaurantSettings(restaurantId, change);
            toast.success('Tip setting saved');
        } catch (e) {
            set(!value);
            toast.error('Could not save: ' + staffErrorMessage(e, 'try again'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2"><HandCoins className="h-5 w-5" /> Tips</CardTitle>
                <CardDescription>Choose when the payment screen offers a tip. Tips are kept apart from sales in every report.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-1">
                <label className="flex items-center justify-between gap-4 min-h-[48px]">
                    <span className="text-sm font-semibold">Offer a tip on dine-in bills</span>
                    <Switch checked={dineIn} disabled={saving} onCheckedChange={(v) => save({ tips_enabled: v }, setDineIn, v)} aria-label="Offer a tip on dine-in bills" />
                </label>
                <label className="flex items-center justify-between gap-4 min-h-[48px]">
                    <span className={`text-sm font-semibold ${dineIn ? '' : 'opacity-50'}`}>Also offer it on takeaway sales</span>
                    <Switch checked={dineIn && takeaway} disabled={saving || !dineIn} onCheckedChange={(v) => save({ tips_on_takeaway: v }, setTakeaway, v)} aria-label="Also offer a tip on takeaway sales" />
                </label>
            </CardContent>
        </Card>
    );
}
