import React from 'react';
import { Bell, Menu, MessageSquare, RotateCcw, WifiOff } from 'lucide-react';

function Alert({ icon: Icon, count, label, onClick, urgent }) {
    if (!count) return null;
    return (
        <button
            type="button"
            onClick={onClick}
            title={`${count} ${label}`}
            aria-label={`${count} ${label}`}
            className={`h-10 min-w-0 min-h-[40px] [@media(pointer:coarse)]:min-h-[44px] px-3 rounded-lg inline-flex items-center gap-2 text-sm font-semibold transition-colors ${
                urgent ? 'bg-red-600 text-white hover:bg-red-700' : 'border border-pos-line bg-white text-pos-text hover:bg-pos-raised'
            }`}
        >
            <Icon className={`h-4 w-4 ${urgent ? '' : 'text-pos-muted'}`} />
            <span className="tabular-nums">{count}</span>
            <span className={urgent ? 'hidden sm:inline' : 'hidden lg:inline font-medium text-pos-muted'}>{label}</span>
        </button>
    );
}

const plural = (n, one, many) => (n === 1 ? one : many);

/** Page title on the left; what needs attention, one tap away, on the right. */
export default function DashboardTopBar({ section, title, alerts, onNavigate, onOpenMenu }) {
    const { orders, messages, refunds, offline } = alerts;
    return (
        <header className="bg-white border-b border-pos-line flex-shrink-0 z-10 pt-[env(safe-area-inset-top)]">
            <div className="flex items-center gap-3 h-16 px-4 sm:px-6">
                <button type="button" onClick={onOpenMenu} aria-label="Open menu"
                    className="md:hidden -ml-2 h-11 w-11 flex items-center justify-center rounded-lg text-pos-text hover:bg-pos-ground flex-shrink-0">
                    <Menu className="h-5 w-5" />
                </button>
                <div className="min-w-0 flex-1">
                    {section && section !== title && <p className="hidden sm:block text-xs text-pos-muted leading-4">{section}</p>}
                    <h1 className="text-base sm:text-lg font-bold text-pos-text leading-6 truncate">{title}</h1>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                    <Alert icon={WifiOff} count={offline} label={plural(offline, 'offline order to check', 'offline orders to check')} onClick={() => onNavigate('operations', 'offline-orders')} />
                    <Alert icon={RotateCcw} count={refunds} label={plural(refunds, 'refund', 'refunds')} onClick={() => onNavigate('operations', 'refunds')} />
                    <Alert icon={MessageSquare} count={messages} label={plural(messages, 'message', 'messages')} onClick={() => onNavigate('main', 'messages')} />
                    <Alert icon={Bell} count={orders} label={plural(orders, 'new order', 'new orders')} onClick={() => onNavigate('main', 'orders')} urgent />
                </div>
            </div>
        </header>
    );
}
