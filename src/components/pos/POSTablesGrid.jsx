import React from 'react';
import { ArrowLeft, Settings, Users } from 'lucide-react';
import TableActionsDialog from './TableActionsDialog';
import POSTableTileV2 from './POSTableTileV2';
import { PosButton } from './POSUIKit';
import { useMoney } from '@/lib/MoneyContext';
import { usePosV2 } from '@/lib/PosDesignContext';
import { tableAmountDue, joinedBill, joinedTables, wantsBill } from '@/lib/pos-table-logic';
import WantsBill from './WantsBill';
import { billWithService } from '@/lib/service-charge';
import { getRegion } from '@/lib/region';

export default function POSTablesGrid({
    t, isDark, tables, tableOrders, restaurant,
    onBack, onTablePay,
    refetchTables, refetchTableOrders,
    tableActionsOpen, setTableActionsOpen,
    selectedTableForActions, setSelectedTableForActions,
}) {
    const { money, country } = useMoney();
    const billOf = (table) => billWithService(tableAmountDue(partyOrders(table)), joinedTables(tables, table), restaurant, getRegion(country).wholeMoney).total;
    const v2 = usePosV2();
    const openActions = (table) => { setSelectedTableForActions(table); setTableActionsOpen(true); };
    const getTableOrders = (tableId) => tableOrders.filter(o => o.table_id === tableId);
    // Joined tables show the one bill they share.
    const partyOrders = (table) => joinedBill(tables, table, tableOrders);
    const joinedTo = (table) => joinedTables(tables, table).slice(1).map(tb => tb.table_number).join(', ');

    const statusStyles = isDark ? {
        available:      { card: 'border-white/[0.06] hover:border-green-500/40', dot: 'bg-green-400', label: 'text-green-400' },
        occupied:       { card: 'border-accent-500/40 bg-accent-500/5', dot: 'bg-accent-400', label: 'text-accent-400' },
        reserved:       { card: 'border-blue-500/30 bg-blue-500/5', dot: 'bg-blue-400', label: 'text-blue-400' },
        needs_cleaning: { card: 'border-yellow-500/30 bg-yellow-500/5', dot: 'bg-yellow-400', label: 'text-yellow-400' },
    } : {
        available:      { card: 'border-gray-200 hover:border-green-400', dot: 'bg-green-400', label: 'text-green-600' },
        occupied:       { card: 'border-accent-400 bg-accent-50', dot: 'bg-accent-400', label: 'text-accent-600' },
        reserved:       { card: 'border-blue-300 bg-blue-50', dot: 'bg-blue-400', label: 'text-blue-600' },
        needs_cleaning: { card: 'border-yellow-400 bg-yellow-50', dot: 'bg-yellow-400', label: 'text-yellow-600' },
    };

    return (
        <div className="flex flex-col h-full w-full">
            {v2 ? (
                <div className="flex items-center gap-4 mb-4">
                    <PosButton size="xl" icon={ArrowLeft} onClick={onBack}>Order</PosButton>
                    <div>
                        <h2 className="text-2xl font-extrabold text-pos-text leading-tight">Tables</h2>
                        <p className="text-sm font-semibold text-pos-muted">Tap a table with a bill to take payment</p>
                    </div>
                </div>
            ) : <div className="flex items-center justify-between mb-4">
                <h2 className={`${t.text} font-bold text-xl`}>Tables</h2>
                <button
                    onClick={onBack}
                    className={`${t.textMuted} text-sm flex items-center gap-1.5 px-3 py-1.5 rounded-xl transition-colors ${isDark ? 'hover:text-white hover:bg-white/5' : 'hover:text-gray-900 hover:bg-gray-100'}`}
                >
                    ← Back to Order
                </button>
            </div>}

            {v2 ? (
                <div className="flex-1 min-h-0 overflow-y-auto p-0.5 grid content-start grid-cols-[repeat(auto-fill,minmax(170px,1fr))] auto-rows-[170px] gap-3">
                    {tables.map(table => (
                        <POSTableTileV2 key={table.id} table={table} orderCount={partyOrders(table).length} total={billOf(table)} joinedTo={joinedTo(table)} billAsked={wantsBill(tables, table, partyOrders(table))}
                            onPay={() => onTablePay(table)} onActions={() => openActions(table)} />
                    ))}
                </div>
            ) : <div className={`flex-1 min-h-0 ${t.tableContainer} rounded-2xl border p-4 overflow-y-auto`}>
                <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                    {tables.map(table => {
                        const orders = partyOrders(table);
                        const total = billOf(table);
                        const hasOrders = orders.length > 0;
                        const s = statusStyles[table.status] || statusStyles.available;

                        return (
                            <div
                                key={table.id}
                                className={`aspect-square rounded-2xl border-2 p-3 flex flex-col relative cursor-pointer transition-all ${isDark ? 'bg-[#1a1d27]' : 'bg-white'} ${s.card}`}
                            >
                                <div className={`absolute top-2.5 right-2.5 w-2 h-2 rounded-full ${s.dot}`} />
                                <button
                                    onClick={(e) => { e.stopPropagation(); openActions(table); }}
                                    className="absolute top-2 left-2 w-6 h-6 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-gray-500 hover:text-white transition-colors"
                                >
                                    <Settings className="h-3 w-3" />
                                </button>

                                <div
                                    className="flex-1 flex flex-col items-center justify-center"
                                    onClick={() => { if (hasOrders) onTablePay(table); }}
                                >
                                    <h3 className={`${t.text} font-bold text-sm text-center leading-tight mb-1`}>{table.table_number}</h3>
                                    {joinedTo(table) && <p className="text-accent-400 text-[11px] font-semibold text-center">with {joinedTo(table)}</p>}
                                    {table.assigned_server && (
                                        <div className="flex items-center gap-0.5 text-indigo-400 text-[11px] mb-1">
                                            <Users className="h-2.5 w-2.5" />
                                            <span className="truncate max-w-[60px]">{table.assigned_server}</span>
                                        </div>
                                    )}
                                    {hasOrders ? (
                                        <>
                                            {wantsBill(tables, table, orders) ? <WantsBill small /> : <p className="text-accent-400 text-[11px]">{orders.length} order{orders.length !== 1 ? 's' : ''}</p>}
                                            <p className={`${isDark ? 'text-white' : 'text-gray-900'} font-bold text-sm`}>{money(total)}</p>
                                        </>
                                    ) : (
                                        <p className={`text-[11px] font-medium capitalize ${s.label}`}>{table.status.replace('_', ' ')}</p>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>}

            {tableActionsOpen && selectedTableForActions && (
                <TableActionsDialog
                    open={tableActionsOpen}
                    onClose={() => { setTableActionsOpen(false); setSelectedTableForActions(null); }}
                    table={selectedTableForActions}
                    tables={tables}
                    tableOrders={getTableOrders(selectedTableForActions?.id)}
                    onRefresh={() => { refetchTables(); refetchTableOrders(); }}
                />
            )}
        </div>
    );
}