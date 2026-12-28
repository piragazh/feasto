import React, { useState, useEffect, useRef } from 'react';
import { base44 } from '@/api/base44Client';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { printerManager } from '@/components/restaurant/PrinterService';
import { printWithCentralizedConfig } from '@/lib/printUtils';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CheckCircle, XCircle, Clock, Phone, MapPin, Printer, Eye, Search, Filter, ChevronDown, ChevronUp, User, BadgeCheck } from 'lucide-react';
import PrintFallbackDialog from '@/components/restaurant/PrintFallbackDialog';
import { formatUKTime } from '@/lib/ukDateUtils';
import { useRestaurantTimeZone } from '@/lib/useRestaurantTimeZone';
import { toast } from 'sonner';
import { motion } from 'framer-motion';
import RejectOrderDialog from './RejectOrderDialog';
import { giveBackText, tellsCustomer } from '@/lib/cancel-money';
import DriverLocationMap from '@/components/driver/DriverLocationMap';
import { staffErrorMessage } from '@/lib/function-errors';
import UberPushWarning from '@/components/pos/UberPushWarning';
import { kitchenStage } from '@/lib/kds-board';
import { useMoney } from '@/lib/MoneyContext';

// ── Canonical visibility helper ──────────────────────────────────────────
// Maps kiosk (order_status) and legacy (status) to unified operational state
const getOrderOperationalStatus = (order) => {
    if (order.order_source === 'kiosk') {
        // Kiosk uses order_status for operational progression
        return order.order_status || order.status || 'unknown';
    }
    // Legacy/online/pos use status field
    return order.status || 'unknown';
};

const BULK_DONE = { confirmed: 'accepted', preparing: 'being prepared', out_for_delivery: 'sent out', ready_for_collection: 'ready for collection', delivered: 'delivered', collected: 'collected', cancelled: 'cancelled' };

