import React, { useState } from 'react';
import { DoorOpen, Loader2, AlertTriangle } from 'lucide-react';
import { usePosV2 } from '@/lib/PosDesignContext';
import useNoSale from '@/lib/useNoSale';

/**
 * No Sale Button — opens the cash drawer without a sale. Asks to confirm, then
 * checks the permission (manager override when the role lacks it) and records
 * it in the POS audit log - see useNoSale.
 *
 * variant="icon": the small drawer button in the top bar (POSPrinterStatus).
 * It used to open the drawer straight away with no confirmation and no record;
 * it now goes through exactly the same steps as this button.
 */
export default function POSNoSaleButton({ restaurant, isDark, t, variant = 'block', iconClassName = '' }) {
    const [showConfirm, setShowConfirm] = useState(false);
    const v2 = usePosV2();
    const { requestNoSale, overrideDialog, loading } = useNoSale(restaurant);

    const handleConfirm = () => {
        // Close the confirmation first: the manager override (when needed)
        // opens its own dialog.
        setShowConfirm(false);
        requestNoSale();
    };

    return (
        <>
            {variant === 'icon' ? (
                <button
                    onClick={() => setShowConfirm(true)}
                    disabled={loading}
                    aria-label="Open cash drawer (No Sale)"
                    title="No Sale — open cash drawer"
                    className={`flex items-center justify-center w-11 h-11 rounded-xl border transition-all ${iconClassName}`}
                >
                    <DoorOpen className={`h-4 w-4 ${loading ? 'animate-pulse text-amber-400' : isDark ? 'text-gray-400' : 'text-gray-600'}`} />
                </button>
            ) : (
            <button
                onClick={() => setShowConfirm(true)}
                className={`w-full flex items-center justify-center gap-1.5 h-11 rounded-xl border transition-colors ${v2 ? 'text-sm font-bold' : 'text-xs font-semibold'} ${
                    v2 ? 'bg-pos-surface hover:bg-pos-ground border-pos-line text-pos-text'
                        : isDark
                        ? 'bg-yellow-500/10 hover:bg-yellow-500/20 border-yellow-500/30 text-yellow-400'
                        : 'bg-yellow-50 hover:bg-yellow-100 border-yellow-200 text-yellow-700'
                }`}
            >
                <DoorOpen className="h-3.5 w-3.5" />
                No Sale
            </button>
            )}
            {overrideDialog}

            {/* Confirmation (new design): the sheet layout used by every POS
                confirmation - large title and message, 56px actions, amber
                darkened so its white label is readable. */}
            {showConfirm && v2 && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="pos-nosale-title">
                    <div className="pos-sheet bg-pos-surface border border-pos-line w-full max-w-md p-6 shadow-2xl">
                        <div className="flex items-center gap-3 mb-2">
                            <div className="w-12 h-12 rounded-2xl pos-tone-warning flex items-center justify-center flex-shrink-0"><DoorOpen className="h-6 w-6" /></div>
                            <p id="pos-nosale-title" className="text-xl font-extrabold text-pos-text">Open the cash drawer?</p>
                        </div>
                        <p className="text-base font-medium text-pos-muted mb-6">
                            The drawer opens without a sale. This is recorded against your name in the POS audit log.
                        </p>
                        <div className="flex gap-3">
                            <button onClick={() => setShowConfirm(false)} disabled={loading}
                                className="flex-1 h-14 rounded-xl border border-pos-line bg-pos-ground hover:bg-pos-line text-pos-text text-base font-bold">
                                Cancel
                            </button>
                            <button onClick={handleConfirm} disabled={loading}
                                className="flex-1 h-14 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-base font-extrabold flex items-center justify-center gap-2">
                                {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <DoorOpen className="h-5 w-5" />}
                                {loading ? 'Opening…' : 'Open drawer'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Confirmation overlay */}
            {showConfirm && !v2 && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50">
                    <div className={`${isDark ? 'bg-[#1a1d27] border-white/[0.1] text-white' : 'bg-white border-gray-200 text-gray-900'} border rounded-2xl p-5 w-80 shadow-2xl`}>
                        <div className="flex items-center gap-2 mb-2">
                            <AlertTriangle className="h-5 w-5 text-yellow-400 flex-shrink-0" />
                            <p className="font-bold text-sm">Open Cash Drawer?</p>
                        </div>
                        <p className={`text-xs mb-4 ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                            This will open the cash drawer without a sale. It is recorded against your name in the POS audit log.
                        </p>
                        <div className="flex gap-2">
                            <button
                                onClick={() => setShowConfirm(false)}
                                disabled={loading}
                                className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-colors ${isDark ? 'border-white/[0.1] text-gray-400 hover:bg-white/5' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleConfirm}
                                disabled={loading}
                                className="flex-1 py-2 rounded-xl text-xs font-semibold bg-yellow-500 hover:bg-yellow-600 text-white transition-colors flex items-center justify-center gap-1.5"
                            >
                                {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <DoorOpen className="h-3.5 w-3.5" />}
                                {loading ? 'Opening...' : 'Open Drawer'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}