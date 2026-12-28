// v3
import React, { useState, useEffect, useLayoutEffect } from 'react';
import { base44 } from '@/api/base44Client';
import { useQuery } from '@tanstack/react-query';
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
    UtensilsCrossed, ShoppingBag, History, Settings,
    MessageSquare, BarChart3, Users, Tag,
    Monitor, TrendingUp, Truck, UserCheck, RotateCcw,
    GitBranch, PenLine, MapPin, Link2, Cpu, Smartphone,
    MessageCircle, UsersRound, Palette, Star, Sparkles,
    ChefHat, Package, PoundSterling, Printer, WifiOff, ShieldOff, FolderOpen
} from 'lucide-react';

import LiveOrders from '@/components/restaurant/LiveOrders';
import MenuManagement from '@/components/restaurant/MenuManagement';
import MealDealsManagement from '@/components/restaurant/MealDealsManagement';
import AIMealDealSuggestions from '@/components/restaurant/AIMealDealSuggestions';
import CouponsManagement from '@/components/restaurant/CouponsManagement';
import PastOrders from '@/components/restaurant/PastOrders';
import RestaurantMessages from '@/components/restaurant/RestaurantMessages';
import ReviewManagement from '@/components/restaurant/ReviewManagement';
import RestaurantOnboarding from '@/components/restaurant/RestaurantOnboarding';
import EnhancedAnalyticsDashboard from '@/components/restaurant/EnhancedAnalyticsDashboard';
import OrderAnalyticsDashboard from '@/components/restaurant/OrderAnalyticsDashboard';
import DriverCalls from '@/components/driver/DriverCalls';
import DriverTracking from '@/components/restaurant/DriverTracking';
import DriverManagement from '@/components/restaurant/DriverManagement';
import DriverPerformance from '@/components/restaurant/DriverPerformance';
import RestaurantCRM from '@/components/crm/RestaurantCRM';
import RefundManagement from '@/components/restaurant/RefundManagement';
import PromotionManagement from '@/components/restaurant/PromotionManagement';
import LoyaltyOffersManagement from '@/components/restaurant/LoyaltyOffersManagement';
import OrderBatching from '@/components/restaurant/OrderBatching';
import OrderModification from '@/components/restaurant/OrderModification';
import OfflineOrdersReview from '@/components/restaurant/OfflineOrdersReview';
import DeliveryZoneManagement from '@/components/restaurant/DeliveryZoneManagement';
import RestaurantSettings from '@/components/restaurant/RestaurantSettings';
import AIMarketingAssistant from '@/components/restaurant/AIMarketingAssistant';
import NotificationSoundManager from '@/components/notifications/NotificationSoundManager';
import BrandingManager from '@/components/restaurant/BrandingManager';
import ThirdPartyIntegrations from '@/components/restaurant/ThirdPartyIntegrations';
import POSConfigurations from '@/components/restaurant/POSConfigurations';
import StaffManagement from '@/components/restaurant/StaffManagement';
import KioskSettings from '@/components/kiosk/KioskSettings';
import CentralizedPrinterSettings from '@/components/restaurant/CentralizedPrinterSettings';
import TemporaryClosureSettings from '@/components/restaurant/TemporaryClosureSettings';
import SharedFilesViewer from '@/components/restaurant/SharedFilesViewer';
import KitchenDisplaySystem from '@/components/kds/KitchenDisplaySystem';
import SmsNotificationSettings from '@/components/restaurant/SmsNotificationSettings';
import RestaurantPayoutHistory from '@/components/restaurant/RestaurantPayoutHistory';
import DashboardSidebar from '@/components/restaurant/DashboardSidebar';
import DashboardTopBar from '@/components/restaurant/DashboardTopBar';
import RequireAuth from '@/components/auth/RequireAuth';
import { captureUberConnectIntent, peekUberConnectIntent } from '@/lib/uberConnectIntent';
import { toast } from 'sonner';
import { createPageUrl } from '@/utils';
import { MoneyProvider } from '@/lib/MoneyContext';
import { syncMyAccessOnce } from '@/lib/staffAccess';

