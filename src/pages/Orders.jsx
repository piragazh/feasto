// v2
import React, { useState, useEffect, useMemo } from 'react';
import { base44 } from '@/api/base44Client';
import { useAuth } from '@/lib/AuthContext';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { createPageUrl } from '@/utils';
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowLeft, Clock, CheckCircle, Package, Bike, MapPin, RefreshCw, Star, Navigation, RotateCcw, AlertCircle, MessageSquare, Filter, X, ChevronDown, Loader2 } from 'lucide-react';
import { format } from 'date-fns';
import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import LeaveReviewDialog from '@/components/reviews/LeaveReviewDialog';
import OrderStatusTimeline from '@/components/restaurant/OrderStatusTimeline';
import RequestRefundDialog from '@/components/customer/RequestRefundDialog';
import CustomerMessaging from '@/components/customer/CustomerMessaging';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PullToRefresh } from '@/components/ui/pull-to-refresh';
import { useSEO } from '@/lib/useSEO';
import { moneyPrefix } from '@/lib/MoneyContext';
import { useRestaurantCountries } from '@/lib/useRestaurantCountries';
import { guestSession, requestGuestCode, verifyGuestCode, listGuestOrders, deviceToken, hasPendingClaims, claimPendingOrders, listDeviceOrders } from '@/lib/guestOrders';

const statusConfig = {
    pending: { label: 'Order Placed', icon: Clock, color: 'bg-yellow-100 text-yellow-700' },
    confirmed: { label: 'Confirmed', icon: CheckCircle, color: 'bg-blue-100 text-blue-700' },
    preparing: { label: 'Preparing', icon: Package, color: 'bg-purple-100 text-purple-700' },
    out_for_delivery: { label: 'On the Way', icon: Bike, color: 'bg-orange-100 text-orange-700' },
    ready_for_collection: { label: 'Ready to Collect', icon: CheckCircle, color: 'bg-teal-100 text-teal-700' },
    delivered: { label: 'Delivered', icon: CheckCircle, color: 'bg-green-100 text-green-700' },
    collected: { label: 'Collected', icon: CheckCircle, color: 'bg-green-100 text-green-700' },
    cancelled: { label: 'Cancelled', icon: Clock, color: 'bg-red-100 text-red-700' },
    refund_requested: { label: 'Refund Requested', icon: AlertCircle, color: 'bg-yellow-100 text-yellow-700' },
    refund_rejected_by_restaurant: { label: 'Refund Rejected', icon: AlertCircle, color: 'bg-red-100 text-red-700' },
    refund_under_platform_review: { label: 'Under Review', icon: AlertCircle, color: 'bg-orange-100 text-orange-700' },
    refunded: { label: 'Refunded', icon: CheckCircle, color: 'bg-green-100 text-green-700' },
};

