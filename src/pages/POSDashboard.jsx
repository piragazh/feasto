import React, { useState, useEffect } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from "@/components/ui/button";
import { LogOut, ShoppingCart, UtensilsCrossed, DollarSign, Monitor, Users, BarChart3, ChevronDown, WifiOff, RefreshCw, Clock, Sun, Moon, ClipboardList, ExternalLink, UserCog, TabletSmartphone, Sunset, Settings, MessageSquare } from 'lucide-react';
import { publishCustomerDisplay } from '@/components/pos/CustomerDisplay';
import { createPageUrl } from '@/utils';
import POSOrderEntry from '@/components/pos/POSOrderEntry.jsx';
import { useOfflineSyncState, useTillSync, formatCachedAt } from '@/components/pos/POSOfflineSyncBanner';
import { getLastCachedAt } from '@/components/pos/POSOfflineDB';
import { paletteStyle, DEFAULT_PALETTE, readCachedPalette, writeCachedPalette, applyPaletteToDocument } from '@/lib/posThemes';
import { POS_RADIUS, POS_TEXT, POS_FOCUS, POS_TRANSITION } from '@/lib/posDesign';
import POSOrderQueue from '@/components/pos/POSOrderQueue.jsx';
import POSPayment from '@/components/pos/POSPayment.jsx';
import KitchenDisplaySystem from '@/components/kds/KitchenDisplaySystem';
import POSWaitlist from '@/components/pos/POSWaitlist.jsx';
import POSReports from '@/components/pos/POSReports.jsx';
import POSOrderHistory from '@/components/pos/POSOrderHistory.jsx';
import POSTablesView from '@/components/pos/POSTablesView.jsx';
import POSStaffManager from '@/components/pos/POSStaffManager.jsx';
import POSStaffLogin from '@/components/pos/POSStaffLogin.jsx';
import POSEndOfDay from '@/components/pos/POSEndOfDay.jsx';
import POSPrinterStatus from '@/components/pos/POSPrinterStatus.jsx';
import POSHeaderV2 from '@/components/pos/POSHeaderV2';
import POSNewDesignSetting from '@/components/pos/POSNewDesignSetting';
import { readNewDesign, writeNewDesign, NEW_DESIGN_EVENT } from '@/lib/posDesignV2';
import POSPrinterSettings from '@/components/pos/POSPrinterSettings.jsx';
import POSKitchenStationSettings from '@/components/pos/POSKitchenStationSettings.jsx';
import POSAutoKitchenSettings from '@/components/pos/POSAutoKitchenSettings.jsx';
import useAutoKitchen from '@/lib/useAutoKitchen';
import POSSetupNotices from '@/components/pos/POSSetupNotices.jsx';
import POSReceiptDetailsSettings from '@/components/pos/POSReceiptDetailsSettings.jsx';
import POSTipSettings from '@/components/pos/POSTipSettings.jsx';
import ServiceChargeSettings from '@/components/pos/ServiceChargeSettings';
import useFreshServiceRate from '@/lib/useFreshServiceRate';
import POSSoundSettings from '@/components/pos/POSSoundSettings.jsx';
import POSQuickSaleSettings from '@/components/pos/POSQuickSaleSettings.jsx';
import DiscountLimitSettings from '@/components/pos/DiscountLimitSettings';
import POSPermissionSettings from '@/components/pos/POSPermissionSettings.jsx';
import POSStaffMaintenance from '@/components/pos/POSStaffMaintenance.jsx';
import POSExceptionsReport from '@/components/pos/POSExceptionsReport.jsx';
import POSTipReport from '@/components/pos/POSTipReport.jsx';
import POSCashDrawer from '@/components/pos/POSCashDrawer.jsx';
import POSTimeClock from '@/components/pos/POSTimeClock.jsx';
import POSLabourReport from '@/components/pos/POSLabourReport.jsx';
import POSThemeSettings from '@/components/pos/POSThemeSettings.jsx';
import POSNewOrderAlert from '@/components/pos/POSNewOrderAlert.jsx';
import BillCalls from '@/components/pos/BillCalls';
import DriverCalls from '@/components/driver/DriverCalls';
import POSWaiterPhonesSettings from '@/components/pos/POSWaiterPhonesSettings';
import POSMessageAlert from '@/components/pos/POSMessageAlert.jsx';
import POSMessages from '@/components/pos/POSMessages.jsx';
import { useUnreadOrderMessages } from '@/hooks/useUnreadOrderMessages';
import { playItemAdded, playItemRemoved } from '@/lib/posSound';
import { warmPosBackend } from '@/lib/posWarmup';
import { PosDesignProvider } from '@/lib/PosDesignContext';
import { PosScreenHeader } from '@/components/pos/POSUIKit';
import { toast } from 'sonner';
import { MoneyProvider } from '@/lib/MoneyContext';
import { PosStaffProvider } from '@/lib/PosStaffContext';
import { allowedTabs, landingTab, canUse } from '@/lib/pos-tab-access';
import { PERMISSIONS } from '@/lib/posPermissions';
import { clearStaffSession } from '@/lib/posStaffSession';
import useRecheckPin from '@/lib/useRecheckPin';
import useStaffClock from '@/lib/useStaffClock';
import { clockLabel } from '@/lib/staffClock';
import POSStaffSheet from '@/components/pos/POSStaffSheet';
import POSConfirmDialog from '@/components/pos/POSConfirmDialog';
import POSSalesScreenSettings from '@/components/pos/POSSalesScreenSettings';
import POSTimeClockSettings from '@/components/pos/POSTimeClockSettings';
import { formatMoney } from '@/lib/money';
import { listStaff } from '@/lib/restaurantData';
import { syncMyAccessOnce } from '@/lib/staffAccess';
import { rememberTill, recallTill, forgetTill, isConnectionProblem, withTimeout, keepTillPageOnDevice, START_TIMEOUT_MS } from '@/lib/tillOffline';

/**
 * Isolated clock.
 *
 * This used to be a useTime() hook called inside POSDashboard, which meant a
 * setState every SECOND re-rendered the entire POS tree - menu grid, cart,
 * whichever tab was open - purely to repaint HH:MM. On a till that runs all day
 * that is 86,400 full-tree renders per shift for a display that changes 1,440
 * times.
 *
 * Now: its own memoised component, so React re-renders only this <span>, and it
 * ticks once a MINUTE aligned to the next minute boundary rather than every
 * second, because the display has no seconds.
 */