export default function LiveOrders({ restaurantId, onOrderUpdate }) {
    const { money } = useMoney();
    const restaurantTimeZone = useRestaurantTimeZone(restaurantId);
    const [rejectingOrder, setRejectingOrder] = useState(null);
    const [printFallback, setPrintFallback] = useState(null); // { order, restaurant, config, errorMessage }
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');
    const [orderTypeFilter, setOrderTypeFilter] = useState('all');
    const [sourceFilter, setSourceFilter] = useState('all'); // 'all' | 'kiosk' | 'other' | 'unpaid_kiosk'
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');
    const [selectedOrders, setSelectedOrders] = useState([]);
    const [showFilters, setShowFilters] = useState(false);
    const [currentUser, setCurrentUser] = useState(null);
    const queryClient = useQueryClient();
    const prevOrderIds = useRef(new Set());
    const printedOrderIds = useRef(new Set()); // Guard: track orders already sent to printer
    const restaurantRef = useRef(null);
    const printOrderDetailsRef = useRef(null);

    // Load current user to check role for payment confirmation
    useEffect(() => {
        base44.auth.me().then(user => setCurrentUser(user)).catch(() => {});
    }, []);

    // Load restaurant config once so auto-print can reference it
    useEffect(() => {
        base44.entities.Restaurant.filter({ id: restaurantId }).then(([r]) => {
            if (r) {
                restaurantRef.current = r;
                // Auto-connect all configured bluetooth printers
                const cfg = r.printer_config || {};
                const centralized = cfg.centralized_printers || [];
                const services = [printerManager.printerA, printerManager.printerB];
                centralized.forEach((p, i) => {
                    if (p.connection_type === 'bluetooth' && p.bluetooth_printer?.id && services[i]) {
                        services[i].printerInfo = p.bluetooth_printer;
                        services[i].tryAutoConnect().catch(() => {});
                    }
                });
                // Legacy fallback
                if (!centralized.length) {
                    if (cfg.bluetooth_printer?.id) printerManager.printerA.tryAutoConnect().catch(() => {});
                    if (cfg.printer_b_config?.bluetooth_printer?.id) printerManager.printerB.tryAutoConnect().catch(() => {});
                }
            }
        }).catch(() => {});
    }, [restaurantId]);

    const { data: allOrders = [], isLoading } = useQuery({
        queryKey: ['live-orders', restaurantId],
        queryFn: async () => {
            // Fetch both legacy status-based orders AND kiosk order_status-based orders.
            // Kiosk orders keep status='pending' while progressing via order_status,
            // so we must include them explicitly to avoid them vanishing mid-lifecycle.
            const [legacyOrders, kioskOrders] = await Promise.all([
                base44.entities.Order.filter({
                    restaurant_id: restaurantId,
                    status: { $in: ['pending', 'confirmed', 'preparing', 'out_for_delivery', 'ready_for_collection'] },
                }, '-created_date'),
                base44.entities.Order.filter({
                    restaurant_id: restaurantId,
                    order_source: 'kiosk',
                    order_status: { $in: ['new', 'confirmed', 'preparing', 'ready'] },
                }, '-created_date'),
            ]);
            // Deduplicate by id (kiosk orders with status=pending will appear in both)
            const seen = new Set();
            const merged = [];
            for (const o of [...legacyOrders, ...kioskOrders]) {
                if (!seen.has(o.id)) { seen.add(o.id); merged.push(o); }
            }
            merged.sort((a, b) => new Date(b.created_date) - new Date(a.created_date));
            return merged;
        },
        refetchInterval: 15000,
    });

    const needDriver = allOrders.filter(o => o.order_type === 'delivery' && !o.driver_id && ['preparing', 'out_for_delivery'].includes(o.status)).map(o => o.id).join();
    const { data: availableDrivers = [] } = useQuery({
        queryKey: ['available-drivers', restaurantId],
        // Only while there is a delivery to give away. It ran every 30 seconds all day, on
        // every open screen, also in shops with no drivers - and each run costs credits.
        enabled: !!needDriver,
        queryFn: async () => {
            // This restaurant's drivers only, via the server
            const response = await base44.functions.invoke('manageDrivers', { action: 'list', restaurantId });
            return (response?.data || response)?.drivers || [];
        },
        select: (all) => all.filter(d => d.is_available),
        // A shop with no drivers has nothing to wait for.
        refetchInterval: (query) => (query.state.data?.length === 0 ? false : 60000),
        retry: false,
    });
    // Another order to give away: who is free may have changed since the last look.
    useEffect(() => {
        if (needDriver && queryClient.getQueryData(['available-drivers', restaurantId])?.length) queryClient.invalidateQueries({ queryKey: ['available-drivers', restaurantId] });
    }, [needDriver, restaurantId, queryClient]);
    // A driver has taken it but not collected it: put it back for someone else.
    const takeOffDriverMutation = useMutation({
        mutationFn: async (orderId) => base44.functions.invoke('manageDrivers', { action: 'takeOffDriver', restaurantId, orderId }),
        onError: (error) => toast.error(staffErrorMessage(error, 'That did not work. Please try again.')),
        onSettled: () => { queryClient.invalidateQueries({ queryKey: ['live-orders', restaurantId] }); queryClient.invalidateQueries({ queryKey: ['available-drivers', restaurantId] }); },
    });

    // ── Auto-print new orders ──────────────────────────────────────────────
    useEffect(() => {
        if (!allOrders.length) return;
        const newIds = new Set(allOrders.map(o => o.id));
        // Include kiosk 'new' orders (use order_status) AND legacy 'pending' orders (use status)
        const brandNew = allOrders.filter(o =>
            !prevOrderIds.current.has(o.id) &&
            (o.status === 'pending' || (o.order_source === 'kiosk' && o.order_status === 'new'))
        );

        if (brandNew.length > 0 && prevOrderIds.current.size > 0) {
            const r = restaurantRef.current;
            const cfg = r?.printer_config || {};
            const centralized = cfg.centralized_printers || [];
            const shouldAutoPrint = centralized.some(p => p.auto_print) || cfg.auto_print;
            if (shouldAutoPrint && r) {
                brandNew.forEach(order => {
                    // Dedup guard: skip if already printed (e.g. via _printAfter on Accept)
                    if (printedOrderIds.current.has(order.id)) return;
                    printedOrderIds.current.add(order.id);
                    autoPrintOrder(order, r);
                });
            }
        }

        prevOrderIds.current = newIds;
    }, [allOrders]);

    // Determine order channel for printer routing
    const getOrderChannel = (order) => {
        if (order.order_source === 'kiosk') return 'kiosk_order';
        if (order.order_source === 'pos') return 'pos_order';
        if (order.order_type === 'dine_in') return 'pos_order';
        if (order.order_type === 'collection' || order.order_type === 'takeaway') return 'online_order';
        return 'online_order';
    };

    // Is this a kiosk order awaiting manual payment confirmation?
    const isKioskAwaitingPayment = (order) =>
        order.order_source === 'kiosk' &&
        order.payment_method === 'pay_at_counter' &&
        order.payment_status === 'pending_payment';

    // Can current user confirm kiosk payments? (role check)
    const canConfirmPayment = (user) => {
        if (!user) return false;
        const allowedRoles = ['admin', 'manager', 'cashier', 'waiter', 'kitchen_staff'];
        return allowedRoles.includes(user.role);
    };

    // Auto-print using centralized printer config with channel routing.
    // All errors are caught — failure does not disrupt live order flow.
    // The fallback shows the PrintFallbackDialog; we do NOT recursively call
    // printOrderDetails here because that would cause a double-print loop.
    const autoPrintOrder = async (order, restaurant) => {
        const channel = getOrderChannel(order);
        const config = restaurant?.printer_config || {};
        const centralized = config.centralized_printers || [];
        await printWithCentralizedConfig(order, restaurant, channel, () => {
            const fallbackCfg = centralized.length > 0 ? { ...config, ...centralized[0] } : config;
            setPrintFallback({
                order,
                restaurant,
                config: fallbackCfg,
                errorMessage: 'No printer connected for auto-print. Here is the order for manual reference.',
            });
        });
    };

    const confirmKioskPaymentMutation = useMutation({
        mutationFn: async (orderId) => {
            // Role check before calling backend
            if (!canConfirmPayment(currentUser)) {
                throw new Error(`Role '${currentUser?.role || 'guest'}' cannot confirm payments`);
            }
            // Call hardened backend function with strict validation
            const response = await base44.functions.invoke('confirmKioskPayment', {
                order_id: orderId,
            });
            return response?.data || response;
        },
        onMutate: async (orderId) => {
            // Optimistic update: mark order as payment_confirmed in cache
            await queryClient.cancelQueries({ queryKey: ['live-orders', restaurantId] });
            const previous = queryClient.getQueryData(['live-orders', restaurantId]);
            
            queryClient.setQueryData(['live-orders', restaurantId], (old) => 
                old.map(o => 
                    o.id === orderId 
                        ? { ...o, payment_status: 'payment_confirmed' }
                        : o
                )
            );
            return { previous };
        },
        onSuccess: (data) => {
            queryClient.invalidateQueries(['live-orders']);
            toast.success(`✓ Payment confirmed for order ${data.order_number}`);
            if (data.order_id) {
                // Use ref to avoid stale closure; delay to let invalidation settle
                setTimeout(() => printOrderDetailsRef.current?.(data.order_id), 500);
            }
            if (onOrderUpdate) onOrderUpdate();
        },
        onError: (error, orderId, context) => {
            // Rollback optimistic update on error
            if (context?.previous) {
                queryClient.setQueryData(['live-orders', restaurantId], context.previous);
            }
            const message = staffErrorMessage(error, 'Failed to confirm payment');
            toast.error(message);
            console.error('[confirmKioskPayment] Error:', message);
        },
    });

    // Filter orders (with canonical status mapping)
    const orders = allOrders.filter(order => {
        if (searchQuery) {
            const query = searchQuery.toLowerCase();
            const matchesSearch = 
                order.phone?.toLowerCase().includes(query) ||
                order.delivery_address?.toLowerCase().includes(query) ||
                order.order_number?.toLowerCase().includes(query) ||
                order.id?.toLowerCase().includes(query) ||
                order.guest_name?.toLowerCase().includes(query) ||
                order.guest_email?.toLowerCase().includes(query);
            if (!matchesSearch) return false;
        }

        // Status filter: use canonical helper to work with both kiosk and legacy models
        if (statusFilter !== 'all') {
            const operationalStatus = getOrderOperationalStatus(order);
            if (operationalStatus !== statusFilter) return false;
        }

        if (orderTypeFilter !== 'all' && order.order_type !== orderTypeFilter) return false;
        
        // Source-based filtering
        if (sourceFilter === 'unpaid_kiosk' && !(order.order_source === 'kiosk' && order.payment_status === 'pending_payment')) return false;
        if (sourceFilter === 'kiosk' && order.order_source !== 'kiosk') return false;
        if (sourceFilter === 'other' && order.order_source === 'kiosk') return false;

        if (dateFrom) {
            const orderDate = new Date(order.created_date);
            const fromDate = new Date(dateFrom);
            if (orderDate < fromDate) return false;
        }
        if (dateTo) {
            const orderDate = new Date(order.created_date);
            const toDate = new Date(dateTo);
            toDate.setHours(23, 59, 59, 999);
            if (orderDate > toDate) return false;
        }

        return true;
    });

    const bulkUpdateStatus = useMutation({
        mutationFn: async ({ orderIds, newStatus }) => {
            const response = await base44.functions.invoke('bulkUpdateOrderStatus', {
                order_ids: orderIds,
                new_status: newStatus,
            });
            return response?.data || response;
        },
        onSuccess: async (data, { orderIds, newStatus }) => {
            queryClient.invalidateQueries(['live-orders']);
            // Customer updates are sent server-side by the status-change workflow (notifyDispatch).

            toast.success(`${data.updated_count} orders: ${BULK_DONE[newStatus] || 'updated'}`);
            setSelectedOrders([]);
            if (onOrderUpdate) onOrderUpdate();
        },
        onError: (error) => {
            const message = staffErrorMessage(error, 'Failed to update orders');
            toast.error(message);
            console.error('[bulkUpdateStatus] Error:', message);
        },
    });

    const updateOrderMutation = useMutation({
        mutationFn: async ({ orderId, status, rejection_reason, notify = true, _printAfter = false }) => {
            // SECURITY: Route through hardened backend function with role checks
            const response = await base44.functions.invoke('updateOrderStatus', {
                order_id: orderId,
                new_status: status,
                rejection_reason: rejection_reason || undefined,
            });
            return response?.data || response;
        },
        onSuccess: async (data, { orderId, status, rejection_reason, notify = true, _printAfter = false }) => {
            queryClient.invalidateQueries(['live-orders']);
            // No customer notification here: updateOrderStatus already sends it server-side
            // (sendNotificationFromTemplate). Sending it from the browser too texted customers twice.

            // Print receipt after order is confirmed in the database.
            // Mark as printed BEFORE firing so the auto-print useEffect skips it.
            if (_printAfter) {
                printedOrderIds.current.add(orderId);
                setTimeout(() => printOrderDetailsRef.current?.(orderId), 300);
            }
            
            if (onOrderUpdate) onOrderUpdate();
        },
        onError: (error) => {
            const message = staffErrorMessage(error, 'Failed to update order');
            toast.error(message);
            console.error('[updateOrderStatus] Error:', message);
        },
    });

    // Customer status messages are sent server-side by the status-change workflow
    // (notifyDispatch). The browser-side sender that used to live here was removed 6 Dec 2026.

    const handleAccept = (orderId) => {
        // Print is triggered in onSuccess callback of updateOrderMutation to ensure
        // the order is confirmed before the receipt is sent to the printer.
        updateOrderMutation.mutate({ orderId, status: 'confirmed', _printAfter: true });
        toast.success('Order accepted! Preparing...');
    };

    const handleReject = async (order, reason) => {
        try {
            const response = await base44.functions.invoke('rejectOrderWithRefund', {
                order_id: order.id,
                rejection_reason: reason,
            });
            const result = response?.data;
            queryClient.invalidateQueries(['live-orders']);
            // rejectOrderWithRefund notifies the customer server-side - not again from here.
            if (onOrderUpdate) onOrderUpdate();
            if (result?.refunded) {
                toast.success('Order rejected and refund issued automatically');
            } else if (result?.requires_manual_action) {
                toast.error(result?.message || 'Order rejected but refund needs manual review');
            } else {
                const giveBack = giveBackText(order, money);
                if (giveBack) toast.warning(`Order cancelled. ${giveBack}`, { duration: 30000, closeButton: true });
                else toast.success(tellsCustomer(order) ? 'Order cancelled and customer notified' : 'Order cancelled');
            }
        } catch (error) {
            const message = staffErrorMessage(error, 'Failed to reject order');
            toast.error(message);
            console.error('[handleReject] Error:', message);
        }
    };

    const assignDriverMutation = useMutation({
        mutationFn: async ({ orderId, driverId }) => {
            // SECURITY: Route through hardened backend function with role checks
            const response = await base44.functions.invoke('assignOrderDriver', {
                orderId,
                driverId,
                restaurantId,
            });
            return response?.data || response;
        },
        onSuccess: (data) => {
            queryClient.invalidateQueries(['live-orders']);
            queryClient.invalidateQueries(['available-drivers']);
            toast.success(`Driver ${data.driver_name} assigned - Order dispatched`);
            if (onOrderUpdate) onOrderUpdate();
        },
        onError: (error) => {
            const message = staffErrorMessage(error, 'Failed to assign driver');
            toast.error(message);
            console.error('[assignDriver] Error:', message);
        },
    });

    const handleStatusChange = async (orderId, newStatus) => {
        // When delivered/collected, record actual delivery time and free up driver
        if (newStatus === 'delivered' || newStatus === 'collected') {
            const order = allOrders.find(o => o.id === orderId);
            // The driver is freed by the server (updateOrderStatus) once nothing else is in their bag.
            // SECURITY: Use backend function (extraFields no longer supported, only status + rejection_reason)
            updateOrderMutation.mutate({ orderId, status: newStatus });
            const statusLabels = { delivered: 'Order delivered', collected: 'Order collected' };
            toast.success(`${statusLabels[newStatus]} - Customer notified`);
            return;
        }

        if (newStatus === 'out_for_delivery') {
            // Auto-assign first available driver if present, and calculate ETA
            try {
                // Auto-assign one of THIS restaurant's free drivers, through the hardened
                // server function (role check, audit, ETA, customer SMS). It also moves
                // the order to out-for-delivery, so there is nothing more to do here.
                const free = (availableDrivers || []).filter(d => !d.current_order_id);
                if (free.length > 0) {
                    await base44.functions.invoke('assignOrderDriver', {
                        orderId,
                        driverId: free[0].id,
                        restaurantId,
                    });
                    queryClient.invalidateQueries(['live-orders']);
                    queryClient.invalidateQueries(['available-drivers']);
                    toast.success(`Order dispatched with ${free[0].full_name}`);
                    if (onOrderUpdate) onOrderUpdate();
                    return;
                }
            } catch (e) {
                console.error('Driver auto-assign / ETA failed:', e);
            }
        }
        
        // SECURITY: Use backend function — works with both status (legacy) and order_status (kiosk) fields
        updateOrderMutation.mutate({ orderId, status: newStatus });
        const statusLabels = {
            confirmed: 'Order accepted',
            preparing: 'Preparing order',
            out_for_delivery: 'Order sent out',
            ready_for_collection: 'Order ready for collection',
            ready: 'Order ready for collection',
            delivered: 'Order delivered',
            collected: 'Order collected'
        };
        toast.success(`${statusLabels[newStatus] || newStatus} - Customer notified via SMS`);
    };

    const printOrderDetails = async (orderId) => {
        // Always fetch fresh from DB — do NOT rely on the React Query cache here.
        // When called from onSuccess (after accept/confirm), the cache may still hold
        // the pre-update order object (status=pending) even after invalidation fires.
        let order = null;
        try {
            const fresh = await base44.entities.Order.filter({ id: orderId });
            order = fresh?.[0];
        } catch {}
        // Fall back to cache only if DB fetch fails
        if (!order) order = allOrders.find(o => o.id === orderId);
        if (!order) return;

        // Use cached restaurant or fetch fresh
        let restaurant = restaurantRef.current;
        if (!restaurant) {
            const restaurants = await base44.entities.Restaurant.filter({ id: restaurantId });
            restaurant = restaurants?.[0];
            restaurantRef.current = restaurant;
        }

        const channel = getOrderChannel(order);
        const config = restaurant?.printer_config || {};
        const centralized = config.centralized_printers || [];

        const result = await printWithCentralizedConfig(order, restaurant, channel, () => {
            // Fallback: show order dialog when no printer available
            const fallbackCfg = centralized.length > 0 ? { ...config, ...centralized[0] } : config;
            setPrintFallback({
                order,
                restaurant,
                config: fallbackCfg,
                errorMessage: 'No printer is connected or reachable. Here is the order for manual reference.',
            });
        });

        if (result.printed.length > 0) {
            toast.success(`Printed via ${result.printed.map(p => p.name).join(', ')}`);
        } else if (result.failed.length > 0) {
            toast.error(`Print failed: ${result.failed[0].error}`);
        }
    };



    // Keep ref always pointing to latest printOrderDetails
    useEffect(() => { printOrderDetailsRef.current = printOrderDetails; });

    const getStatusColor = (status) => {
        const colors = {
            // Legacy status values
            pending: 'bg-yellow-100 text-yellow-800',
            confirmed: 'bg-blue-100 text-blue-800',
            preparing: 'bg-purple-100 text-purple-800',
            out_for_delivery: 'bg-orange-100 text-orange-800',
            ready_for_collection: 'bg-green-100 text-green-800',
            // Kiosk order_status values (map to compatible colors)
            new: 'bg-gray-100 text-gray-800',
            ready: 'bg-green-100 text-green-800',
            completed: 'bg-green-100 text-green-800',
            collected: 'bg-green-100 text-green-800',
        };
        return colors[status] || 'bg-gray-100 text-gray-800';
    };

    const handleSelectAll = (checked) => {
        setSelectedOrders(checked ? orders.map(o => o.id) : []);
    };

    const handleSelectOrder = (orderId, checked) => {
        if (checked) {
            setSelectedOrders([...selectedOrders, orderId]);
        } else {
            setSelectedOrders(selectedOrders.filter(id => id !== orderId));
        }
    };

    const clearFilters = () => {
        setSearchQuery('');
        setStatusFilter('all');
        setOrderTypeFilter('all');
        setSourceFilter('all');
        setDateFrom('');
        setDateTo('');
    };

    // Sort orders: unpaid kiosk first, then by operational status, then by age
    const sortedOrders = React.useMemo(() => {
        const sorted = [...orders];
        sorted.sort((a, b) => {
            // Priority 1: Unpaid kiosk orders at top (highest visibility for staff)
            const aUnpaidKiosk = a.order_source === 'kiosk' && a.payment_status === 'pending_payment' ? 0 : 1;
            const bUnpaidKiosk = b.order_source === 'kiosk' && b.payment_status === 'pending_payment' ? 0 : 1;
            if (aUnpaidKiosk !== bUnpaidKiosk) return aUnpaidKiosk - bUnpaidKiosk;

            // Priority 2: Pending/new orders (awaiting action) — use canonical helper
            const statusPriority = { 'new': 0, 'pending': 0, 'confirmed': 1, 'preparing': 2, 'ready': 3, 'ready_for_collection': 3, 'out_for_delivery': 3, 'completed': 4, 'collected': 4, 'cancelled': 5 };
            const aStatus = getOrderOperationalStatus(a);
            const bStatus = getOrderOperationalStatus(b);
            const aPriority = statusPriority[aStatus] ?? 4;
            const bPriority = statusPriority[bStatus] ?? 4;
            if (aPriority !== bPriority) return aPriority - bPriority;

            // Priority 3: Oldest first (most urgent)
            return new Date(a.created_date) - new Date(b.created_date);
        });
        return sorted;
    }, [orders]);

    if (isLoading) {
        return <div className="text-center py-8">Loading orders...</div>;
    }

    return (
        <div>
            {/* Which orders, search and filters */}
            <Card className="mb-4 shadow-none rounded-xl">
                <CardContent className="p-3 sm:p-4">
                    <div className="space-y-3">
                        <div role="group" aria-label="Show" className="flex gap-2 flex-wrap">
                            {[
                                { key: 'all', label: 'All orders' },
                                { key: 'unpaid_kiosk', label: 'Unpaid kiosk', count: allOrders.filter(o => o.order_source === 'kiosk' && o.payment_status === 'pending_payment').length, urgent: true },
                                { key: 'kiosk', label: 'Kiosk', count: allOrders.filter(o => o.order_source === 'kiosk').length },
                                { key: 'other', label: 'Online and other' },
                            ].map(tab => {
                                const current = sourceFilter === tab.key;
                                return (
                                    <button
                                        key={tab.key}
                                        type="button"
                                        aria-pressed={current}
                                        onClick={() => setSourceFilter(tab.key)}
                                        className={`h-11 px-4 rounded-lg text-sm font-semibold border transition-colors ${
                                            current ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'
                                        }`}
                                    >
                                        {tab.label}
                                        {tab.count !== undefined && (
                                            <span className={`ml-2 text-xs tabular-nums px-1.5 py-0.5 rounded-full ${
                                                tab.urgent && tab.count > 0 ? 'bg-red-600 text-white' : current ? 'bg-white/20' : 'bg-gray-100 text-gray-600'
                                            }`}>
                                                {tab.count}
                                            </span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>

                        <div className="flex gap-2">
                            <div className="relative flex-1 min-w-0">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-500" />
                                <Input
                                    type="search"
                                    aria-label="Search orders"
                                    placeholder="Search by phone, address, order number or name"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    className="pl-9 h-11 rounded-lg shadow-none"
                                />
                            </div>
                            <Button variant="outline" aria-label="Filters" aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)} className="rounded-lg shadow-none">
                                <Filter />
                                <span className="hidden sm:inline">Filters</span>
                                {showFilters ? <ChevronUp /> : <ChevronDown />}
                            </Button>
                        </div>

                        {showFilters && (
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t">
                                <div>
                                    <label className="text-sm font-medium mb-2 block">Status</label>
                                    <Select value={statusFilter} onValueChange={setStatusFilter}>
                                        <SelectTrigger>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="all">All Status</SelectItem>
                                            <SelectItem value="pending">Pending</SelectItem>
                                            <SelectItem value="confirmed">Confirmed</SelectItem>
                                            <SelectItem value="preparing">Preparing</SelectItem>
                                            <SelectItem value="out_for_delivery">Out for Delivery</SelectItem>
                                            <SelectItem value="ready_for_collection">Ready for Collection</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>

                                <div>
                                    <label className="text-sm font-medium mb-2 block">Order Type</label>
                                    <Select value={orderTypeFilter} onValueChange={setOrderTypeFilter}>
                                        <SelectTrigger>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="all">All Types</SelectItem>
                                            <SelectItem value="delivery">Delivery</SelectItem>
                                            <SelectItem value="collection">Collection</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>

                                <div>
                                    <label className="text-sm font-medium mb-2 block">From Date</label>
                                    <Input
                                        type="date"
                                        value={dateFrom}
                                        onChange={(e) => setDateFrom(e.target.value)}
                                    />
                                </div>

                                <div>
                                    <label className="text-sm font-medium mb-2 block">To Date</label>
                                    <Input
                                        type="date"
                                        value={dateTo}
                                        onChange={(e) => setDateTo(e.target.value)}
                                    />
                                </div>

                                <div className="md:col-span-2 lg:col-span-4">
                                    <Button variant="ghost" onClick={clearFilters} className="w-full">
                                        Clear filters
                                    </Button>
                                </div>
                            </div>
                        )}
                    </div>
                </CardContent>
            </Card>

            {orders.length === 0 ? (
                <Card>
                    <CardContent className="text-center py-16">
                        <Clock className="h-8 w-8 text-gray-400 mx-auto mb-3" />
                        <h3 className="text-base font-bold text-gray-900 mb-1">{allOrders.length === 0 ? 'No live orders' : 'No orders match'}</h3>
                        <p className="text-sm text-gray-600">{allOrders.length === 0 ? 'New orders appear here as soon as they come in.' : 'Try a different search or filter.'}</p>
                    </CardContent>
                </Card>
            ) : (
                <>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-3 min-h-[44px]">
                        <label className="flex items-center gap-3 min-h-[44px] text-sm font-medium text-gray-800">
                            <Checkbox
                                checked={selectedOrders.length === orders.length}
                                onCheckedChange={handleSelectAll}
                            />
                            {selectedOrders.length > 0 ? `${selectedOrders.length} of ${orders.length} selected` : `Select all ${orders.length}`}
                        </label>
                        {selectedOrders.length > 0 && (
                            <div className="flex items-center gap-2">
                                <Select onValueChange={(status) => {
                                    if (status) {
                                        bulkUpdateStatus.mutate({ orderIds: selectedOrders, newStatus: status });
                                    }
                                }}>
                                    <SelectTrigger className="w-52 bg-white">
                                        <SelectValue placeholder="Change status" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="confirmed">Mark as Confirmed</SelectItem>
                                        <SelectItem value="preparing">Mark as Preparing</SelectItem>
                                        <SelectItem value="out_for_delivery">Out for Delivery</SelectItem>
                                        <SelectItem value="ready_for_collection">Ready for Collection</SelectItem>
                                    </SelectContent>
                                </Select>
                                <Button variant="ghost" onClick={() => setSelectedOrders([])}>Clear</Button>
                            </div>
                        )}
                    </div>

                    <div className="grid gap-4">
                        {sortedOrders.map((order) => (
                            <motion.div
                                key={order.id}
                                id={`live-order-${order.id}`}
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                transition={{ duration: 0.15 }}
                            >
                                <Card className={`
                                    ${isKioskAwaitingPayment(order) 
                                        ? 'border-2 border-orange-500 shadow-none bg-orange-50/30' 
                                        : order.status === 'pending' && order.order_source !== 'kiosk'
                                        ? 'border-2 border-red-600 shadow-none' 
                                        : 'border border-gray-200 shadow-none'}
                                    ${selectedOrders.includes(order.id) ? 'ring-2 ring-orange-500' : ''}
                                `}>
                                    <CardHeader>
                                        <div className="flex items-start justify-between">
                                            <div className="flex items-start gap-3">
                                                <Checkbox
                                                    checked={selectedOrders.includes(order.id)}
                                                    onCheckedChange={(checked) => handleSelectOrder(order.id, checked)}
                                                    className="mt-1"
                                                />
                                                <div>
                                                   <div className="flex items-center gap-2 flex-wrap">
                                                       <CardTitle className="flex items-center gap-0">
                                                           {order.order_number ? (
                                                               <span className="text-lg font-bold text-gray-900">{order.order_number}</span>
                                                           ) : (
                                                               <span className="text-lg font-bold text-gray-900">Order #{order.id.slice(-6)}</span>
                                                           )}
                                                       </CardTitle>
                                                       {/* Compact badge row for source and status */}
                                                       {order.order_source === 'kiosk' && (
                                                           <Badge className="bg-indigo-100 text-indigo-800 border border-indigo-300 gap-0.5" size="sm">
                                                               Kiosk
                                                           </Badge>
                                                       )}
                                                       <Badge className={`text-xs gap-0.5 ${order.order_type === 'collection' ? 'bg-blue-100 text-blue-800' : 'bg-orange-100 text-orange-800'}`} size="sm">
                                                           {order.order_type === 'collection' ? 'Collection' : order.order_type === 'takeaway' ? 'Takeaway' : order.order_type === 'dine_in' ? 'Eat in' : 'Delivery'}
                                                       </Badge>
                                                       {/* Kiosk: payment + order status badges */}
                                                       {order.order_source === 'kiosk' && (
                                                           <>
                                                               <Badge className={`text-xs ${
                                                                   order.payment_status === 'pending_payment' ? 'bg-orange-200 text-orange-900 border border-orange-400 animate-pulse font-bold' :
                                                                   order.payment_status === 'payment_confirmed' ? 'bg-green-100 text-green-800' :
                                                                   order.payment_status === 'paid_card' ? 'bg-green-100 text-green-800' :
                                                                   'bg-gray-100 text-gray-800'
                                                               }`} size="sm">
                                                                   {order.payment_status === 'pending_payment' ? 'Not paid' :
                                                                    order.payment_status === 'payment_confirmed' ? 'Paid' :
                                                                    order.payment_status === 'paid_card' ? 'Paid by card' :
                                                                    'Payment unknown'}
                                                               </Badge>
                                                               <Badge className={`text-xs ${getStatusColor(order.order_status)}`} size="sm">
                                                                   {order.order_status === 'new' ? 'New' :
                                                                    order.order_status === 'confirmed' ? 'Confirmed' :
                                                                    order.order_status === 'preparing' ? 'Preparing' :
                                                                    order.order_status === 'ready' ? 'Ready' :
                                                                    '?'}
                                                               </Badge>
                                                           </>
                                                       )}
                                                       {/* Legacy orders: single status badge (uses canonical helper) */}
                                                       {order.order_source !== 'kiosk' && (
                                                           <Badge className={`text-xs ${getStatusColor(getOrderOperationalStatus(order))}`} size="sm">
                                                               {(() => {
                                                                   const status = getOrderOperationalStatus(order);
                                                                   if (status === 'out_for_delivery' && order.delivery_problem && !order.driver_id) return 'Coming back';
                                                                   const labels = {
                                                                       'pending': 'New', 'confirmed': 'Confirmed', 'preparing': 'Preparing',
                                                                       'out_for_delivery': 'On its way', 'ready_for_collection': 'Ready',
                                                                       'completed': 'Done', 'cancelled': 'Cancelled'
                                                                   };
                                                                   return labels[status] || status.replace(/_/g, ' ');
                                                               })()}
                                                           </Badge>
                                                       )}
                                                       {/* The kitchen display marks delivery food ready WITHOUT moving
                                                           the status (it stays 'preparing' so a driver can accept it),
                                                           so say here that it is waiting on the pass. */}
                                                       {order.order_type === 'delivery' && order.status === 'preparing' && kitchenStage(order) === 'ready' && (
                                                           <Badge className="text-xs bg-green-600 text-white" size="sm">Food ready</Badge>
                                                       )}
                                                   </div>
                                                   <p className="text-sm text-gray-500 mt-1">
                                                                      {order.created_date ? formatUKTime(order.created_date, 'datetime12', restaurantTimeZone) : '—'}
                                                                  </p>
                                                </div>
                                            </div>
                                            <div className="text-right">
                                                <p className="text-xl font-bold tabular-nums text-gray-900">{money((order.total || 0))}</p>
                                                {order.payment_method && (
                                                    <p className="text-xs text-gray-500 capitalize">
                                                        {order.payment_method.replace(/_/g, ' ')}
                                                    </p>
                                                )}
                                                {order.order_type === 'collection' && order.order_number && (
                                                    <div className="mt-2">
                                                        <img 
                                                            src={`https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=${order.order_number}`}
                                                            alt="QR Code"
                                                            className="w-20 h-20 border-2 border-gray-200 rounded"
                                                        />
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </CardHeader>
                                    <CardContent className="space-y-4">
                                        {/* Uber was not told about a status change - say so on the order. */}
                                        <UberPushWarning order={order} onRetried={() => queryClient.invalidateQueries(['live-orders'])} />
                                        <div className="space-y-2">
                                            {order.items.map((item, idx) => {
                                                // Format customizations for display
                                                const formatCustomizations = () => {
                                                    const lines = [];

                                                    // Handle customizations object
                                                    if (item.customizations && typeof item.customizations === 'object') {
                                                        Object.entries(item.customizations).forEach(([key, val]) => {
                                                            // Handle meal_customizations objects specially
                                                            if (key.includes('meal_customizations') && typeof val === 'object') {
                                                                Object.entries(val).forEach(([mealKey, mealVal]) => {
                                                                    let mealDisplayValue = '';
                                                                    if (Array.isArray(mealVal)) {
                                                                        const itemsWithQty = mealVal.map(optionName => {
                                                                            if (item.itemQuantities) {
                                                                                const qtyKey = Object.keys(item.itemQuantities).find(k => 
                                                                                    k.toLowerCase().includes('meal') && k.toLowerCase().includes(optionName.toLowerCase())
                                                                                );
                                                                                const qty = qtyKey ? item.itemQuantities[qtyKey] : 1;
                                                                                return qty > 1 ? `${optionName} (${qty}x)` : optionName;
                                                                            }
                                                                            return optionName;
                                                                        });
                                                                        mealDisplayValue = itemsWithQty.join(', ');
                                                                    } else {
                                                                        mealDisplayValue = String(mealVal);
                                                                    }
                                                                    
                                                                    if (mealDisplayValue) {
                                                                        // Final safety check: ensure mealDisplayValue is not an object
                                                                        if (typeof mealDisplayValue === 'object') {
                                                                            return; // Skip this customization
                                                                        }
                                                                        
                                                                        const formattedKey = mealKey
                                                                            .replace(/_/g, ' ')
                                                                            .split(' ')
                                                                            .map(word => word.charAt(0).toUpperCase() + word.slice(1))
                                                                            .join(' ');
                                                                        lines.push({ key: `   ${formattedKey}`, value: mealDisplayValue });
                                                                    }
                                                                });
                                                                return;
                                                            }

                                                            let displayValue = '';
                                                            if (Array.isArray(val)) {
                                                                // Merge quantities into the array display
                                                                const itemsWithQty = val.map(optionName => {
                                                                    // Check if there's a quantity for this option
                                                                    if (item.itemQuantities) {
                                                                        const qtyKey = Object.keys(item.itemQuantities).find(k => 
                                                                            k.toLowerCase().includes(optionName.toLowerCase())
                                                                        );
                                                                        const qty = qtyKey ? item.itemQuantities[qtyKey] : 1;
                                                                        return qty > 1 ? `${optionName} (${qty}x)` : optionName;
                                                                    }
                                                                    return optionName;
                                                                });
                                                                displayValue = itemsWithQty.join(', ');
                                                            } else if (typeof val === 'object' && val !== null) {
                                                                // Handle nested objects with 'selection' property
                                                                if ('selection' in val) {
                                                                    displayValue = String(val.selection || '');
                                                                } else {
                                                                    displayValue = JSON.stringify(val);
                                                                }
                                                            } else {
                                                                displayValue = String(val);
                                                            }

                                                            if (displayValue) {
                                                                // Final safety check: ensure displayValue is not an object
                                                                if (typeof displayValue === 'object') {
                                                                    return; // Skip this customization
                                                                }
                                                                
                                                                // Format key: capitalize first letter, replace underscores with spaces
                                                                const formattedKey = key
                                                                    .replace(/_/g, ' ')
                                                                    .split(' ')
                                                                    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
                                                                    .join(' ');
                                                                
                                                                lines.push({ key: formattedKey, value: displayValue });
                                                            }
                                                        });
                                                    }

                                                    return lines;
                                                };

                                                const customizationLines = formatCustomizations();

                                                return (
                                                    <div key={idx} className="flex justify-between text-sm">
                                                        <div className="flex-1">
                                                            <span className="font-medium">{item.quantity}x {item.name}</span>

                                                            {customizationLines.length > 0 && (
                                                                <div className="text-xs text-gray-600 ml-4 mt-1 space-y-0.5 bg-gray-50 p-2 rounded">
                                                                    {customizationLines.map((line, i) => (
                                                                        <div key={i}>
                                                                            <span className="font-medium">{line.key}:</span> {line.value}
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            )}
                                                        </div>
                                                        <span className="ml-2">{money(((item.price || 0) * item.quantity))}</span>
                                                    </div>
                                        );
                                            })}
                                        </div>

                                        <Separator />

                                        <div className="space-y-2 text-sm">
                                            {order.order_type === 'delivery' && order.delivery_address && (
                                                <div className="flex items-start gap-2">
                                                    <MapPin className="h-4 w-4 text-gray-400 mt-0.5 shrink-0" />
                                                    <span className="text-gray-700">
                                                        {typeof order.delivery_address === 'string' && !order.delivery_address.includes('lat')
                                                            ? order.delivery_address
                                                            : order.delivery_coordinates
                                                                ? `${order.delivery_coordinates.lat}, ${order.delivery_coordinates.lng}`
                                                                : 'Address not provided'}
                                                    </span>
                                                </div>
                                            )}
                                            {order.order_type === 'collection' && (
                                                <div className="flex items-start gap-2">
                                                    <MapPin className="h-4 w-4 text-gray-400 mt-0.5 shrink-0" />
                                                    <span className="text-gray-700">Customer will collect from restaurant</span>
                                                </div>
                                            )}
                                            {order.order_type === 'dine_in' && order.table_number && (
                                                <div className="flex items-start gap-2">
                                                    <MapPin className="h-4 w-4 text-gray-400 mt-0.5 shrink-0" />
                                                    <span className="text-gray-700">{order.table_number}</span>
                                                </div>
                                            )}
                                            <div className="flex items-center gap-2">
                                                <Phone className="h-4 w-4 text-gray-400" />
                                                <span className="text-gray-700">{order.phone}</span>
                                            </div>
                                            {order.notes && (
                                                <div className="p-2 bg-yellow-50 border border-yellow-200 rounded">
                                                    <p className="text-xs font-semibold text-yellow-900">Special Instructions:</p>
                                                    <p className="text-sm text-yellow-800">{order.notes}</p>
                                                </div>
                                            )}
                                        </div>

                                        {/* Live driver map for out_for_delivery orders */}
                                        {order.status === 'out_for_delivery' && order.driver_id && (
                                            <div className="mt-2">
                                                <p className="text-xs font-medium text-gray-500 mb-1 flex items-center gap-1">
                                                    <span className="w-1.5 h-1.5 rounded-full bg-orange-500 animate-pulse inline-block" />
                                                    Live Driver Location
                                                </p>
                                                <DriverLocationMap
                                                    driverLocation={order.driver_location}
                                                    deliveryCoords={order.delivery_coordinates}
                                                    height="180px"
                                                />
                                            </div>
                                        )}

                                        <Separator />

                                        <div className="flex gap-2 flex-wrap">
                                            {/* Kiosk counter-pay awaiting payment confirmation */}
                                            {order.order_source === 'kiosk' && order.payment_status === 'pending_payment' && (
                                                <>
                                                    {canConfirmPayment(currentUser) ? (
                                                        <>
                                                            <Button
                                                                onClick={() => confirmKioskPaymentMutation.mutate(order.id)}
                                                                disabled={confirmKioskPaymentMutation.isPending}
                                                                className="flex-1 basis-40 bg-gray-900 hover:bg-gray-800"
                                                                title="Confirm customer paid at counter (locked to authorized roles)"
                                                            >
                                                                <BadgeCheck className="h-4 w-4 mr-2" />
                                                                {confirmKioskPaymentMutation.isPending ? 'Confirming...' : 'Confirm Payment'}
                                                            </Button>
                                                        </>
                                                    ) : (
                                                        <div className="flex-1 p-2 bg-gray-100 rounded text-xs text-gray-600 text-center">
                                                            Only managers/cashiers can confirm
                                                        </div>
                                                    )}
                                                    <Button
                                                        onClick={() => setRejectingOrder(order)}
                                                        variant="outline"
                                                        className="px-4 sm:px-6 text-red-700 border-red-300 hover:bg-red-50 hover:text-red-700 shadow-none"
                                                    >
                                                        <XCircle className="h-4 w-4 mr-2" />
                                                        Cancel
                                                    </Button>
                                                </>
                                            )}
                                            
                                            {/* Kiosk card-paid or counter-pay after payment confirmed: no payment button, straight to prep flow */}
                                            {order.order_source === 'kiosk' && order.payment_status !== 'pending_payment' && order.order_status === 'new' && (
                                                <>
                                                    <Button
                                                        onClick={() => handleAccept(order.id)}
                                                        className="flex-1 basis-40 bg-green-700 hover:bg-green-800"
                                                        title={order.payment_status === 'paid_card' ? 'Payment already authorized at terminal' : 'Payment confirmed by staff'}
                                                    >
                                                        <CheckCircle className="h-4 w-4 mr-2" />
                                                        Accept Order
                                                    </Button>
                                                    <Button
                                                        onClick={() => setRejectingOrder(order)}
                                                        variant="outline"
                                                        className="px-4 sm:px-6 text-red-700 border-red-300 hover:bg-red-50 hover:text-red-700 shadow-none"
                                                    >
                                                        <XCircle className="h-4 w-4 mr-2" />
                                                        Reject
                                                    </Button>
                                                </>
                                            )}

                                            {/* Legacy orders (non-kiosk) */}
                                            {order.order_source !== 'kiosk' && order.status === 'pending' && (
                                                <>
                                                    <Button
                                                        onClick={() => handleAccept(order.id)}
                                                        className="flex-1 basis-40 bg-green-700 hover:bg-green-800"
                                                    >
                                                        <CheckCircle className="h-4 w-4 mr-2" />
                                                        Accept Order
                                                    </Button>
                                                    <Button
                                                        onClick={() => setRejectingOrder(order)}
                                                        variant="outline"
                                                        className="px-4 sm:px-6 text-red-700 border-red-300 hover:bg-red-50 hover:text-red-700 shadow-none"
                                                    >
                                                        <XCircle className="h-4 w-4 mr-2" />
                                                        Reject
                                                    </Button>
                                                </>
                                            )}
                                            
                                            {/* Kiosk orders in confirmed state */}
                                            {order.order_source === 'kiosk' && order.order_status === 'confirmed' && (
                                                <>
                                                    <Button
                                                        disabled={true}
                                                        className="flex-1 bg-gray-400 hover:bg-gray-400 cursor-not-allowed"
                                                        title="Kiosk order status transitions handled server-side"
                                                    >
                                                        Start Preparing
                                                    </Button>
                                                </>
                                            )}

                                            {/* Legacy orders in confirmed state */}
                                            {order.order_source !== 'kiosk' && order.status === 'confirmed' && (
                                                <>
                                                    <Button
                                                        onClick={() => handleStatusChange(order.id, 'preparing')}
                                                        className="flex-1 basis-40 bg-green-700 hover:bg-green-800"
                                                    >
                                                        Start Preparing
                                                    </Button>
                                                    <Button
                                                        onClick={() => setRejectingOrder(order)}
                                                        variant="destructive"
                                                        size="sm"
                                                        title="Cancel this confirmed order"
                                                    >
                                                        Cancel
                                                    </Button>
                                                </>
                                            )}

                                            {/* Kiosk orders preparing */}
                                            {order.order_source === 'kiosk' && order.order_status === 'preparing' && (
                                                <>
                                                    <Button
                                                        disabled={true}
                                                        className="flex-1 bg-gray-400 hover:bg-gray-400 cursor-not-allowed"
                                                        title="Kiosk order status transitions handled server-side"
                                                    >
                                                        Mark Ready
                                                    </Button>
                                                </>
                                            )}

                                            {/* Legacy orders preparing */}
                                            {order.order_source !== 'kiosk' && order.status === 'preparing' && (
                                                <>
                                                    {order.order_type === 'collection' ? (
                                                        <Button
                                                            onClick={() => handleStatusChange(order.id, 'ready_for_collection')}
                                                            className="flex-1 basis-40 bg-green-700 hover:bg-green-800"
                                                        >
                                                            Ready for Collection
                                                        </Button>
                                                    ) : (
                                                        <>
                                                            {order.driver_id ? (
                                                                <div className="flex-1 basis-40 flex flex-wrap items-center gap-2 rounded-md bg-green-50 border border-green-200 px-3 py-2">
                                                                    <span className="text-sm font-semibold text-green-900">{order.driver_name || 'A driver'} is collecting this</span>
                                                                    <Button size="sm" variant="outline" className="ml-auto" disabled={takeOffDriverMutation.isPending} onClick={() => takeOffDriverMutation.mutate(order.id)}>Give to someone else</Button>
                                                                </div>
                                                            ) : order.order_type === 'delivery' && availableDrivers.length > 0 ? (
                                                                <Select value="" disabled={assignDriverMutation.isPending} onValueChange={(driverId) => assignDriverMutation.mutate({ orderId: order.id, driverId })}>
                                                                    <SelectTrigger className="flex-1">
                                                                        <SelectValue placeholder="Assign Driver & Dispatch" />
                                                                    </SelectTrigger>
                                                                    <SelectContent>
                                                                        {availableDrivers.map(driver => (
                                                                            <SelectItem key={driver.id} value={driver.id}>
                                                                                <div className="flex items-center gap-2">
                                                                                    <User className="h-4 w-4" />
                                                                                    {driver.full_name} ({driver.vehicle_type})
                                                                                </div>
                                                                            </SelectItem>
                                                                        ))}
                                                                    </SelectContent>
                                                                </Select>
                                                            ) : (
                                                                <Button
                                                                    onClick={() => handleStatusChange(order.id, 'out_for_delivery')}
                                                                    className="flex-1 basis-40 bg-green-700 hover:bg-green-800"
                                                                >
                                                                    Mark as Dispatched
                                                                </Button>
                                                            )}
                                                        </>
                                                    )}
                                                </>
                                            )}

                                            {order.delivery_problem && !order.driver_id && order.status === 'out_for_delivery' && (
                                                <div role="alert" className="w-full rounded-md bg-red-50 border border-red-200 px-3 py-2 space-y-2">
                                                    <p className="text-sm font-semibold text-red-900">{order.delivery_problem.driver_name || 'The driver'} could not deliver this and is bringing it back: {order.delivery_problem.reason}{order.delivery_problem.note ? `. ${order.delivery_problem.note}` : ''}</p>
                                                    {availableDrivers.length > 0 ? (
                                                        <Select value="" disabled={assignDriverMutation.isPending} onValueChange={(driverId) => assignDriverMutation.mutate({ orderId: order.id, driverId })}>
                                                            <SelectTrigger className="bg-white"><SelectValue placeholder="Send it out again with…" /></SelectTrigger>
                                                            <SelectContent>{availableDrivers.map(driver => <SelectItem key={driver.id} value={driver.id}>{driver.full_name} ({driver.vehicle_type})</SelectItem>)}</SelectContent>
                                                        </Select>
                                                    ) : <p className="text-sm text-red-900">No driver is free to take it out again.</p>}
                                                    <Button variant="outline" className="w-full bg-white" onClick={() => setRejectingOrder(order)}>Cancel this order</Button>
                                                </div>
                                            )}
                                            {order.status === 'out_for_delivery' && (
                                                <Button
                                                    onClick={() => handleStatusChange(order.id, 'delivered')}
                                                    variant={order.delivery_problem && !order.driver_id ? 'outline' : 'default'}
                                                    className={`flex-1 basis-40 ${order.delivery_problem && !order.driver_id ? '' : 'bg-green-700 hover:bg-green-800'}`}
                                                >
                                                    Mark as Delivered
                                                </Button>
                                            )}

                                            {/* Kiosk ready for collection/takeaway */}
                                            {order.order_source === 'kiosk' && order.order_status === 'ready' && (
                                                <>
                                                    <Button
                                                        disabled={true}
                                                        className="flex-1 bg-gray-400 hover:bg-gray-400 cursor-not-allowed"
                                                        title="Kiosk order status transitions handled server-side"
                                                    >
                                                        {order.order_type === 'dine_in' ? 'Mark as Served' : 'Mark as Collected'}
                                                    </Button>
                                                </>
                                            )}

                                            {/* Legacy ready for collection */}
                                            {order.order_source !== 'kiosk' && order.status === 'ready_for_collection' && (
                                                <Button
                                                    onClick={() => handleStatusChange(order.id, 'collected')}
                                                    className="flex-1 basis-40 bg-green-700 hover:bg-green-800"
                                                >
                                                    Mark as Collected
                                                </Button>
                                            )}

                                            <Button
                                                onClick={() => printOrderDetails(order.id)}
                                                variant="outline"
                                                size="icon"
                                            >
                                                <Printer className="h-4 w-4" />
                                            </Button>
                                            <Button
                                                onClick={() => {
                                                    const r = restaurantRef.current;
                                                    const cfg = r?.printer_config || {};
                                                    const centralized = cfg.centralized_printers || [];
                                                    const fallbackCfg = centralized.length > 0 ? { ...cfg, ...centralized[0] } : cfg;
                                                    setPrintFallback({ order, restaurant: r, config: fallbackCfg, errorMessage: null });
                                                }}
                                                variant="outline"
                                                size="icon"
                                                title="Preview receipt"
                                            >
                                                <Eye className="h-4 w-4" />
                                            </Button>
                                        </div>
                                    </CardContent>
                                </Card>
                            </motion.div>
                        ))}
                    </div>
                </>
            )}

            <RejectOrderDialog
                open={!!rejectingOrder}
                onClose={() => setRejectingOrder(null)}
                onReject={(reason) => handleReject(rejectingOrder, reason)}
                orderNumber={rejectingOrder?.order_number || rejectingOrder?.id.slice(-6)}
                order={rejectingOrder}
                notDelivered={rejectingOrder?.delivery_problem && !rejectingOrder.driver_id ? rejectingOrder.delivery_problem.reason : ''}
            />

            <PrintFallbackDialog
                order={printFallback?.order}
                restaurant={printFallback?.restaurant}
                config={printFallback?.config}
                errorMessage={printFallback?.errorMessage}
                onClose={() => setPrintFallback(null)}
            />
        </div>
    );
}