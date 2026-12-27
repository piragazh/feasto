import React, { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usePosV2 } from '@/lib/PosDesignContext';
import { PosButton, PosSectionLabel } from './POSUIKit';
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { base44 } from '@/api/base44Client';
import { toast } from 'sonner';
import { Combine, StickyNote, Sparkles, X, UserPlus, Split } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useQuery } from '@tanstack/react-query';
import { OPEN_TABLE_STATUSES, isOpenTableOrder, canClearTable, RELEASING_TABLE_STATUSES, SEATING_RESET } from '@/lib/pos-table-logic';
import { useMoney } from '@/lib/MoneyContext';
import { usePosStaff } from '@/lib/PosStaffContext';
import usePermissionGate from '@/lib/usePermissionGate';
import { PERMISSIONS } from '@/lib/posPermissions';
import { updateRecord } from '@/lib/restaurantData';
import { saveTable } from '@/lib/tillTables';

export default function TableActionsDialog({ open, onClose, table, tables, onRefresh, tableOrders: passedOrders }) {
    const v2 = usePosV2();
    const { money } = useMoney();

    // The live bills on this table. Callers that already have them pass them
    // in; otherwise read them here, so EVERY way into this dialog is guarded.
    const { data: fetchedOrders } = useQuery({
        queryKey: ['table-open-orders', table?.id],
        queryFn: async () => {
            const rows = await base44.entities.Order.filter({ table_id: table.id, order_type: 'dine_in', status: { $in: OPEN_TABLE_STATUSES } });
            return (rows || []).filter(isOpenTableOrder);
        },
        enabled: !!table?.id && !passedOrders,
        staleTime: 0,
    });
    const openOrders = passedOrders || fetchedOrders || [];
    const clearCheck = canClearTable(openOrders);
    const unpaidMessage = clearCheck.allowed ? '' :
        `${table?.table_number} has ${clearCheck.unpaidCount} unpaid order${clearCheck.unpaidCount !== 1 ? 's' : ''} (${money(clearCheck.amountDue)}). Take payment or void ${clearCheck.unpaidCount !== 1 ? 'them' : 'it'} first.`;
    // Fail closed while the bills are still loading - a table must never be
    // freed on the strength of a list that hasn't arrived yet.
    const ordersKnown = !!passedOrders || fetchedOrders !== undefined;
    const blockIfUnpaid = () => {
        if (!ordersKnown) { toast.error('Still checking this table’s bills - try again in a moment'); return true; }
        if (!clearCheck.allowed) { toast.error(unpaidMessage, { duration: 7000 }); return true; }
        return false;
    };
    const [notes, setNotes] = useState(table?.notes || '');
    const [selectedTableToMerge, setSelectedTableToMerge] = useState('');
    const [assignedServer, setAssignedServer] = useState(table?.assigned_server || '');
    const [loading, setLoading] = useState(false);
    // Merge, unmerge and split need table.merge (managers by default); other
    // roles get the manager override.
    const { activeStaffMember, restaurant, terminal } = usePosStaff();
    const { guard, overrideDialog } = usePermissionGate({ restaurant, activeStaffMember, terminal });

    const handleSaveNotes = async () => {
        setLoading(true);
        try {
            await updateRecord('RestaurantTable', table.id, { notes });
            toast.success('Notes saved!');
            onRefresh();
            onClose();
        } catch (error) {
            toast.error(`Failed to save notes: ${error?.message || 'unknown error'}`);
        } finally {
            setLoading(false);
        }
    };

    const handleChangeStatus = async (newStatus) => {
        // Marking a table free or for cleaning while it holds an unpaid bill
        // is how orders got stranded - refuse it.
        if (RELEASING_TABLE_STATUSES.includes(newStatus) && blockIfUnpaid()) return;
        setLoading(true);
        try {
            // Freeing a table ends the party sat at it (stops the table timer).
            const patch = newStatus === 'available' ? { status: newStatus, ...SEATING_RESET } : { status: newStatus };
            await saveTable(table.restaurant_id, table.id, patch);
            toast.success(`Table status updated to ${newStatus}!`);
            onRefresh();
        } catch (error) {
            toast.error(`Failed to update status: ${error?.message || 'unknown error'}`);
        } finally {
            setLoading(false);
        }
    };

    const handleMergeTables = async () => {
        if (!selectedTableToMerge) {
            toast.error('Please select a table to merge with');
            return;
        }

        setLoading(true);
        try {
            const otherTable = tables.find(t => t.id === selectedTableToMerge);

            // APPEND, never overwrite. Setting merged_with to [selectedTableToMerge]
            // discards any existing merge - so merging 1+2 and then 1+3 silently
            // dropped the 1-2 link while table 2 still pointed back at table 1,
            // leaving the group corrupt and asymmetric.
            const thisMerged = table.merged_with || [];
            const otherMerged = otherTable?.merged_with || [];

            // Only claim a table as occupied if something is actually ON it.
            // Marking an empty table occupied purely because it was joined to
            // another leaves it stuck: no order references it, so nothing ever
            // frees it and the floor plan fills up with phantom covers.
            const thisPatch = { merged_with: [...new Set([...thisMerged, selectedTableToMerge])] };
            if (table.current_order_id) thisPatch.status = 'occupied';

            const otherPatch = { merged_with: [...new Set([...otherMerged, table.id])] };
            if (otherTable?.current_order_id) otherPatch.status = 'occupied';

            await updateRecord('RestaurantTable', table.id, thisPatch);
            await updateRecord('RestaurantTable', selectedTableToMerge, otherPatch);

            toast.success('Tables merged successfully!');
            onRefresh();
            onClose();
        } catch (error) {
            toast.error(`Failed to merge tables: ${error?.message || 'unknown error'}`);
        } finally {
            setLoading(false);
        }
    };

    const handleUnmergeTables = async () => {
        setLoading(true);
        try {
            // Clear merged tables for current table
            const mergedWith = table.merged_with || [];
            // Release a table that is only 'occupied' because it was joined.
            // Without this, joining then separating leaves a table occupied with
            // no order on it, and the only way back is resetting it by hand.
            const unmergePatch = { merged_with: [] };
            if (!table.current_order_id) unmergePatch.status = 'available';
            await updateRecord('RestaurantTable', table.id, unmergePatch);

            // Clear references in other tables
            for (const mergedTableId of mergedWith) {
                const mergedTable = tables.find(t => t.id === mergedTableId);
                if (mergedTable) {
                    const updatedMerged = (mergedTable.merged_with || []).filter(id => id !== table.id);
                    const otherUnmergePatch = { merged_with: updatedMerged };
                    if (!mergedTable.current_order_id) otherUnmergePatch.status = 'available';
                    await updateRecord('RestaurantTable', mergedTableId, otherUnmergePatch);
                }
            }

            toast.success('Tables unmerged!');
            onRefresh();
            onClose();
        } catch (error) {
            toast.error(`Failed to unmerge tables: ${error?.message || 'unknown error'}`);
        } finally {
            setLoading(false);
        }
    };

    const handleAssignServer = async () => {
        setLoading(true);
        try {
            await updateRecord('RestaurantTable', table.id, { assigned_server: assignedServer });
            toast.success('Server assigned!');
            onRefresh();
            onClose();
        } catch (error) {
            toast.error(`Failed to assign server: ${error?.message || 'unknown error'}`);
        } finally {
            setLoading(false);
        }
    };

    const handleSplitTable = async () => {
        setLoading(true);
        try {
            // If table is merged, unmerge first
            const mergedWith = table.merged_with || [];
            await updateRecord('RestaurantTable', table.id, {
                merged_with: []
            });

            // Clear references in other tables
            for (const mergedTableId of mergedWith) {
                const mergedTable = tables.find(t => t.id === mergedTableId);
                if (mergedTable) {
                    const updatedMerged = (mergedTable.merged_with || []).filter(id => id !== table.id);
                    await updateRecord('RestaurantTable', mergedTableId, {
                        merged_with: updatedMerged
                    });
                }
            }

            toast.success('Table split successfully!');
            onRefresh();
            onClose();
        } catch (error) {
            toast.error(`Failed to split table: ${error?.message || 'unknown error'}`);
        } finally {
            setLoading(false);
        }
    };

    const handleCleanTable = async () => {
        if (blockIfUnpaid()) return;
        setLoading(true);
        try {
            // Unmerge other tables' references before clearing this table
            const mergedWith = table.merged_with || [];
            for (const mergedTableId of mergedWith) {
                const mergedTable = tables.find(t => t.id === mergedTableId);
                if (mergedTable) {
                    const updatedMerged = (mergedTable.merged_with || []).filter(id => id !== table.id);
                    await updateRecord('RestaurantTable', mergedTableId, {
                        merged_with: updatedMerged
                    });
                }
            }

            await updateRecord('RestaurantTable', table.id, {
                status: 'available',
                notes: '',
                merged_with: [],
                assigned_server: '',
                current_order_id: null,
                ...SEATING_RESET,
            });
            toast.success('Table cleaned and reset!');
            onRefresh();
            onClose();
        } catch (error) {
            toast.error(`Failed to clean table: ${error?.message || 'unknown error'}`);
        } finally {
            setLoading(false);
        }
    };

    const availableTablesToMerge = tables.filter(t => 
        t.id !== table.id && 
        t.status !== 'needs_cleaning' &&
        !(t.merged_with || []).includes(table.id)
    );

    // ── New POS design: one quiet sheet instead of eight differently coloured
    // buttons. The table's status is a choice with the current one marked; the
    // other actions are plain buttons; Clean & reset is the one accent action.
    if (v2) {
        const STATUSES = [
            { value: 'available', label: 'Available', dot: 'bg-green-600' },
            { value: 'occupied', label: 'Occupied', dot: 'bg-accent-500' },
            { value: 'reserved', label: 'Reserved', dot: 'bg-blue-600' },
            { value: 'needs_cleaning', label: 'Needs cleaning', dot: 'bg-amber-500' },
        ];
        const mergedNames = (table?.merged_with || []).map(id => tables.find(tbl => tbl.id === id)?.table_number).filter(Boolean).join(', ');
        return (
            <>
            <Dialog open={open} onOpenChange={onClose}>
                <DialogContent className="pos-sheet bg-pos-surface border-pos-line text-pos-text max-w-lg p-6 max-h-[90dvh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle className="text-2xl font-extrabold">{table?.table_number}</DialogTitle>
                        <p className="text-sm font-semibold text-pos-muted">{table?.capacity ? `${table.capacity} seats · ` : ''}Table actions</p>
                    </DialogHeader>
                    <div className="space-y-5">
                        {!clearCheck.allowed && (
                            <div role="alert" className="rounded-xl p-3 text-sm font-bold pos-tone-warning">{unpaidMessage}</div>
                        )}
                        <section>
                            <PosSectionLabel>Status</PosSectionLabel>
                            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Table status">
                                {STATUSES.map(st => {
                                    const on = table?.status === st.value;
                                    return (
                                        <button key={st.value} type="button" role="radio" aria-checked={on} disabled={loading}
                                            onClick={() => handleChangeStatus(st.value)}
                                            className={`h-14 px-4 rounded-xl border-2 flex items-center gap-3 text-base font-bold transition-colors disabled:opacity-50 ${
                                                on ? 'border-accent-500 bg-accent-500/15' : 'border-pos-line bg-pos-surface hover:border-accent-500/60'}`}>
                                            <span className={`w-3 h-3 rounded-full ${st.dot}`} aria-hidden="true" />{st.label}
                                        </button>
                                    );
                                })}
                            </div>
                        </section>
                        <section>
                            <PosSectionLabel>Notes for staff</PosSectionLabel>
                            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Special requests for this table…"
                                className="min-h-20 bg-pos-ground border-pos-line text-pos-text" />
                            <PosButton variant="secondary" size="lg" block icon={StickyNote} onClick={handleSaveNotes} disabled={loading} className="mt-2">Save notes</PosButton>
                        </section>
                        <section>
                            <PosSectionLabel>Server</PosSectionLabel>
                            <div className="flex gap-2">
                                <Input value={assignedServer} onChange={(e) => setAssignedServer(e.target.value)} placeholder="Server name"
                                    className="flex-1 bg-pos-ground border-pos-line text-pos-text" />
                                <PosButton variant="secondary" size="lg" icon={UserPlus} onClick={handleAssignServer} disabled={loading}>Assign</PosButton>
                            </div>
                        </section>
                        <section>
                            <PosSectionLabel>Merge / split</PosSectionLabel>
                            {(table?.merged_with || []).length > 0 ? (
                                <>
                                    <p className="text-sm font-semibold text-pos-muted mb-2">Merged with {mergedNames}</p>
                                    <div className="grid grid-cols-2 gap-2">
                                        <PosButton variant="secondary" size="lg" icon={X} onClick={() => guard(PERMISSIONS.TABLE_MERGE, handleUnmergeTables, { label: 'unmerge tables' })} disabled={loading}>Unmerge</PosButton>
                                        <PosButton variant="secondary" size="lg" icon={Split} onClick={() => guard(PERMISSIONS.TABLE_MERGE, handleSplitTable, { label: 'split tables' })} disabled={loading}>Split</PosButton>
                                    </div>
                                </>
                            ) : (
                                <div className="flex gap-2">
                                    <Select value={selectedTableToMerge} onValueChange={setSelectedTableToMerge}>
                                        <SelectTrigger className="flex-1 h-12 bg-pos-ground border-pos-line text-pos-text text-base">
                                            <SelectValue placeholder="Merge with…" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {availableTablesToMerge.map(t => (
                                                <SelectItem key={t.id} value={t.id} className="h-11 text-base">{t.table_number} · {String(t.status || '').replace('_', ' ')}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <PosButton variant="secondary" size="lg" icon={Combine} onClick={() => guard(PERMISSIONS.TABLE_MERGE, handleMergeTables, { label: 'merge tables' })} disabled={loading || !selectedTableToMerge}>Merge</PosButton>
                                </div>
                            )}
                        </section>
                        <PosButton variant="primary" size="xl" block icon={Sparkles} onClick={handleCleanTable} disabled={loading || !clearCheck.allowed}>Clean &amp; reset table</PosButton>
                    </div>
                </DialogContent>
            </Dialog>
            {overrideDialog}
            </>
        );
    }

    return (
        <>
        <Dialog open={open} onOpenChange={onClose}>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle className="text-xl font-bold">
                        {table?.table_number} - Actions
                    </DialogTitle>
                </DialogHeader>

                <div className="space-y-4">
                    {!clearCheck.allowed && (
                        <div role="alert" className="rounded-xl p-3 text-sm font-semibold bg-amber-100 text-amber-900 border border-amber-300">{unpaidMessage}</div>
                    )}
                    {/* Status Change */}
                    <div>
                        <Label className="text-sm font-semibold mb-2 block">Change Status</Label>
                        <div className="grid grid-cols-2 gap-2">
                            <Button
                                onClick={() => handleChangeStatus('available')}
                                disabled={loading}
                                className="bg-green-600 hover:bg-green-700 text-white"
                            >
                                Available
                            </Button>
                            <Button
                                onClick={() => handleChangeStatus('occupied')}
                                disabled={loading}
                                className="bg-accent-600 hover:bg-accent-700 text-white"
                            >
                                Occupied
                            </Button>
                            <Button
                                onClick={() => handleChangeStatus('reserved')}
                                disabled={loading}
                                className="bg-blue-600 hover:bg-blue-700 text-white"
                            >
                                Reserved
                            </Button>
                            <Button
                                onClick={() => handleChangeStatus('needs_cleaning')}
                                disabled={loading}
                                className="bg-yellow-600 hover:bg-yellow-700 text-white"
                            >
                                Needs Cleaning
                            </Button>
                        </div>
                    </div>

                    {/* Notes */}
                    <div>
                        <Label className="text-sm font-semibold mb-2 flex items-center gap-2">
                            <StickyNote className="h-4 w-4" />
                            Staff Notes / Special Requests
                        </Label>
                        <Textarea
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                            placeholder="Add notes or special requests for this table..."
                            className="min-h-20"
                        />
                        <Button
                            onClick={handleSaveNotes}
                            disabled={loading}
                            className="w-full mt-2 bg-blue-600 hover:bg-blue-700"
                        >
                            Save Notes
                        </Button>
                    </div>

                    {/* Assign Server */}
                    <div>
                        <Label className="text-sm font-semibold mb-2 flex items-center gap-2">
                            <UserPlus className="h-4 w-4" />
                            Assign Server
                        </Label>
                        <Input
                            value={assignedServer}
                            onChange={(e) => setAssignedServer(e.target.value)}
                            placeholder="Enter server name..."
                            className="mb-2"
                        />
                        <Button
                            onClick={handleAssignServer}
                            disabled={loading}
                            className="w-full bg-indigo-600 hover:bg-indigo-700"
                        >
                            Assign Server
                        </Button>
                    </div>

                    {/* Merge/Split Tables */}
                    <div>
                        <Label className="text-sm font-semibold mb-2 flex items-center gap-2">
                            <Combine className="h-4 w-4" />
                            Merge / Split Tables
                        </Label>
                        {(table?.merged_with || []).length > 0 ? (
                            <div className="space-y-2">
                                <p className="text-sm text-gray-600">
                                    Merged with: {(table.merged_with || []).map(id => {
                                        const t = tables.find(tbl => tbl.id === id);
                                        return t?.table_number;
                                    }).filter(Boolean).join(', ')}
                                </p>
                                <div className="grid grid-cols-2 gap-2">
                                    <Button
                                        onClick={() => guard(PERMISSIONS.TABLE_MERGE, handleUnmergeTables, { label: 'unmerge tables' })}
                                        disabled={loading}
                                        className="bg-red-600 hover:bg-red-700"
                                    >
                                        <X className="h-4 w-4 mr-2" />
                                        Unmerge
                                    </Button>
                                    <Button
                                        onClick={() => guard(PERMISSIONS.TABLE_MERGE, handleSplitTable, { label: 'split tables' })}
                                        disabled={loading}
                                        className="bg-accent-600 hover:bg-accent-700"
                                    >
                                        <Split className="h-4 w-4 mr-2" />
                                        Split
                                    </Button>
                                </div>
                            </div>
                        ) : (
                            <div className="space-y-2">
                                <Select value={selectedTableToMerge} onValueChange={setSelectedTableToMerge}>
                                    <SelectTrigger>
                                        <SelectValue placeholder="Select table to merge with..." />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {availableTablesToMerge.map(t => (
                                            <SelectItem key={t.id} value={t.id}>
                                                {t.table_number} - {t.status}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                <Button
                                    onClick={() => guard(PERMISSIONS.TABLE_MERGE, handleMergeTables, { label: 'merge tables' })}
                                    disabled={loading || !selectedTableToMerge}
                                    className="w-full bg-purple-600 hover:bg-purple-700"
                                >
                                    <Combine className="h-4 w-4 mr-2" />
                                    Merge Tables
                                </Button>
                            </div>
                        )}
                    </div>

                    {/* Clean Table */}
                    <Button
                        onClick={handleCleanTable}
                        disabled={loading || !clearCheck.allowed}
                        className="w-full bg-green-600 hover:bg-green-700"
                    >
                        <Sparkles className="h-4 w-4 mr-2" />
                        Clean & Reset Table
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
        {overrideDialog}
        </>
    );
}