import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

/** Where the waiter app is, for a phone's camera. Until now nothing in MealDrop said it existed. */
export default function POSWaiterPhonesSettings({ restaurantId }) {
    const link = `${window.location.origin}/WaiterApp?restaurantId=${encodeURIComponent(restaurantId)}`;
    const [picture, setPicture] = useState('');
    useEffect(() => {
        let gone = false;
        QRCode.toDataURL(link, { width: 480, margin: 1, errorCorrectionLevel: 'M' }).then((url) => { if (!gone) setPicture(url); }).catch(() => {});
        return () => { gone = true; };
    }, [link]);
    const copy = async () => {
        try { await navigator.clipboard.writeText(link); toast.success('Link copied'); } catch { toast.error('Could not copy it. Use the code instead.'); }
    };
    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2"><Smartphone className="h-5 w-5" aria-hidden="true" />Waiter phones</CardTitle>
                <CardDescription>Waiters take orders at the table on a phone, and are told when the food is ready</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-start gap-6">
                <div className="h-48 w-48 flex-shrink-0 rounded-xl bg-white p-2 border border-gray-200" data-keep-white="">
                    {picture && <img src={picture} alt="Code that opens the waiter app" className="h-full w-full" />}
                </div>
                <div className="flex-1 min-w-[260px] space-y-4">
                    <ol className="space-y-2 text-base text-gray-700 list-decimal pl-5">
                        <li>Point the phone&apos;s camera at the code and open the link.</li>
                        <li>Sign in once with the restaurant&apos;s account.</li>
                        <li>Each waiter then uses their own staff number and PIN, as on the till.</li>
                    </ol>
                    <p className="text-sm text-gray-600 max-w-xl">Use the restaurant&apos;s own phones: the account that opens the app also opens the till and your dashboard. In the phone&apos;s browser menu, choose <strong>Add to Home screen</strong> to keep it one tap away.</p>
                    <Button type="button" variant="outline" className="h-11 rounded-xl" onClick={copy}>Copy the link</Button>
                </div>
            </CardContent>
        </Card>
    );
}
