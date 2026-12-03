import React, { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Wrench } from 'lucide-react';
import { toast } from 'sonner';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Stuck points repair: gives every customer EXACTLY the points their pooled
 * orders earned, by phone, and then clears the pools.
 *
 * It works from totals (owed vs already credited), so it fixes anyone credited
 * twice by the 3 Dec run and can never double-count. Base44 allows 140 updates
 * a minute, so the work runs in small batches: one press runs batches with a
 * pause between them until nothing is left. Closing the page part way is safe -
 * press again and it carries on.
 */
export default function StuckPointsRepair() {
    const queryClient = useQueryClient();
    const [preview, setPreview] = useState(null);
    const [busy, setBusy] = useState(false);
    const [progress, setProgress] = useState('');

    const invoke = async (payload) => {
        const res = await base44.functions.invoke('loyaltyBackfill', payload);
        const data = res?.data || {};
        if (data.error) throw new Error(data.error);
        return data;
    };

    const check = async () => {
        setBusy(true);
        try { setPreview(await invoke({ dry_run: true })); }
        catch (e) { toast.error(e?.message || 'Could not check'); }
        finally { setBusy(false); }
    };

    const run = async () => {
        setBusy(true);
        try {
            let data = await invoke({ dry_run: false, confirm: 'YES' });
            let rounds = 0;
            while (data.remaining > 0 && rounds++ < 40) {
                const wait = Number(data.wait_seconds || 20);
                for (let s = wait; s > 0; s--) {
                    setProgress(`${data.remaining} left — next batch in ${s}s (keep this page open)`);
                    await sleep(1000);
                }
                setProgress(`${data.remaining} left — working…`);
                data = await invoke({ dry_run: false, confirm: 'YES' });
            }
            if (data.remaining > 0) {
                toast.error(`${data.remaining} still to do — press again to carry on.`);
            } else {
                toast.success('Every customer now has exactly the points their orders earned.');
            }
            setPreview(await invoke({ dry_run: true }));
            queryClient.invalidateQueries();
        } catch (e) {
            toast.error(`${e?.message || 'Repair stopped'} — press again to carry on; nothing is counted twice.`);
        } finally {
            setProgress('');
            setBusy(false);
        }
    };

    const done = preview && preview.to_fix === 0 && preview.pools_to_clear === 0;

    return (
        <Card className="border-amber-300">
            <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                    <Wrench className="w-4 h-4" /> Stuck points repair
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
                <p className="text-gray-600">
                    Gives each customer exactly the points their earlier online orders earned (by phone number),
                    corrects anyone credited twice, then clears the pooled balances. Safe to run more than once.
                </p>
                {!preview && (
                    <Button variant="outline" disabled={busy} onClick={check}>
                        {busy ? 'Checking…' : 'Check'}
                    </Button>
                )}
                {preview && (
                    <div className="space-y-2">
                        {done ? (
                            <p className="font-medium text-green-700">
                                All correct: {preview.points_owed} points across {preview.customers_owed} customers, pools cleared.
                            </p>
                        ) : (
                            <ul className="space-y-1">
                                {preview.over_credited > 0 && (
                                    <li>Remove <b>{preview.points_to_remove}</b> points credited twice ({preview.over_credited} customers)</li>
                                )}
                                {preview.under_credited > 0 && (
                                    <li>Add <b>{preview.points_to_add}</b> points still owed ({preview.under_credited} customers)</li>
                                )}
                                {preview.pools_to_clear > 0 && <li>Then clear the pooled balances</li>}
                            </ul>
                        )}
                        {progress && <p className="text-xs text-gray-600">{progress}</p>}
                        <div className="flex gap-2">
                            {!done && (
                                <Button disabled={busy} onClick={run}>
                                    {busy ? 'Working…' : 'Fix now'}
                                </Button>
                            )}
                            <Button variant="ghost" disabled={busy} onClick={() => setPreview(null)}>Close</Button>
                        </div>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
