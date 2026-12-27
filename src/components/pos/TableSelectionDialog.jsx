import React, { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePosV2 } from '@/lib/PosDesignContext';
import { POS_FOCUS } from '@/lib/posDesign';
import { tableTint } from '@/lib/posTileColors';

export default function TableSelectionDialog({ open, onClose, tables, onSelectTable, selectedTable }) {
    const v2 = usePosV2();
    const [searchQuery, setSearchQuery] = useState('');

    const filteredTables = tables.filter(table =>
        table.table_number.toLowerCase().includes(searchQuery.toLowerCase())
    );
    const pick = (table) => { onSelectTable(table); onClose(); };

    return (
        <Dialog open={open} onOpenChange={onClose}>
            {/* New design: not straight into the search box, which opens the tablet's keyboard over the tables. */}
            <DialogContent onOpenAutoFocus={v2 ? (e) => e.preventDefault() : undefined} className={v2 ? 'pos-sheet border max-w-3xl p-6' : 'bg-gray-800 border-gray-700 text-white max-w-2xl'}>
                <DialogHeader>
                    <DialogTitle className={v2 ? 'text-pos-text' : 'text-white'}>Select a Table</DialogTitle>
                    <DialogDescription>Choose a table to add items to</DialogDescription>
                </DialogHeader>

                <div className="space-y-4">
                    <Input
                        placeholder="Search tables..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className={v2 ? 'h-12 rounded-xl bg-pos-surface border-pos-line text-pos-text' : 'bg-gray-700 border-gray-600 text-white placeholder-gray-400'}
                    />

                    <div className={v2 ? 'grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] auto-rows-[104px] gap-3 max-h-[60dvh] overflow-y-auto p-0.5' : 'grid grid-cols-4 gap-3 max-h-96 overflow-y-auto'}>
                        {filteredTables.length === 0 ? (
                            <div className={`col-span-full text-center py-8 ${v2 ? 'text-pos-muted text-base font-semibold' : 'text-gray-400'}`}>
                                No tables found
                            </div>
                        ) : filteredTables.map(table => (v2 ? (
                            <button key={table.id} type="button" onClick={() => pick(table)} aria-pressed={selectedTable?.id === table.id}
                                className={`${tableTint(table.status)} ${selectedTable?.id === table.id ? 'pos-tile-selected' : ''} ${POS_FOCUS} rounded-2xl p-3 flex flex-col items-center justify-center gap-1 text-center text-pos-text transition-transform active:scale-[0.97]`}>
                                <span className="text-xl font-extrabold leading-tight line-clamp-2">{table.table_number}</span>
                                <span className="text-sm font-bold pos-tile-ink capitalize">{(table.status || 'available').replace('_', ' ')}</span>
                            </button>
                        ) : (
                            <Button
                                key={table.id}
                                onClick={() => pick(table)}
                                className={`h-20 text-base font-bold transition-all ${
                                    selectedTable?.id === table.id
                                        ? 'bg-accent-500 hover:bg-accent-600 text-white'
                                        : 'bg-gray-700 hover:bg-gray-600 text-white border border-gray-600'
                                }`}
                            >
                                {table.table_number}
                            </Button>
                        )))}
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}
