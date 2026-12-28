import React, { useState } from 'react';
import { Button } from "@/components/ui/button";
import { toast } from 'sonner';
import { Settings, Users } from 'lucide-react';
import TableActionsDialog from './TableActionsDialog';
import { useMoney } from '@/lib/MoneyContext';
import { tableAmountDue, joinedBill, joinedTables } from '@/lib/pos-table-logic';
import { updateRecord } from '@/lib/restaurantData';
import { billWithService } from '@/lib/service-charge';
import { getRegion } from '@/lib/region';

export default function FloorPlanView({ tables, tableOrders, restaurant, onRefresh, onTableClick }) {
    const { money, country } = useMoney();
    const [isDragging, setIsDragging] = useState(null);
    const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
    const [dragMoved, setDragMoved] = useState(false);
    const [tableActionsOpen, setTableActionsOpen] = useState(false);
    const [selectedTable, setSelectedTable] = useState(null);

    const getTableOrders = (tableId) => tableOrders.filter(o => o.table_id === tableId);

    const getStatusColor = (status) => {
        switch (status) {
            case 'available': return 'bg-green-500/20 border-green-500';
            case 'occupied': return 'bg-accent-500/20 border-accent-500';
            case 'reserved': return 'bg-blue-500/20 border-blue-500';
            case 'needs_cleaning': return 'bg-yellow-500/20 border-yellow-500';
            default: return 'bg-gray-700 border-gray-600';
        }
    };

    const getStatusBadge = (status) => {
        const colors = {
            available: 'bg-green-500',
            occupied: 'bg-accent-500',
            reserved: 'bg-blue-500',
            needs_cleaning: 'bg-yellow-500'
        };
        return colors[status] || 'bg-gray-500';
    };

    const handleMouseDown = (e, table) => {
        if (e.target.closest('button')) return;
        
        const rect = e.currentTarget.getBoundingClientRect();
        setIsDragging(table.id);
        setDragMoved(false);
        setDragOffset({
            x: e.clientX - rect.left,
            y: e.clientY - rect.top
        });
    };

    const handleMouseMove = (e) => {
        if (!isDragging) return;
        setDragMoved(true);

        const container = document.getElementById('floor-plan-container');
        const rect = container.getBoundingClientRect();
        const x = e.clientX - rect.left - dragOffset.x;
        const y = e.clientY - rect.top - dragOffset.y;

        const element = document.getElementById(`table-${isDragging}`);
        if (element) {
            element.style.left = `${Math.max(0, Math.min(x, rect.width - 120))}px`;
            element.style.top = `${Math.max(0, Math.min(y, rect.height - 120))}px`;
        }
    };

    const handleMouseUp = async (e) => {
        if (!isDragging) return;

        // Only save position if the table was actually dragged (not just clicked)
        if (!dragMoved) {
            setIsDragging(null);
            return;
        }

        const container = document.getElementById('floor-plan-container');
        const rect = container.getBoundingClientRect();
        const x = e.clientX - rect.left - dragOffset.x;
        const y = e.clientY - rect.top - dragOffset.y;

        try {
            await updateRecord('RestaurantTable', isDragging, {
                position: {
                    x: Math.max(0, Math.min(x, rect.width - 120)),
                    y: Math.max(0, Math.min(y, rect.height - 120))
                }
            });
            onRefresh();
        } catch (error) {
            toast.error('Failed to update table position');
        }

        setIsDragging(null);
    };

    return (
        <div className="flex flex-col h-full">
            <div className="flex items-center justify-between mb-4">
                <div>
                    <h2 className="text-white font-bold text-2xl">Floor Plan View</h2>
                    <p className="text-gray-400 text-sm">Drag tables to rearrange layout</p>
                </div>
            </div>

            <div 
                id="floor-plan-container"
                className="flex-1 bg-gray-800 rounded-xl border border-gray-700 relative overflow-hidden"
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
            >
                {tables.map(table => {
                    const orders = joinedBill(tables, table, tableOrders);
                    const { total } = billWithService(tableAmountDue(orders), joinedTables(tables, table), restaurant, getRegion(country).wholeMoney);
                    const hasOrders = orders.length > 0;
                    const joinedTo = joinedTables(tables, table).slice(1).map(tb => tb.table_number).join(', ');
                    const position = table.position || { x: 0, y: 0 };

                    return (
                        <div
                            key={table.id}
                            id={`table-${table.id}`}
                            style={{
                                position: 'absolute',
                                left: `${position.x}px`,
                                top: `${position.y}px`,
                                width: '120px',
                                height: '120px'
                            }}
                            onMouseDown={(e) => handleMouseDown(e, table)}
                            className={`rounded-xl p-3 flex flex-col relative cursor-move transition-all border-2 ${getStatusColor(table.status)} ${
                                isDragging === table.id ? 'shadow-2xl scale-105' : 'hover:shadow-lg'
                            }`}
                        >
                            {/* Status Indicator */}
                            <div className={`absolute top-2 right-2 w-3 h-3 rounded-full ${getStatusBadge(table.status)}`} />
                            
                            {/* Actions Button */}
                            <Button
                                size="sm"
                                variant="ghost"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedTable(table);
                                    setTableActionsOpen(true);
                                }}
                                className="h-11 absolute top-2 left-2 h-6 w-6 p-0 text-gray-400 hover:text-white"
                            >
                                <Settings className="h-3 w-3" />
                            </Button>

                            <div 
                                className="flex-1 flex flex-col items-center justify-center"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    if (hasOrders) onTableClick(table);
                                }}
                            >
                                <h3 className="text-white font-bold text-sm mb-1 text-center truncate w-full">{table.table_number}</h3>
                                
                                {table.assigned_server && (
                                    <div className="flex items-center gap-1 text-indigo-400 text-xs mb-1">
                                        <Users className="h-3 w-3" />
                                        <span className="truncate">{table.assigned_server}</span>
                                    </div>
                                )}

                                {joinedTo && (
                                    <p className="text-purple-400 text-xs mb-1">with {joinedTo}</p>
                                )}

                                {hasOrders ? (
                                    <>
                                        <p className="text-accent-400 text-xs">{orders.length} order{orders.length !== 1 ? 's' : ''}</p>
                                        <p className="text-white font-bold text-sm mt-1">{money(total)}</p>
                                    </>
                                ) : (
                                    <p className="text-gray-400 text-xs capitalize">{table.status.replace('_', ' ')}</p>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>

            {tableActionsOpen && selectedTable && (
                <TableActionsDialog
                    open={tableActionsOpen}
                    onClose={() => {
                        setTableActionsOpen(false);
                        setSelectedTable(null);
                    }}
                    table={selectedTable}
                    tables={tables}
                    tableOrders={getTableOrders(selectedTable?.id)}
                    onRefresh={onRefresh}
                />
            )}
        </div>
    );
}