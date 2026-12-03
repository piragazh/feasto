import React, { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';

/**
 * Nightly balance check: every stored balance against its points history.
 * Shows the last report (saved by loyaltyReconcile), lets an admin re-run it,
 * and - only when asked - sets mismatched balances to what the history says.
 */
export default function LoyaltyBalanceCheck() {
    const queryClient = useQueryClient();
    const [busy, setBusy] = useState(false);

    const { data: report } = useQuery({
        queryKey: ['loyalty-reconcile-last'],
        queryFn: async () => {
            const rows = await base44.entities.SystemSettings.filter({ setting_key: 'loyalty_reconcile_last' });
            try { return rows?.[0]?.setting_value ? JSON.parse(rows[0].setting_value) : null; } catch { return null; }
        },
    });

    const run = async (fix) => {
        if (fix && !window.confirm(`Set ${report?.mismatches} balance(s) to match their points history?`)) return;
        setBusy(true);
        try {
            const res = await base44.functions.invoke('loyaltyReconcile', fix ? { fix: true, confirm: 'YES' } : {});
            const data = res?.data || {};
            if (data.error) throw new Error(data.error);
            toast.success(fix ? `${data.fixed} balance(s) corrected` : (data.clean ? 'All balances match their history' : 'Check finished'));
            queryClient.invalidateQueries({ queryKey: ['loyalty-reconcile-last'] });
        } catch (e) {
            toast.error(e?.message || 'Check failed');
        } finally {
            setBusy(false);
        }
    };

    return (
        <Card>
            <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                    <ShieldCheck className="w-4 h-4" /> Balance check
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
                <p className="text-gray-600">Runs every night: each customer's balance is compared with their points history. Changes nothing unless you press Fix.</p>
                {!report && <p className="text-gray-500">No check has run yet.</p>}
                {report && (
                    <>
                        <p className={report.clean ? 'text-green-700 font-medium' : 'font-medium'}>
                            {report.clean
                                ? `All ${report.balances_checked} balances match their history.`
                                : `${report.mismatches} of ${report.balances_checked} balances differ (${report.points_out} points${report.stamps_out ? `, ${report.stamps_out} stamps` : ''}); ${report.duplicate_orders} orders earned more than once.`}
                        </p>
                        <p className="text-xs text-gray-500">Last run {new Date(report.ran_at).toLocaleString()}</p>
                        {(report.top_mismatches || []).length > 0 && (
                            <ul className="text-xs text-gray-700 space-y-0.5">
                                {report.top_mismatches.slice(0, 8).map(m => (
                                    <li key={`${m.key}|${m.scope}|${m.program_id || ''}`}>{String(m.key).replace('phone:', '')}: {m.unit === 'stamps' ? 'stamp card' : 'balance'} {m.stored}, history {m.history}</li>
                                ))}
                            </ul>
                        )}
                    </>
                )}
                <div className="flex gap-2">
                    <Button variant="outline" disabled={busy} onClick={() => run(false)}>{busy ? 'Working…' : 'Run check now'}</Button>
                    {report?.mismatches > 0 && (
                        <Button disabled={busy} onClick={() => run(true)}>Fix {report.mismatches} balance(s)</Button>
                    )}
                </div>
            </CardContent>
        </Card>
    );
}