const POSClock = React.memo(function POSClock({ className }) {
    const [time, setTime] = useState(new Date());
    useEffect(() => {
        let timeoutId;
        let intervalId;
        // Align the first tick to the next minute so the clock changes exactly
        // when the minute does, instead of drifting by up to 59s.
        const msToNextMinute = 60000 - (Date.now() % 60000);
        timeoutId = setTimeout(() => {
            setTime(new Date());
            intervalId = setInterval(() => setTime(new Date()), 60000);
        }, msToNextMinute);
        return () => { clearTimeout(timeoutId); clearInterval(intervalId); };
    }, []);
    return (
        <span className={className}>
            {time.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
        </span>
    );
});

export default function POSDashboard() {
    // Keep this account's restaurant access list (used by the order access rule) up to date.
    useEffect(() => { syncMyAccessOnce(); }, []);
    const [user, setUser] = useState(null);
    const [restaurant, setRestaurant] = useState(null);
    const [posNumber, setPosNumber] = useState(null);
    const [activeTab, setActiveTab] = useState('order-entry');
    const [cart, setCart] = useState([]);
    const [orderType, setOrderType] = useState('takeaway');
    // A table seated from the Tables or Waitlist screen, handed to order entry
    // so the server rings straight onto it.
    const [pendingTable, setPendingTable] = useState(null);
    const startTableOrder = (table) => {
        setPendingTable(table);
        setOrderType('dine_in');
        setActiveTab('order-entry');
    };
    const [accessDenied, setAccessDenied] = useState(false);
    // Opened from the copy on this device, because the server could not be reached.
    const [openedOffline, setOpenedOffline] = useState(false);
    const [cannotStart, setCannotStart] = useState(false);
    const { isOnline, pendingCount, sendingCount: slowCount, stuckCount, unsentCount, isSyncing } = useOfflineSyncState();
    // On its way, or to be tried again in a moment: both only take a little longer. Stuck ones have their own strip.
    const sendingCount = slowCount + Math.max(0, pendingCount - stuckCount);
    useTillSync(restaurant?.id);
    const [posTheme, setPosTheme] = useState(() => localStorage.getItem('pos_theme') || 'dark');
    // New POS design, per till (src/lib/posDesignV2.js). Off = the classic POS, untouched.
    const [newDesign, setNewDesign] = useState(() => readNewDesign());
    useEffect(() => {
        const sync = () => setNewDesign(readNewDesign());
        window.addEventListener(NEW_DESIGN_EVENT, sync);
        window.addEventListener('storage', sync);
        return () => { window.removeEventListener(NEW_DESIGN_EVENT, sync); window.removeEventListener('storage', sync); };
    }, []);
    // Accent palette. Stored on the restaurant record so every till at that site
    // matches. The localStorage mirror is keyed BY RESTAURANT - an operator can
    // run several restaurants from one device, and a shared key would paint one
    // restaurant's brand colour onto another's till. Starts at the default and
    // resolves once the restaurant id is known.
    const [posPalette, setPosPalette] = useState(DEFAULT_PALETTE);
    const [activeStaffMember, setActiveStaffMember] = useState(null);
    const [staffList, setStaffList] = useState([]);
    const [showStaffLogin, setShowStaffLogin] = useState(false);

    const toggleTheme = () => {
        const next = posTheme === 'dark' ? 'light' : 'dark';
        setPosTheme(next);
        localStorage.setItem('pos_theme', next);
    };

    const isDark = posTheme === 'dark';
    const t = {
        bg:         isDark ? 'bg-[#0f1117]'   : 'bg-gray-100',
        header:     isDark ? 'bg-[#151720]'   : 'bg-white',
        border:     isDark ? 'border-white/[0.06]' : 'border-gray-200',
        text:       isDark ? 'text-white'      : 'text-gray-900',
        textMuted:  isDark ? 'text-gray-400'  : 'text-gray-600',
        textSub:    isDark ? 'text-gray-400'  : 'text-gray-600',
        pill:       isDark ? 'bg-[#0f1117]'   : 'bg-gray-100',
        iconBtn:    isDark ? 'bg-white/5 hover:bg-white/10 border border-white/[0.06] text-gray-400 hover:text-white' : 'bg-gray-100 hover:bg-gray-200 border border-gray-200 text-gray-500 hover:text-gray-900',
        tabActive:  isDark ? 'text-accent-400 border-accent-500' : 'text-accent-500 border-accent-500',
        tabInactive:isDark ? 'text-gray-400 border-transparent hover:text-gray-200 hover:border-gray-600' : 'text-gray-600 border-transparent hover:text-gray-900 hover:border-gray-300',
    };

    useEffect(() => {
        loadUserAndRestaurant();
    }, []);

    const chooseTill = (r) => {
        const urlPosNum = parseInt(new URLSearchParams(window.location.search).get('posNum')) || null;
        const maxPos = r.max_pos_count || 1;
        if (urlPosNum && urlPosNum >= 1 && urlPosNum <= maxPos) setPosNumber(urlPosNum);
        else if (maxPos === 1) setPosNumber(1);
    };

    /** Open from the copy the last good start left on this device. */
    const openFromDevice = (saved) => {
        setUser(saved.user);
        setStaffList(saved.staff || []);
        if (saved.staff?.length > 0) setShowStaffLogin(true);
        setRestaurant(saved.restaurant);
        const palette = readCachedPalette(saved.restaurant.id) || saved.restaurant.pos_palette;
        if (palette) setPosPalette(palette);
        chooseTill(saved.restaurant);
        setOpenedOffline(true);
        toast.warning('No connection: the till opened from this device. Sales are kept here and sync when the connection returns.', { duration: 8000 });
    };

    // Opened offline: get the real thing as soon as the server answers. The person
    // on the till and their sale are left alone.
    useEffect(() => {
        if (!openedOffline || !restaurant?.id) return undefined;
        let stopped = false;
        const refresh = async () => {
            try {
                const userData = await withTimeout(base44.auth.me(), START_TIMEOUT_MS);
                const [r] = await base44.entities.Restaurant.filter({ id: restaurant.id });
                const staff = await listStaff(restaurant.id, { activeOnly: true });
                if (stopped || !r) return;
                setUser(userData);
                setStaffList(staff || []);
                setRestaurant(r);
                setOpenedOffline(false);
                rememberTill({ user: userData, restaurant: r, staff });
            } catch (e) {
                if (stopped || isConnectionProblem(e)) return;   // still down: try again
                stopped = true;
                clearInterval(timer);
                await forgetTill();
                toast.error('The connection is back, but this till has been signed out. Sign in again to sync its sales - they are safe on this device.', {
                    duration: Infinity, action: { label: 'Sign in', onClick: () => base44.auth.redirectToLogin() },
                });
            }
        };
        const timer = setInterval(refresh, 20000);
        window.addEventListener('online', refresh);
        return () => { stopped = true; clearInterval(timer); window.removeEventListener('online', refresh); };
    }, [openedOffline, restaurant?.id]);

    // Leaving the till is always asked first: the name and Sign out sit in the top
    // bar, one stray tap from the order being rung up.
    const [asking, setAsking] = useState(null); // 'staff' | 'sign-out' | null
    const signOut = () => setAsking('sign-out');
    const signOutNow = async () => { await forgetTill(); base44.auth.logout(); };

    const loadUserAndRestaurant = async () => {
        const urlParams = new URLSearchParams(window.location.search);
        const urlRestaurantId = urlParams.get('restaurant_id') || urlParams.get('restaurantId');
        const saved = await recallTill(urlRestaurantId);
        // With a copy to open from, don't wait on a dead connection for minutes.
        const ask = (promise) => (saved ? withTimeout(promise, START_TIMEOUT_MS) : promise);
        try {
            const userData = await ask(base44.auth.me());
            if (!userData) { await forgetTill(); base44.auth.redirectToLogin(); return; }
            setUser(userData);

            let restaurantId = null;

            if (userData.role === 'admin') {
                restaurantId = urlRestaurantId || (await ask(base44.entities.Restaurant.list()))?.[0]?.id;
            } else {
                const managers = await ask(base44.entities.RestaurantManager.filter({ user_email: userData.email, is_active: true }));
                if (!managers.length) { await forgetTill(); toast.error('No POS access'); base44.auth.redirectToLogin(); return; }
                const manager = managers[0];
                if (!manager.restaurant_ids?.length) { toast.error('No restaurants assigned'); return; }
                if (urlRestaurantId && !manager.restaurant_ids.includes(urlRestaurantId)) {
                    toast.error('Access denied to this restaurant');
                    base44.auth.redirectToLogin();
                    return;
                }
                restaurantId = urlRestaurantId || manager.restaurant_ids[0];
            }

            if (restaurantId) {
                const [r] = await ask(base44.entities.Restaurant.filter({ id: restaurantId }));
                if (!r) { toast.error('Restaurant not found'); return; }
                if (userData.role !== 'admin' && !r.pos_enabled) { await forgetTill(); setAccessDenied(true); return; }
                // Staff for the sign-in screen, without PIN data (restaurantData).
                // Loaded BEFORE the restaurant is set: if the list can't be loaded
                // the till must stay on the loading screen, not open every screen
                // as if the restaurant had no staff (no sign-in at all).
                const staff = await ask(listStaff(r.id, { activeOnly: true }));
                setStaffList(staff || []);
                if (staff && staff.length > 0) setShowStaffLogin(true);
                setRestaurant(r);
                // Paint the cached value for THIS restaurant first (avoids a flash
                // of the default), then trust whatever the record says.
                const cached = readCachedPalette(r.id);
                if (cached) setPosPalette(cached);
                if (r.pos_palette) {
                    setPosPalette(r.pos_palette);
                    writeCachedPalette(r.id, r.pos_palette);
                }
                chooseTill(r);
                rememberTill({ user: userData, restaurant: r, staff });
                keepTillPageOnDevice();
            } else {
                toast.error('No restaurants available');
            }
        } catch (e) {
            console.error('POS loading error:', e);
            // No connection is not a sign-in problem: open from the device, or say so.
            // Sending the till to the login page only showed a browser error.
            if (isConnectionProblem(e)) {
                if (saved) openFromDevice(saved);
                else setCannotStart(true);
                return;
            }
            if ([401, 403].includes(e?.status || e?.response?.status)) await forgetTill();
            toast.error('Error loading POS system');
            setTimeout(() => base44.auth.redirectToLogin(), 1500);
        }
    };

    const addToCart = (item) => {
        playItemAdded();
        setCart(prev => {
            const hasCustomizations = item.customizations && Object.keys(item.customizations).length > 0;
            const hasSpecialInstructions = !!item.specialInstructions;

            if (!hasCustomizations && !hasSpecialInstructions) {
                // Identify the base menu item id — strip any cart suffix (e.g. "abc123_1234567890")
                const baseId = item.menu_item_id || item.id;
                const existing = prev.find(i => {
                    const iBaseId = i.menu_item_id || i.id;
                    return iBaseId === baseId &&
                        (!i.customizations || Object.keys(i.customizations).length === 0) &&
                        !i.specialInstructions;
                });
                if (existing) {
                    return prev.map(i => i === existing ? { ...i, quantity: i.quantity + (item.quantity || 1) } : i);
                }
            }
            // Unique cart entry id so customised variants can coexist
            const uniqueId = `${item.menu_item_id || item.id}_${Date.now()}`;
            return [...prev, { ...item, id: uniqueId, menu_item_id: item.menu_item_id || item.id, quantity: item.quantity || 1 }];
        });
    };
    // Replace a cart line in place, preserving its position in the list. Used
    // when staff edit an existing item's customizations - removing and re-adding
    // would jump the line to the bottom of the order, which is disorienting
    // mid-service when reading the cart back to a customer.
    const replaceCartItem = (itemId, newItem) => {
        setCart(prev => prev.map(i => i.id === itemId
            ? { ...newItem, id: itemId, menu_item_id: newItem.menu_item_id || newItem.id }
            : i));
    };
    const removeFromCart = (itemId) => {
        playItemRemoved();
        setCart(prev => prev.filter(i => i.id !== itemId));
    };
    const updateQuantity = (itemId, quantity) => {
        if (quantity < 1) { removeFromCart(itemId); return; }
        // Decide the sound from current state before updating — never inside the
        // setState updater, which React may invoke twice (StrictMode) and would
        // double-play the beep.
        const current = cart.find(i => i.id === itemId);
        if (current) {
            if (quantity > current.quantity) playItemAdded();
            else if (quantity < current.quantity) playItemRemoved();
        }
        setCart(prev => prev.map(i => i.id === itemId ? { ...i, quantity } : i));
    };
    const clearCart = () => {
        setCart([]);
        setDiscount(null);
        window.__phoneOrderDetails = null;
        // Switch back to order-entry tab so cashier sees fresh cart immediately
        setActiveTab('order-entry');
    };
    const [discount, setDiscount] = useState(null);

    // Apply the palette at document level as well as on the POS root. Portalled
    // UI (dialogs, popovers, toasts) mounts to document.body and would otherwise
    // miss the accent variables entirely - see applyPaletteToDocument.
    useEffect(() => applyPaletteToDocument(posPalette), [posPalette]);

    // A sale has started: wake the order function now, so it is ready by the
    // time the cashier takes payment (throttled - see posWarmup).
    const saleStarted = cart.length > 0;
    useEffect(() => { if (saleStarted) warmPosBackend(); }, [saleStarted]);
    // New POS design: mark the page itself while the POS is open, so dialogs
    // (item options, payment...) - rendered outside the POS root - get the new
    // font, tokens and contrast too. Removed when the switch goes off or the
    // POS closes, so no other page is affected.
    useEffect(() => {
        const html = document.documentElement;
        if (newDesign) html.setAttribute('data-pos-v2', isDark ? 'dark' : 'light');
        else html.removeAttribute('data-pos-v2');
        return () => html.removeAttribute('data-pos-v2');
    }, [newDesign, isDark]);

    // Flag the document while the POS is mounted, so accessibility styles reach
    // portalled dialogs (see index.css) without affecting the customer site.
    useEffect(() => {
        document.documentElement.classList.add('pos-active');
        return () => document.documentElement.classList.remove('pos-active');
    }, []);

    // Menu-cache timestamp for the top bar readout. Re-read on a timer so the
    // relative label ("12m ago") stays honest without a page refresh.
    const [menuCachedAt, setMenuCachedAt] = useState(null);
    // Waiting online orders - drives the Queue tab badge.
    const [pendingOnlineCount, setPendingOnlineCount] = useState(0);
    useEffect(() => {
        if (!restaurant?.id) return undefined;
        const read = () => setMenuCachedAt(getLastCachedAt(restaurant.id, 'menu_items'));
        read();
        const timer = setInterval(read, 60000);
        return () => clearInterval(timer);
    }, [restaurant?.id]);

    // The restaurant record is loaded once on mount. Printer settings live on
    // that record (printer_config.centralized_printers), and they are edited in
    // the Settings tab of this same page - so without a refetch the payment
    // screen keeps handing a STALE restaurant to printWithCentralizedConfig and
    // receipts silently stop printing until the operator reloads the whole page.
    // Refetch whenever the operator leaves Settings so saved printer changes
    // take effect immediately.
    const prevTabRef = React.useRef(activeTab);
    useEffect(() => {
        const leftSettings = prevTabRef.current === 'settings' && activeTab !== 'settings';
        prevTabRef.current = activeTab;
        if (!leftSettings || !restaurant?.id) return;
        let cancelled = false;
        (async () => {
            try {
                const [fresh] = await base44.entities.Restaurant.filter({ id: restaurant.id });
                if (fresh && !cancelled) {
                    setRestaurant(fresh);
                    rememberTill({ user, restaurant: fresh, staff: staffList });
                }
            } catch (e) {
                console.warn('[POS] Could not refresh restaurant after settings change:', e?.message || e);
            }
        })();
        return () => { cancelled = true; };
    }, [activeTab, restaurant?.id]);
    useFreshServiceRate(restaurant, (patch) => setRestaurant((r) => ({ ...r, ...patch })));
    useAutoKitchen(restaurant, posNumber || 1);
    const cartSubtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const cartTotal = discount ? Math.max(0, cartSubtotal - discount.amount) : cartSubtotal;

    // Screens this staff member may open (src/lib/pos-tab-access.js). With no
    // staff set up there is nobody to restrict, so the owner keeps every tab.
    const rolePermissions = restaurant?.role_permissions;
    const tabAccess = React.useMemo(() => allowedTabs(activeStaffMember, rolePermissions), [activeStaffMember, rolePermissions]);
    // Customer messages, for staff who deal with orders.
    const mayMessage = tabAccess.has('messages');
    const unreadMessages = useUnreadOrderMessages(restaurant?.id, mayMessage && !showStaffLogin);
    const [openMessageOrder, setOpenMessageOrder] = useState(null);
    const can = (permission) => canUse(activeStaffMember, rolePermissions, permission);
    // Signing in as someone else (or starting a table order) can land on a
    // screen this person may not open: move them to their own starting screen.
    useEffect(() => {
        if (!tabAccess.has(activeTab)) setActiveTab(landingTab(tabAccess));
    }, [tabAccess, activeTab]);
    const goToTab = (tab) => { if (tabAccess.has(tab)) setActiveTab(tab); };
    const clock = useStaffClock(restaurant?.id, activeStaffMember);
    const switchStaff = () => setAsking('staff');
    // Someone who signed in with no connection: checked with the server once it is back.
    const recheckPin = useRecheckPin({
        restaurantId: restaurant?.id, staff: activeStaffMember, isOnline,
        onChecked: (member) => { if (restaurant?.pos_auto_clock_in !== false) clock.signIn(member, { hasPin: true }); },
    });
    // Hand the till over: the previous person's signed session goes with them,
    // so nothing the next person does (even signing in offline, which issues
    // no new session) is recorded under their name.
    const handOver = () => {
        setAsking(null);
        recheckPin.forget();
        if (restaurant?.id) clearStaffSession(restaurant.id);
        setActiveStaffMember(null);
        setShowStaffLogin(true);
    };

    const ORDER_TYPES = [
        { id: 'takeaway', label: 'Takeaway' },
        { id: 'phone_collection', label: 'Phone Order' },
        { id: 'dine_in', label: 'Dine In' },
    ];

    const ALL_TABS = [
        { id: 'order-entry', label: 'Orders', icon: ShoppingCart },
        { id: 'queue', label: 'Queue', icon: UtensilsCrossed },
        { id: 'messages', label: 'Messages', icon: MessageSquare },
        { id: 'tables', label: 'Tables', icon: Monitor },
        { id: 'waitlist', label: 'Waitlist', icon: Users },
        { id: 'payment', label: 'Payment', icon: DollarSign },
        { id: 'kitchen', label: 'Kitchen', icon: Monitor },
        { id: 'history', label: 'History', icon: ClipboardList },
        { id: 'reports', label: 'Reports', icon: BarChart3 },
        { id: 'eod', label: 'End of Day', icon: Sunset },
        { id: 'staff', label: 'Staff', icon: UserCog },
        { id: 'settings', label: 'Settings', icon: Settings },
    ];
    const TABS = ALL_TABS.filter(tab => tabAccess.has(tab.id));

    if (accessDenied) return (
        <div className={`min-h-screen ${t.bg} flex items-center justify-center`}>
            <div className="text-center">
                <div className="w-20 h-20 bg-red-500/10 border border-red-500/30 rounded-2xl flex items-center justify-center mx-auto mb-6">
                    <UtensilsCrossed className="h-10 w-10 text-red-400" />
                </div>
                <h2 className={`${t.text} text-2xl font-bold mb-2`}>POS Access Not Enabled</h2>
                <p className={`${t.textMuted} mb-8 max-w-sm`}>The POS module has not been enabled for your restaurant.</p>
                <Button onClick={signOutNow} className={isDark ? 'bg-gray-800 hover:bg-gray-700 text-white border border-gray-700' : 'bg-white hover:bg-gray-50 text-gray-900 border border-gray-200'}>
                    Sign Out
                </Button>
            </div>
        </div>
    );

    if (cannotStart) return (
        <div className={`min-h-screen ${t.bg} flex items-center justify-center p-6`}>
            <div className="text-center max-w-md">
                <WifiOff className={`h-12 w-12 mx-auto mb-4 ${t.textMuted}`} aria-hidden="true" />
                <h2 className={`${t.text} text-2xl font-bold mb-2`}>No connection</h2>
                <p className={`${t.textMuted} mb-6`}>
                    This device has not opened this till before, so it needs the internet once. After that it can open without it.
                </p>
                <Button onClick={() => { setCannotStart(false); loadUserAndRestaurant(); }} className="h-12 px-6 bg-accent-500 hover:bg-accent-600 text-white font-bold">
                    Try again
                </Button>
            </div>
        </div>
    );

    if (!user || !restaurant) return (
        <div className={`min-h-screen ${t.bg} flex items-center justify-center`}>
            <div className="text-center">
                <div className="w-16 h-16 rounded-full border-4 border-accent-500/30 border-t-accent-500 animate-spin mx-auto mb-4" />
                <p className={`${t.textMuted} font-medium`}>Loading POS System...</p>
            </div>
        </div>
    );

    const maxPos = restaurant.max_pos_count || 1;
    if (maxPos > 1 && !posNumber) return (
        <div className={`min-h-screen ${t.bg} flex items-center justify-center`}>
            <div className="text-center max-w-md w-full px-6">
                <div className="w-20 h-20 bg-accent-500 rounded-2xl flex items-center justify-center mx-auto mb-6 shadow-lg shadow-accent-500/30">
                    <UtensilsCrossed className="h-10 w-10 text-white" />
                </div>
                <h2 className={`${t.text} text-2xl font-bold mb-1`}>{restaurant.name}</h2>
                <p className={`${t.textMuted} mb-8`}>Select a terminal to continue</p>
                <div className="grid grid-cols-2 gap-3">
                    {Array.from({ length: maxPos }, (_, i) => i + 1).map(num => (
                        <button key={num} onClick={() => setPosNumber(num)}
                            className={`h-24 ${isDark ? 'bg-[#1a1d27] border-gray-700' : 'bg-white border-gray-200'} hover:bg-accent-500/10 border hover:border-accent-500 rounded-2xl flex flex-col items-center justify-center gap-2 transition-all group`}>
                            <ShoppingCart className={`h-7 w-7 ${t.textMuted} group-hover:text-accent-400 transition-colors`} />
                            <span className={`${t.text} font-semibold text-sm`}>Terminal {num}</span>
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );

    const posName = maxPos > 1 ? `${restaurant.name} · Terminal ${posNumber}` : restaurant.name;

    // Staff login screen
    if (showStaffLogin) {
        return (
            <PosDesignProvider v2={newDesign}>
            <POSStaffLogin
                staffList={staffList}
                restaurant={restaurant}
                isDark={isDark}
                onLogin={(staffMember, { offlinePin } = {}) => {
                    setActiveStaffMember(staffMember);
                    setShowStaffLogin(false);
                    if (offlinePin) {
                        recheckPin.remember(staffMember, offlinePin);
                        if (restaurant.pos_auto_clock_in !== false) toast.info(`${staffMember.full_name.split(' ')[0]} will be clocked in when the internet is back.`, { duration: 6000 });
                    } else if (restaurant.pos_auto_clock_in !== false) {
                        clock.signIn(staffMember, { hasPin: staffList.find(s => s.id === staffMember.id)?.has_pin !== false });
                    }
                }}
            />
            </PosDesignProvider>
        );
    }

    // Prices in this restaurant's currency (src/lib/money.js); UK shops show £ as before.
    const money = (amount) => formatMoney(amount, restaurant);
    return (
        <MoneyProvider restaurant={restaurant}>
        <PosDesignProvider v2={newDesign}>
        <PosStaffProvider activeStaffMember={activeStaffMember} staffList={staffList} restaurant={restaurant} terminal={posNumber || 1}>
<div
            data-pos-root
            data-pos-v2={newDesign ? (isDark ? 'dark' : 'light') : undefined}
            className={`h-full min-h-0 ${newDesign ? 'bg-pos-ground text-pos-text' : t.bg} flex flex-col overflow-hidden`}
            // The new design's font comes from [data-pos-v2] in index.css; an inline
            // fontFamily would override it, so the classic font is set only for classic.
            style={{ ...(newDesign ? {} : { fontFamily: "'Inter', sans-serif" }), ...paletteStyle(posPalette) }}
        >
            {asking === 'staff' && activeStaffMember && (
                <POSStaffSheet staff={activeStaffMember} clock={clock} isDark={isDark} hasOrder={cart.length > 0}
                    onSwitch={handOver} onClose={() => setAsking(null)} />
            )}
            {asking === 'sign-out' && (
                <POSConfirmDialog
                    isDark={isDark}
                    title="Sign the restaurant out of this till?"
                    message={`The till stops until someone signs in with the restaurant account's email and password.${unsentCount > 0 ? ` ${unsentCount} sale${unsentCount === 1 ? ' is' : 's are'} still waiting to sync and will stay on this device.` : ''}${activeStaffMember ? ' To change who is serving, tap the name in the top bar instead.' : ''}`}
                    confirmLabel="Sign out" cancelLabel="Stay signed in"
                    onConfirm={signOutNow} onCancel={() => setAsking(null)}
                />
            )}
            {newDesign ? (
                <POSHeaderV2
                    restaurant={restaurant}
                    posName={posName}
                    activeTab={activeTab}
                    onTab={goToTab}
                    allowedTabs={tabAccess}
                    orderTypes={ORDER_TYPES}
                    orderType={orderType}
                    onOrderType={setOrderType}
                    isOnline={isOnline}
                    isSyncing={isSyncing}
                    pendingCount={pendingCount}
                    sendingCount={sendingCount}
                    menuAge={menuCachedAt ? formatCachedAt(menuCachedAt) : null}
                    pendingOnlineCount={pendingOnlineCount}
                    unreadMessages={mayMessage ? unreadMessages.length : 0}
                    cartCount={cart.reduce((n, i) => n + i.quantity, 0)}
                    cartTotal={cartTotal}
                    isDark={isDark}
                    onToggleTheme={toggleTheme}
                    canSwitchTill={maxPos > 1}
                    onSwitchTill={() => setPosNumber(null)}
                    onCustomerDisplay={() => {
                        publishCustomerDisplay({ status: 'idle', restaurantName: restaurant?.name, logoUrl: restaurant?.logo_url, country: restaurant?.country });
                        window.open(createPageUrl('CustomerDisplay'), '_blank', 'width=1024,height=768,menubar=no,toolbar=no,location=no');
                    }}
                    onKiosk={() => window.open(createPageUrl('KioskDashboard') + `?restaurant_id=${restaurant.id}`, '_blank')}
                    staff={activeStaffMember}
                    staffClock={clockLabel(clock.entry).state}
                    onSwitchStaff={switchStaff}
                    onSignOut={signOut}
                    onClassicDesign={() => writeNewDesign(false)}
                    printerStatus={<POSPrinterStatus restaurant={restaurant} isDark={isDark} />}
                    clock={<POSClock />}
                />
            ) : (<>
            {/* ── Header ── */}
            <header className={`${t.header} border-b ${t.border} sticky top-0 z-20 shadow-sm`}>
                <div className="px-5 py-0 flex items-center justify-between h-16">
                    {/* Left: Brand */}
                    <div className="flex items-center gap-3 min-w-0">
                        {restaurant.logo_url ? (
                            <img src={restaurant.logo_url} alt={restaurant.name} className="w-9 h-9 rounded-xl object-cover flex-shrink-0" />
                        ) : (
                            <div className="w-9 h-9 bg-accent-500 rounded-xl flex items-center justify-center flex-shrink-0 shadow-lg shadow-accent-500/30">
                                <UtensilsCrossed className="h-5 w-5 text-white" />
                            </div>
                        )}
                        <div className="min-w-0">
                            <h1 className={`${t.text} font-bold text-base leading-tight truncate`} title={posName}>{posName}</h1>
                            <div className="flex items-center gap-1.5">
                                {isSyncing ? (
                                    <RefreshCw className="w-3 h-3 text-blue-400 animate-spin" />
                                ) : (
                                    <div className={`w-1.5 h-1.5 rounded-full ${isOnline ? 'bg-green-400' : 'bg-red-400'}`} />
                                )}
                                <span className={`text-xs ${isSyncing ? 'text-blue-400' : isOnline ? t.textSub : 'text-red-400'}`}>
                                    {isSyncing ? 'Syncing...' : !isOnline ? 'Offline' : sendingCount > 0 ? `Online \u00b7 sending ${sendingCount}` : 'Online'}
                                </span>
                                {!isOnline && pendingCount > 0 && (
                                    <span className={`${POS_TEXT.micro} bg-red-500/20 text-red-300 border border-red-500/30 px-1.5 py-1 rounded-full`}>
                                        {pendingCount}
                                    </span>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Center: Order type switcher */}
                    <div className={`flex items-center flex-shrink-0 mx-2 ${t.pill} rounded-xl p-1 border ${t.border}`}>
                        {/* Mode switch - the highest-consequence control in the top
                            bar, since it changes what a sale becomes. Given real
                            segmented-control treatment (44px, pressed state,
                            aria-pressed) rather than three loose text buttons. */}
                        {ORDER_TYPES.map(ot => (
                            <button key={ot.id} onClick={() => setOrderType(ot.id)}
                                aria-pressed={orderType === ot.id}
                                className={`px-3 xl:px-4 h-11 whitespace-nowrap ${POS_RADIUS.control} text-sm font-semibold ${POS_TRANSITION} ${POS_FOCUS} ${
                                    orderType === ot.id
                                        ? 'bg-accent-500 text-white shadow-lg shadow-accent-500/25'
                                        : `${t.textMuted} hover:${isDark ? 'text-white' : 'text-gray-900'} active:scale-[0.98]`
                                }`}>
                                {ot.label}
                            </button>
                        ))}
                    </div>

                    {/* Right: Stats + actions. The clock and the cart total give way first: at
                        1024 wide the staff name and Sign out were off the screen. */}
                    <div className="flex items-center gap-2 flex-shrink-0">
                        {!isOnline && (
                            <div className="flex items-center gap-1.5 bg-red-500/15 border border-red-500/40 rounded-xl px-3 py-2">
                                <WifiOff className="h-3.5 w-3.5 text-red-400" />
                                <span className="text-red-400 font-bold text-xs">OFFLINE</span>
                            </div>
                        )}
                        <div className={`hidden min-[1360px]:flex items-center gap-1.5 whitespace-nowrap ${t.pill} border ${t.border} rounded-xl px-3 py-2`}>
                            <Clock className={`h-3.5 w-3.5 ${t.textSub}`} />
                            <POSClock className={`${t.text} text-sm font-mono font-semibold`} />
                            {/* Menu-cache freshness. Lives here rather than as a banner above
                                the menu grid, where it consumed full-width POS space on every
                                order for what is only a passive status readout. */}
                            {menuCachedAt && (
                                <span
                                    className={`${t.textSub} text-[11px] font-medium border-l ${t.border} pl-1.5 ml-0.5`}
                                    title={`Menu last cached ${new Date(menuCachedAt).toLocaleString()}`}
                                >
                                    menu {formatCachedAt(menuCachedAt)}
                                </span>
                            )}
                        </div>

                        <div className="hidden min-[1360px]:flex items-center gap-2 whitespace-nowrap bg-accent-500/10 border border-accent-500/30 rounded-xl px-3 py-2">
                            <ShoppingCart className="h-4 w-4 text-accent-400" />
                            <span className="text-accent-500 font-bold text-sm">{cart.reduce((s, i) => s + i.quantity, 0)} · {money(cartTotal)}</span>
                        </div>

                        {/* Printer status (Android app / QZ Tray) + Open Cash Drawer button */}
                        <POSPrinterStatus restaurant={restaurant} isDark={isDark} />

                        {/* Theme toggle */}
                        <button 
                            onClick={toggleTheme}
                            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                            className={`w-11 h-11 rounded-xl flex items-center justify-center transition-all ${t.iconBtn}`}>
                            {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
                        </button>

                        {maxPos > 1 && (
                            <button 
                                onClick={() => setPosNumber(null)}
                                aria-label="Switch POS terminal"
                                className={`flex items-center gap-1 ${t.textMuted} text-xs px-3 py-2 rounded-xl hover:${isDark ? 'bg-white/5' : 'bg-gray-100'} transition-colors`}>
                                <ChevronDown className="h-4 w-4" aria-hidden="true" />
                                Switch
                            </button>
                        )}

                        {/* Customer Display button */}
                        <button
                            onClick={() => {
                                publishCustomerDisplay({ status: 'idle', restaurantName: restaurant?.name, logoUrl: restaurant?.logo_url, country: restaurant?.country });
                                window.open(createPageUrl('CustomerDisplay'), '_blank', 'width=1024,height=768,menubar=no,toolbar=no,location=no');
                            }}
                            aria-label="Open customer display in new window"
                            className={`w-11 h-11 rounded-xl flex items-center justify-center transition-all ${t.iconBtn}`}>
                            <ExternalLink className="h-4 w-4" aria-hidden="true" />
                        </button>

                        {/* Kiosk button */}
                        <button
                            onClick={() => window.open(createPageUrl('KioskDashboard') + `?restaurant_id=${restaurant.id}`, '_blank')}
                            aria-label="Open self-order kiosk in new window"
                            className={`w-11 h-11 rounded-xl flex items-center justify-center transition-all ${t.iconBtn}`}>
                            <TabletSmartphone className="h-4 w-4" aria-hidden="true" />
                        </button>

                        {activeStaffMember && (
                            <button 
                                onClick={switchStaff}
                                aria-label={`Switch staff member. Currently: ${activeStaffMember.full_name}`}
                                className={`flex items-center gap-2 px-3 h-11 ${POS_RADIUS.control} border ${POS_TRANSITION} ${POS_FOCUS} ${t.iconBtn}`}>
                                <div className={`w-6 h-6 rounded-full bg-accent-500 flex items-center justify-center text-white ${POS_TEXT.micro} flex-shrink-0`} aria-hidden="true">
                                    {activeStaffMember.full_name.split(' ').map(n => n[0]).join('').slice(0,2).toUpperCase()}
                                </div>
                                <span className={`text-xs font-semibold ${t.textMuted} hidden sm:block`}>
                                    {activeStaffMember.full_name.split(' ')[0]}
                                </span>
                            </button>
                        )}

                        <button 
                            onClick={signOut}
                            aria-label="Sign out"
                            className={`w-11 h-11 rounded-xl flex items-center justify-center transition-all ${t.iconBtn}`}>
                            <LogOut className="h-4 w-4" aria-hidden="true" />
                        </button>
                    </div>
                </div>
            </header>

            {/* ── Tab Bar ── */}
            <div className={`${t.header} border-b ${t.border} px-5`}>
                <div className="flex gap-1 overflow-x-auto">
                    {TABS.map(tab => {
                        const Icon = tab.icon;
                        const active = activeTab === tab.id;
                        return (
                            <button key={tab.id} onClick={() => setActiveTab(tab.id)}
                                className={`flex items-center gap-2 px-3 py-3 text-sm font-semibold whitespace-nowrap border-b-2 transition-all ${
                                    active ? t.tabActive : t.tabInactive
                                }`}>
                                <Icon className="h-4 w-4 shrink-0 hidden min-[1360px]:block" />
                                {tab.label}
                                {/* Persistent count on Queue: the banner can be
                                    dismissed, but waiting orders must stay visible
                                    until someone actually accepts them. */}
                                {tab.id === 'queue' && pendingOnlineCount > 0 && (
                                    <span className="ml-0.5 min-w-[20px] h-5 px-1.5 rounded-full bg-red-500 text-white text-[11px] font-bold flex items-center justify-center animate-pulse">
                                        {pendingOnlineCount}
                                    </span>
                                )}
                                {tab.id === 'messages' && unreadMessages.length > 0 && (
                                    <span className="ml-0.5 min-w-[20px] h-5 px-1.5 rounded-full bg-blue-700 text-white text-[11px] font-bold flex items-center justify-center">
                                        {unreadMessages.length}
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>
            </div>

            </>)}

            {/* Mounted at the POS root so an incoming order is caught whichever
                tab the cashier is on, not only when Queue is already open. Between the
                menu and the screen, so they never cover a button of either. */}
            {tabAccess.has('tables') && <BillCalls restaurantId={restaurant.id} onOpen={() => goToTab('tables')} />}
            <POSNewOrderAlert
                restaurantId={restaurant.id}
                onGoToQueue={() => setActiveTab('queue')}
                onCountChange={setPendingOnlineCount}
            />
            {mayMessage && (
                <POSMessageAlert
                    unread={activeTab === 'messages' ? unreadMessages.filter(m => m.order_id !== openMessageOrder) : unreadMessages}
                    onOpen={(orderId) => { setOpenMessageOrder(orderId); setActiveTab('messages'); }}
                />
            )}
            {tabAccess.has('queue') && <DriverCalls restaurantId={restaurant.id} onOpenOrder={() => goToTab('queue')} />}

            {/* ── Content ── */}
            <main className={`flex-1 min-h-0 p-4 overflow-hidden ${newDesign ? 'bg-pos-ground' : t.bg}`}>
                {activeTab === 'order-entry' && (() => {
                    // Quick Sale keeps the height for the menu: its notices are a small button beside the search.
                    const quickSale = newDesign && restaurant.pos_layout === 'quick_sale';
                    const notices = <POSSetupNotices restaurant={restaurant} terminal={posNumber || 1} staffCount={staffList.length} onGo={goToTab} allowed={tabAccess} isDark={isDark} compact={quickSale} />;
                    return (
                    <div className="h-full min-h-0 flex flex-col">
                    {!quickSale && notices}
                    <div className="flex-1 min-h-0">
                    <POSOrderEntry
                        restaurantId={restaurant.id} cart={cart} terminal={posNumber}
                        onAddItem={addToCart} onRemoveItem={removeFromCart}
                        onUpdateQuantity={updateQuantity} onClearCart={clearCart}
                        onReplaceItem={replaceCartItem}
                        cartTotal={cartTotal} orderType={orderType} setOrderType={setOrderType}
                        posTheme={posTheme}
                        restaurant={restaurant}
                        discount={discount}
                        onApplyDiscount={setDiscount}
                        onRemoveDiscount={() => setDiscount(null)}
                        pendingTable={pendingTable}
                        onPendingTableUsed={() => setPendingTable(null)}
                     newDesign={newDesign}
                        notices={quickSale ? notices : null}
                    />
                    </div>
                    </div>
                    );
                })()}
                {activeTab === 'queue' && <POSOrderQueue restaurantId={restaurant.id} posTheme={posTheme} restaurant={restaurant} activeStaffMember={activeStaffMember} terminal={posNumber || 1} />}
                {activeTab === 'messages' && <POSMessages restaurant={restaurant} isDark={isDark} openOrderId={openMessageOrder} onOpenOrder={setOpenMessageOrder} />}
                {activeTab === 'tables' && <POSTablesView restaurantId={restaurant.id} posTheme={posTheme} restaurant={restaurant} onStartOrder={startTableOrder} />}
                {activeTab === 'waitlist' && <POSWaitlist posTheme={posTheme} restaurantId={restaurant.id} restaurant={restaurant} onStartOrder={startTableOrder} />}
                {activeTab === 'payment' && (
                    <POSPayment cart={cart} cartTotal={cartTotal} onPaymentComplete={clearCart}
                        restaurantId={restaurant.id} restaurantName={restaurant.name} orderType={orderType} posTheme={posTheme}
                        discount={discount} restaurant={restaurant} terminal={posNumber}
                        onOpenTables={orderType === 'dine_in' ? () => setActiveTab('tables') : null} />
                )}
                {activeTab === 'kitchen' && <KitchenDisplaySystem restaurant={restaurant} onSignOut={signOut} />}
                {activeTab === 'history' && <POSOrderHistory restaurantId={restaurant.id} posTheme={posTheme} restaurant={restaurant} />}
                {/* Reports tab: sales figures, then exceptions beneath them.
                    Kept on the same tab rather than a separate one so an owner
                    reviewing the day sees the takings and what was voided or
                    discounted off them together - the two only make sense side
                    by side. Scrolls as one page. */}
                {activeTab === 'reports' && (
                    <div className="h-full min-h-0 overflow-y-auto space-y-6 pb-4">
                        {newDesign && <PosScreenHeader icon={BarChart3} title="Reports" subtitle="Sales, exceptions, tips and labour for this restaurant" />}
                        <POSReports restaurantId={restaurant.id} posTheme={posTheme} />
                        <POSExceptionsReport restaurantId={restaurant.id} posTheme={posTheme} />
                        <POSTipReport restaurantId={restaurant.id} posTheme={posTheme} />
                        <POSLabourReport restaurantId={restaurant.id} restaurant={restaurant} activeStaffMember={activeStaffMember} posTheme={posTheme} />
                    </div>
                )}
                {/* End of Day: close this till's cash drawer first, then the day's
                    sales report beneath it - the drawer count is what the Z-report
                    is reconciled against. */}
                {activeTab === 'eod' && (
                    <div className="h-full min-h-0 overflow-y-auto space-y-6 pb-4">
                        {newDesign && <PosScreenHeader icon={Sunset} title="End of day" subtitle={`Count and close till ${posNumber || 1}, then print the Z-report`} />}
                        {(can(PERMISSIONS.PAYMENT_TAKE) || can(PERMISSIONS.EOD_RUN)) && (
                            <POSCashDrawer restaurantId={restaurant.id} terminal={posNumber || 1} posTheme={posTheme} />
                        )}
                        {can(PERMISSIONS.EOD_RUN) && (
                            <POSEndOfDay restaurantId={restaurant.id} restaurant={restaurant} posTheme={posTheme} />
                        )}
                    </div>
                )}
                {/* Staff tab: the signed-in person's time clock first - clocking in is
                    the thing staff come here for at the start of a shift. */}
                {activeTab === 'staff' && (
                    <div className="h-full min-h-0 overflow-y-auto space-y-4 pb-4">
                        {newDesign && <PosScreenHeader icon={UserCog} title="Staff" subtitle="Clock in and out, manage the team and see who is working" />}
                        <POSTimeClock clock={clock} activeStaffMember={activeStaffMember} posTheme={posTheme} />
                        {can(PERMISSIONS.STAFF_MANAGE) && (
                            <POSStaffManager restaurantId={restaurant.id} posTheme={posTheme} currentUser={user} canManage />
                        )}
                    </div>
                )}
                {/* Settings is built on the shared light UI kit (Card, Label, Switch),
                    not the POS dark tokens. Rather than half-theming it and getting
                    an inconsistent mix, it renders on an explicit light surface so
                    it reads as a deliberate settings sheet rather than a clash.
                    Scrolls independently since it is much taller than a POS tab. */}
                {activeTab === 'settings' && (
                    <div className={`h-full min-h-0 overflow-y-auto rounded-2xl p-4 ${newDesign ? 'bg-pos-ground' : 'bg-gray-50 border border-gray-200'}`}>
                        <div className="space-y-6 max-w-5xl mx-auto">
                            {newDesign && <PosScreenHeader icon={Settings} title="Settings" subtitle="How this till looks, sounds, prints and who can do what" />}
                            <POSThemeSettings
                                restaurantId={restaurant.id}
                                restaurant={restaurant}
                                onPaletteChange={setPosPalette}
                            />
                            <POSNewDesignSetting />
                            <POSSalesScreenSettings restaurantId={restaurant.id} />
                            <POSSoundSettings />
                            <POSQuickSaleSettings restaurantId={restaurant.id} restaurant={restaurant} />
                            <DiscountLimitSettings restaurantId={restaurant.id} restaurant={restaurant} onSaved={(patch) => setRestaurant(r => ({ ...r, ...patch }))} />
                            <POSPermissionSettings restaurantId={restaurant.id} restaurant={restaurant} />
                            <POSTimeClockSettings restaurantId={restaurant.id} restaurant={restaurant} onSaved={(patch) => setRestaurant(r => ({ ...r, ...patch }))} />
                            <POSWaiterPhonesSettings restaurantId={restaurant.id} />
                            <POSStaffMaintenance restaurantId={restaurant.id} />
                            <POSPrinterSettings restaurantId={restaurant.id} />
                            <POSAutoKitchenSettings restaurantId={restaurant.id} restaurant={restaurant} onSaved={(patch) => setRestaurant(r => ({ ...r, ...patch }))} />
                            <POSKitchenStationSettings restaurantId={restaurant.id} restaurant={restaurant} />
                            <POSReceiptDetailsSettings restaurantId={restaurant.id} restaurant={restaurant} />
                            <POSTipSettings restaurantId={restaurant.id} restaurant={restaurant} />
                            <ServiceChargeSettings restaurantId={restaurant.id} restaurant={restaurant} onSaved={(patch) => setRestaurant(r => ({ ...r, ...patch }))} />
                        </div>
                    </div>
                )}
            </main>
        </div>
        </PosStaffProvider>
        </PosDesignProvider>
        </MoneyProvider>
    );
}