import React, { useState, useMemo } from 'react';
import { X, ShoppingCart, RotateCcw, Trash2, Clock, Search, Edit2 } from 'lucide-react';
import { Input } from "@/components/ui/input";
import HeldOrderEditDialog from './HeldOrderEditDialog';
import { useMoney } from '@/lib/MoneyContext';
import { usePosV2 } from '@/lib/PosDesignContext';
import POSConfirmDialog from './POSConfirmDialog';

export default function HeldOrdersDrawer({ open, onClose, heldOrders, onRecall, onDelete, isDark, t, onUpdate }) {
    const { money } = useMoney();
    const v2 = usePosV2();
    const [searchQuery, setSearchQuery] = useState('');
    const [editingHeld, setEditingHeld] = useState(null);
    const [editDialogOpen, setEditDialogOpen] = useState(false);
    const [deleteConfirmId, setDeleteConfirmId] = useState(null);

    const filteredOrders = useMemo(() => {
        return heldOrders.filter(order => {
            const query = searchQuery.toLowerCase();
            const label = (order.label || `Order #${order.id.slice(-4).toUpperCase()}`).toLowerCase();
            const itemNames = order.items.map(i => i.name.toLowerCase()).join(' ');
            return label.includes(query) || itemNames.includes(query);
        });
    }, [heldOrders, searchQuery]);

    const handleEdit = (held) => {
        setEditingHeld(held);
        setEditDialogOpen(true);
    };

    const handleSaveEdit = (updatedHeld) => {
        if (onUpdate) onUpdate(updatedHeld);
        setEditDialogOpen(false);
    };

    if (!open) return null;

    // ── New POS design: a wider drawer, 48px search, each parked order as a
    // card with its total, age and items, and Recall / Edit / Delete at 48px.
    if (v2) {
        return (
            <div className="fixed inset-0 z-50 flex">
                <div className="flex-1 bg-black/50 backdrop-blur-sm" onClick={onClose} />
                <aside aria-label="Held orders" className="w-[440px] max-w-[90vw] bg-pos-surface border-l border-pos-line flex flex-col shadow-2xl">
                    <div className="px-5 py-4 border-b border-pos-line flex items-center gap-3 flex-shrink-0">
                        <div className="w-12 h-12 rounded-2xl bg-accent-500/15 text-accent-500 flex items-center justify-center" aria-hidden="true"><ShoppingCart className="h-6 w-6" /></div>
                        <div className="min-w-0 flex-1">
                            <h2 className="text-xl font-extrabold text-pos-text leading-tight">Held orders</h2>
                            <p className="text-sm font-semibold text-pos-muted">{filteredOrders.length} of {heldOrders.length} order{heldOrders.length !== 1 ? 's' : ''}</p>
                        </div>
                        <button onClick={onClose} className="w-12 h-12 rounded-full bg-pos-ground hover:bg-pos-line text-pos-text flex items-center justify-center" aria-label="Close"><X className="h-5 w-5" /></button>
                    </div>
                    {heldOrders.length > 0 && (
                        <div className="px-4 py-3 border-b border-pos-line">
                            <label className="relative block">
                                <span className="sr-only">Search held orders</span>
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-pos-muted pointer-events-none" aria-hidden="true" />
                                <input type="search" placeholder="Name or item" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
                                    className="w-full h-12 pl-10 pr-3 rounded-xl bg-pos-ground border border-pos-line text-base font-semibold text-pos-text placeholder:text-pos-muted outline-none focus:border-accent-500" />
                            </label>
                        </div>
                    )}
                    <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
                        {filteredOrders.length === 0 ? (
                            <div className="flex flex-col items-center justify-center text-center py-12">
                                <div className="w-16 h-16 rounded-2xl bg-pos-ground text-pos-muted flex items-center justify-center mb-4"><ShoppingCart className="h-8 w-8" /></div>
                                <p className="text-lg font-extrabold text-pos-text">{heldOrders.length === 0 ? 'No held orders' : 'No matching orders'}</p>
                                <p className="mt-1 text-sm font-medium text-pos-muted">{heldOrders.length === 0 ? 'Tap Hold on the sales screen to park a cart here.' : 'Try a different search.'}</p>
                            </div>
                        ) : filteredOrders.map(held => (
                            <article key={held.id} className="rounded-2xl bg-pos-raised border border-pos-line p-4">
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                        <p className="text-base font-extrabold text-pos-text truncate">{held.label || `Order #${held.id.slice(-4).toUpperCase()}`}</p>
                                        <p className="text-sm font-semibold text-pos-muted flex items-center gap-1"><Clock className="h-4 w-4" />Held at {formatTime(held.heldAt)}</p>
                                    </div>
                                    <span className="text-xl font-extrabold tabular-nums text-pos-text">{money(held.total)}</span>
                                </div>
                                <ul className="mt-2 space-y-0.5 text-sm font-semibold text-pos-text">
                                    {held.items.slice(0, 4).map((item, idx) => <li key={idx} className="truncate"><span className="tabular-nums">{item.quantity}×</span> {item.name}</li>)}
                                    {held.items.length > 4 && <li className="text-pos-muted">+{held.items.length - 4} more</li>}
                                </ul>
                                <div className="mt-3 flex gap-2">
                                    <button onClick={() => { onRecall(held); onClose(); }}
                                        className="flex-1 h-12 rounded-xl bg-accent-500 hover:bg-accent-600 text-white text-base font-extrabold flex items-center justify-center gap-2"><RotateCcw className="h-5 w-5" />Recall</button>
                                    <button onClick={() => handleEdit(held)} aria-label="Edit held order"
                                        className="h-12 px-4 rounded-xl bg-pos-surface hover:bg-pos-ground border border-pos-line text-pos-text text-sm font-bold flex items-center gap-2"><Edit2 className="h-5 w-5" />Edit</button>
                                    <button onClick={() => setDeleteConfirmId(held.id)} aria-label="Delete held order"
                                        className="h-12 w-12 rounded-xl text-red-600 hover:bg-red-600/10 flex items-center justify-center"><Trash2 className="h-5 w-5" /></button>
                                </div>
                            </article>
                        ))}
                    </div>
                    {editingHeld && <HeldOrderEditDialog open={editDialogOpen} onClose={() => setEditDialogOpen(false)} heldOrder={editingHeld} onSave={handleSaveEdit} isDark={isDark} />}
                    {deleteConfirmId && (
                        <POSConfirmDialog
                            title="Delete held order?"
                            message="This cannot be undone. All items in this held order will be lost."
                            confirmLabel="Delete"
                            onConfirm={() => { onDelete(deleteConfirmId); setDeleteConfirmId(null); }}
                            onCancel={() => setDeleteConfirmId(null)}
                            isDark={isDark}
                        />
                    )}
                </aside>
            </div>
        );
    }

    return (
        <div className="fixed inset-0 z-50 flex">
            {/* Backdrop */}
            <div className="flex-1 bg-black/50 backdrop-blur-sm" onClick={onClose} />

            {/* Drawer */}
            <div className={`w-96 ${isDark ? 'bg-[#151720] border-white/[0.06]' : 'bg-white border-gray-200'} border-l flex flex-col shadow-2xl`}>
                {/* Header */}
                <div className={`px-4 py-4 border-b ${isDark ? 'border-white/[0.06]' : 'border-gray-100'} flex items-center justify-between flex-shrink-0`}>
                    <div>
                        <h2 className={`${t.text} font-bold text-base`}>Held Orders</h2>
                        <p className={`${t.textMuted} text-xs mt-0.5`}>{filteredOrders.length} of {heldOrders.length} order{heldOrders.length !== 1 ? 's' : ''}</p>
                    </div>
                    <button onClick={onClose} className={`w-11 h-11 rounded-xl flex items-center justify-center ${isDark ? 'bg-white/5 hover:bg-white/10 text-gray-400' : 'bg-gray-100 hover:bg-gray-200 text-gray-500'} transition-colors`} aria-label="Close">
                        <X className="h-4 w-4" />
                    </button>
                </div>

                {/* Search bar */}
                {heldOrders.length > 0 && (
                    <div className={`px-3 py-2.5 border-b ${isDark ? 'border-white/[0.06]' : 'border-gray-100'}`}>
                        <div className="relative">
                            <Search className={`absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 ${t.textSub}`} />
                            <Input
                                type="text"
                                placeholder="Search orders..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className={`${isDark ? 'bg-white/5 border-white/[0.08] text-white placeholder-gray-500' : 'bg-gray-50 border-gray-200 placeholder-gray-400'} h-8 pl-8 text-xs`}
                            />
                        </div>
                    </div>
                )}

                {/* Orders list */}
                <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2 scrollbar-hide">
                    {filteredOrders.length === 0 ? (
                        <div className="flex flex-col items-center justify-center h-40 text-center">
                            <ShoppingCart className={`h-10 w-10 ${t.emptyIcon} mb-3`} />
                            <p className={`${t.emptyText} text-sm font-medium`}>
                                {heldOrders.length === 0 ? 'No held orders' : 'No matching orders'}
                            </p>
                            <p className={`${t.emptySub} text-xs mt-1`}>
                                {heldOrders.length === 0 ? 'Hold the current cart to park it here' : 'Try a different search'}
                            </p>
                        </div>
                    ) : (
                        filteredOrders.map((held) => (
                            <div key={held.id} className={`${isDark ? 'bg-[#1a1d27] border-white/[0.06]' : 'bg-gray-50 border-gray-200'} border rounded-xl p-3`}>
                                {/* Label + time */}
                                <div className="flex items-start justify-between mb-2">
                                    <div className="flex-1 min-w-0">
                                        <p className={`${t.text} font-bold text-sm truncate`}>
                                            {held.label || `Order #${held.id.slice(-4).toUpperCase()}`}
                                        </p>
                                        <div className="flex items-center gap-1 mt-0.5">
                                            <Clock className={`h-3 w-3 ${t.textSub}`} />
                                            <p className={`${t.textSub} text-[11px]`}>{formatTime(held.heldAt)}</p>
                                        </div>
                                    </div>
                                    <span className={`text-xs font-bold text-accent-500 ml-2 flex-shrink-0`}>
                                        {money(held.total)}
                                    </span>
                                </div>

                                {/* Items preview */}
                                <div className={`${t.textMuted} text-[11px] mb-3 space-y-0.5`}>
                                    {held.items.slice(0, 3).map((item, idx) => (
                                        <p key={idx} className="truncate">
                                            {item.quantity}× {item.name}
                                        </p>
                                    ))}
                                    {held.items.length > 3 && (
                                        <p className={t.textSub}>+{held.items.length - 3} more items</p>
                                    )}
                                </div>

                                {/* Actions */}
                                <div className="flex gap-2">
                                    <button
                                        onClick={() => { onRecall(held); onClose(); }}
                                        className="flex-1 h-11 bg-accent-500 hover:bg-accent-600 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors"
                                    >
                                        <RotateCcw className="h-3 w-3" />
                                        Recall
                                    </button>
                                    <button
                                        onClick={() => handleEdit(held)}
                                        className={`w-11 h-11 rounded-xl flex items-center justify-center ${isDark ? 'bg-blue-500/10 hover:bg-blue-500/20 text-blue-400' : 'bg-blue-50 hover:bg-blue-100 text-blue-600'} transition-colors`}
                                    >
                                        <Edit2 className="h-3 w-3" />
                                    </button>
                                    <button
                                        onClick={() => setDeleteConfirmId(held.id)}
                                        className={`w-11 h-11 rounded-xl flex items-center justify-center ${isDark ? 'bg-red-500/10 hover:bg-red-500/20' : 'bg-red-50 hover:bg-red-100'} text-red-400 transition-colors`}
                                    >
                                        <Trash2 className="h-3 w-3" />
                                    </button>
                                </div>
                            </div>
                        ))
                    )}
                </div>

                {editingHeld && (
                    <HeldOrderEditDialog
                        open={editDialogOpen}
                        onClose={() => setEditDialogOpen(false)}
                        heldOrder={editingHeld}
                        onSave={handleSaveEdit}
                        isDark={isDark}
                    />
                )}

                {/* Delete confirmation */}
                {deleteConfirmId && (
                    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50">
                        <div className={`${isDark ? 'bg-[#1a1d27] border-white/[0.1] text-white' : 'bg-white border-gray-200 text-gray-900'} border rounded-2xl p-5 w-72 shadow-2xl`}>
                            <div className="flex items-center gap-2 mb-3">
                                <Trash2 className="h-5 w-5 text-red-400 flex-shrink-0" />
                                <p className="text-sm font-semibold">Delete held order?</p>
                            </div>
                            <p className={`text-xs mb-4 ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>This cannot be undone. All items in this held order will be lost.</p>
                            <div className="flex gap-2">
                                <button onClick={() => setDeleteConfirmId(null)} className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-colors ${isDark ? 'border-white/[0.1] text-gray-400 hover:bg-white/5' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
                                    Cancel
                                </button>
                                <button onClick={() => { onDelete(deleteConfirmId); setDeleteConfirmId(null); }} className="flex-1 py-2 rounded-xl text-xs font-semibold bg-red-500 hover:bg-red-600 text-white transition-colors">
                                    Delete
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

function formatTime(ts) {
    const date = new Date(ts);
    return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}