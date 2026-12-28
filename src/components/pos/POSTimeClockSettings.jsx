import React, { useState } from 'react';
import { Clock } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { saveRestaurantSettings } from '@/lib/restaurantSettings';
import POSSettingSwitch from './POSSettingSwitch';
import { staffErrorMessage } from '@/lib/function-errors';

/** Whether signing in to a till also starts the person's shift. Not set = yes. */
export default function POSTimeClockSettings({ restaurantId, restaurant, onSaved }) {
    const [on, setOn] = useState(restaurant?.pos_auto_clock_in !== false);
    const [saving, setSaving] = useState(false);

    const change = async (next) => {
        setOn(next); setSaving(true);
        try {
            await saveRestaurantSettings(restaurantId, { pos_auto_clock_in: next });
            onSaved?.({ pos_auto_clock_in: next });
            toast.success(next ? 'Staff are now clocked in when they sign in' : 'Staff now clock in themselves');
        } catch (e) {
            setOn(!next);
            toast.error(`Could not save: ${staffErrorMessage(e, 'try again')}`);
        } finally {
            setSaving(false);
        }
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2"><Clock className="h-5 w-5" />Time Clock</CardTitle>
                <CardDescription>For every till in this restaurant</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
                <POSSettingSwitch id="pos-auto-clock-in" checked={on} onChange={change} disabled={saving} title="Clock staff in when they sign in"
                    hint="The first PIN sign-in of a shift starts it. Switching between staff during the shift changes nothing." />
                <p className="text-sm text-gray-600 max-w-xl">
                    To finish, staff tap their name in the top bar and choose <strong>Clock out</strong>. Signing back in within 30 minutes of
                    clocking out does not start another shift, and staff with no PIN are asked first.
                </p>
            </CardContent>
        </Card>
    );
}