export default function Orders() {
     useSEO({ title: 'My Orders', noindex: true });
     const navigate = useNavigate();
     const { user, isLoadingAuth } = useAuth();
     const queryClient = useQueryClient();
     const [reviewingOrder, setReviewingOrder] = useState(null);
     const [refundingOrder, setRefundingOrder] = useState(null);
     const [messagingOrder, setMessagingOrder] = useState(null);

     // Guests: a code texted to their phone opens a guest session on this browser
     const [guestPhone, setGuestPhone] = useState(() => { try { return sessionStorage.getItem('guest_order_phone') || ''; } catch { return ''; } });
     const [guestCode, setGuestCode] = useState('');
     const [codeSent, setCodeSent] = useState(false);
     const [guestBusy, setGuestBusy] = useState(false);
     const [guestActive, setGuestActive] = useState(() => !!guestSession.get());
     // Orders placed on this browser show without a code; the number's full history needs one.
     const [deviceActive, setDeviceActive] = useState(() => !!deviceToken.get() || hasPendingClaims());

     const sendGuestCode = async () => {
         if (!guestPhone.trim()) { toast.error('Please enter your mobile number'); return; }
         setGuestBusy(true);
         try {
             await requestGuestCode(guestPhone.trim());
             setCodeSent(true);
             toast.success('If this number has orders, we have texted it a code.');
         } catch (e) {
             toast.error(e.message);
         } finally {
             setGuestBusy(false);
         }
     };
     const verifyCode = async () => {
         if (!/^\d{6}$/.test(guestCode.trim())) { toast.error('Enter the 6-digit code from the text'); return; }
         setGuestBusy(true);
         try {
             const found = await verifyGuestCode(guestPhone.trim(), guestCode.trim());
             queryClient.setQueryData(['orders', null, true, deviceActive], found);
             setGuestActive(true);
             setGuestCode('');
         } catch (e) {
             toast.error(e.message);
         } finally {
             setGuestBusy(false);
         }
     };
     const endGuestSession = () => {
         guestSession.clear();
         setGuestActive(false);
         setCodeSent(false);
         clearFilters();
     };

     // Filters and sorting
     const [statusFilter, setStatusFilter] = useState('all');
     const [restaurantFilter, setRestaurantFilter] = useState('all');
     const [dateFrom, setDateFrom] = useState('');
     const [dateTo, setDateTo] = useState('');
     const [sortBy, setSortBy] = useState('date-desc');
     const [showFilters, setShowFilters] = useState(false);
    
    const { data: orders = [], isLoading, refetch, error } = useQuery({
        queryKey: ['orders', user?.email || null, guestActive, deviceActive],
        enabled: !isLoadingAuth && (!!user || guestActive || deviceActive),
        queryFn: async () => {
            try {
                const dedupe = (list) => {
                    const seen = new Set();
                    return list
                        .filter(o => {
                            if (!o?.id || !o?.restaurant_name || seen.has(o.id)) return false;
                            seen.add(o.id);
                            return true;
                        })
                        .sort((a, b) => new Date(b.created_date || 0) - new Date(a.created_date || 0));
                };

                // Signed in: the account's own orders (the order access rule only returns those).
                // 1. customer_email - set on every order by the order functions
                // 2. created_by - legacy orders created directly by this user
                if (user) {
                    const results = await Promise.all([
                        base44.entities.Order.filter({ customer_email: user.email }, '-created_date'),
                        base44.entities.Order.filter({ created_by: user.email }, '-created_date'),
                    ]);
                    return dedupe(results.flat());
                }

                // Guest with a verified number: through the server.
                if (guestActive) {
                    try {
                        return dedupe(await listGuestOrders());
                    } catch (e) {
                        if (e.expired) { setGuestActive(false); return []; }
                        throw e;
                    }
                }

                // Orders placed on this browser (remembered at checkout).
                if (deviceActive) {
                    await claimPendingOrders();
                    const list = await listDeviceOrders();
                    if (!deviceToken.get()) setDeviceActive(false);
                    return dedupe(list);
                }
                return [];
            } catch (e) {
                console.error('Error fetching orders:', e);
                return [];
            }
        },
        staleTime: 30000, // Data fresh for 30s
        refetchInterval: (data) => {
            // Only refetch if there are active orders
            const hasActive = Array.isArray(data) && data.some(o => 
                ['pending', 'confirmed', 'preparing', 'out_for_delivery', 'ready_for_collection'].includes(o.status)
            );
            // Every 60s while an order is active (guests every 2 minutes: each is a server call)
            return hasActive ? (user ? 60000 : 120000) : false;
        },
    });

    const { data: reviews = [] } = useQuery({
        queryKey: ['user-reviews'],
        queryFn: async () => {
            try {
                const user = await base44.auth.me();
                if (!user?.email) return [];
                return base44.entities.Review.filter({ created_by: user.email });
            } catch (e) {
                return [];
            }
        },
        staleTime: 5 * 60 * 1000, // Cache for 5 minutes
    });

    const refundRequestMutation = useMutation({
        mutationFn: async ({ orderId, refundType, refundedItems, refundAmount, reason, issueDescription }) => {
            // SECURITY: Route through backend function that verifies ownership server-side
            const response = await base44.functions.invoke('requestRefund', {
                orderId, refundType, refundedItems, refundAmount, reason, issueDescription
            });
            if (!response?.data?.success) {
                throw new Error(response?.data?.error || 'Refund request failed');
            }
            return response.data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['orders'] });
            toast.success('Refund request submitted! The restaurant will review it shortly.');
            setRefundingOrder(null);
        },
        onError: (error) => {
            toast.error(error.message || 'Failed to request refund');
        }
    });

    const [reordering, setReordering] = useState(null);
    // Each order is shown in its own restaurant's currency (GB = £ exactly as before).
    const { moneyFor, countryOf } = useRestaurantCountries();

    const reorderOrder = async (order) => {
        if (!order || !order.items || !order.restaurant_id) {
            toast.error('Unable to reorder this order');
            return;
        }

        setReordering(order.id);
        try {
            // Fetch current menu items to check availability
            const menuItems = await base44.entities.MenuItem.filter({ restaurant_id: order.restaurant_id });
            const menuMap = new Map(menuItems.map(item => [item.id, item]));

            const availableItems = [];
            const skippedItems = [];

            for (const cartItem of order.items) {
                const menuItem = menuMap.get(cartItem.menu_item_id);
                if (!menuItem || menuItem.is_available === false) {
                    skippedItems.push(cartItem.name);
                } else {
                    // Use current price from menu, keep original customisations/quantity
                    availableItems.push({ ...cartItem, price: menuItem.price });
                }
            }

            if (availableItems.length === 0) {
                toast.error('None of the items from this order are available anymore.');
                return;
            }

            localStorage.setItem('cart', JSON.stringify(availableItems));
            localStorage.setItem('cartRestaurantId', order.restaurant_id);
            localStorage.setItem('cartRestaurantName', order.restaurant_name || '');

            if (skippedItems.length > 0) {
                toast.warning(`Added ${availableItems.length} item(s) to cart. Skipped: ${skippedItems.join(', ')} (unavailable).`);
            } else {
                toast.success(`${availableItems.length} item(s) added to cart!`);
            }

            navigate(createPageUrl('Restaurant') + '?id=' + order.restaurant_id);
        } catch (e) {
            toast.error('Failed to check item availability. Please try again.');
        } finally {
            setReordering(null);
        }
    };

    const handleRefundRequest = (refundData) => {
        refundRequestMutation.mutate(refundData);
    };

    // Get unique restaurants for filter
    const restaurants = useMemo(() => {
        const unique = new Set();
        orders.forEach(order => {
            if (order?.restaurant_name) {
                unique.add(order.restaurant_name);
            }
        });
        return Array.from(unique).sort();
    }, [orders]);

    // Filter and sort orders
    const filteredAndSortedOrders = useMemo(() => {
        let filtered = orders.filter(order => {
            // Status filter
            if (statusFilter !== 'all' && order?.status !== statusFilter) {
                return false;
            }

            // Restaurant filter
            if (restaurantFilter !== 'all' && order?.restaurant_name !== restaurantFilter) {
                return false;
            }

            // Date range filter
            if (dateFrom) {
                const orderDate = new Date(order?.created_date);
                const fromDate = new Date(dateFrom);
                if (orderDate < fromDate) return false;
            }

            if (dateTo) {
                const orderDate = new Date(order?.created_date);
                const toDate = new Date(dateTo);
                toDate.setHours(23, 59, 59, 999); // End of day
                if (orderDate > toDate) return false;
            }

            return true;
        });

        // Sort
        filtered.sort((a, b) => {
            switch (sortBy) {
                case 'date-desc':
                    return new Date(b?.created_date || 0) - new Date(a?.created_date || 0);
                case 'date-asc':
                    return new Date(a?.created_date || 0) - new Date(b?.created_date || 0);
                case 'amount-desc':
                    return (b?.total || 0) - (a?.total || 0);
                case 'amount-asc':
                    return (a?.total || 0) - (b?.total || 0);
                default:
                    return 0;
            }
        });

        return filtered;
    }, [orders, statusFilter, restaurantFilter, dateFrom, dateTo, sortBy]);

    const activeFiltersCount = [
        statusFilter !== 'all',
        restaurantFilter !== 'all',
        dateFrom,
        dateTo
    ].filter(Boolean).length;

    const clearFilters = () => {
        setStatusFilter('all');
        setRestaurantFilter('all');
        setDateFrom('');
        setDateTo('');
    };

    // The texted-code form (guests): on the sign-in screen, and above this browser's orders.
    const guestCodeCard = (title = 'Ordered as a guest?') => (
        <Card>
            <CardContent className="pt-6">
                <h3 className="text-lg font-semibold text-gray-900 mb-1">{title}</h3>
                <p className="text-sm text-gray-500 mb-4">
                    {codeSent
                        ? `Enter the 6-digit code we texted to ${guestPhone}.`
                        : 'Enter the mobile number you used. We\u2019ll text you a code to show your orders.'}
                </p>
                {!codeSent ? (
                    <div className="flex gap-2">
                        <Input
                            type="tel"
                            inputMode="tel"
                            autoComplete="tel"
                            aria-label="Mobile number"
                            placeholder="e.g. 07123 456789"
                            value={guestPhone}
                            onChange={(e) => setGuestPhone(e.target.value)}
                            className="flex-1"
                        />
                        <Button onClick={sendGuestCode} disabled={guestBusy} className="bg-orange-500 hover:bg-orange-600">
                            {guestBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Text me a code'}
                        </Button>
                    </div>
                ) : (
                    <div className="space-y-3">
                        <div className="flex gap-2">
                            <Input
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                aria-label="6-digit code"
                                maxLength={6}
                                placeholder="123456"
                                value={guestCode}
                                onChange={(e) => setGuestCode(e.target.value.replace(/\D/g, ''))}
                                className="flex-1 tracking-widest"
                            />
                            <Button onClick={verifyCode} disabled={guestBusy} className="bg-orange-500 hover:bg-orange-600">
                                {guestBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Show my orders'}
                            </Button>
                        </div>
                        <div className="flex gap-4 text-sm">
                            <button type="button" className="text-orange-600 underline" onClick={sendGuestCode} disabled={guestBusy}>Send a new code</button>
                            <button type="button" className="text-gray-500 underline" onClick={() => { setCodeSent(false); setGuestCode(''); }}>Use a different number</button>
                        </div>
                    </div>
                )}
                <p className="text-xs text-gray-400 mt-3">For your privacy, all orders for a number are only shown once you confirm the code sent to that phone. This browser is then remembered for 30 days.</p>
            </CardContent>
        </Card>
    );

    // Show guest lookup if not authenticated and no session
    if (isLoadingAuth) {
        return (
            <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
                <Skeleton className="h-48 w-96" />
            </div>
        );
    }

    if (!user && !guestActive && !deviceActive) {
        return (
            <PullToRefresh onRefresh={() => refetch()}>
            <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
                <div className="bg-white dark:bg-gray-800 border-b dark:border-gray-700 sticky top-0 z-10">
                    <div className="max-w-4xl mx-auto px-4 py-4">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-4">
                                <Link to={createPageUrl('Home')}>
                                    <Button size="icon" variant="ghost" className="rounded-full">
                                        <ArrowLeft className="h-5 w-5" />
                                    </Button>
                                </Link>
                                <h1 className="text-xl font-bold text-gray-900">Your Orders</h1>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="max-w-4xl mx-auto px-3 sm:px-4 py-8 sm:py-12">
                    <div className="space-y-6">
                        {/* Login Option */}
                        <Card>
                            <CardContent className="pt-6 text-center">
                                <h2 className="text-2xl font-bold text-gray-900 mb-2">Sign In to View Orders</h2>
                                <p className="text-gray-500 mb-6">Access all your orders, refunds, and more.</p>
                                <Button 
                                    onClick={() => base44.auth.redirectToLogin(window.location.pathname)}
                                    className="w-full bg-orange-500 hover:bg-orange-600"
                                >
                                    Sign In
                                </Button>
                            </CardContent>
                        </Card>

                        {/* Divider */}
                        <div className="relative">
                            <div className="absolute inset-0 flex items-center">
                                <div className="w-full border-t border-gray-200"></div>
                            </div>
                            <div className="relative flex justify-center text-sm">
                                <span className="px-2 bg-gray-50 text-gray-500">Or continue as guest</span>
                            </div>
                        </div>

                        {/* Guest: verify the phone with a texted code */}
                        {guestCodeCard()}
                    </div>
                </div>
            </div>
            </PullToRefresh>
        );
    }

    return (
         <PullToRefresh onRefresh={() => refetch()}>
         <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
             {/* Header */}
             <div className="bg-white dark:bg-gray-800 border-b dark:border-gray-700 sticky top-0 z-10">
                 <div className="max-w-4xl mx-auto px-4 py-4">
                     <div className="flex items-center justify-between mb-4">
                         <div className="flex items-center gap-4">
                             <Link to={createPageUrl('Home')}>
                                 <Button size="icon" variant="ghost" className="rounded-full">
                                     <ArrowLeft className="h-5 w-5" />
                                 </Button>
                             </Link>
                             <h1 className="text-xl font-bold text-gray-900">{!user && (guestActive || deviceActive) ? 'Guest Orders' : 'Your Orders'}</h1>
                         </div>
                        <div className="flex items-center gap-2">
                            <Button 
                                variant="outline" 
                                size="sm"
                                onClick={() => setShowFilters(!showFilters)}
                                className="relative"
                            >
                                <Filter className="h-4 w-4 mr-2" />
                                Filters
                                {activeFiltersCount > 0 && (
                                    <Badge className="ml-2 bg-orange-500 text-white h-5 w-5 p-0 flex items-center justify-center">
                                        {activeFiltersCount}
                                    </Badge>
                                )}
                            </Button>
                            <Button variant="ghost" size="icon" onClick={() => refetch()} className="rounded-full">
                                <RefreshCw className="h-5 w-5" />
                            </Button>
                        </div>
                    </div>

                    {/* Filters Panel */}
                    {showFilters && (
                        <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            className="border-t pt-4 space-y-4"
                        >
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                {/* Status Filter */}
                                <div>
                                    <label className="text-xs font-medium text-gray-700 mb-1 block">Status</label>
                                    <Select value={statusFilter} onValueChange={setStatusFilter}>
                                        <SelectTrigger>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="all">All Statuses</SelectItem>
                                            <SelectItem value="pending">Pending</SelectItem>
                                            <SelectItem value="confirmed">Confirmed</SelectItem>
                                            <SelectItem value="preparing">Preparing</SelectItem>
                                            <SelectItem value="out_for_delivery">On the Way</SelectItem>
                                            <SelectItem value="delivered">Delivered</SelectItem>
                                            <SelectItem value="cancelled">Cancelled</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>

                                {/* Restaurant Filter */}
                                <div>
                                    <label className="text-xs font-medium text-gray-700 mb-1 block">Restaurant</label>
                                    <Select value={restaurantFilter} onValueChange={setRestaurantFilter}>
                                        <SelectTrigger>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="all">All Restaurants</SelectItem>
                                            {restaurants.map(name => (
                                                <SelectItem key={name} value={name}>{name}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>

                                {/* Date From */}
                                <div>
                                    <label className="text-xs font-medium text-gray-700 mb-1 block">From Date</label>
                                    <Input
                                        type="date"
                                        value={dateFrom}
                                        onChange={(e) => setDateFrom(e.target.value)}
                                        max={dateTo || undefined}
                                    />
                                </div>

                                {/* Date To */}
                                <div>
                                    <label className="text-xs font-medium text-gray-700 mb-1 block">To Date</label>
                                    <Input
                                        type="date"
                                        value={dateTo}
                                        onChange={(e) => setDateTo(e.target.value)}
                                        min={dateFrom || undefined}
                                    />
                                </div>
                            </div>

                            {/* Sort and Clear */}
                            <div className="flex items-center justify-between pt-2">
                                <div className="flex items-center gap-2">
                                    <label className="text-xs font-medium text-gray-700">Sort by:</label>
                                    <Select value={sortBy} onValueChange={setSortBy}>
                                        <SelectTrigger className="w-40">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="date-desc">Latest First</SelectItem>
                                            <SelectItem value="date-asc">Oldest First</SelectItem>
                                            <SelectItem value="amount-desc">Highest Amount</SelectItem>
                                            <SelectItem value="amount-asc">Lowest Amount</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                                <div className="flex items-center gap-2">
                                    {activeFiltersCount > 0 && (
                                        <Button variant="ghost" size="sm" onClick={clearFilters}>
                                            <X className="h-4 w-4 mr-2" />
                                            Clear Filters
                                        </Button>
                                    )}
                                    {!user && guestActive && (
                                        <Button variant="ghost" size="sm" onClick={endGuestSession}>
                                            Sign out of guest orders
                                        </Button>
                                    )}
                                </div>
                            </div>
                        </motion.div>
                    )}
                </div>
            </div>

            <div className="max-w-4xl mx-auto px-3 sm:px-4 py-4 sm:py-8">
                {/* This browser's own orders only: offer the full history for the number. */}
                {!user && !guestActive && deviceActive && (
                    <div className="mb-4">
                        <p className="text-sm text-gray-600 mb-2">Showing the orders placed on this browser.</p>
                        {guestCodeCard('See every order for your number')}
                    </div>
                )}
                {isLoading ? (
                    <div className="space-y-4">
                        {[1, 2, 3].map(i => (
                            <Skeleton key={i} className="h-48 w-full rounded-2xl" />
                        ))}
                    </div>
                ) : filteredAndSortedOrders.length === 0 ? (
                    <div className="text-center py-16">
                        <div className="w-24 h-24 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-4">
                            <Package className="h-12 w-12 text-gray-400" />
                        </div>
                        <h3 className="text-xl font-semibold text-gray-900 mb-2">
                            {orders.length === 0 ? 'No orders yet' : 'No orders match your filters'}
                        </h3>
                        <p className="text-gray-500 mb-6">
                            {orders.length === 0 
                                ? 'Start ordering from your favorite restaurants!' 
                                : 'Try adjusting your filters to see more orders'}
                        </p>
                        {orders.length === 0 ? (
                            <Link to={createPageUrl('Home')}>
                                <Button className="bg-orange-500 hover:bg-orange-600">Browse Restaurants</Button>
                            </Link>
                        ) : (
                            <Button onClick={clearFilters} variant="outline">
                                Clear All Filters
                            </Button>
                        )}
                    </div>
                ) : (
                    <>
                        {/* Results Summary */}
                        <div className="mb-4 flex items-center justify-between text-sm text-gray-600">
                            <span>
                                Showing {filteredAndSortedOrders.length} of {orders.length} order{orders.length !== 1 ? 's' : ''}
                            </span>
                        </div>

                        <div className="space-y-3 sm:space-y-4">
                        {filteredAndSortedOrders.filter(order => order && order.id && order.restaurant_name).map((order, index) => {
                            const status = statusConfig[order?.status] || statusConfig.pending;
                            const StatusIcon = status?.icon || Clock;
                            
                            return (
                                <motion.div
                                    key={order.id}
                                    initial={{ opacity: 0, y: 20 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ delay: index * 0.05 }}
                                >
                                    <Card className="overflow-hidden">
                                        <CardContent className="p-4 sm:p-6">
                                            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4 mb-4">
                                               <div>
                                                   <div className="flex items-center flex-wrap gap-2 mb-1">
                                                       <h3 className="font-semibold text-base sm:text-lg text-gray-900">
                                                           {order?.restaurant_name || 'Restaurant'}
                                                       </h3>
                                                       {order?.is_scheduled && (
                                                           <Badge variant="outline" className="text-xs">
                                                               <Clock className="h-3 w-3 mr-1" />
                                                               Scheduled
                                                           </Badge>
                                                       )}
                                                   </div>
                                                   {order?.order_type === 'collection' && order?.order_number && (
                                                       <p className="text-lg font-bold text-orange-600 mb-1">
                                                           Collection Code: {order.order_number}
                                                       </p>
                                                   )}
                                                   <p className="text-sm text-gray-500">
                                                       {order?.created_date ? format(new Date(order.created_date), 'MMM d, yyyy • h:mm a') : 'N/A'}
                                                   </p>
                                                   {order?.is_scheduled && order?.scheduled_for && (
                                                       <p className="text-xs text-orange-600 mt-1">
                                                           Scheduled for: {format(new Date(order.scheduled_for), 'MMM d, yyyy • h:mm a')}
                                                       </p>
                                                   )}
                                               </div>
                                               <Badge className={`${status?.color || 'bg-gray-100 text-gray-700'} flex items-center gap-1.5 px-3 py-1.5`}>
                                                   <StatusIcon className="h-4 w-4" />
                                                   {status?.label || 'Unknown'}
                                               </Badge>
                                            </div>

                                            <div className="space-y-2 mb-4">
                                {(order.items || []).map((item, i) => (
                                                   <div key={i} className="text-sm">
                                                       <div className="flex justify-between">
                                                           <span className="text-gray-600">
                                                               {item?.quantity || 0}x {item?.name || 'Item'}
                                                           </span>
                                                           <span className="text-gray-900">
                                                               {moneyFor(((item?.price || 0) * (item?.quantity || 0)), order.restaurant_id)}
                                                           </span>
                                                       </div>
                                                       {item?.customizations && typeof item.customizations === 'object' && (
                                                           <div className="text-xs text-gray-500 mt-1 ml-4">
                                                               {Object.entries(item.customizations)
                                                                   .map(([key, value]) => {
                                                                       // Skip empty values
                                                                       if (!value || (Array.isArray(value) && value.length === 0)) {
                                                                           return null;
                                                                       }
                                                                       // Skip complex nested objects
                                                                       if (typeof value === 'object' && !Array.isArray(value)) {
                                                                           // Try to extract meaningful value from nested objects
                                                                           if (value && typeof value === 'object' && 'selection' in value) {
                                                                               return (
                                                                                   <div key={key}>
                                                                                       {key}: {String(value.selection || '')}
                                                                                   </div>
                                                                               );
                                                                           }
                                                                           return null;
                                                                       }
                                                                       const displayValue = Array.isArray(value) ? value.join(', ') : String(value);
                                                                       return (
                                                                           <div key={key}>
                                                                               {key}: {displayValue}
                                                                           </div>
                                                                       );
                                                                   })
                                                                   .filter(Boolean)
                                                               }
                                                           </div>
                                                       )}
                                                   </div>
                                               ))}
                                               </div>

                                               <div className="border-t pt-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                                                {order?.order_type !== 'dine_in' && (
                                                    <div className="flex items-start gap-2 text-sm text-gray-500">
                                                        <MapPin className="h-4 w-4 mt-0.5 shrink-0" />
                                                        <span className="line-clamp-1">
                                                            {order?.order_type === 'collection' 
                                                                ? 'Collect from restaurant' 
                                                                : (order?.delivery_address || 'Address not provided')}
                                                        </span>
                                                    </div>
                                                )}
                                                {order?.order_type === 'dine_in' && order?.table_number && (
                                                    <div className="flex items-start gap-2 text-sm text-gray-500">
                                                        <MapPin className="h-4 w-4 mt-0.5 shrink-0" />
                                                        <span>{order.table_number}</span>
                                                    </div>
                                                )}
                                                <div className="flex items-center gap-4">
                                                    {order?.estimated_delivery && order?.status !== 'delivered' && order?.status !== 'cancelled' && (
                                                       <span className="text-sm text-gray-500">
                                                           ETA: {order.estimated_delivery}
                                                       </span>
                                                    )}
                                                    <span className="font-bold text-lg">{moneyFor((order?.total || 0), order.restaurant_id)}</span>
                                                    </div>
                                                    </div>

                                                    {order?.status === 'cancelled' && order?.rejection_reason && (
                                                    <div className="border-t pt-4">
                                                    <div className="bg-red-50 border border-red-200 rounded-lg p-3">
                                                        <p className="text-sm font-semibold text-red-900 mb-1">Order Cancelled</p>
                                                        <p className="text-sm text-red-700">{order.rejection_reason}</p>
                                                    </div>
                                                    </div>
                                                    )}

                                                    {order?.status_history && <OrderStatusTimeline statusHistory={order.status_history} />}

                                                    {(order?.status !== 'delivered' && order?.status !== 'cancelled') && (
                                                       <div className="border-t pt-4 flex flex-col sm:flex-row gap-2">
                                                           <Link to={createPageUrl('TrackOrder') + '?id=' + (order?.id || '')} className="flex-1">
                                                               <Button variant="outline" className="w-full">
                                                                   <Navigation className="h-4 w-4 mr-2" />
                                                                   Track Order
                                                               </Button>
                                                           </Link>
                                                           <Button 
                                                               variant="outline" 
                                                               className="flex-1"
                                                               onClick={() => setMessagingOrder(order)}
                                                           >
                                                               <MessageSquare className="h-4 w-4 mr-2" />
                                                               Message Restaurant
                                                           </Button>
                                                       </div>
                                                    )}

                                                    {order?.status === 'refund_requested' && (
                                                        <div className="border-t pt-4">
                                                            <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3">
                                                                <div className="flex gap-2">
                                                                    <AlertCircle className="h-5 w-5 text-yellow-600 shrink-0" />
                                                                    <div>
                                                                        <p className="text-sm font-semibold text-yellow-900">Refund Requested</p>
                                                                        <p className="text-xs text-yellow-700 mt-1">
                                                                            Your refund request is being reviewed by the restaurant.
                                                                            Amount: {moneyPrefix(countryOf(order.restaurant_id))}{order.refund_requested_amount?.toFixed(2) || '0.00'}
                                                                        </p>
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    )}

                                                    {order?.status === 'refunded' && (
                                                        <div className="border-t pt-4">
                                                            <div className="bg-green-50 border border-green-200 rounded-lg p-3">
                                                                <p className="text-sm font-semibold text-green-900">Refund Processed</p>
                                                                <p className="text-xs text-green-700 mt-1">
                                                                    Amount refunded: {moneyPrefix(countryOf(order.restaurant_id))}{order?.refund_amount?.toFixed(2) || '0.00'}
                                                                </p>
                                                            </div>
                                                        </div>
                                                    )}

                                                    {(order?.status === 'delivered' || order?.status === 'cancelled') && (
                                                        <div className="border-t pt-4 flex flex-col sm:flex-row gap-2">
                                                            <Button
                                                               onClick={() => reorderOrder(order)}
                                                               disabled={reordering === order.id}
                                                               className="flex-1 bg-orange-500 hover:bg-orange-600"
                                                            >
                                                                {reordering === order.id
                                                                    ? <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                                                    : <RotateCcw className="h-4 w-4 mr-2" />
                                                                }
                                                                {reordering === order.id ? 'Checking...' : 'Quick Reorder'}
                                                            </Button>
                                                            {order?.status === 'delivered' && !reviews.find(r => r.order_id === order?.id) && (
                                                                <Button
                                                                    onClick={() => setReviewingOrder(order)}
                                                                    variant="outline"
                                                                    className="flex-1"
                                                                >
                                                                    <Star className="h-4 w-4 mr-2" />
                                                                    Review
                                                                </Button>
                                                            )}
                                                            {order?.status === 'delivered' && order?.status !== 'refund_requested' && order?.status !== 'refunded' && (
                                                                <Button
                                                                    onClick={() => setRefundingOrder(order)}
                                                                    variant="outline"
                                                                    className="flex-1 text-orange-600"
                                                                >
                                                                    <AlertCircle className="h-4 w-4 mr-2" />
                                                                    Refund
                                                                    </Button>
                                                                    )}
                                                                    </div>
                                                                    )}
                                                                    </CardContent>
                                    </Card>
                                </motion.div>
                            );
                        })}
                        </div>
                    </>
                )}
            </div>

            <LeaveReviewDialog
                open={!!reviewingOrder}
                onClose={() => setReviewingOrder(null)}
                order={reviewingOrder}
            />

            <RequestRefundDialog
                open={!!refundingOrder}
                onClose={() => setRefundingOrder(null)}
                order={refundingOrder}
                onSubmit={handleRefundRequest}
            />

            <Dialog open={!!messagingOrder} onOpenChange={() => setMessagingOrder(null)}>
                 <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
                     <DialogHeader>
                         <DialogTitle>Chat with {messagingOrder?.restaurant_name || 'Restaurant'}</DialogTitle>
                     </DialogHeader>
                     {messagingOrder && (
                         <CustomerMessaging 
                             orderId={messagingOrder.id} 
                             restaurantId={messagingOrder.restaurant_id} 
                         />
                     )}
                 </DialogContent>
             </Dialog>
            </div>
            </PullToRefresh>
            );
            }