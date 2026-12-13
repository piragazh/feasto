import React, { useEffect, useState } from 'react';
import { saveRestaurantSettings } from '@/lib/restaurantSettings';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ReceiptText } from 'lucide-react';
import { toast } from 'sonner';

/**
 * Receipt details: the restaurant's VAT number. A VAT-registered business must
 * be able to give a VAT receipt showing its VAT number; it prints under the
 * address on every customer receipt (never on kitchen tickets). Empty = not
 * VAT-registered, nothing printed.
 */
export default function POSReceiptDetailsSettings({ restaurantId, restaurant }) {
    const [vat, setVat] = useState(restaurant?.vat_number || '');
    const [savedVat, setSavedVat] = useState(restaurant?.vat_number || '');
    const [saving, setSaving] = useState(false);
    useEffect(() => { setVat(restaurant?.vat_number || ''); setSavedVat(restaurant?.vat_number || ''); }, [restaurant?.vat_number]);

    const save = async () => {
        setSaving(true);
        try {
            // Same clean-up the server applies (updateRestaurantSettings).
            const saved = vat.toUpperCase().replace(/[^A-Z0-9 ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
            await saveRestaurantSettings(restaurantId, { vat_number: saved });
            setVat(saved);
            setSavedVat(saved);
            toast.success(saved ? `VAT number ${saved} will print on receipts` : 'VAT number removed from receipts');
        } catch (e) {
            toast.error('Could not save: ' + (e?.message || 'unknown error'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2"><ReceiptText className="h-5 w-5" /> Receipt Details</CardTitle>
                <CardDescription>
                    If the restaurant is VAT-registered, add its VAT number so it prints on customer receipts. Leave empty if not registered.
                </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-end gap-2">
                <label className="flex-1 min-w-[220px]">
                    <span className="text-sm font-semibold">VAT number</span>
                    <Input value={vat} onChange={(e) => setVat(e.target.value)} placeholder="e.g. GB123456789" maxLength={20} className="h-11 mt-1 text-base" />
                </label>
                <Button type="button" className="h-11" disabled={saving || vat.toUpperCase().replace(/[^A-Z0-9 ]/g, '').replace(/\s+/g, ' ').trim() === savedVat} onClick={save}>{saving ? 'Saving…' : 'Save'}</Button>
            </CardContent>
        </Card>
    );
}
