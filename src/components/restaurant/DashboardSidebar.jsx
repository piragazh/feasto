import React from 'react';
import { Cpu, LogOut, PanelLeft, PanelLeftClose, TabletSmartphone, UtensilsCrossed, X } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { createPageUrl } from '@/utils';
import { sizedImage } from '@/lib/image-size';
import SidebarNav from './RestaurantDashboardSidebar';

function FooterButton({ icon: Icon, label, onClick, collapsed }) {
    return (
        <button
            type="button"
            onClick={onClick}
            title={collapsed ? label : undefined}
            aria-label={label}
            className={`w-full flex items-center gap-3 rounded-lg text-[13px] text-slate-400 hover:bg-white/5 hover:text-white transition-colors min-h-[36px] [@media(pointer:coarse)]:min-h-[44px] ${collapsed ? 'justify-center' : 'px-3'}`}
        >
            <Icon className="h-[18px] w-[18px] flex-shrink-0" />
            {!collapsed && <span>{label}</span>}
        </button>
    );
}

/** The dashboard's left menu. `onClose` is given when it is shown as a phone drawer. */
export default function DashboardSidebar({ restaurant, sections, activeSection, activeTab, onNavigate, collapsed = false, onToggleCollapsed, onClose }) {
    const openPage = (page) => window.open(createPageUrl(page) + `?restaurant_id=${restaurant.id}`, '_blank');
    return (
        <div className={`flex flex-col h-full bg-slate-900 ${onClose ? 'w-full' : collapsed ? 'w-[68px]' : 'w-60'} transition-[width] duration-200`}>
            <div className={`flex items-center gap-3 h-16 flex-shrink-0 border-b border-white/10 ${collapsed ? 'justify-center' : 'px-4'}`}>
                <div className="h-9 w-9 rounded-lg bg-orange-500 flex items-center justify-center flex-shrink-0 overflow-hidden">
                    {restaurant.logo_url
                        ? <img src={sizedImage(restaurant.logo_url, 96)} alt="" className="h-full w-full object-cover" />
                        : <UtensilsCrossed className="h-5 w-5 text-white" />}
                </div>
                {!collapsed && (
                    <div className="min-w-0 flex-1">
                        <p className="text-white font-semibold text-sm truncate" title={restaurant.name}>{restaurant.name}</p>
                        <p className="flex items-center gap-1.5 mt-0.5 text-xs text-slate-400">
                            <span className={`h-2 w-2 rounded-full ${restaurant.is_open ? 'bg-green-400' : 'bg-slate-500'}`} />
                            {restaurant.is_open ? 'Open' : 'Closed'}
                        </p>
                    </div>
                )}
                {onClose && (
                    <button type="button" onClick={onClose} aria-label="Close menu" className="h-11 w-11 -mr-2 flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/5">
                        <X className="h-5 w-5" />
                    </button>
                )}
            </div>

            <SidebarNav sections={sections} activeSection={activeSection} activeTab={activeTab} onNavigate={onNavigate} collapsed={collapsed} />

            <div className={`border-t border-white/10 py-2 space-y-0.5 ${collapsed ? 'px-2' : 'px-3'}`}>
                {restaurant.pos_enabled && <FooterButton icon={Cpu} label="Open POS" collapsed={collapsed} onClick={() => openPage('POSDashboard')} />}
                {restaurant.pos_enabled && <FooterButton icon={TabletSmartphone} label="Open kiosk" collapsed={collapsed} onClick={() => openPage('KioskDashboard')} />}
                {onToggleCollapsed && (
                    <FooterButton icon={collapsed ? PanelLeft : PanelLeftClose} label={collapsed ? 'Expand menu' : 'Collapse menu'} collapsed={collapsed} onClick={onToggleCollapsed} />
                )}
                <FooterButton icon={LogOut} label="Sign out" collapsed={collapsed} onClick={() => base44.auth.logout()} />
            </div>
        </div>
    );
}
