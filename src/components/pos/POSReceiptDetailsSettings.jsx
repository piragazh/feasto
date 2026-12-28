import React, { useEffect, useState } from 'react';
import { saveRestaurantSettings } from '@/lib/restaurantSettings';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ReceiptText } from 'lucide-react';
import { toast } from 'sonner';
import { staffErrorMessage } from '@/lib/function-errors';

/**
 * Receipt details: the restaurant's VAT number. A VAT-registered business must
 * be able to give a VAT receipt showing its VAT number; it prints under the
 * address on every customer receipt (never on kitchen tickets). Empty = not
 * VAT-registered, nothing printed.
 */
export default function POSReceiptDetailsSettings({ restaurantId, restaurant }) {
    const [vat, setVat] = useState(restaurant?.vat_number || '');
    const [phone, setPhone] = useState(restaurant?.phone || '');
    const [savedPhone, setSavedPhone] = useState(restaurant?.phone || '');
    const [savedVat, setSavedVat] = useState(restaurant?.vat_number || '');
    const [saving, setSaving] = useState(false);
    useEffect(() => { setVat(restaurant?.vat_number || ''); setSavedVat(restaurant?.vat_number || ''); }, [restaurant?.vat_number]);
    useEffect(() => { setPhone(restaurant?.phone || ''); setSavedPhone(restaurant?.phone || ''); }, [restaurant?.phone]);
    const cleanVat = (v) => v.toUpperCase().replace(/[^A-Z0-9 ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
    const cleanPhone = (v) => v.replace(/[^0-9+() -]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);
    const dirty = cleanVat(vat) !== savedVat || cleanPhone(phone) !== savedPhone;

    const save = async () => {
        setSaving(true);
        try {
            // Same clean-up the server applies (updateRestaurantSettings).
            const saved = cleanVat(vat);
            const savedTel = cleanPhone(phone);
            await saveRestaurantSettings(restaurantId, { vat_number: saved, phone: savedTel });
            setVat(saved); setSavedVat(saved);
            setPhone(savedTel); setSavedPhone(savedTel);
            toast.success('Receipt details saved - they print on the next receipt');
        } catch (e) {
            toast.error('Could not save: ' + staffErrorMessage(e, 'try again'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2"><ReceiptText className="h-5 w-5" /> Receipt Details</CardTitle>
                <CardDescription>
                    The shop phone number and, if the restaurant is VAT-registered, its VAT number - both print on customer receipts. Leave VAT empty if not registered.
                </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-end gap-2">
                <label className="flex-1 min-w-[200px]">
                    <span className="text-sm font-semibold">Shop phone (on receipts)</span>
                    <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="e.g. 01375 123456" maxLength={24} inputMode="tel" className="h-11 mt-1 text-base" />
                </label>
                <label className="flex-1 min-w-[200px]">
                    <span className="text-sm font-semibold">VAT number</span>
                    <Input value={vat} onChange={(e) => setVat(e.target.value)} placeholder="e.g. GB123456789" maxLength={20} className="h-11 mt-1 text-base" />
                </label>
                <Button type="button" className="h-11" disabled={saving || !dirty} onClick={save}>{saving ? 'Saving…' : 'Save'}</Button>
            </CardContent>
        </Card>
    );
}
