import React, { useState, useEffect, useMemo, useRef } from 'react';
import { base44 } from '@/api/base44Client';
import { publishCustomerDisplay } from './CustomerDisplay';
import { useQuery } from '@tanstack/react-query';
import { Scissors, Users, PlusCircle, PauseCircle, Phone, ChevronRight, ChevronUp, Zap } from 'lucide-react';
import { toast } from 'sonner';

import POSItemCustomization from './POSItemCustomization';
import POSItemCustomizationV2 from './POSItemCustomizationV2';
import POSItemCustomizationGrid from './POSItemCustomizationGrid';
import POSItemCustomizationFullscreen from './POSItemCustomizationFullscreen';
import POSPayment from './POSPayment';
import SplitBillDialog from './SplitBillDialog';
import FloorPlanView from './FloorPlanView';
import { OPEN_TABLE_STATUSES, isOpenTableOrder, isUnpaid, tableAmountDue, joinedTables, joinedName, joinedBill } from '@/lib/pos-table-logic';
import TableSelectionDialog from './TableSelectionDialog';
import CustomItemDialog from './CustomItemDialog';
import OnScreenKeyboard from './OnScreenKeyboard';
import POSOfflineSyncBanner from './POSOfflineSyncBanner';
import POSCategoryPanel from './POSCategoryPanel';
import POSCategoryGrid from './POSCategoryGrid';
import POSMenuGrid from './POSMenuGrid';
import POSCart from './POSCart';
import POSCartV2 from './POSCartV2';
import POSMenuGridV2 from './POSMenuGridV2';
import POSCategoryRailV2 from './POSCategoryRailV2';
import POSCategoryGridV2 from './POSCategoryGridV2';
import POSCategoryHeadV2 from './POSCategoryHeadV2';
import POSQuickBarV2 from './POSQuickBarV2';
import POSCategoryRowsV2, { ALL_ITEMS } from './POSCategoryRowsV2';
import POSSaleToolsV2 from './POSSaleToolsV2';
import POSItemOptionsPanel from './POSItemOptionsPanel';
import POSTablesGrid from './POSTablesGrid';
import HeldOrdersDrawer from './HeldOrdersDrawer';
import PhoneOrderDialog from './PhoneOrderDialog';
import QuickItemLookupDialog from './QuickItemLookupDialog';
import ItemNumberStrip from './ItemNumberStrip';
import { addKey, findByNumber, readEntry } from '@/lib/item-number';
import { keepRank, keptRank, popularItems, rankBySales } from '@/lib/pos-popular';
import { cacheMenuItems, getCachedMenuItems, cacheRestaurant, getCachedRestaurant, keepTableChange, setCacheMeta, savePendingTableOrder, newOfflineId, cacheOpenTableOrders, getCachedOpenTableOrders } from './POSOfflineDB';
import { printKitchenTicket } from '@/lib/printUtils';
import { isConnectionProblem } from '@/lib/tillOffline';
import { isNetworkError, isServerFault } from '@/lib/networkStatus';
import { getStaffSessionToken } from '@/lib/posStaffSession';
import { usePosStaff } from '@/lib/PosStaffContext';
import { withUsableOptions } from '@/lib/option-groups';
import usePermissionGate from '@/lib/usePermissionGate';
import { PERMISSIONS } from '@/lib/posPermissions';
import { menuAsSoldNow } from '@/lib/pos-schedule-logic';
import { getRestaurantTimeZone } from '@/lib/region';
import { useMoney } from '@/lib/MoneyContext';
import { menuThumb, precacheMenuImages } from '@/lib/menuImages';
import { settleTableBill } from '@/lib/settleTable';
import { partyChargeRate } from '@/lib/service-charge';
import { loadTables, refreshTillTables, saveTable, useTableBills } from '@/lib/tillTables';
import { noteTillNumbers, readyTillNumbers, takeTillNumber } from '@/lib/tillNumbers';
import { itemColor } from '@/lib/posTileColors';
import { useTillOption } from '@/lib/tillOptions';
import { playError } from '@/lib/posSound';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { staffErrorMessage } from '@/lib/function-errors';

/** The sales screen in the new POS design - the same keys as the classic t. */
export const T_V2 = {
    panel:          'bg-pos-surface border-pos-line',
    panelHead:      'border-pos-line',
    text:           'text-pos-text',
    textMuted:      'text-pos-muted',
    textSub:        'text-pos-muted',
    catBtn:         'text-pos-text font-semibold hover:bg-pos-ground',
    catCount:       'bg-pos-ground text-pos-muted',
    itemCard:       'bg-pos-surface border-pos-line hover:border-accent-500/60 hover:shadow-md',
    itemImg:        'bg-pos-ground',
    itemName:       'text-pos-text font-semibold',
    cartItem:       'bg-pos-raised border-pos-line',
    qtyMinus:       'bg-pos-ground hover:bg-pos-line text-pos-text',
    qtyPlus:        'bg-accent-500 hover:bg-accent-600 text-white',
    searchBg:       'bg-pos-surface border-pos-line text-pos-text placeholder:text-pos-muted focus:border-accent-500',
    emptyIcon:      'text-pos-line',
    emptyText:      'text-pos-muted',
    emptySub:       'text-pos-muted',
    bottomBar:      'bg-pos-surface border-pos-line',
    tableContainer: 'bg-pos-surface border-pos-line',
    payBack:        'bg-pos-ground hover:bg-pos-line border-pos-line text-pos-text',
    floorBack:      'bg-blue-600/10 hover:bg-blue-600/20 border-blue-600/30 text-blue-700',
    bg:             'bg-pos-ground',
};

const NO_ORDERS = [];
const NO_ITEMS = [];