// ── Nav definition ──────────────────────────────────────────────────────────
const buildNavSections = (restaurant, pendingOrders, unreadMessagesCount, refundRequests, unresolvedOfflineReviewCount) => [
    {
        id: 'main', label: 'Orders', icon: ShoppingBag,
        items: [
            { id: 'orders', label: 'Live Orders', icon: ShoppingBag, badge: pendingOrders.length },
            { id: 'messages', label: 'Messages', icon: MessageSquare, badge: unreadMessagesCount },
            { id: 'history', label: 'Order History', icon: History },
            { id: 'whatsapp', label: 'WhatsApp Orders', icon: MessageCircle },
        ]
    },
    {
        id: 'menu', label: 'Menu & Deals', icon: UtensilsCrossed,
        items: [
            { id: 'menu', label: 'Menu Items', icon: UtensilsCrossed },
            { id: 'deals', label: 'Meal Deals', icon: Package },
            { id: 'reviews', label: 'Reviews', icon: Star },
        ]
    },
    {
        id: 'marketing', label: 'Marketing', icon: Tag,
        items: [
            { id: 'coupons', label: 'Coupons', icon: Tag },
            { id: 'promotions', label: 'Promotions', icon: Sparkles },
            { id: 'loyalty', label: 'Loyalty stamps', icon: Star },
            { id: 'ai-marketing', label: 'AI Assistant', icon: Sparkles },
            ...(restaurant?.media_screen_enabled ? [{ id: 'media', label: 'Media Screens', icon: Monitor }] : []),
        ]
    },
    {
        id: 'analytics', label: 'Analytics', icon: BarChart3,
        items: [
            { id: 'analytics', label: 'Overview', icon: BarChart3 },
            { id: 'order-analytics', label: 'Order Insights', icon: TrendingUp },
            { id: 'driver-performance', label: 'Driver Performance', icon: UserCheck },
        ]
    },
    {
        id: 'payouts', label: 'Payouts', icon: PoundSterling,
        items: [
            { id: 'payouts', label: 'Payout History', icon: PoundSterling },
        ]
    },
    {
        id: 'operations', label: 'Operations', icon: ChefHat,
        items: [
            { id: 'kds', label: 'Kitchen Display', icon: ChefHat },
            { id: 'drivers', label: 'Driver Tracking', icon: Truck },
            { id: 'driver-management', label: 'Manage Drivers', icon: Users },
            { id: 'crm', label: 'CRM', icon: UsersRound },
            { id: 'refunds', label: 'Refunds', icon: RotateCcw, badge: refundRequests.length },
            { id: 'offline-orders', label: 'Offline Orders', icon: WifiOff, badge: unresolvedOfflineReviewCount },
            { id: 'batching', label: 'Order Batching', icon: GitBranch },
            { id: 'modifications', label: 'Modifications', icon: PenLine },
        ]
    },
    {
        id: 'resources', label: 'Resources', icon: FolderOpen,
        items: [
            { id: 'shared-files', label: 'Downloads', icon: FolderOpen },
        ]
    },
    {
        id: 'settings', label: 'Settings', icon: Settings,
        items: [
            { id: 'settings', label: 'Restaurant Settings', icon: Settings },
            { id: 'branding', label: 'Branding', icon: Palette },
            { id: 'zones', label: 'Delivery Zones', icon: MapPin },
            { id: 'integrations', label: 'Third-Party Orders', icon: Link2 },
            { id: 'printers', label: 'Printer Config', icon: Printer },
            { id: 'pos', label: 'POS Config', icon: Cpu },
            { id: 'kiosk', label: 'Kiosk', icon: Smartphone },
            { id: 'sms', label: 'SMS Notifications', icon: MessageCircle },
            { id: 'staff', label: 'Staff', icon: UserCheck },
            { id: 'temporary-closure', label: 'Temporary Closure', icon: ShieldOff },
        ]
    },
];

/**
 * Uber redirects back to this page with ?code=...&state=ue.<payload>.<sig>.
 * The payload (signed server-side by uberEatsConnect, only READ here) names the
 * restaurant the manager started the connection from.
 */
