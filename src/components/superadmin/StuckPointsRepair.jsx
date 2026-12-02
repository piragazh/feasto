import React, { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Wrench } from 'lucide-react';
import { toast } from 'sonner';

/**
 * One-off repair: hand points stuck in pooled balances (the service account and
 * "anonymous") back to the customers who earned them, by the phone on each order.
 * Always shows a preview first; nothing is written until "Hand back" is pressed.
 * Safe to press again - already-credited orders are skipped.
 */
export default function StuckPointsRepair() {
    const queryClient = useQueryClient();
    const [preview, setPreview] = useState(null);
    const [busy, setBusy] = useState(false);

    const run = async (apply) => {
        setBusy(true);
        try {
            const res = await base44.functions.invoke('loyaltyBackfill', apply ? { dry_run: false, confirm: 'YES' } : { dry_run: true });
            const data = res?.data || {};
            if (data.error) throw new Error(data.error);
            if (apply) {
                const failed = data.credit_failures || 0;
                if (failed) toast.error(`${failed} customer(s) could not be credited — press again to retry them.`);
                else toast.success(`Handed back ${data.credited} points to ${data.recipients} customers.`);
                setPreview(null);
                queryClient.invalidateQueries();
            } else {
                setPreview(data);
            }
        } catch (e) {
            toast.error(e?.message || 'Could not run the repair');
        } finally {
            setBusy(false);
        }
    };

    const poolTotal = (preview?.pools || []).reduce((s, p) => s + (p.balance_before || 0), 0);

    return (
        <Card className="border-amber-300">
            <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                    <Wrench className="w-4 h-4" /> Stuck points repair
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
                <p className="text-gray-600">
                    Points from older online orders were credited to a system account instead of the customer.
                    This hands them back to each customer's phone number — each order counted once.
                </p>
                {!preview && (
                    <Button variant="outline" disabled={busy} onClick={() => run(false)}>
                        {busy ? 'Checking…' : 'Check stuck points'}
                    </Button>
                )}
                {preview && (
                    <div className="space-y-2">
                        {preview.recipients === 0 ? (
                            <p className="font-medium">Nothing left to hand back.</p>
                        ) : (
                            <p className="font-medium">
                                {preview.points_handed_back} points go back to {preview.recipients} customers.
                                The pooled balances ({poolTotal} points) are then cleared — the difference is duplicate
                                entries and refunded or cancelled orders.
                            </p>
                        )}
                        <ul className="text-xs text-gray-600 space-y-1">
                            {(preview.top || []).slice(0, 5).map(r => (
                                <li key={r.phone}>…{String(r.phone).slice(-4)}: {r.points} pts from {r.orders} order(s)</li>
                            ))}
                        </ul>
                        <div className="flex gap-2">
                            {preview.recipients > 0 && (
                                <Button disabled={busy} onClick={() => run(true)}>
                                    {busy ? 'Handing back…' : `Hand back ${preview.points_handed_back} points`}
                                </Button>
                            )}
                            <Button variant="ghost" disabled={busy} onClick={() => setPreview(null)}>Cancel</Button>
                        </div>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