export default function POSOrderEntry({ restaurantId, cart, onAddItem, onRemoveItem, onUpdateQuantity, onClearCart, onReplaceItem, cartTotal, orderType, setOrderType, posTheme = 'dark', restaurant: restaurantProp, discount, onApplyDiscount, onRemoveDiscount, terminal, newDesign = false, pendingTable = null, onPendingTableUsed = null, notices = null }) {
    const { money } = useMoney();
    const isDark = posTheme === 'dark';
    const tClassic = {
        panel:          isDark ? 'bg-[#151720] border-white/[0.06]'                                          : 'bg-white border-gray-200',
        panelHead:      isDark ? 'border-white/[0.06]'                                                        : 'border-gray-100',
        text:           isDark ? 'text-white'                                                                 : 'text-gray-900',
        textMuted:      isDark ? 'text-gray-400'                                                              : 'text-gray-500',
        textSub:        isDark ? 'text-gray-500'                                                              : 'text-gray-400',
        catBtn:         isDark ? 'text-gray-400 hover:text-white hover:bg-white/5'                            : 'text-gray-500 hover:text-gray-900 hover:bg-gray-100',
        catCount:       isDark ? 'bg-white/[0.07] text-gray-400'                                              : 'bg-gray-100 text-gray-500',
        itemCard:       isDark ? 'bg-[#1a1d27] border-transparent hover:border-accent-500/60 hover:shadow-accent-500/10' : 'bg-white border-gray-200 hover:border-accent-400 hover:shadow-accent-100',
        itemImg:        isDark ? 'bg-[#0f1117]'                                                               : 'bg-gray-50',
        itemName:       isDark ? 'text-white group-hover:text-accent-300'                                     : 'text-gray-800 group-hover:text-accent-500',
        cartItem:       isDark ? 'bg-[#1a1d27] border-white/[0.05]'                                          : 'bg-gray-50 border-gray-100',
        qtyMinus:       isDark ? 'bg-white/5 hover:bg-white/10 text-white'                                   : 'bg-gray-100 hover:bg-gray-200 text-gray-700',
        qtyPlus:        isDark ? 'bg-accent-500/20 hover:bg-accent-500/30 text-accent-400'                   : 'bg-accent-100 hover:bg-accent-200 text-accent-600',
        searchBg:       isDark ? 'bg-[#0f1117] border-white/[0.08] text-white placeholder-gray-500 focus:border-accent-500/50' : 'bg-gray-50 border-gray-200 text-gray-900 placeholder-gray-400 focus:border-accent-400',
        emptyIcon:      isDark ? 'text-gray-700'                                                              : 'text-gray-300',
        emptyText:      isDark ? 'text-gray-500'                                                              : 'text-gray-400',
        emptySub:       isDark ? 'text-gray-600'                                                              : 'text-gray-300',
        bottomBar:      isDark ? 'bg-[#151720] border-white/[0.06]'                                          : 'bg-white border-gray-200',
        tableContainer: isDark ? 'bg-[#151720] border-white/[0.06]'                                          : 'bg-gray-50 border-gray-200',
        payBack:        isDark ? 'bg-white/5 hover:bg-white/10 border-white/[0.08] text-gray-300'            : 'bg-gray-100 hover:bg-gray-200 border-gray-200 text-gray-700',
        floorBack:      isDark ? 'bg-blue-500/10 hover:bg-blue-500/20 border-blue-500/30 text-blue-400'      : 'bg-blue-50 hover:bg-blue-100 border-blue-200 text-blue-600',
        bg:             isDark ? 'bg-[#0c0e16]'                                                               : 'bg-gray-50',
    };
    // New POS design (per-till switch): same keys, new tokens. Every piece of
    // the sales screen reads its look from t, so this restyles them all with no
    // change to what they do. The tokens follow light/dark themselves.
    const t = newDesign ? T_V2 : tClassic;

    const [searchQuery, setSearchQuery] = useState('');
    const [selectedCategory, setSelectedCategory] = useState('');
    const [customizationOpen, setCustomizationOpen] = useState(false);
    const [editingCartItem, setEditingCartItem] = useState(null);
    const [selectedItem, setSelectedItem] = useState(null);
    const [selectedTable, setSelectedTable] = useState(null);
    // Seated from the Tables / Waitlist screen: ring straight onto that table.
    useEffect(() => {
        if (!pendingTable) return;
        setSelectedTable(pendingTable);
        onPendingTableUsed?.();
    }, [pendingTable]); // eslint-disable-line react-hooks/exhaustive-deps
    const [showPayment, setShowPaymentRaw] = useState(false);
    // Taking payment needs payment.take (a waiter's role does not hold it by
    // default): without it the manager override is asked for first. Every way
    // into the payment screen - Charge, Enter, quick sale, a table's bill -
    // goes through this one setter.
    const { activeStaffMember, restaurant: staffRestaurant } = usePosStaff();
    // restaurant (below) is not declared yet here; the role permissions come
    // from the same record either way.
    const { guard: guardPayment, overrideDialog: paymentOverrideDialog } = usePermissionGate({
        restaurant: restaurantProp || staffRestaurant, activeStaffMember, terminal,
    });
    const setShowPayment = (open, beforeOpen) => {
        if (!open) { setShowPaymentRaw(false); return; }
        guardPayment(PERMISSIONS.PAYMENT_TAKE, () => { beforeOpen?.(); setShowPaymentRaw(true); }, { label: 'take payment' });
    };
    // Set when payment was reached via a quick-sale button, so it can open
    // pre-set to exact cash rather than making the cashier choose.
    const [quickSaleMode, setQuickSaleMode] = useState(false);
    const [optimisticCart, setOptimisticCart] = useState(cart);
    const [viewMode, setViewMode] = useState('entry'); // 'entry' | 'tables' | 'floor-plan'
    const [viewingTable, setViewingTable] = useState(null);
    const [tableActionsOpen, setTableActionsOpen] = useState(false);
    const [selectedTableForActions, setSelectedTableForActions] = useState(null);
    const [splitBillOpen, setSplitBillOpen] = useState(false);
    const [isAddingToTable, setIsAddingToTable] = useState(false);
    const [tableSelectionOpen, setTableSelectionOpen] = useState(false);
    const [customItemOpen, setCustomItemOpen] = useState(false);
    const [showKeyboard, setShowKeyboard] = useState(false);
    // Held orders are scoped PER RESTAURANT. A single global 'pos_held_orders'
    // key leaked one restaurant's parked orders onto another's till whenever an
    // operator ran more than one site from the same device - and recalling one
    // would have added another restaurant's items to this restaurant's sale.
    const heldKey = `pos_held_orders:${restaurantId || 'unknown'}`;
    const [heldOrders, setHeldOrders] = useState(() => {
        try { return JSON.parse(localStorage.getItem(heldKey) || '[]'); } catch { return []; }
    });
    const [heldDrawerOpen, setHeldDrawerOpen] = useState(false);
    const [phoneDialogOpen, setPhoneDialogOpen] = useState(false);
    const [phoneDetails, setPhoneDetails] = useState({});

    // Clear phone details when switching away from phone order types
    useEffect(() => {
        if (orderType !== 'phone_collection' && orderType !== 'phone_delivery') {
            setPhoneDetails({});
        }
    }, [orderType]);
    const [categoryGridMode, setCategoryGridMode] = useState(false);
    const [quickLookupOpen, setQuickLookupOpen] = useState(false);
    // Item numbers typed on the Sales screen (Settings, Sales Screen; this till only).
    const [itemNumbers] = useTillOption('itemNumbers');
    const [typedNumber, setTypedNumber] = useState('');
    const [numberError, setNumberError] = useState('');
    // The item whose options are open was rung in by number: how many, and from the pop-up?
    const [byNumber, setByNumber] = useState(null);

    useEffect(() => { setOptimisticCart(cart); }, [cart]);

    // ── Data fetching ──────────────────────────────────────────────────────────
    const { data: restaurantFetched } = useQuery({
        queryKey: ['restaurant', restaurantId],
        // 'always': by default these wait for the browser to say it is online, so a
        // till opened in an outage never got as far as the copy on the device.
        networkMode: 'always',
        queryFn: async () => {
            try { const r = (await base44.entities.Restaurant.filter({ id: restaurantId }))[0]; if (r) cacheRestaurant(r); return r; }
            catch { return getCachedRestaurant(restaurantId); }
        },
        enabled: !!restaurantId,
    });
    const restaurant = restaurantProp || restaurantFetched;
    // The fetched copy first, so a layout changed in Settings applies without a full reload.
    const posLayout = restaurantFetched?.pos_layout || restaurant?.pos_layout || 'standard';
    // Quick Sale is made for the new design; a till in the classic one shows Standard.
    const quickSale = newDesign && posLayout === 'quick_sale';
    const [flipped] = useTillOption('flipLayout');
    const [backToCategories] = useTillOption('backToCategories');

    // Keep customer display in sync when items change in the order entry view (before payment)
    useEffect(() => {
        const subtotal = cart.reduce((s, i) => s + (i.pos_price != null ? i.pos_price : i.price) * i.quantity, 0);
        const total = discount ? Math.max(0, subtotal - discount.amount) : subtotal;
        publishCustomerDisplay({
            status: cart.length > 0 ? 'order' : 'idle',
            restaurantName: restaurant?.name,
            logoUrl: restaurant?.logo_url,
            country: restaurant?.country,
            items: cart,
            subtotal,
            discount,
            total,
        });
    }, [cart, discount, restaurant]);

    const handleQuantityChange = (itemId, newQuantity) => {
        setOptimisticCart(prev => prev.map(item => item.id === itemId ? { ...item, quantity: newQuantity } : item));
        onUpdateQuantity(itemId, newQuantity);
    };

    const { data: rawMenuItems = [], refetch: refetchMenuItems, isLoading: menuLoading } = useQuery({
    queryKey: ['pos-menu-items', restaurantId],
    networkMode: 'always',
    queryFn: async () => {
        try {
            const items = await base44.entities.MenuItem.filter({ restaurant_id: restaurantId, is_available: true });
            // Filter out online-only items for POS
            const posItems = items.filter(i => !i.availability_channel || i.availability_channel !== 'online_only');
            if (posItems?.length) {
                cacheMenuItems(restaurantId, posItems);
                setCacheMeta(restaurantId, 'menu_items', new Date().toISOString());
            }
            return posItems;
        }
        catch { return getCachedMenuItems(restaurantId); }
    },
    enabled: !!restaurantId,
    staleTime: 5 * 60 * 1000, // treat as fresh for 5 min
    });

    // Items switched off are not in the menu above. Their numbers are still typed, and
    // "not on sale now" is a better answer than "no such item".
    const { data: offSaleItems = NO_ITEMS } = useQuery({
        queryKey: ['pos-off-sale-items', restaurantId],
        queryFn: async () => ((await base44.entities.MenuItem.filter({ restaurant_id: restaurantId, is_available: false })) || []).filter(i => i.menu_item_no),
        enabled: !!restaurantId && (itemNumbers || quickLookupOpen),
        staleTime: 5 * 60 * 1000,
    });

    // Download every tile picture (items + category art) in the background so
    // categories open instantly; the service worker keeps them on the device.
    useEffect(() => {
        precacheMenuImages([
            ...rawMenuItems.map(i => menuThumb(i.image_url)),
            ...Object.values(restaurant?.category_images || {}).map(menuThumb),
        ]);
    }, [rawMenuItems, restaurant?.category_images]);

    /**
     * The menu AS IT IS RIGHT NOW.
     *
     * Applied once, here, so every downstream use - grid, categories, item
     * lookup, quick sale, Item # search - gets it for free. The alternative was
     * patching four price sites and three availability checks separately, which
     * is seven places for the schedule to drift out of step.
     *
     *  - Outside an availability window → is_available: false, so the existing
     *    filters hide it with no further changes.
     *  - Inside a timed-price window → pos_price becomes the timed price, so the
     *    existing "pos_price != null" logic charges it; _base_price keeps the
     *    normal price for the struck-through display.
     *
     * Uses the TESTED logic from pos-schedule-logic.js, the same rules the
     * server enforces - so the price shown is the price the server will accept.
     *
     * Re-evaluated every minute: a till is often left open all day, and without
     * this, breakfast would stay on screen past 11:30 and a happy-hour price
     * would keep showing after it ended (the server would then refuse the sale).
     */
    const [scheduleTick, setScheduleTick] = useState(() => Date.now());
    useEffect(() => {
        const id = setInterval(() => setScheduleTick(Date.now()), 60000);
        return () => clearInterval(id);
    }, []);

    // Item times and timed prices run on the restaurant's own clock (UK unless
    // its country says otherwise) - the same zone posCreateOrder uses.
    const posTz = getRestaurantTimeZone(restaurant);
    // Empty option groups are dropped here, once, for every option layout
    // (src/lib/option-groups.js).
    const menuItems = useMemo(() => menuAsSoldNow(rawMenuItems.map(withUsableOptions), new Date(scheduleTick), posTz), [rawMenuItems, scheduleTick, posTz]);

    const { data: tables = [], refetch: refetchTables } = useQuery({
        queryKey: ['pos-tables', restaurantId],
        networkMode: 'always',
        queryFn: () => loadTables(restaurantId),
        enabled: !!restaurantId,
    });

    // Dine-in order polling.
    //
    // This is only meaningful while the operator is actually working in dine-in
    // mode - a takeaway-only till was polling every 3 seconds (1,200 requests an
    // hour) for data it never displayed. Gating on order type removes that load
    // entirely for takeaway and phone tills.
    //
    // 3s is kept for dine-in because table state must feel live when several
    // staff are working the same floor; 5s is used for the table view itself.
    // The table view counts too: the Retail layout opens it from a takeaway sale,
    // and without the orders every table looked empty and could not be paid.
    const tablesInUse = orderType === 'dine_in' || viewMode === 'tables';
    const { data: openOrders = NO_ORDERS, refetch: refetchTableOrders } = useQuery({
        queryKey: ['pos-table-orders', restaurantId],
        // Ready orders stay on their table until paid - see pos-table-logic.js.
        networkMode: 'always',
        queryFn: async () => {
            try {
                const rows = (await base44.entities.Order.filter({ restaurant_id: restaurantId, order_type: 'dine_in', status: { $in: OPEN_TABLE_STATUSES } }) || []).filter(isOpenTableOrder);
                cacheOpenTableOrders(restaurantId, rows).catch(() => {});
                return rows;
            } catch (e) {
                if (!isConnectionProblem(e)) throw e;
                return getCachedOpenTableOrders(restaurantId);
            }
        },
        enabled: !!restaurantId && tablesInUse,
        refetchInterval: tablesInUse ? 3000 : false,
        // Don't burn a request re-fetching data we just received when the
        // component remounts (e.g. switching tabs and back).
        staleTime: 2000,
        gcTime: 30000,
    });
    // A bill paid here while offline is not owed again before it syncs.
    const tableOrders = useTableBills(restaurantId, openOrders, () => Promise.all([refetchTableOrders(), refetchTables()]));

    // ── Menu helpers ───────────────────────────────────────────────────────────
    const getOrderedCategories = () => {
        const order = restaurant?.category_order || [];
        const all = restaurant?.menu_categories || [];
        return [...order.filter(c => all.includes(c)), ...all.filter(c => !order.includes(c))];
    };

    const getOrderedItems = (category) => {
        const categoryOrder = (restaurant?.item_order || {})[category] || [];
        const items = menuItems.filter(i => i.category === category && i.is_available !== false);
        const ordered = categoryOrder.map(id => items.find(i => i.id === id)).filter(Boolean);
        const orderedIds = new Set(ordered.map(i => i.id));
        return [...ordered, ...items.filter(i => !orderedIds.has(i.id))];
    };

    const categories = getOrderedCategories();

    // Quick Sale opens on the popular items (src/lib/pos-popular.js). What sold most
    // is worked out here from the last orders, once a week, and kept on the till.
    const { data: ranked = NO_ITEMS } = useQuery({
        queryKey: ['pos-popular', restaurantId],
        networkMode: 'always',
        queryFn: async () => {
            const kept = keptRank(restaurantId);
            if (kept.fresh) return kept.ids;
            try {
                const orders = await base44.entities.Order.filter({ restaurant_id: restaurantId }, '-created_date', 300, 0, ['status', 'items']);
                const ids = rankBySales(orders);
                keepRank(restaurantId, ids, Date.now(), undefined, orders.length);
                return ids;
            } catch { return kept.ids; }
        },
        placeholderData: () => keptRank(restaurantId).ids,
        enabled: quickSale && !!restaurantId,
        staleTime: Infinity,
    });
    const popular = useMemo(() => {
        if (!quickSale) return NO_ITEMS;
        const known = new Set(categories);
        const loose = menuItems.filter(i => i.is_available !== false && !known.has(i.category));
        return popularItems({ groups: [...categories.map(getOrderedItems), loose], picked: restaurant?.pos_popular_items || [], ranked });
    }, [quickSale, menuItems, ranked, restaurant]); // eslint-disable-line react-hooks/exhaustive-deps

    // Item count per category for the rail. Memoised so it isn't recomputed on
    // every keystroke in the search box.
    // Quick-sale buttons configured for this restaurant. Filtered to items that
    // still exist and are available, so a deleted or 86'd item silently drops
    // off the bar rather than leaving a button that errors on tap.
    /**
     * Portrait support.
     *
     * The layout assumed a fixed landscape terminal - categories, menu and cart
     * side by side across twelve columns. On a portrait iPad, which is what a lot
     * of small takeaways actually buy, that produced three unusably narrow
     * columns.
     *
     * In portrait the flow becomes vertical: menu fills the screen and the cart
     * collapses to a summary bar that expands when tapped. That is the same
     * pattern Square uses on iPad portrait, and it works because in portrait you
     * are choosing items most of the time and reviewing the cart occasionally -
     * not watching both at once.
     *
     * Driven by aspect ratio rather than width: a 10" tablet in portrait and a
     * phone are the same shape problem, while a wide short window is not.
     */
    const [isPortrait, setIsPortrait] = useState(
        typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false,
    );
    const [bigScreen, setBigScreen] = useState(typeof window !== 'undefined' && window.innerWidth >= 1600);
    useEffect(() => {
        const onResize = () => { setIsPortrait(window.innerHeight > window.innerWidth); setBigScreen(window.innerWidth >= 1600); };
        window.addEventListener('resize', onResize);
        window.addEventListener('orientationchange', onResize);
        return () => {
            window.removeEventListener('resize', onResize);
            window.removeEventListener('orientationchange', onResize);
        };
    }, []);

    /**
     * Keyboard shortcuts.
     *
     * High-volume counters run on muscle memory, and a USB keyboard or barcode
     * scanner is common on a till. Deliberately few and conventional - a shortcut
     * set staff have to learn from a chart is one they will not use.
     *
     *   /        focus menu search
     *   Enter    charge the order (when there is one)
     *   Esc      clear search
     *   1-9      choose the Nth category
     *
     * With "Type item numbers" on for this till, digits and letters are an item's
     * number instead of a category: 15 Enter, or 3*15 Enter for three, and + / -
     * change the last item added.
     *
     * Ignored while typing in any field, so entering "1" into a search box or a
     * PIN never jumps category, and Enter in a form still submits the form.
     * Also ignored while a dialog is open, so it cannot fire a sale behind a
     * customization or payment modal.
     */
    useEffect(() => {
        const onKey = (e) => {
            if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
            const tag = (e.target?.tagName || '').toLowerCase();
            const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable;
            const dialogOpen = !!document.querySelector('[role="dialog"], [role="alertdialog"]');

            if (e.key === 'Escape' && typing && searchQuery) {
                setSearchQuery('');
                e.target.blur?.();
                return;
            }
            // customizationOpen: the new design's options panel is not a dialog, and
            // Enter must not take payment while an item is half chosen.
            if (typing || dialogOpen || showPayment || customizationOpen) return;

            if (itemNumbers && viewMode === 'entry' && numberKeys(e)) { e.preventDefault(); e.target?.blur?.(); return; }

            if (e.key === '/') {
                e.preventDefault();
                document.querySelector('[data-pos-search]')?.focus();
                return;
            }
            // Not in Dine In, which has no Charge button: the food goes to a table first,
            // or it is paid without the table's service charge.
            if (e.key === 'Enter' && optimisticCart.length > 0 && orderType !== 'dine_in') {
                e.preventDefault();
                if (e.repeat) return;   // held down after an item number
                setShowPayment(true);
                return;
            }
            if (!itemNumbers && /^[1-9]$/.test(e.key)) {
                const idx = Number(e.key) - 1;
                if (idx < categories.length) {
                    e.preventDefault();
                    setSelectedCategory(categories[idx]);
                }
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }); // every render: it reads the order, the menu and the number being typed

    // Per-device grid density (see POSMenuGrid). Read once; the settings screen
    // reloads the POS when it changes, like light/dark.
    const [gridDensity] = useState(() => {
        try { return localStorage.getItem('pos_grid_density') || 'standard'; } catch { return 'standard'; }
    });

    // Tile text size, chosen in settings. Read once, like density.
    const [tileTextSize] = useState(() => {
        try { return localStorage.getItem('pos_tile_text_size') || 'm'; } catch { return 'm'; }
    });

    // In portrait the cart is a collapsible sheet rather than a permanent column.
    const [cartOpen, setCartOpen] = useState(false);

    const quickSaleItems = useMemo(() => {
        const configured = restaurant?.quick_sale_items || [];
        return configured.filter(qs => {
            const m = menuItems.find(i => i.id === qs.menu_item_id);
            return m && m.is_available !== false;
        });
    }, [restaurant, menuItems]);

    const categoryCounts = useMemo(() => {
        const counts = { __all: 0 };
        for (const i of menuItems) {
            if (i.is_available === false) continue;
            counts.__all += 1;
            if (i.category) counts[i.category] = (counts[i.category] || 0) + 1;
        }
        return counts;
    }, [menuItems]);

    const filteredItems = (() => {
        // Quick Sale: no category is the popular items, and a search is of the whole menu.
        const all = !selectedCategory || selectedCategory === ALL_ITEMS || (quickSale && searchQuery);
        const base = quickSale && !selectedCategory && !searchQuery ? popular
            : all ? menuItems.filter(i => i.is_available !== false) : getOrderedItems(selectedCategory);
        return searchQuery ? base.filter(i => i.name.toLowerCase().includes(searchQuery.toLowerCase())) : base;
    })();

    // ── Handlers ───────────────────────────────────────────────────────────────
    // Quick service in the category layout: the item is in, show the categories
    // again (Quick Sale: the popular items). Only in those two layouts, and only on
    // a till that asked for it (POS Settings, Sales Screen).
    const afterMenuItemAdded = () => {
        if (!(posLayout === 'category' || quickSale) || !backToCategories) return;
        setSelectedCategory('');
        setSearchQuery('');
    };
    // Quick Sale: the next customer starts at the popular items.
    const inSale = useRef(false);
    useEffect(() => {
        if (quickSale && inSale.current && optimisticCart.length === 0) { setSelectedCategory(''); setSearchQuery(''); }
        inSale.current = optimisticCart.length > 0;
    }, [quickSale, optimisticCart.length]);
    const handleItemClick = (item) => {
        // Use POS-specific price if set
        const posItem = item.pos_price != null ? { ...item, price: item.pos_price } : item;
        if (posItem.customization_options?.length > 0) { setSelectedItem(posItem); setCustomizationOpen(true); }
        else { onAddItem({ ...posItem, quantity: 1, customizations: {} }); afterMenuItemAdded(); }
    };

    // Rung in by number, on the keyboard or in the Item # pop-up. True when it went
    // straight into the order; an item with options opens them first.
    const handleQuickItemFound = (item, quantity = 1, fromPopup = true) => {
        const posItem = item.pos_price != null ? { ...item, price: item.pos_price } : item;
        if (posItem.customization_options?.length > 0) {
            setByNumber({ quantity, fromPopup });
            setSelectedItem(posItem);
            setCustomizationOpen(true);
            return false;
        }
        onAddItem({ ...posItem, quantity, customizations: {} });
        return true;
    };

    // The line + and - change: the one added, or added to, last. Eyes are on the keys,
    // so the order moves by itself to show it.
    const lastLine = useRef(null);
    const linesBefore = useRef([]);
    useEffect(() => {
        const before = new Map(linesBefore.current.map(l => [l.id, l.quantity]));
        const grown = optimisticCart.filter(l => !(before.get(l.id) >= l.quantity)).pop();
        if (grown) lastLine.current = grown.id;
        if (grown && itemNumbers) [...document.querySelectorAll('[data-line]')].find(el => el.dataset.line === String(grown.id))?.scrollIntoView?.({ block: 'nearest' });
        linesBefore.current = optimisticCart;
    }, [optimisticCart, itemNumbers]);

    const refuseNumber = (message) => { playError(); setTypedNumber(''); setNumberError(message); };
    /** A key of an item number. True when it was one. */
    const numberKeys = (e) => {
        if (e.key === 'Enter' && typedNumber) {
            if (e.repeat) return true;
            const { quantity, number } = readEntry(typedNumber);
            if (!number) return true;
            const { item, soldOut } = findByNumber([...menuItems, ...offSaleItems], number);
            if (!item) refuseNumber(`No item has the number ${number}`);
            else if (soldOut) refuseNumber(`${item.name} is not on sale now`);
            else { setTypedNumber(''); setNumberError(''); handleQuickItemFound(item, quantity, false); }
            return true;
        }
        if ((typedNumber || numberError) && (e.key === 'Backspace' || e.key === 'Escape')) {
            setTypedNumber(e.key === 'Escape' ? '' : typedNumber.slice(0, -1));
            setNumberError('');
            return true;
        }
        if (!typedNumber && /^[-+=]$/.test(e.key) && optimisticCart.length > 0) {
            const line = optimisticCart.find(l => l.id === lastLine.current) || optimisticCart[optimisticCart.length - 1];
            handleQuantityChange(line.id, line.quantity + (e.key === '-' ? -1 : 1));
            return true;
        }
        if (/^[0-9a-z*]$/i.test(e.key)) { setTypedNumber(addKey(typedNumber, e.key)); setNumberError(''); return true; }
        return false;
    };
    // A tap means the cashier has gone on to something else.
    useEffect(() => {
        if (!typedNumber && !numberError) return undefined;
        const clear = () => { setTypedNumber(''); setNumberError(''); };
        window.addEventListener('pointerdown', clear);
        const timer = numberError ? setTimeout(() => setNumberError(''), 4000) : null;
        return () => { window.removeEventListener('pointerdown', clear); clearTimeout(timer); };
    }, [typedNumber, numberError]);

    // Editing an existing cart line: reopen the same customization dialog seeded
    // with that line's current selections. Previously the only way to change a
    // topping was to delete the item and rebuild it from scratch.
    const handleEditCartItem = (cartItem) => {
        const menuItem = menuItems.find(m => m.id === (cartItem.menu_item_id || cartItem.id));
        if (!menuItem || !(menuItem.customization_options?.length > 0)) {
            toast.error('This item has no options to edit');
            return;
        }
        const posItem = menuItem.pos_price != null ? { ...menuItem, price: menuItem.pos_price } : menuItem;
        setEditingCartItem(cartItem);
        setSelectedItem(posItem);
        setCustomizationOpen(true);
    };

    const closeCustomization = () => {
        setCustomizationOpen(false);
        setSelectedItem(null);
        setEditingCartItem(null);
        if (byNumber?.fromPopup) setQuickLookupOpen(true);   // ready for the next number
        setByNumber(null);
    };

    const handleCustomizationConfirm = (item) => {
        if (editingCartItem) {
            onReplaceItem?.(editingCartItem.id, { ...item, quantity: editingCartItem.quantity });
            toast.success('Item updated');
        } else {
            onAddItem(byNumber ? { ...item, quantity: byNumber.quantity } : item);
            if (!byNumber) afterMenuItemAdded();
        }
        closeCustomization();
    };

    useEffect(() => { if (restaurant) readyTillNumbers({ restaurant, restaurantId, terminal }); }, [restaurant?.id, restaurantId, terminal]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { if (restaurant) noteTillNumbers({ restaurant, restaurantId, terminal, orders: openOrders }); }, [openOrders]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleAddToTable = async (table) => {
        if (optimisticCart.length === 0) { toast.error('Cart is empty'); return; }
        if (isAddingToTable) return;
        setIsAddingToTable(true);
        try {
            // From the till's own count, as a counter sale's: the server's was the next sale's too.
            const numbered = { restaurant, restaurantId, terminal };
            if (navigator.onLine) await Promise.race([readyTillNumbers(numbered), new Promise(r => setTimeout(r, 2000))]);
            const orderData = {
                order_number: takeTillNumber(numbered),
                restaurant_id: restaurantId,
                restaurant_name: restaurant?.name || 'POS Order',
                items: optimisticCart.map(item => ({ menu_item_id: item.menu_item_id || item.id, name: item.name, price: item.price, quantity: item.quantity, customizations: item.customizations || {}, ...(item.specialInstructions ? { specialInstructions: item.specialInstructions } : {}) })),
                delivery_fee: 0,
                discount: 0,
                status: 'preparing',
                order_type: 'dine_in',
                payment_method: null,
                table_id: table.id,
                table_number: table.table_number,
                offline_id: newOfflineId(),
            };
            // A printed ticket for the kitchen, where a kitchen printer is set up.
            const categories = new Map(menuItems.map(m => [m.id, m.category]));
            const sendToKitchenPrinter = async (saved) => {
                const { printed, failed } = await printKitchenTicket({
                    ...orderData,
                    id: saved?.id || orderData.offline_id,
                    order_number: saved?.order_number || orderData.order_number,
                    created_date: new Date().toISOString(),
                    items: orderData.items.map(i => ({ ...i, category: categories.get(i.menu_item_id) })),
                }, restaurant);
                if (failed.length > 0) {
                    toast.error(`The kitchen ticket for ${table.table_number} did not print${printed.length ? ' on every printer' : ''}: ${failed[0].error}. Tell the kitchen.`, { duration: 10000 });
                }
            };
            const keepOnTill = async () => {
                await savePendingTableOrder({
                    ...orderData, staff_session: getStaffSessionToken(restaurantId), offline_staff_id: activeStaffMember?.id,
                }, table.id, table.table_number);
                // On the table straight away, where its bill can be opened and paid.
                await keepTableChange(restaurantId, table.id, { status: 'occupied', current_order_id: orderData.offline_id });
                await refreshTillTables();
            };

            if (!navigator.onLine) {
                // Offline: kept on this till for the sync
                await keepOnTill();
                sendToKitchenPrinter();
                toast.success(`Order saved offline for ${table.table_number} — will sync when connected`);
                onClearCart();
                setSelectedTable(null);
                await refetchTables();
                return;
            }

            // Online: route through posCreateOrder for server-side tenant check + subtotal recompute
            // If the backend turns out to be unreachable (navigator.onLine lies when
            // the router is up but the internet is down), fall back to the offline
            // queue instead of losing the order — see src/lib/networkStatus.js.
            let created;
            try {
                // Staff attribution for table sends - same verified-session rule.
                const res = await base44.functions.invoke('posCreateOrder', {
                    ...orderData,
                    staff_session: getStaffSessionToken(restaurantId),
                });
                if (res?.data?.error) throw new Error(res.data.error);
                created = res?.data?.order;
                if (!created) throw new Error('Order creation returned no order object');
            } catch (err) {
                if (isNetworkError(err) || isServerFault(err)) {
                    console.warn('[POS-TABLE] No answer from the server — queueing table order offline:', err?.message || err);
                    await keepOnTill();
                    sendToKitchenPrinter();
                    toast.success(`Connection lost — order saved offline for ${table.table_number}, will sync automatically`);
                    onClearCart();
                    setSelectedTable(null);
                    await refetchTables();
                    return;
                }
                throw err;
            }
            sendToKitchenPrinter(created);
            // The order is on the table by now. A table that does not save its colour must
            // not read as "failed to add": the cashier would send the food twice.
            await saveTable(restaurantId, table.id, { status: 'occupied', current_order_id: created.id }).catch((e) => console.warn('[POS-TABLE] table status not saved:', e?.message || e));
            toast.success(`Order added to ${table.table_number}!`);
            onClearCart();
            setSelectedTable(null);
            await new Promise(r => setTimeout(r, 200));
            await Promise.all([refetchTableOrders(), refetchTables()]);
        } catch (error) {
            toast.error('Failed to add items to table: ' + staffErrorMessage(error, 'try again'));
        } finally {
            setIsAddingToTable(false);
        }
    };

    // A table's bill. The payment screen saves it, with how it was paid, through
    // settleTableBill (kept on this till if the connection is down).
    // Tables joined together are one party with one bill, whichever was tapped.
    const party = viewingTable ? joinedTables(tables, tables.find(tb => tb.id === viewingTable.id) || viewingTable) : [];
    const settleBill = (payment) => settleTableBill({ restaurantId, table: viewingTable, tables: party, terminal, payment, staffId: activeStaffMember?.id });
    const handlePaymentComplete = async () => {
        // The table was freed when the payment was saved (settleTableBill). Not here
        // again: another till may have seated the next guests at it by now.
        toast.success('Payment completed!');
        setShowPayment(false); setViewingTable(null); setViewMode('tables');
        refetchTableOrders();
        refetchTables();
    };

    // ── Hold / Recall ──────────────────────────────────────────────────────────
    const holdOrder = () => {
        if (optimisticCart.length === 0) { toast.error('Cart is empty'); return; }
        const held = {
            id: Date.now().toString(),
            heldAt: new Date().toISOString(),
            items: optimisticCart,
            total: cartTotal,
            label: orderType === 'dine_in' && selectedTable ? selectedTable.table_number : `${orderType.charAt(0).toUpperCase() + orderType.slice(1)} Order`,
            orderType,
            tableId: selectedTable?.id || null,
        };
        const updated = [...heldOrders, held];
        setHeldOrders(updated);
        localStorage.setItem(heldKey, JSON.stringify(updated));
        onClearCart();
        toast.success('Order held — tap "Held Orders" to recall');
    };

    const recallOrder = (held) => {
        // Build updated list: remove the recalled order, optionally park current cart
        const withoutRecalled = heldOrders.filter(h => h.id !== held.id);
        let finalHeld = withoutRecalled;

        if (optimisticCart.length > 0) {
            const heldCurrent = {
                id: (Date.now() + 1).toString(),
                heldAt: new Date().toISOString(),
                items: optimisticCart,
                total: cartTotal,
                label: orderType === 'dine_in' && selectedTable
                    ? selectedTable.table_number
                    : `${orderType.charAt(0).toUpperCase() + orderType.slice(1)} Order`,
                orderType,
                tableId: selectedTable?.id || null,
            };
            finalHeld = [...withoutRecalled, heldCurrent];
        }

        setHeldOrders(finalHeld);
        localStorage.setItem(heldKey, JSON.stringify(finalHeld));

        // Clear current cart first, then restore recalled items one tick later
        // to avoid addToCart merging with stale existing entries
        onClearCart();
        // Restore order type from held order
        if (held.orderType) setOrderType(held.orderType);

        setTimeout(() => {
            held.items.forEach(item => onAddItem({ ...item, menu_item_id: item.menu_item_id || item.id }));
        }, 0);

        setHeldDrawerOpen(false);
        toast.success('Order recalled');
    };

    const deleteHeldOrder = (id) => {
        setHeldOrders(prev => {
            const updated = prev.filter(h => h.id !== id);
            localStorage.setItem(heldKey, JSON.stringify(updated));
            return updated;
        });
    };

    const updateHeldOrder = (updatedHeld) => {
        setHeldOrders(prev => {
            const updated = prev.map(h => h.id === updatedHeld.id ? updatedHeld : h);
            localStorage.setItem(heldKey, JSON.stringify(updated));
            return updated;
        });
    };

    // ── Views ──────────────────────────────────────────────────────────────────
    if (showPayment) {
        // Takeaway
        if (!viewingTable) {
            return (
                <div className={`flex flex-col h-full min-h-0 ${t.bg}`}>
                    {/* New design: the payment screen carries its own title and
                        Edit button, so no second header row here. */}
                    {!newDesign && <div className="flex items-center justify-between mb-4">
                        <h2 className={`${t.text} font-bold text-xl`}>Payment</h2>
                        <button onClick={() => setShowPayment(false)} className={`px-4 py-2 ${t.payBack} border text-sm font-semibold rounded-xl transition-colors`}>← Back</button>
                    </div>}
                    <POSPayment cart={optimisticCart} cartTotal={cartTotal} quickSale={quickSaleMode && optimisticCart === cart} onPaymentComplete={() => { /* POSPayment shows the sale's one confirmation - no second toast here */ setShowPayment(false); setQuickSaleMode(false); onClearCart(); }} onBackToCart={() => { setShowPayment(false); setQuickSaleMode(false); }} restaurantId={restaurantId} restaurantName={restaurant?.name} orderType={orderType} posTheme={posTheme} discount={discount} onApplyDiscount={onApplyDiscount} onRemoveDiscount={onRemoveDiscount} restaurant={restaurant} phoneDetails={phoneDetails} terminal={terminal} />
                </div>
            );
        }

        // Dine-in
        // Charge only what is still unpaid on the table.
        const ordersForTable = joinedBill(tables, party[0], tableOrders).filter(isUnpaid);
        const total = tableAmountDue(ordersForTable);
        return (
            <div className={`flex flex-col h-full min-h-0 ${t.bg}`}>
                {!newDesign && <div className="flex items-center justify-between mb-4">
                    <div>
                        <h2 className={`${t.text} font-bold text-xl`}>{joinedName(party)}</h2>
                        <p className={`${t.textSub} text-xs`}>Payment</p>
                    </div>
                    <div className="flex gap-2">
                        <button onClick={() => setSplitBillOpen(true)} className="px-4 py-2 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/30 text-purple-400 text-sm font-semibold rounded-xl transition-colors flex items-center gap-2">
                            <Scissors className="h-3.5 w-3.5" /> Split Bill
                        </button>
                        <button onClick={() => { setShowPayment(false); setViewMode('tables'); }} className={`px-4 py-2 ${t.payBack} border text-sm font-semibold rounded-xl transition-colors`}>← Back</button>
                    </div>
                </div>}
                <POSPayment
                    ticketTitle={joinedName(party)}
                    ticketActions={newDesign && (
                        <button onClick={() => setSplitBillOpen(true)} className="h-12 px-4 rounded-xl border border-pos-line bg-pos-surface hover:bg-pos-ground text-pos-text text-sm font-extrabold flex items-center gap-2">
                            <Scissors className="h-5 w-5" aria-hidden="true" /> Split bill
                        </button>
                    )}
                    cart={ordersForTable.flatMap(o => o.items || [])} cartTotal={total} serviceRate={partyChargeRate(party, restaurant)} onPaymentComplete={handlePaymentComplete} onBackToCart={() => { setShowPayment(false); setViewMode('tables'); }} posTheme={posTheme} restaurant={restaurant} restaurantId={restaurantId} restaurantName={restaurant?.name} skipOrderCreation={true} existingOrderIds={ordersForTable.map(o => o.id)} onSettleBill={settleBill} />
                {splitBillOpen && <SplitBillDialog open orders={ordersForTable} serviceRate={partyChargeRate(party, restaurant)} title={joinedName(party)} country={restaurant?.country} onClose={() => setSplitBillOpen(false)} isDark={isDark} />}
            </div>
        );
    }

    if (viewMode === 'floor-plan') {
        return (
            <div className={`flex flex-col h-full min-h-0 ${t.bg}`}>
                <div className="flex items-center justify-between mb-4">
                    <h2 className={`${t.text} font-bold text-xl`}>Floor Plan</h2>
                    <div className="flex gap-2">
                        <button onClick={() => setViewMode('tables')} className={`px-4 py-2 ${t.floorBack} border text-sm font-semibold rounded-xl transition-colors`}>Grid View</button>
                        <button onClick={() => setViewMode('entry')} className="px-4 py-2 bg-accent-500/10 hover:bg-accent-500/20 border border-accent-500/30 text-accent-400 text-sm font-semibold rounded-xl transition-colors">Back to Orders</button>
                    </div>
                </div>
                <FloorPlanView tables={tables} tableOrders={tableOrders} restaurant={restaurant} onRefresh={() => { refetchTables(); refetchTableOrders(); }} onTableClick={(table) => { setViewingTable(table); setShowPayment(true); }} />
                {paymentOverrideDialog}
            </div>
        );
    }

    if (viewMode === 'tables') {
        return (
            <>
            <POSTablesGrid
                t={t} isDark={isDark} tables={tables} tableOrders={tableOrders} restaurant={restaurant}
                onBack={() => setViewMode('entry')}
                onTablePay={(table) => { setViewingTable(table); setShowPayment(true); }}
                refetchTables={refetchTables} refetchTableOrders={refetchTableOrders}
                tableActionsOpen={tableActionsOpen} setTableActionsOpen={setTableActionsOpen}
                selectedTableForActions={selectedTableForActions} setSelectedTableForActions={setSelectedTableForActions}
            />
            {paymentOverrideDialog}
            </>
        );
    }

    // ── Layout configs ─────────────────────────────────────────────────────────
    const posCustomizationLayout = restaurantFetched?.pos_customization_layout || restaurant?.pos_customization_layout || 'classic';
    const layoutCols = {
        standard:   { cat: 'md:col-span-2', menu: 'md:col-span-7', cart: 'md:col-span-3', showCat: true, quickActions: false },
        compact:    { cat: 'md:col-span-1', menu: 'md:col-span-8', cart: 'md:col-span-3', showCat: true, quickActions: false },
        menu_focus: { cat: '',              menu: 'md:col-span-9', cart: 'md:col-span-3', showCat: false, quickActions: false },
        cart_focus: { cat: 'md:col-span-2', menu: 'md:col-span-5', cart: 'md:col-span-5', showCat: true, quickActions: false },
        retail:     { cat: '',              menu: 'md:col-span-9', cart: 'md:col-span-2', showCat: false, quickActions: true },
        category:   { cat: '',              menu: 'md:col-span-9', cart: 'md:col-span-3', showCat: false, quickActions: false, isCategoryGrid: true },
        // Its three columns are sized below, not in twelfths.
        quick_sale: newDesign && { cat: '', menu: '', cart: 'md:col-span-1', showCat: true, quickActions: false },
    }[newDesign && posLayout === 'retail' ? 'menu_focus' : posLayout] || { cat: 'md:col-span-2', menu: 'md:col-span-7', cart: 'md:col-span-3', showCat: true, quickActions: false };
    // New design, retail: its side buttons repeat the bar below the menu, so
    // that space goes to the order panel (Tables moves into the bar).

    // New design: options open in the panel over the menu, laid out the way the
    // restaurant chose (all at once, grid, stepped or fullscreen).
    const optionsPanelOpen = newDesign && customizationOpen && !!selectedItem;
    const classicByKeyboard = !newDesign && customizationOpen && !!selectedItem && itemNumbers && byNumber?.fromPopup === false;
    const CartView = newDesign ? POSCartV2 : POSCart;
    const tileColors = { categoryColors: restaurantFetched?.category_colors || restaurant?.category_colors, categories };
    const menuItemOf = (line) => menuItems.find(m => m.id === (line.menu_item_id || line.id));
    const hasOptions = (line) => menuItemOf(line)?.customization_options?.length > 0;
    const cartLineColor = (line) => itemColor(menuItemOf(line) || line, tileColors);
    const orderCounts = optimisticCart.reduce((counts, line) => {
        const id = line.menu_item_id || line.id;
        return { ...counts, [id]: (counts[id] || 0) + line.quantity };
    }, {});
    const renderMenuGrid = () => {
        const props = { filteredItems, searchQuery, onSearchChange: setSearchQuery, onSearchFocus: () => setShowKeyboard(true), onItemClick: handleItemClick, density: !quickSale ? gridDensity : bigScreen || gridDensity === 'comfortable' ? 'quickLarge' : 'quick', textSize: tileTextSize, showNumbers: itemNumbers, categoryImages: restaurant?.category_images || {} };
        return newDesign ? <POSMenuGridV2 {...props} colors={tileColors} orderCounts={orderCounts} loading={menuLoading}
            tools={quickSale && <>{notices}<POSSaleToolsV2 onTables={orderType === 'dine_in' ? () => setViewMode('tables') : null} onLookup={() => setQuickLookupOpen(true)} onCustom={() => setCustomItemOpen(true)} onHeld={() => setHeldDrawerOpen(true)} heldCount={heldOrders.length} /></>} /> : <POSMenuGrid {...props} t={t} />;
    };

    // The quick-actions bar should sit UNDER THE MENU ONLY and stop where the
    // cart panel begins, so the cart can run the full height of the screen.
    // Implemented as a 2-row grid: the cart spans both rows, the bar occupies
    // row 2 across the remaining columns. Width is derived from the cart span so
    // it stays correct across all six POS layouts.
    const cartSpan = parseInt((layoutCols.cart.match(/col-span-(\d+)/) || [])[1] || '3', 10);
    const barSpanClass = {
        1: 'md:col-span-2', 2: 'md:col-span-10', 3: 'md:col-span-9', 5: 'md:col-span-7',
    }[cartSpan] || 'md:col-span-9';
    // Quick Sale: its tools are beside the search, so there is a bar only for buttons that ring a sale.
    const showBar = !quickSale || quickSaleItems.length > 0;
    const fullHeight = showBar ? 'md:row-span-2' : '';
    const columns = !quickSale ? 'md:grid-cols-12'
        : flipped ? 'md:grid-cols-[clamp(280px,24vw,420px)_minmax(0,1fr)_clamp(136px,13vw,210px)]' : 'md:grid-cols-[clamp(136px,13vw,210px)_minmax(0,1fr)_clamp(280px,24vw,420px)]';
    // Flipped (md:order-*): the same columns the other way round. The order panel
    // comes first, so the bar below the menu still falls in row two beside it.

    /**
     * Quick sale: one tap to add the item, a second tap in payment to confirm.
     *
     * Deliberately NOT one-tap-completes-the-sale. A button on the bottom bar
     * that instantly rings a sale and kicks the drawer will get hit by accident,
     * and every mis-tap becomes a phantom order plus a drawer opening with no
     * cash going in - so the till reconciles short with no way to trace why.
     * It also gives no change calculation when a customer hands over more than
     * the exact amount, which is the common case.
     *
     * Landing on the payment screen pre-set to cash keeps almost all the speed
     * (2 taps instead of ~5) while making an accidental tap harmless: the
     * cashier just backs out.
     */
    const handleQuickSale = (quickItem) => {
        const menuItem = menuItems.find(m => m.id === quickItem.menu_item_id);
        if (!menuItem) {
            toast.error('That quick-sale item is no longer on the menu');
            return;
        }
        if (menuItem.is_available === false) {
            toast.error(`${menuItem.name} is marked unavailable`);
            return;
        }
        const posItem = menuItem.pos_price != null ? { ...menuItem, price: menuItem.pos_price } : menuItem;
        onAddItem({ ...posItem, quantity: 1, customizations: {}, specialInstructions: '' });
        // Payment fills in the exact cash once the added item is in the order it is
        // given (see quickSale below): one render earlier the total is still the old one.
        setShowPayment(true, () => setQuickSaleMode(true));
    };

    // Main entry view.
    // Height note: use h-full (not calc(100vh-130px)) - <main> is flex-1 inside a
    // min-h-screen flex column, so it already owns the remaining height. The old
    // hardcoded 130px offset did not match the real header height and left dead
    // white space at the bottom of the POS.
    return (
        <div className={`relative flex flex-col h-full min-h-0 ${t.bg}`}>
            <POSOfflineSyncBanner restaurantId={restaurantId} onForceRefresh={() => { refetchMenuItems(); refetchTables(); }} />

            <div className={isPortrait
                ? 'flex-1 min-h-0 flex flex-col gap-2 overflow-hidden'
                : `flex-1 min-h-0 grid grid-cols-1 ${columns} ${showBar ? 'md:grid-rows-[minmax(0,1fr)_auto]' : 'md:grid-rows-[minmax(0,1fr)]'} gap-3 overflow-hidden`}>
                {optionsPanelOpen ? (
                    <div className={isPortrait ? 'flex-1 min-h-0' : `${barSpanClass} ${flipped ? 'md:order-2' : ''} ${fullHeight} min-h-0`}>
                        <POSItemOptionsPanel layout={posCustomizationLayout} key={editingCartItem?.id || selectedItem.id} item={selectedItem} editing={editingCartItem} color={itemColor(selectedItem, tileColors)} icon={restaurant?.category_images?.[selectedItem.category]}
                            isDark={isDark} keys={itemNumbers} typed={byNumber?.fromPopup === false} onClose={closeCustomization} onConfirm={handleCustomizationConfirm} />
                    </div>
                ) : (<>
                {layoutCols.quickActions && (
                    <div className={`md:col-span-1 ${flipped ? 'md:order-3' : ''} overflow-hidden flex flex-col gap-2`}>
                        <button onClick={() => setViewMode('tables')} className={`flex-1 flex flex-col items-center justify-center py-2 px-2 rounded-xl text-xs font-semibold ${t.itemCard} border text-center transition-colors`}>
                            <Users className="h-4 w-4 mb-1" />
                            Tables
                        </button>
                        <button onClick={() => setCustomItemOpen(true)} className={`flex-1 flex flex-col items-center justify-center py-2 px-2 rounded-xl text-xs font-semibold ${t.itemCard} border text-center transition-colors`}>
                            <PlusCircle className="h-4 w-4 mb-1" />
                            Custom
                        </button>
                        <button onClick={holdOrder} disabled={optimisticCart.length === 0} className={`flex-1 flex flex-col items-center justify-center py-2 px-2 rounded-xl text-xs font-semibold border text-center transition-colors ${isDark ? 'bg-yellow-500/10 hover:bg-yellow-500/20 border-yellow-500/30 text-yellow-400 disabled:opacity-40' : 'bg-yellow-50 hover:bg-yellow-100 border-yellow-200 text-yellow-600 disabled:opacity-40'}`}>
                            <PauseCircle className="h-4 w-4 mb-1" />
                            Hold
                        </button>
                        <button onClick={() => setHeldDrawerOpen(true)} className={`flex-1 flex flex-col items-center justify-center py-2 px-2 rounded-xl text-xs font-semibold ${t.itemCard} border text-center transition-colors relative`}>
                            <PauseCircle className="h-4 w-4 mb-1" />
                            Held
                            {heldOrders.length > 0 && (
                                <span className="absolute -top-1 -right-1 w-4 h-4 bg-accent-500 text-white text-[11px] rounded-full flex items-center justify-center font-bold">{heldOrders.length}</span>
                            )}
                        </button>
                    </div>
                )}
                {layoutCols.isCategoryGrid && !selectedCategory ? (
                    <div data-pos-area="categories" className={isPortrait ? "flex-1 min-h-0 overflow-hidden" : `${layoutCols.menu} ${flipped ? 'md:order-2' : ''} overflow-hidden`}>
                        {newDesign
                            ? <POSCategoryGridV2 categories={categories} onSelectCategory={setSelectedCategory} itemCounts={categoryCounts} categoryImages={restaurant?.category_images || {}} colors={tileColors} />
                            : <POSCategoryGrid categories={categories} onSelectCategory={setSelectedCategory} t={t} isDark={isDark} />}
                    </div>
                ) : (
                    <>
                        {/* h-full + min-h-0: without a height the rail grew to fit every
                            category and the cell clipped it, so long menus
                            (Cart Focus especially) had no way to reach the
                            lower categories. */}
                        {layoutCols.showCat && (
                            <div data-pos-area="categories" className={isPortrait ? "hidden" : `${layoutCols.cat} ${flipped ? 'md:order-3' : ''} overflow-hidden min-h-0 h-full`}>
                                {quickSale
                                    ? <POSCategoryRowsV2 categories={categories} selectedCategory={selectedCategory} onSelect={setSelectedCategory} itemCounts={categoryCounts} popularCount={popular.length} colors={tileColors} />
                                    : newDesign
                                    ? <POSCategoryRailV2 categories={categories} selectedCategory={selectedCategory} onSelect={setSelectedCategory} itemCounts={categoryCounts} categoryImages={restaurant?.category_images || {}} colors={tileColors} narrow={posLayout === 'compact'} />
                                    : <POSCategoryPanel categories={categories} selectedCategory={selectedCategory} onSelect={setSelectedCategory} t={t} itemCounts={categoryCounts} />}
                            </div>
                        )}
                        <div data-pos-area="menu" className={isPortrait ? `flex-1 min-h-0 overflow-hidden ${newDesign ? 'flex flex-col' : ''}` : `${layoutCols.menu} ${flipped ? 'md:order-2' : ''} overflow-hidden`}>
                            {layoutCols.isCategoryGrid && selectedCategory && (
                                <div className={`h-full flex flex-col ${newDesign ? 'gap-3' : ''}`}>
                                    {newDesign ? (
                                        <POSCategoryHeadV2 category={selectedCategory} count={categoryCounts[selectedCategory]} image={restaurant?.category_images?.[selectedCategory]} colors={tileColors} onBack={() => setSelectedCategory('')} />
                                    ) : <button
                                        onClick={() => setSelectedCategory('')}
                                        className="flex items-center gap-2 px-4 py-3 mb-2 font-semibold text-sm rounded-xl transition-colors bg-accent-500 hover:bg-accent-600 text-white"
                                    >
                                        ← Back to Categories
                                    </button>}
                                    <div className="flex-1 min-h-0 overflow-auto">
                                        {renderMenuGrid()}
                                    </div>
                                </div>
                            )}
                            {/* Portrait: the category rail is hidden, so categories
                                become a horizontal chip row above the grid. */}
                            {isPortrait && quickSale && <POSCategoryRowsV2 strip categories={categories} selectedCategory={selectedCategory} onSelect={setSelectedCategory} itemCounts={categoryCounts} colors={tileColors} />}
                            {isPortrait && newDesign && !quickSale && !layoutCols.isCategoryGrid && categories.length > 0 && (
                                <POSCategoryRailV2 strip categories={categories} selectedCategory={selectedCategory} onSelect={setSelectedCategory} itemCounts={categoryCounts} categoryImages={restaurant?.category_images || {}} colors={tileColors} />
                            )}
                            {isPortrait && !newDesign && !layoutCols.isCategoryGrid && categories.length > 0 && (
                                    <div className="flex gap-2 overflow-x-auto pb-2 mb-1 flex-shrink-0 scrollbar-hide">
                                        <button onClick={() => setSelectedCategory('')}
                                            aria-pressed={!selectedCategory}
                                            className={`h-11 px-4 rounded-xl text-sm font-semibold whitespace-nowrap ${!selectedCategory ? 'bg-accent-500 text-white' : t.catBtn}`}>
                                            All
                                        </button>
                                        {categories.map(c => (
                                            <button key={c} onClick={() => setSelectedCategory(c)}
                                                aria-pressed={selectedCategory === c}
                                                className={`h-11 px-4 rounded-xl text-sm font-semibold whitespace-nowrap capitalize ${selectedCategory === c ? 'bg-accent-500 text-white' : t.catBtn}`}>
                                                {c}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            {!layoutCols.isCategoryGrid && (isPortrait && newDesign ? <div className="flex-1 min-h-0">{renderMenuGrid()}</div> : renderMenuGrid())}
                        </div>
                    </>
                )}
                </>)}
                <div data-pos-area="order" className={isPortrait ? `flex-shrink-0 ${newDesign ? (cartOpen ? "h-[60dvh] max-h-[60dvh]" : "max-h-[112px]") : cartOpen ? "max-h-[60dvh]" : "max-h-[96px]"} overflow-hidden flex flex-col gap-2 transition-[max-height] duration-200` : `${layoutCols.cart} ${flipped ? 'md:order-1' : ''} ${fullHeight} min-h-0 overflow-hidden flex flex-col gap-2`}>
                    {(orderType === 'phone_collection' || orderType === 'phone_delivery') && (
                        <button
                            onClick={() => setPhoneDialogOpen(true)}
                            className={`w-full flex items-center justify-between px-4 py-3 rounded-xl border font-semibold text-sm transition-colors ${
                                phoneDetails?.name
                                    ? isDark ? 'bg-green-500/10 border-green-500/30 text-green-400' : 'bg-green-50 border-green-200 text-green-700'
                                    : isDark ? 'bg-accent-500/10 border-accent-500/30 text-accent-400 hover:bg-accent-500/20' : 'bg-accent-50 border-accent-200 text-accent-600 hover:bg-accent-100'
                            }`}
                        >
                            <div className="flex items-center gap-2">
                                <Phone className="h-4 w-4" />
                                {phoneDetails?.name
                                    ? <span>{phoneDetails.name}</span>
                                    : <span>Enter Customer Details</span>
                                }
                            </div>
                            <ChevronRight className="h-4 w-4" />
                        </button>
                    )}
                    {/* Portrait: the cart is collapsed to a summary bar by default.
                        A permanent cart column on a narrow screen leaves neither
                        the menu nor the cart usable, and in portrait staff are
                        choosing items most of the time and reviewing the order
                        occasionally - not watching both at once. */}
                    {isPortrait && (
                        <button
                            type="button"
                            onClick={() => setCartOpen(o => !o)}
                            aria-expanded={cartOpen}
                            aria-label={cartOpen ? 'Collapse the order' : 'Expand the order'}
                            className={`w-full h-14 flex-shrink-0 rounded-2xl border ${t.panel} flex items-center justify-between px-4`}
                        >
                            <span className={`${t.text} font-bold text-sm`}>
                                {optimisticCart.length} item{optimisticCart.length === 1 ? '' : 's'}
                            </span>
                            <span className="flex items-center gap-2">
                                <span className={`${t.text} text-xl font-bold tabular-nums`}>{money(cartTotal)}</span>
                                <ChevronUp className={`h-5 w-5 ${t.textSub} transition-transform ${cartOpen ? '' : 'rotate-180'}`} />
                            </span>
                        </button>
                    )}
                    {!(newDesign && isPortrait && !cartOpen) && <CartView
                        {...(newDesign ? { canEdit: hasOptions, colorOf: cartLineColor, locked: optionsPanelOpen, oneLine: quickSale, onHold: holdOrder } : {})}
                        t={t} isDark={isDark}
                        optimisticCart={optimisticCart} cartTotal={cartTotal} orderType={orderType}
                        selectedTable={selectedTable} tables={tables}
                        onRemoveItem={onRemoveItem}
                        onEditItem={handleEditCartItem}
                        onUpdateQuantity={handleQuantityChange}
                        onClearCart={onClearCart}
                        onSelectTable={(table) => table === null ? setSelectedTable(null) : setTableSelectionOpen(true)}
                        onAddToTable={() => handleAddToTable(selectedTable)}
                        onCharge={() => setShowPayment(true)}
                        isAddingToTable={isAddingToTable}
                        discount={discount}
                        restaurant={restaurant}
                    />}
                </div>
                {/* Quick actions live INSIDE the grid, in row 2, spanning every
                    column except the cart - so the bar stops at the cart edge and
                    the cart panel runs the full height of the screen. Compact
                    heights because these are occasional-use utilities, not the
                    primary ordering surface. */}
                {newDesign && !optionsPanelOpen && showBar && (
                    <POSQuickBarV2 salesOnly={quickSale} className={`${barSpanClass} ${flipped ? 'md:order-4' : ''}`} showTables={orderType === 'dine_in' || posLayout === 'retail'} onTables={() => setViewMode('tables')} onLookup={() => setQuickLookupOpen(true)} onCustom={() => setCustomItemOpen(true)}
                        onHold={holdOrder} canHold={optimisticCart.length > 0} onHeld={() => setHeldDrawerOpen(true)} heldCount={heldOrders.length}
                        quickSaleItems={quickSaleItems} menuItems={menuItems} onQuickSale={handleQuickSale} />
                )}
                {!newDesign && <div className={`${barSpanClass} ${flipped ? 'md:order-4' : ''} ${t.bottomBar} rounded-2xl border p-1.5 flex items-center gap-1.5 flex-shrink-0`}>
                {orderType === 'dine_in' && (
                    <button onClick={() => setViewMode('tables')} className={`h-11 px-3 ${t.floorBack} border font-semibold text-xs rounded-xl flex items-center gap-2 transition-colors`}>
                        <Users className="h-4 w-4" /> Tables
                    </button>
                )}
                <button onClick={() => setQuickLookupOpen(true)} className={`h-11 px-3 ${isDark ? 'bg-blue-500/10 hover:bg-blue-500/20 border-blue-500/30 text-blue-400' : 'bg-blue-50 hover:bg-blue-100 border-blue-200 text-blue-600'} border font-semibold text-xs rounded-xl flex items-center gap-2 transition-colors`}>
                    <Zap className="h-4 w-4" /> Item #
                </button>
                <button onClick={() => setCustomItemOpen(true)} className={`h-11 px-3 ${isDark ? 'bg-white/5 hover:bg-white/10 border-white/[0.08] text-gray-300' : 'bg-gray-100 hover:bg-gray-200 border-gray-200 text-gray-600'} border font-semibold text-xs rounded-xl flex items-center gap-2 transition-colors`}>
                    <PlusCircle className="h-4 w-4" /> Custom Item
                </button>
                <button
                    onClick={holdOrder}
                    disabled={optimisticCart.length === 0}
                    className={`h-11 px-3 ${isDark ? 'bg-yellow-500/10 hover:bg-yellow-500/20 border-yellow-500/30 text-yellow-400 disabled:opacity-40' : 'bg-yellow-50 hover:bg-yellow-100 border-yellow-200 text-yellow-600 disabled:opacity-40'} border font-semibold text-xs rounded-xl flex items-center gap-2 transition-colors`}
                >
                    <PauseCircle className="h-4 w-4" /> Hold
                </button>
                <button
                    onClick={() => setHeldDrawerOpen(true)}
                    className={`h-11 px-3 relative ${isDark ? 'bg-white/5 hover:bg-white/10 border-white/[0.08] text-gray-300' : 'bg-gray-100 hover:bg-gray-200 border-gray-200 text-gray-600'} border font-semibold text-xs rounded-xl flex items-center gap-2 transition-colors`}
                >
                    <PauseCircle className="h-4 w-4" /> Held Orders
                    {heldOrders.length > 0 && (
                        <span className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-accent-500 text-white text-[11px] font-bold rounded-full flex items-center justify-center">
                            {heldOrders.length}
                        </span>
                    )}
                </button>

                {/* Quick sale buttons. Separated from the utilities to their left,
                    because these ring a sale rather than manipulate the current
                    order - a mis-tap here costs more than a mis-tap on 'Hold'. */}
                {quickSaleItems.length > 0 && (
                    <>
                        <div className={`w-px h-8 mx-1 ${isDark ? 'bg-white/10' : 'bg-gray-200'}`} aria-hidden="true" />
                        {quickSaleItems.map(qs => {
                            const menuItem = menuItems.find(m => m.id === qs.menu_item_id);
                            const price = menuItem.pos_price != null ? menuItem.pos_price : menuItem.price;
                            return (
                                <button
                                    key={qs.menu_item_id}
                                    onClick={() => handleQuickSale(qs)}
                                    title={`Quick sale: ${menuItem.name} — adds the item and opens payment`}
                                    className="h-11 px-3 bg-emerald-600/90 hover:bg-emerald-600 active:bg-emerald-700 text-white border border-emerald-500/40 font-semibold text-xs rounded-xl flex items-center gap-1.5 transition-colors"
                                >
                                    <Zap className="h-3.5 w-3.5" />
                                    <span className="max-w-[90px] truncate">{qs.label || menuItem.name}</span>
                                    <span className="tabular-nums opacity-90">{money(Number(price))}</span>
                                </button>
                            );
                        })}
                    </>
                )}
                </div>}
            </div>


            <ItemNumberStrip typed={typedNumber} error={numberError} items={itemNumbers ? [...menuItems, ...offSaleItems] : NO_ITEMS} isDark={isDark} v2={newDesign} flipped={flipped} />

            {/* The classic design's own option screens have no keyboard control: an item
                typed by number opens the new panel there, as a pop-up. */}
            {classicByKeyboard && (
                <Dialog open onOpenChange={(open) => { if (!open) closeCustomization(); }}>
                    <DialogContent aria-describedby={undefined} data-pos-v2={isDark ? 'dark' : 'light'}
                        onOpenAutoFocus={(e) => { e.preventDefault(); e.currentTarget.focus(); }}   // not the close button: its outline looked like a second mark
                        className="outline-none pos-sheet bg-pos-surface border-pos-line text-pos-text max-w-4xl w-[94vw] h-[84dvh] p-0 overflow-hidden flex flex-col [&>button]:hidden">
                        <DialogTitle className="sr-only">Options for {selectedItem.name}</DialogTitle>
                        <POSItemOptionsPanel layout={posCustomizationLayout === 'fullscreen' ? 'stepped' : posCustomizationLayout} key={selectedItem.id} item={selectedItem} color={itemColor(selectedItem, tileColors)}
                            icon={restaurant?.category_images?.[selectedItem.category]} isDark={isDark} keys typed onClose={closeCustomization} onConfirm={handleCustomizationConfirm} />
                    </DialogContent>
                </Dialog>
            )}

            {selectedItem && !newDesign && !classicByKeyboard && (() => {
                const props = {
                    item: selectedItem,
                    open: customizationOpen,
                    onClose: closeCustomization,
                    onConfirm: handleCustomizationConfirm,
                    posTheme,
                    isEditing: !!editingCartItem,
                    initialCustomizations: editingCartItem?.customizations || null,
                    initialSpecialInstructions: editingCartItem?.specialInstructions || '',
                    initialIsMeal: !!editingCartItem?.isMeal,
                    initialMealCustomizations: editingCartItem?.mealCustomizations || null,
                };
                if (posCustomizationLayout === 'stepped') return <POSItemCustomizationV2 {...props} />;
                if (posCustomizationLayout === 'grid') return <POSItemCustomizationGrid {...props} />;
                if (posCustomizationLayout === 'fullscreen') return <POSItemCustomizationFullscreen {...props} />;
                return <POSItemCustomization {...props} />;
            })()}

            <TableSelectionDialog open={tableSelectionOpen} onClose={() => setTableSelectionOpen(false)} tables={tables} selectedTable={selectedTable} onSelectTable={(table) => setSelectedTable(table)} />
            <CustomItemDialog open={customItemOpen} onClose={() => setCustomItemOpen(false)} onAdd={(item) => onAddItem(item)} restaurantId={restaurantId} posTheme={posTheme} />
            <PhoneOrderDialog
                open={phoneDialogOpen}
                onClose={() => setPhoneDialogOpen(false)}
                orderType={orderType}
                onOrderTypeChange={setOrderType}
                isDark={isDark}
                restaurantId={restaurantId}
                onDetailsChange={setPhoneDetails}
            />
            <HeldOrdersDrawer
                open={heldDrawerOpen}
                onClose={() => setHeldDrawerOpen(false)}
                heldOrders={heldOrders}
                onRecall={recallOrder}
                onDelete={deleteHeldOrder}
                onUpdate={updateHeldOrder}
                isDark={isDark}
                t={t}
            />

            <QuickItemLookupDialog
                open={quickLookupOpen}
                onClose={() => setQuickLookupOpen(false)}
                menuItems={[...menuItems, ...offSaleItems]}
                onItemFound={handleQuickItemFound}
                isDark={isDark}
            />

            {showKeyboard && (
                <OnScreenKeyboard onKeyPress={(key) => setSearchQuery(p => p + key)} onBackspace={() => setSearchQuery(p => p.slice(0, -1))} onSpace={() => setSearchQuery(p => p + ' ')} onClose={() => setShowKeyboard(false)} isDark={isDark} />
            )}
            {paymentOverrideDialog}
        </div>
    );
}