function uberCallbackRestaurantId(state) {
    try {
        if (!state || !state.startsWith('ue.')) return null;
        const payload = state.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        return JSON.parse(atob(payload)).r || null;
    } catch {
        return null;
    }
}

// ── Main component ──────────────────────────────────────────────────────────
function RestaurantDashboardInner() {
    const [user, setUser] = useState(null);
    const [restaurant, setRestaurant] = useState(null);
    const [activeTab, setActiveTab] = useState('orders');
    const [activeSection, setActiveSection] = useState('main');
    const [newOrdersCount, setNewOrdersCount] = useState(0);
    const [showOnboarding, setShowOnboarding] = useState(false);
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
    const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

    const { data: pendingOrders = [] } = useQuery({
        queryKey: ['pending-orders', restaurant?.id],
        queryFn: () => base44.entities.Order.filter({ restaurant_id: restaurant.id, status: 'pending' }),
        enabled: !!restaurant?.id,
        refetchInterval: 30000,
    });

    const { data: refundRequests = [] } = useQuery({
        queryKey: ['refund-requests-count', restaurant?.id],
        queryFn: () => base44.entities.Order.filter({ restaurant_id: restaurant.id, status: 'refund_requested' }),
        enabled: !!restaurant?.id,
        refetchInterval: 60000,
    });

    const { data: unreadOrderMessages = [] } = useQuery({
        queryKey: ['unread-order-messages-count', restaurant?.id],
        queryFn: async () => {
            const msgs = await base44.entities.Message.filter({ restaurant_id: restaurant.id, is_read: false });
            // Only count customer-sent unread messages — restaurant's own sent messages are never "unread" for the restaurant
            return (msgs || []).filter(m => m.sender_type === 'customer');
        },
        enabled: !!restaurant?.id,
        refetchInterval: 20000,
        staleTime: 0,
    });

    const { data: unreadRestaurantMessages = [] } = useQuery({
        queryKey: ['restaurant-unread-messages', restaurant?.id],
        queryFn: () => base44.entities.RestaurantMessage.filter({ restaurant_id: restaurant.id, is_read: false }),
        enabled: !!restaurant?.id,
        refetchInterval: 20000,
        staleTime: 0, // always refetch immediately when invalidated by RestaurantMessages
    });

    const { data: offlineOrdersForBadge = [] } = useQuery({
        queryKey: ['offline-orders-badge', restaurant?.id],
        queryFn: async () => {
            const flagged = await base44.entities.Order.filter({
                restaurant_id: restaurant.id,
                offline_created: true,
                needs_review: true,
            });
            return flagged.filter(o => !o.offline_review_status || o.offline_review_status === 'new');
        },
        enabled: !!restaurant?.id,
        refetchInterval: 30000,
    });

    const unreadMessagesCount = unreadOrderMessages.length + unreadRestaurantMessages.length;
    const unresolvedOfflineReviewCount = offlineOrdersForBadge.length;

    useEffect(() => { 
        const init = async () => {
            // Returning from Uber's sign-in page (?code&state=ue....): open the
            // integrations screen, which finishes the connection.
            // ...or arriving from a restaurant's custom domain to START it here.
            if (uberCallbackRestaurantId(new URLSearchParams(window.location.search).get('state')) || peekUberConnectIntent()) {
                setActiveSection('settings');
                setActiveTab('integrations');
            }
            await loadUserAndRestaurant();
            requestNotificationPermission();
        };
        init();
    }, []);

    useEffect(() => {
        if (!restaurant?.id) return;
        const track = async () => {
            try { await base44.functions.invoke('trackDashboardActivity', { restaurant_id: restaurant.id }); } catch {}
        };
        track();
        const interval = setInterval(track, 5 * 60 * 1000);
        return () => clearInterval(interval);
    }, [restaurant?.id]);

    const loadUserAndRestaurant = async () => {
        try {
            const userData = await base44.auth.me();
            setUser(userData);
            const urlParams = new URLSearchParams(window.location.search);
            // After Uber's sign-in the only thing in the URL is the signed state,
            // which names the restaurant the manager started from.
            const restaurantIdParam = urlParams.get('restaurantId')
                || uberCallbackRestaurantId(urlParams.get('state'))
                || peekUberConnectIntent()?.r;

            if (userData.role === 'admin') {
                const allRestaurants = await base44.entities.Restaurant.list();
                if (restaurantIdParam) {
                    const r = allRestaurants.find(res => res.id === restaurantIdParam);
                    if (r) {
                        try {
                            await base44.functions.invoke('enforceRestaurantPermissions', { restaurantId: restaurantIdParam });
                            setRestaurant(r);
                            return;
                        } catch (e) {
                            toast.error('Access denied to this restaurant');
                            return;
                        }
                    }
                }
                if (allRestaurants.length > 0) {
                    setRestaurant(allRestaurants[0]);
                }
                return;
            }

            const managerRecords = await base44.entities.RestaurantManager.filter({ user_email: userData.email, is_active: true });
            if (managerRecords.length > 0) {
                const manager = managerRecords[0];
                if (manager.restaurant_ids?.length > 0) {
                    const restaurantId = restaurantIdParam || manager.restaurant_ids[0];
                    try {
                        await base44.functions.invoke('enforceRestaurantPermissions', { restaurantId });
                        const allRestaurants = await base44.entities.Restaurant.list();
                        const r = allRestaurants.find(res => res.id === restaurantId);
                        if (r) {
                            setRestaurant(r);
                        } else {
                            toast.error('Restaurant not found');
                        }
                    } catch (e) {
                        toast.error('Access denied to this restaurant');
                    }
                } else {
                    toast.error('No restaurant assigned to your account');
                }
            } else {
                toast.error('No restaurant assigned. Please contact admin.');
            }
        } catch (e) {
            toast.error('Error loading restaurant dashboard');
            base44.auth.redirectToLogin();
        }
    };

    const requestNotificationPermission = async () => {
        if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
    };

    useEffect(() => {
        if (newOrdersCount > 0 && pendingOrders.length > newOrdersCount) {
            const audio = new Audio('/notification.mp3');
            audio.volume = 0.8;
            audio.play().catch(() => {});
            if ('Notification' in window && Notification.permission === 'granted') {
                new Notification('New Order!', { body: `You have ${pendingOrders.length} pending orders`, icon: '/icon.png' });
            }
        }
        setNewOrdersCount(pendingOrders.length);
    }, [pendingOrders.length]);

    const navigate = (section, tab) => {
        setActiveSection(section);
        setActiveTab(tab);
        setMobileMenuOpen(false);
    };

    /** Live Orders, at this order. The list needs a moment to load when another page was open. */
    const showOrder = (orderId, tries = 12) => {
        if (tries === 12) navigate('main', 'orders');
        const card = document.getElementById(`live-order-${orderId}`);
        if (card) card.scrollIntoView({ block: 'center' });
        else if (tries > 0) setTimeout(() => showOrder(orderId, tries - 1), 250);
    };

    const navSections = buildNavSections(restaurant, pendingOrders, unreadMessagesCount, refundRequests, unresolvedOfflineReviewCount);

    if (!user || !restaurant) {
        return (
            <div className="min-h-screen bg-pos-ground flex items-center justify-center">
                <div className="text-center" role="status">
                    <div className="w-10 h-10 border-4 border-orange-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
                    <p className="text-pos-muted text-sm">Loading your dashboard</p>
                </div>
            </div>
        );
    }

    // ── Content renderer ─────────────────────────────────────────────────────
    const renderContent = () => {
        if (activeSection === 'main') {
            return (
                <Tabs value={activeTab} onValueChange={t => setActiveTab(t)}>
                    <TabsContent value="orders"><LiveOrders restaurantId={restaurant.id} onOrderUpdate={() => {}} /></TabsContent>
                    <TabsContent value="messages"><RestaurantMessages restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="history"><PastOrders restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="whatsapp">
                        <Card>
                            <CardHeader><CardTitle className="flex items-center gap-2"><MessageCircle className="h-5 w-5 text-green-600" />WhatsApp Ordering</CardTitle></CardHeader>
                            <CardContent>
                                <p className="text-gray-600 mb-4">Let customers order by messaging your restaurant's own WhatsApp number. Connect your number, and answer chats the AI hands over to staff.</p>
                                <Button className="bg-green-600 hover:bg-green-700" onClick={() => window.location.href = createPageUrl('WhatsAppOrdering') + `?restaurantId=${restaurant.id}`}>
                                    <MessageCircle className="h-4 w-4 mr-2" />Open WhatsApp Ordering
                                </Button>
                            </CardContent>
                        </Card>
                    </TabsContent>
                </Tabs>
            );
        }
        if (activeSection === 'menu') {
            return (
                <Tabs value={activeTab} onValueChange={setActiveTab}>
                    <TabsContent value="menu"><MenuManagement restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="deals">
                        <AIMealDealSuggestions restaurantId={restaurant.id} />
                        <MealDealsManagement restaurantId={restaurant.id} />
                    </TabsContent>
                    <TabsContent value="reviews"><ReviewManagement restaurantId={restaurant.id} /></TabsContent>
                </Tabs>
            );
        }
        if (activeSection === 'marketing') {
            return (
                <Tabs value={activeTab} onValueChange={setActiveTab}>
                    <TabsContent value="coupons"><CouponsManagement restaurantId={restaurant.id} restaurantName={restaurant.name} /></TabsContent>
                    <TabsContent value="promotions"><PromotionManagement restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="loyalty"><LoyaltyOffersManagement restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="ai-marketing"><AIMarketingAssistant restaurantId={restaurant.id} /></TabsContent>
                    {restaurant?.media_screen_enabled && (
                        <TabsContent value="media">
                            <Card>
                                <CardHeader><CardTitle className="flex items-center gap-2"><Monitor className="h-5 w-5" />Media Screen Management</CardTitle></CardHeader>
                                <CardContent>
                                    <p className="text-gray-600 mb-4">Manage promotional content, screens, and layouts for in-store displays.</p>
                                    <Button onClick={() => window.location.href = createPageUrl('MediaScreenManagement') + `?restaurantId=${restaurant.id}`}>
                                        <Monitor className="h-4 w-4 mr-2" />Open Media Screen Manager
                                    </Button>
                                </CardContent>
                            </Card>
                        </TabsContent>
                    )}
                </Tabs>
            );
        }
        if (activeSection === 'analytics') {
            return (
                <Tabs value={activeTab} onValueChange={setActiveTab}>
                    <TabsContent value="analytics"><EnhancedAnalyticsDashboard restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="order-analytics"><OrderAnalyticsDashboard restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="driver-performance"><DriverPerformance restaurantId={restaurant.id} /></TabsContent>
                </Tabs>
            );
        }
        if (activeSection === 'payouts') {
            return <RestaurantPayoutHistory restaurantId={restaurant.id} />;
        }
        if (activeSection === 'operations') {
            return (
                <Tabs value={activeTab} onValueChange={setActiveTab}>
                    <TabsContent value="kds"><KitchenDisplaySystem restaurant={restaurant} /></TabsContent>
                    <TabsContent value="drivers"><DriverTracking restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="driver-management"><DriverManagement restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="crm"><RestaurantCRM restaurantId={restaurant.id} restaurantName={restaurant.name} /></TabsContent>
                    <TabsContent value="refunds"><RefundManagement restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="offline-orders"><OfflineOrdersReview restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="batching"><OrderBatching restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="modifications"><OrderModification restaurantId={restaurant.id} /></TabsContent>
                </Tabs>
            );
        }
        if (activeSection === 'resources') {
            return <SharedFilesViewer />;
        }
        if (activeSection === 'settings') {
            return (
                <Tabs value={activeTab} onValueChange={setActiveTab}>
                    <TabsContent value="settings"><RestaurantSettings restaurantId={restaurant.id} onOpenBranding={() => navigate('settings', 'branding')} /></TabsContent>
                    <TabsContent value="branding"><BrandingManager restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="zones">
                        <DeliveryZoneManagement
                            restaurantId={restaurant.id}
                            restaurantLocation={restaurant.latitude && restaurant.longitude ? { lat: restaurant.latitude, lng: restaurant.longitude } : null}
                            restaurantAddress={restaurant.address || ''}
                        />
                    </TabsContent>
                    <TabsContent value="integrations"><ThirdPartyIntegrations restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="printers"><CentralizedPrinterSettings restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="pos"><POSConfigurations restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="kiosk"><KioskSettings restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="sms"><SmsNotificationSettings restaurantId={restaurant.id} currentSettings={restaurant.sms_notification_settings} /></TabsContent>
                    <TabsContent value="staff"><StaffManagement restaurantId={restaurant.id} /></TabsContent>
                    <TabsContent value="temporary-closure"><TemporaryClosureSettings restaurantId={restaurant.id} /></TabsContent>
                </Tabs>
            );
        }
    };

    // ── Page title for breadcrumb ─────────────────────────────────────────────
    const currentSection = navSections.find(s => s.id === activeSection);
    const currentItem = currentSection?.items.find(i => i.id === activeTab);
    const pageTitle = currentItem?.label || currentSection?.label || 'Dashboard';

    return (
        <MoneyProvider restaurant={restaurant}>
<div className="flex h-screen overflow-hidden bg-pos-ground">
            <NotificationSoundManager restaurantId={restaurant?.id} />

            {showOnboarding && (
                <RestaurantOnboarding restaurant={restaurant} onComplete={() => setShowOnboarding(false)} />
            )}

            {/* ── Menu: beside the page on a tablet or PC, a drawer on a phone ── */}
            <aside className="hidden md:block flex-shrink-0 h-screen">
                <DashboardSidebar
                    restaurant={restaurant} sections={navSections} activeSection={activeSection} activeTab={activeTab}
                    onNavigate={navigate} collapsed={sidebarCollapsed} onToggleCollapsed={() => setSidebarCollapsed(c => !c)}
                />
            </aside>
            <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
                <SheetContent side="left" aria-describedby={undefined} className="p-0 w-[300px] max-w-[85vw] border-0 [&>button]:hidden">
                    <SheetTitle className="sr-only">Menu</SheetTitle>
                    <DashboardSidebar
                        restaurant={restaurant} sections={navSections} activeSection={activeSection} activeTab={activeTab}
                        onNavigate={navigate} onClose={() => setMobileMenuOpen(false)}
                    />
                </SheetContent>
            </Sheet>

            {/* ── Main area ── */}
            <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
                <DashboardTopBar
                    section={currentSection?.label}
                    title={pageTitle}
                    alerts={{ orders: pendingOrders.length, messages: unreadMessagesCount, refunds: refundRequests.length, offline: unresolvedOfflineReviewCount }}
                    onNavigate={navigate}
                    onOpenMenu={() => setMobileMenuOpen(true)}
                />

                <DriverCalls restaurantId={restaurant.id} onOpenOrder={showOrder} />
                {/* Content */}
                <main className="flex-1 overflow-y-auto p-4 sm:p-6">
                    {renderContent()}
                </main>
            </div>
        </div>
        </MoneyProvider>
    );
}

export default function RestaurantDashboard() {
    // Keep this account's restaurant access list (used by the order access rule) up to date.
    useEffect(() => { syncMyAccessOnce(); }, []);
    // Switches on the dashboard's styles (src/index.css, "Restaurant dashboard").
    useLayoutEffect(() => {
        document.documentElement.setAttribute('data-dash', '');
        return () => document.documentElement.removeAttribute('data-dash');
    }, []);
    // Runs on the first render, before RequireAuth can redirect to the login
    // page - which keeps the path but drops the query string.
    useState(() => { captureUberConnectIntent(); return null; });
    return (
        <RequireAuth>
            <RestaurantDashboardInner />
        </RequireAuth>
    );
}