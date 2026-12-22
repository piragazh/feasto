import { sizedImage } from '@/lib/image-size';
import MenuPhoto from '@/components/order/MenuPhoto';
import React, { useState, useEffect, useCallback, useMemo, useRef, Suspense, lazy } from 'react';
import { preloadCheckoutPage, whenIdle } from '@/lib/route-preload';
import { base44 } from '@/api/base44Client';
import { useBrandAccent } from '@/lib/useBrandAccent';
import { activeSeasonal } from '@/lib/seasonalEffects';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { createPageUrl } from '@/utils';
import { isWithinInterval } from 'date-fns';
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Star, Clock, Bike, ArrowLeft, ShoppingBag, MapPin, Info, Search, ChevronLeft, ChevronRight } from 'lucide-react';
import MenuLayoutWrapper from '@/components/restaurant/MenuLayoutWrapper';
import ItemCustomizationModal from '@/components/restaurant/ItemCustomizationModal';
import CartDrawer from '@/components/cart/CartDrawer';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import RestaurantSectionErrorBoundary from '@/components/restaurant/RestaurantSectionErrorBoundary';
import TemporaryClosureBanner from '@/components/restaurant/TemporaryClosureBanner';
import { sellsAt, inHours, nextOpening, restaurantTz } from '@/lib/item-availability';
import { sanitizeBranding, brandTokens, ensureBrandFont, contrastRatio } from '@/lib/branding';
import { tilesDesignOn, orderAccentVars } from '@/lib/orderDesign';
import { itemColor, categoryColor } from '@/lib/posTileColors';
import { OrderTile, OrderTileGrid, OrderCategoryChips, OrderTypeSwitch } from '@/components/order/v2/OrderTiles';
import { OrderBasketBar, OrderBasketPanel, lineKey } from '@/components/order/v2/OrderBasket';
import { formatMoney, currencySymbol, currencyCode } from '@/lib/money';
import { MoneyProvider, moneyPrefix } from '@/lib/MoneyContext';
import { usableOptionGroups } from '@/lib/option-groups';

// Lazy load heavy components
// Carries the map library, so it waits until someone opens it.
const RestaurantInfoDialog = lazy(() => import('@/components/restaurant/RestaurantInfoDialog'));
const ImageGallery = lazy(() => import('@/components/restaurant/ImageGallery'));
const OpeningHours = lazy(() => import('@/components/restaurant/OpeningHours'));
const SpecialOffers = lazy(() => import('@/components/restaurant/SpecialOffers'));
const PopularItems = lazy(() => import('@/components/restaurant/PopularItems'));
const ReviewsSection = lazy(() => import('@/components/restaurant/ReviewsSection'));
const ActivePromotionsBanner = lazy(() => import('@/components/restaurant/ActivePromotionsBanner'));
const InfoSection = lazy(() => import('@/components/restaurant/InfoSection'));
const RestaurantProfileSection = lazy(() => import('@/components/restaurant/RestaurantProfileSection'));
const MealDealsSection = lazy(() => import('@/components/restaurant/MealDealsSection'));
const CategoryDealCustomizationModal = lazy(() => import('@/components/restaurant/CategoryDealCustomizationModal'));
// Loaded only while a seasonal animation is scheduled for today.
const SeasonalEffect = lazy(() => import('@/components/restaurant/SeasonalEffect'));

export default function Restaurant({ restaurantId: propRestaurantId }) {
    const navigate = useNavigate();
    // Accept restaurantId from props (from Home page) or fall back to sessionStorage/URL
    const [restaurantId, setRestaurantId] = useState(() => {
        const urlParams = new URLSearchParams(window.location.search);
        return propRestaurantId || urlParams.get('id') || (window.location.pathname === '/' ? sessionStorage.getItem('customDomainRestaurantId') : null);
    });
    
    useEffect(() => {
        const syncRestaurantId = () => {
            const urlParams = new URLSearchParams(window.location.search);
            const paramId = urlParams.get('id');
            const customId = window.location.pathname === '/' ? sessionStorage.getItem('customDomainRestaurantId') : null;
            const nextId = propRestaurantId || paramId || customId;

            if (window.location.pathname === '/' && nextId) {
                sessionStorage.setItem('customDomainRestaurantId', nextId);
            }

            setRestaurantId((prev) => (prev === nextId ? prev : nextId));
        };

        syncRestaurantId();
        window.addEventListener('focus', syncRestaurantId);
        window.addEventListener('storage', syncRestaurantId);

        return () => {
            window.removeEventListener('focus', syncRestaurantId);
            window.removeEventListener('storage', syncRestaurantId);
        };
    }, [propRestaurantId]);
    
    const [cart, setCart] = useState([]);
    const [cartOpen, setCartOpen] = useState(false);
    const [activeCategory, setActiveCategory] = useState('all');
    const [customizationModalOpen, setCustomizationModalOpen] = useState(false);
    const [selectedItem, setSelectedItem] = useState(null);
    const [categoryDealModalOpen, setCategoryDealModalOpen] = useState(false);
    const [selectedDeal, setSelectedDeal] = useState(null);
    const [menuSearchQuery, setMenuSearchQuery] = useState('');
    const [showSearchSuggestions, setShowSearchSuggestions] = useState(false);
    const [orderType, setOrderType] = useState('delivery'); // 'delivery' or 'collection'
    const [showTimeWarning, setShowTimeWarning] = useState(false);
    const [timeWarningMessage, setTimeWarningMessage] = useState('');
    const [activeCategoryScroll, setActiveCategoryScroll] = useState('');
    const [showInfoDialog, setShowInfoDialog] = useState(false);
    const [showCartConflictDialog, setShowCartConflictDialog] = useState(false);
    const [previousCartData, setPreviousCartData] = useState(null);
    const [appliedPromotions, setAppliedPromotions] = useState([]);
    // Checkout is its own download: have it ready before they press the button.
    useEffect(() => whenIdle(preloadCheckoutPage), []);
    const [showOutsideHoursConfirmation, setShowOutsideHoursConfirmation] = useState(false);

    // Load cart from localStorage with error handling
    useEffect(() => {
        try {
            const savedCart = localStorage.getItem('cart');
            const savedRestaurantId = localStorage.getItem('cartRestaurantId');
            const savedRestaurantName = localStorage.getItem('cartRestaurantName');
            
            if (savedCart && savedRestaurantId) {
                const parsedCart = JSON.parse(savedCart);
                if (Array.isArray(parsedCart) && parsedCart.length > 0) {
                    if (savedRestaurantId === restaurantId) {
                        // Same restaurant - load cart
                        setCart(parsedCart);
                    } else {
                        // Different restaurant - show conflict dialog
                        setPreviousCartData({
                            cart: parsedCart,
                            restaurantName: savedRestaurantName || 'another restaurant'
                        });
                        setShowCartConflictDialog(true);
                    }
                }
            }
        } catch (error) {
            console.error('Cart load error:', error);
            localStorage.removeItem('cart');
            localStorage.removeItem('cartRestaurantId');
            localStorage.removeItem('appliedPromotions');
            toast.error('Cart data corrupted. Starting fresh.');
        }
    }, [restaurantId]);

    // Save cart to localStorage with error handling
    useEffect(() => {
        try {
            if (cart.length > 0) {
                localStorage.setItem('cart', JSON.stringify(cart));
                if (restaurantId) {
                    localStorage.setItem('cartRestaurantId', restaurantId);
                }
            } else {
                // Cart is empty — clean up storage
                localStorage.removeItem('cart');
                localStorage.removeItem('cartRestaurantId');
                localStorage.removeItem('cartRestaurantName');
                localStorage.removeItem('appliedPromotions');
            }
        } catch (error) {
            toast.error('Unable to save cart. Storage may be full.');
        }
    }, [cart, restaurantId]);

    // The chat assistant shares this page's basket: when it adds or removes something
    // it replaces the basket in storage and announces it here, so the page's own copy
    // (which it saves back on every change) never overwrites the chat's items.
    useEffect(() => {
        const onChatCart = (e) => {
            if (e?.detail?.restaurantId && e.detail.restaurantId === restaurantId && Array.isArray(e.detail.cart)) {
                setCart(e.detail.cart);
            }
        };
        window.addEventListener('mealdrop:cart-replaced', onChatCart);
        return () => window.removeEventListener('mealdrop:cart-replaced', onChatCart);
    }, [restaurantId]);

    const handleKeepOldCart = () => {
        setShowCartConflictDialog(false);
        navigate(sessionStorage.getItem('customDomainRestaurantId') ? '/' : createPageUrl('Home'));
    };

    const handleStartNewCart = () => {
        clearCart();
        setShowCartConflictDialog(false);
        toast.success('Started new cart');
    };

    const { data: restaurant, isLoading: restaurantLoading, error: restaurantError } = useQuery({
        queryKey: ['restaurant', restaurantId],
        queryFn: async () => {
            if (!restaurantId) {
                throw new Error('No restaurant ID provided');
            }
            const restaurants = await base44.entities.Restaurant.filter({ id: restaurantId });
            if (!restaurants || restaurants.length === 0) {
                throw new Error('Restaurant not found');
            }
            return restaurants[0];
        },
        enabled: !!restaurantId,
        retry: 2,
        staleTime: 10 * 60 * 1000,
        gcTime: 15 * 60 * 1000,
    });

    // Its OWN query key. PopularItems cached ALL items (POS-only included) under
    // ['menuItems', id] on this same page, so whichever loaded last decided what
    // this menu showed - and POS-only items appeared online (27 Sep).
    const { data: onlineItems = [], isLoading: menuLoading } = useQuery({
    queryKey: ['menuItems', 'online', restaurantId],
    queryFn: async () => {
        const items = await base44.entities.MenuItem.filter({ restaurant_id: restaurantId });
        return Array.isArray(items) ? items.filter(item =>
            item.is_available !== false && sellsAt(item, 'online')
        ) : [];
    },
        enabled: !!restaurantId,
        staleTime: 10 * 60 * 1000,
        gcTime: 15 * 60 * 1000,
    });

    // Time windows, re-checked every minute so items come and go on the hour
    // without a reload. Outside its hours an item is HIDDEN (as on the delivery
    // apps) unless the owner ticked "Show on the online menu outside these
    // hours" - then it shows greyed with "Available from 17:00". Either way it
    // cannot be added; checkout and the server refuse it too.
    const [menuNow, setMenuNow] = useState(() => new Date());
    // Item times run on the restaurant's own clock (UK unless its country says otherwise).
    const menuTz = restaurantTz(restaurant);
    useEffect(() => {
        const t = setInterval(() => setMenuNow(new Date()), 60 * 1000);
        return () => clearInterval(t);
    }, []);
    const menuItems = useMemo(
        () => onlineItems.filter(i => i.show_outside_hours === true || inHours(i, menuNow, menuTz)),
        [onlineItems, menuNow, menuTz]);
    const offHours = useMemo(() => new Map(
        menuItems.filter(i => !inHours(i, menuNow, menuTz)).map(i => [i.id, nextOpening(i, menuNow, menuTz) || ''])
    ), [menuItems, menuNow, menuTz]);

    const { data: mealDeals = [], error: dealsError } = useQuery({
        queryKey: ['mealDeals', restaurantId],
        queryFn: async () => {
            const deals = await base44.entities.MealDeal.filter({ restaurant_id: restaurantId, is_active: true });
            return Array.isArray(deals) ? deals : [];
        },
        enabled: !!restaurantId,
        staleTime: 10 * 60 * 1000,
        gcTime: 15 * 60 * 1000,
    });

    const { data: promotions = [] } = useQuery({
        queryKey: ['promotions', restaurantId],
        queryFn: () => base44.entities.Promotion.filter({ restaurant_id: restaurantId }),
        enabled: !!restaurantId,
        staleTime: 10 * 60 * 1000,
        gcTime: 15 * 60 * 1000,
    });

    const categories = React.useMemo(() => {
        // Get category order - use exact case matching with actual menu item categories
        const categoryOrder = restaurant?.category_order || [];
        const allCategories = [...new Set(menuItems.map(item => item.category).filter(Boolean))];
        
        // Create map of lowercase to actual category name from menu items
        const categoryMap = {};
        allCategories.forEach(cat => {
            categoryMap[cat.toLowerCase()] = cat;
        });
        
        // Map the stored order to actual menu item category names
        const ordered = categoryOrder
            .map(savedCat => {
                // Find the actual category name in menu items (case-insensitive)
                return categoryMap[savedCat.toLowerCase()] || savedCat;
            })
            .filter(cat => allCategories.includes(cat));
        
        // Add any categories not in the order yet (sorted alphabetically)
        const orderedSet = new Set(ordered);
        const unordered = allCategories
            .filter(cat => !orderedSet.has(cat))
            .sort();
        
        return [...ordered, ...unordered];
    }, [menuItems, restaurant?.category_order]);

    const categoryRefs = React.useRef({});
    const categoriesIndexMap = React.useMemo(() => {
        // Create a map of category names to their display order for consistency
        return Object.fromEntries(categories.map((cat, idx) => [cat, idx]));
    }, [categories]);

    const [debouncedSearch, setDebouncedSearch] = useState('');
    
    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedSearch(menuSearchQuery);
        }, 300);
        return () => clearTimeout(timer);
    }, [menuSearchQuery]);

    const searchSuggestions = React.useMemo(() => {
        if (!debouncedSearch || debouncedSearch.length < 2) return [];
        
        return menuItems
            .filter(item => 
                item.name?.toLowerCase().includes(debouncedSearch.toLowerCase()) ||
                item.description?.toLowerCase().includes(debouncedSearch.toLowerCase())
            )
            .slice(0, 5);
    }, [menuItems, debouncedSearch]);

    const itemsByCategory = React.useMemo(() => {
        let items = menuItems;
        
        if (debouncedSearch) {
            items = items.filter(item => 
                item.name?.toLowerCase().includes(debouncedSearch.toLowerCase()) ||
                item.description?.toLowerCase().includes(debouncedSearch.toLowerCase())
            );
        }
        
        // Group items by their actual category names
        const grouped = {};
        items.forEach(item => {
            const cat = item.category || 'Other';
            if (!grouped[cat]) grouped[cat] = [];
            grouped[cat].push(item);
        });
        
        // Sort items within each category by restaurant's item_order
        const itemOrder = restaurant?.item_order || {};
        Object.keys(grouped).forEach(category => {
            const categoryOrder = itemOrder[category] || [];
            const categoryItems = grouped[category];
            
            // Separate ordered and unordered items
            const ordered = categoryOrder
                .map(id => categoryItems.find(item => item.id === id))
                .filter(Boolean);
            const orderedIds = new Set(ordered.map(item => item.id));
            const unordered = categoryItems.filter(item => !orderedIds.has(item.id));
            
            grouped[category] = [...ordered, ...unordered];
        });
        
        return grouped;
    }, [menuItems, debouncedSearch, restaurant?.item_order]);

    const categoryNavRef = React.useRef(null);
    const [showLeftArrow, setShowLeftArrow] = React.useState(false);
    const [showRightArrow, setShowRightArrow] = React.useState(false);

    const scrollToCategory = (category) => {
        const element = categoryRefs.current[category];
        if (element) {
            element.scrollIntoView({ 
                behavior: 'smooth', 
                block: 'start'
            });
        }
    };

    const scrollCategories = (direction) => {
        if (categoryNavRef.current) {
            const scrollAmount = 200;
            categoryNavRef.current.scrollBy({
                left: direction === 'left' ? -scrollAmount : scrollAmount,
                behavior: 'smooth'
            });
        }
    };

    const checkScrollButtons = () => {
        if (categoryNavRef.current) {
            const { scrollLeft, scrollWidth, clientWidth } = categoryNavRef.current;
            setShowLeftArrow(scrollLeft > 0);
            setShowRightArrow(scrollLeft < scrollWidth - clientWidth - 5);
        }
    };

    // Auto-scroll category nav to show active category
    useEffect(() => {
        if (activeCategoryScroll && categoryNavRef.current) {
            const activeButton = categoryNavRef.current.querySelector(`[data-category="${activeCategoryScroll}"]`);
            if (activeButton) {
                activeButton.scrollIntoView({ 
                    behavior: 'smooth', 
                    block: 'nearest',
                    inline: 'center'
                });
            }
        }
    }, [activeCategoryScroll]);

    useEffect(() => {
        checkScrollButtons();
        const nav = categoryNavRef.current;
        if (nav) {
            nav.addEventListener('scroll', checkScrollButtons);
            window.addEventListener('resize', checkScrollButtons);
            return () => {
                nav.removeEventListener('scroll', checkScrollButtons);
                window.removeEventListener('resize', checkScrollButtons);
            };
        }
    }, [categories]);

    // Scroll spy - update active category based on scroll position
     useEffect(() => {
         const handleScroll = () => {
             const scrollPosition = window.scrollY + 200;
             
             for (const category of categories) {
                 const element = categoryRefs.current[category];
                 if (element) {
                     const offsetTop = element.offsetTop;
                     const offsetBottom = offsetTop + element.offsetHeight;
                     
                     if (scrollPosition >= offsetTop && scrollPosition < offsetBottom) {
                         setActiveCategoryScroll(category);
                         break;
                     }
                 }
             }
         };

         window.addEventListener('scroll', handleScroll);
         handleScroll();

         return () => window.removeEventListener('scroll', handleScroll);
     }, [categories]);

    const getActivePromotionForItem = useCallback((itemId) => {
        const now = new Date();
        return promotions.find(promo => {
            if (!promo.is_active) return false;
            if (!promo.applicable_items?.includes(itemId)) return false;
            if (!['buy_one_get_one', 'buy_two_get_one'].includes(promo.promotion_type)) return false;
            
            const start = new Date(promo.start_date);
            const end = new Date(promo.end_date);
            if (!isWithinInterval(now, { start, end })) return false;
            
            if (promo.usage_limit && promo.usage_count >= promo.usage_limit) return false;
            
            return true;
        });
    }, [promotions]);

    const handleItemClick = (item) => {
        // Nothing outside its hours can be added, shown greyed or not (a search
        // result, a deal, a stale screen) - checkout and the server refuse it.
        if (item && !inHours(item, menuNow, menuTz)) {
            const at = nextOpening(item, menuNow, menuTz);
            toast.error(at ? `${item.name} is available from ${at}` : `${item.name} isn't available right now`);
            return;
        }
        // Block adding items if restaurant has temporarily paused orders
        if (restaurant?.temporary_closure?.enabled) {
            toast.error('This restaurant is not currently accepting orders');
            return;
        }
        // If item has customizations, open modal; otherwise add directly
        if (usableOptionGroups(item.customization_options).length > 0) {
            setSelectedItem(item);
            setCustomizationModalOpen(true);
        } else {
            addToCartDirect(item);
        }
    };

    const addToCartDirect = (item) => {
        try {
            if (!item || !item.id || !item.name || item.price == null) {
                toast.error('Invalid item data');
                return;
            }

            if (item.is_available === false) {
                toast.error(`${item.name} is currently unavailable`);
                return;
            }

            // Check for active BOGO promotions
            const activePromotion = getActivePromotionForItem(item.id);
            let quantityToAdd = 1;
            let promoMessage = '';

            if (activePromotion) {
                if (activePromotion.promotion_type === 'buy_one_get_one') {
                    quantityToAdd = 2;
                    promoMessage = ' - Buy 1 Get 1 Free! 🎉';
                } else if (activePromotion.promotion_type === 'buy_two_get_one') {
                    quantityToAdd = 3;
                    promoMessage = ' - Buy 2 Get 1 Free! 🎉';
                }
            }

            const existing = cart.find(i => 
                i.menu_item_id === item.id && 
                !i.customizations && 
                !i.itemQuantities &&
                !i.is_deal
            );
            
            if (existing) {
                setCart(prev => prev.map(i => 
                    i.menu_item_id === item.id && !i.customizations && !i.itemQuantities && !i.is_deal
                        ? { ...i, quantity: i.quantity + quantityToAdd }
                        : i
                ));
            } else {
                const newItem = {
                    menu_item_id: item.id,
                    name: item.name,
                    price: item.price,
                    quantity: quantityToAdd,
                    image_url: item.image_url
                };
                if (activePromotion) {
                    newItem.promotion_id = activePromotion.id;
                    newItem.promotion_type = activePromotion.promotion_type;
                    newItem.promotion_name = activePromotion.name;
                }
                setCart(prev => [...prev, newItem]);
            }
            
            // Google Ads ADD_TO_CART conversion
            if (typeof window !== 'undefined' && window.gtag) {
                window.gtag('event', 'conversion', {
                    send_to: 'AW-18537041821/_S3lCJXiuKkdEJ2fk4dF',
                    value: item.price * quantityToAdd,
                    currency: currencyCode(restaurant),
                });
            }
            toast.success(`🛒 ${item.name} added to cart${promoMessage}`, {
                duration: 3000,
                style: {
                    background: activePromotion ? '#8b5cf6' : '#10b981',
                    color: '#fff',
                    fontWeight: '600',
                    padding: '16px',
                    borderRadius: '12px'
                }
            });
        } catch (error) {
            toast.error('Failed to add item to cart');
        }
    };

    const addToCartWithCustomizations = (itemData) => {
        try {
            if (!itemData || !itemData.id || !itemData.name) {
                toast.error('Invalid item data');
                return;
            }

            if (itemData.quantity < 1) {
                toast.error('Quantity must be at least 1');
                return;
            }

            const customizationKey = JSON.stringify({
                customizations: itemData.customizations || {},
                itemQuantities: itemData.itemQuantities || {}
            });
            
            const existing = cart.find(i => 
                i.menu_item_id === itemData.id && 
                JSON.stringify({
                    customizations: i.customizations || {},
                    itemQuantities: i.itemQuantities || {}
                }) === customizationKey
            );
            
            if (existing) {
                setCart(prev => prev.map(i => 
                    i.menu_item_id === itemData.id && 
                    JSON.stringify({
                        customizations: i.customizations || {},
                        itemQuantities: i.itemQuantities || {}
                    }) === customizationKey
                        ? { ...i, quantity: i.quantity + itemData.quantity }
                        : i
                ));
            } else {
                setCart(prev => [...prev, {
                    menu_item_id: itemData.id,
                    name: itemData.name,
                    price: itemData.final_price,
                    quantity: itemData.quantity,
                    image_url: itemData.image_url,
                    customizations: itemData.customizations,
                    itemQuantities: itemData.itemQuantities
                }]);
            }
            
            // Google Ads ADD_TO_CART conversion
            if (typeof window !== 'undefined' && window.gtag) {
                window.gtag('event', 'conversion', {
                    send_to: 'AW-18537041821/_S3lCJXiuKkdEJ2fk4dF',
                    value: (itemData.final_price || 0) * (itemData.quantity || 1),
                    currency: currencyCode(restaurant),
                });
            }
            toast.success(`🛒 ${itemData.name} added to cart`, {
                duration: 2000,
                style: {
                    background: '#10b981',
                    color: '#fff',
                    fontWeight: '600',
                    padding: '16px',
                    borderRadius: '12px'
                }
            });
        } catch (error) {
            toast.error('Failed to add item to cart');
        }
    };

    const addMealDealToCart = (deal) => {
        setCart(prev => [...prev, {
            menu_item_id: `deal_${deal.id}`,
            name: deal.name,
            price: deal.deal_price,
            quantity: 1,
            image_url: deal.image_url,
            is_deal: true,
            fixed_items: deal.items || [],
            selected_items: deal.category_rules?.length === 0 ? null : {}
        }]);
        // Google Ads ADD_TO_CART conversion
        if (typeof window !== 'undefined' && window.gtag) {
            window.gtag('event', 'conversion', {
                send_to: 'AW-18537041821/_S3lCJXiuKkdEJ2fk4dF',
                value: deal.deal_price,
                currency: currencyCode(restaurant),
            });
        }
        toast.success(`🛒 ${deal.name} added to cart`, {
            duration: 2000,
            style: {
                background: '#10b981',
                color: '#fff',
                fontWeight: '600',
                padding: '16px',
                borderRadius: '12px'
            }
        });
    };

    const handleCustomizeDeal = (deal) => {
            setSelectedDeal(deal);
            // Open customization if deal has category rules (even if also has fixed items)
            if (deal.category_rules?.length > 0) {
                setCategoryDealModalOpen(true);
            } else {
                // No category rules, just add fixed items
                addMealDealToCart(deal);
            }
        };

    const addCategoryDealToCart = (dealData) => {
        setCart(prev => [...prev, {
            menu_item_id: `deal_${dealData.deal_id}_${Date.now()}`,
            name: dealData.deal_name,
            price: dealData.deal_price,
            quantity: dealData.quantity,
            image_url: selectedDeal?.image_url,
            is_deal: true,
            is_category_deal: true,
            selected_items: dealData.selected_items
        }]);
        // Google Ads ADD_TO_CART conversion
        if (typeof window !== 'undefined' && window.gtag) {
            window.gtag('event', 'conversion', {
                send_to: 'AW-18537041821/_S3lCJXiuKkdEJ2fk4dF',
                value: (dealData.deal_price || 0) * (dealData.quantity || 1),
                currency: currencyCode(restaurant),
            });
        }
        toast.success(`🛒 ${dealData.deal_name} added to cart`, {
            duration: 2000,
            style: {
                background: '#10b981',
                color: '#fff',
                fontWeight: '600',
                padding: '16px',
                borderRadius: '12px'
            }
        });
    };

    const updateQuantity = (menuItemId, newQuantity, customizationKey) => {
        if (newQuantity < 1) {
            removeFromCart(menuItemId, customizationKey);
            return;
        }
        
        if (customizationKey) {
            // Update specific customized item
            setCart(prev => prev.map((item, index) => {
                const itemKey = JSON.stringify({
                    customizations: item.customizations || {},
                    itemQuantities: item.itemQuantities || {}
                });
                return (item.menu_item_id === menuItemId && itemKey === customizationKey)
                    ? { ...item, quantity: newQuantity }
                    : item;
            }));
        } else {
            // Update first matching item without customizations
            setCart(prev => prev.map(item =>
                item.menu_item_id === menuItemId && !item.customizations && !item.itemQuantities
                    ? { ...item, quantity: newQuantity }
                    : item
            ));
        }
    };

    const removeFromCart = (menuItemId, customizationKey) => {
        if (customizationKey) {
            // Remove specific customized item
            setCart(prev => {
                let removed = false;
                return prev.filter((item) => {
                    if (removed) return true;
                    const itemKey = JSON.stringify({
                        customizations: item.customizations || {},
                        itemQuantities: item.itemQuantities || {}
                    });
                    if (item.menu_item_id === menuItemId && itemKey === customizationKey) {
                        removed = true;
                        return false;
                    }
                    return true;
                });
            });
        } else {
            // Remove first matching item without customizations
            setCart(prev => {
                let removed = false;
                return prev.filter((item) => {
                    if (removed) return true;
                    if (item.menu_item_id === menuItemId && !item.customizations && !item.itemQuantities) {
                        removed = true;
                        return false;
                    }
                    return true;
                });
            });
        }
    };

    const clearCart = () => {
        setCart([]);
        localStorage.removeItem('cart');
        localStorage.removeItem('cartRestaurantId');
    };

    const cartTotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const cartItemCount = cart.reduce((sum, item) => sum + item.quantity, 0);

    useEffect(() => {
        if (restaurantId && window.location.pathname === '/') {
            const currentId = sessionStorage.getItem('customDomainRestaurantId');
            if (currentId !== restaurantId) {
                sessionStorage.setItem('customDomainRestaurantId', restaurantId);
            }
        }
    }, [restaurantId]);

    // Load the brand font (custom styling only; the standard look uses the app font)
    useEffect(() => {
        const bc = sanitizeBranding(restaurant?.branding_config);
        if (bc.enabled && bc.font_style) ensureBrandFont(bc.font_style);
    }, [restaurant?.branding_config?.font_style, restaurant?.branding_config?.enabled]);

    // Brand colour on the cart drawer, dialogs and other pop-ups
    useBrandAccent(restaurant);

    // SEO Meta Tags - must be before any conditional returns
    useEffect(() => {
        if (!restaurant) return;

        try {
            // Title
            document.title = sessionStorage.getItem('customDomainRestaurantId')
                ? (restaurant.name || 'Restaurant')
                : `${restaurant.name || 'Restaurant'} - MealDrop`;

            // Meta description
            let metaDescription = document.querySelector('meta[name="description"]');
            if (!metaDescription) {
                metaDescription = document.createElement('meta');
                metaDescription.name = 'description';
                document.head.appendChild(metaDescription);
            }
            metaDescription.content = restaurant.seo_description || 
                `Order from ${restaurant.name} on MealDrop. ${restaurant.description || `Delicious ${restaurant.cuisine_type || 'food'} delivered to your door.`}${restaurant.rating ? ` ⭐ ${restaurant.rating.toFixed(1)} rating.` : ''} Delivery in ${restaurant.delivery_time || '30-45 min'}.`;

            // Keywords
            let metaKeywords = document.querySelector('meta[name="keywords"]');
            if (!metaKeywords) {
                metaKeywords = document.createElement('meta');
                metaKeywords.name = 'keywords';
                document.head.appendChild(metaKeywords);
            }
            const keywords = [
                restaurant.name,
                restaurant.cuisine_type,
                restaurant.cuisine_type ? `${restaurant.cuisine_type} delivery` : '',
                restaurant.cuisine_type ? `${restaurant.cuisine_type} near me` : '',
                restaurant.address ? `restaurant ${restaurant.address.split(',')[0]}` : '',
                ...(Array.isArray(restaurant.seo_keywords) ? restaurant.seo_keywords : [])
            ].filter(Boolean).join(', ');
            metaKeywords.content = keywords;

            // Open Graph tags
            const ogTags = [
                { property: 'og:title', content: `${restaurant.name} - ${restaurant.cuisine_type || 'Food'} Delivery` },
                { property: 'og:description', content: metaDescription.content },
                { property: 'og:type', content: 'restaurant' },
                { property: 'og:url', content: window.location.href },
                { property: 'og:image', content: (() => { const bc = sanitizeBranding(restaurant.branding_config); return (bc.enabled && bc.hero_image_url) || restaurant.image_url || 'https://res.cloudinary.com/dbbjc1cre/image/upload/v1767479445/my-project-page-1_qsv0xc.png'; })() }
            ];

            ogTags.forEach(({ property, content }) => {
                if (!content) return;
                let tag = document.querySelector(`meta[property="${property}"]`);
                if (!tag) {
                    tag = document.createElement('meta');
                    tag.setAttribute('property', property);
                    document.head.appendChild(tag);
                }
                tag.content = content;
            });

            // Structured Data (JSON-LD for Google)
            let structuredDataScript = document.querySelector('script[type="application/ld+json"]');
            if (!structuredDataScript) {
                structuredDataScript = document.createElement('script');
                structuredDataScript.type = 'application/ld+json';
                document.head.appendChild(structuredDataScript);
            }
            
            const structuredData = {
                "@context": "https://schema.org",
                "@type": "Restaurant",
                "name": restaurant.name,
                "image": restaurant.image_url,
                "description": restaurant.description,
                "servesCuisine": restaurant.cuisine_type,
                "priceRange": currencySymbol(restaurant)
            };

            if (restaurant.address) {
                structuredData.address = {
                    "@type": "PostalAddress",
                    "streetAddress": restaurant.address
                };
            }

            // Only real, approved reviews (the reviews function keeps these in step).
            if (restaurant.rating && restaurant.review_count > 0) {
                structuredData.aggregateRating = {
                    "@type": "AggregateRating",
                    "ratingValue": restaurant.rating,
                    "reviewCount": restaurant.review_count || 0
                };
            }

            if (restaurant.opening_hours && typeof restaurant.opening_hours === 'object') {
                structuredData.openingHoursSpecification = Object.entries(restaurant.opening_hours)
                    .filter(([day, hours]) => hours && !hours.closed)
                    .map(([day, hours]) => ({
                        "@type": "OpeningHoursSpecification",
                        "dayOfWeek": day.charAt(0).toUpperCase() + day.slice(1),
                        "opens": hours.open || '09:00',
                        "closes": hours.close || '22:00'
                    }));
            }

            structuredDataScript.textContent = JSON.stringify(structuredData);

            // Canonical URL
            let canonical = document.querySelector('link[rel="canonical"]');
            if (!canonical) {
                canonical = document.createElement('link');
                canonical.rel = 'canonical';
                document.head.appendChild(canonical);
            }
            canonical.href = window.location.href;
        } catch (error) {
            console.error('SEO meta tags error:', error);
        }
    }, [restaurant]);

    // Check if restaurant is open for delivery/collection
    const checkOrderingAvailable = (type = orderType) => {
        if (!restaurant) return { available: true, message: '' };

        const now = new Date();
        const dayName = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][now.getDay()];
        const currentTime = now.getHours() * 60 + now.getMinutes(); // minutes since midnight

        let hours;
        if (type === 'collection' && restaurant.collection_hours) {
            hours = restaurant.collection_hours[dayName];
        } else if (type === 'delivery' && restaurant.delivery_hours) {
            hours = restaurant.delivery_hours[dayName];
        } else {
            hours = restaurant.opening_hours?.[dayName];
        }

        // No hours saved at all: the shop follows its open/closed switch, as on the home page and checkout.
        if (!hours && restaurant.is_open && !restaurant.opening_hours && !restaurant.delivery_hours && !restaurant.collection_hours) {
            return { available: true, message: '' };
        }

        if (!hours || hours.closed) {
            return {
                available: false,
                message: `${type === 'collection' ? 'Collection' : 'Delivery'} is not available on ${dayName.charAt(0).toUpperCase() + dayName.slice(1)}s`
            };
        }

        const [openHour, openMin] = hours.open.split(':').map(Number);
        const [closeHour, closeMin] = hours.close.split(':').map(Number);
        const openTime = openHour * 60 + openMin;
        const closeTime = closeHour * 60 + closeMin;

        if (currentTime < openTime) {
            return {
                available: false,
                message: `${type === 'collection' ? 'Collection' : 'Delivery'} starts at ${hours.open}`
            };
        }

        if (currentTime > closeTime) {
            return {
                available: false,
                message: `${type === 'collection' ? 'Collection' : 'Delivery'} closed at ${hours.close}`
            };
        }

        return { available: true, message: '' };
    };

    const handleProceedToCheckout = () => {
        // Basic validation
        if (!cart || cart.length === 0) {
            toast.error('Your cart is empty');
            return;
        }

        if (!restaurant || !restaurant.name || !restaurant.id) {
            toast.error('Restaurant information unavailable');
            return;
        }

        // SECURITY: Validate all cart items are from this restaurant
        const validCart = cart.every(item => {
            if (!item.menu_item_id || !item.name || item.price == null || item.quantity < 1) {
                return false;
            }
            return true;
        });
        
        if (!validCart) {
            toast.error('Cart contains invalid items. Please refresh and try again.');
            clearCart();
            return;
        }

        // Check if ordering is available for current order type
        const availability = checkOrderingAvailable(orderType);
        if (!availability.available) {
            // Close cart drawer and show confirmation dialog
            setCartOpen(false);
            setShowOutsideHoursConfirmation(true);
            return;
        }

        // Proceed to checkout
        proceedToCheckoutFinal();
    };

    const proceedToCheckoutFinal = () => {
        // Save to localStorage
        try {
            localStorage.setItem('cart', JSON.stringify(cart));
            localStorage.setItem('cartRestaurantId', restaurantId);
            localStorage.setItem('orderType', orderType);
            localStorage.setItem('cartRestaurantName', restaurant?.name || '');
            if (appliedPromotions.length > 0) {
                localStorage.setItem('appliedPromotions', JSON.stringify(appliedPromotions));
            } else {
                localStorage.removeItem('appliedPromotions');
            }
        } catch (error) {
            console.error('localStorage error:', error);
            toast.error('Unable to save cart data');
            return;
        }
        
        // Google Ads BEGIN_CHECKOUT conversion
        if (typeof window !== 'undefined' && window.gtag) {
            window.gtag('event', 'conversion', {
                send_to: 'AW-18537041821/hxvPCI_Du6kdEJ2fk4dF',
                value: cartTotal,
                currency: currencyCode(restaurant),
            });
        }
        // Close drawer and navigate using React Router
        setCartOpen(false);
        setShowOutsideHoursConfirmation(false);
        navigate(createPageUrl('Checkout'));
    };

    if (restaurantLoading) {
        return (
            <div className="min-h-screen bg-gray-50">
                <Skeleton className="h-72 w-full" />
                <div className="max-w-4xl mx-auto px-4 py-8 space-y-4">
                    <Skeleton className="h-10 w-1/2" />
                    <Skeleton className="h-6 w-3/4" />
                </div>
            </div>
        );
    }

    if (restaurantError) {
        return (
            <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
                <div className="text-center max-w-md">
                    <h2 className="text-2xl font-bold text-gray-900 mb-2">Unable to load restaurant</h2>
                    <p className="text-gray-600 mb-4">{restaurantError.message || 'Please try again later'}</p>
                    <Link to={sessionStorage.getItem('customDomainRestaurantId') ? '/' : createPageUrl('Home')}>
                        <Button>Go Back Home</Button>
                    </Link>
                </div>
            </div>
        );
    }

    // Still waiting for custom domain ID to be set by Layout
    if (!restaurantId) {
        return (
            <div className="min-h-screen bg-gray-50 flex items-center justify-center">
                <div className="w-10 h-10 border-4 border-orange-500 border-t-transparent rounded-full animate-spin" />
            </div>
        );
    }

    if (!restaurantLoading && !restaurant) {
        return (
            <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
                <div className="text-center">
                    <h2 className="text-2xl font-bold text-gray-900 mb-4">Restaurant not found</h2>
                    <Link to={sessionStorage.getItem('customDomainRestaurantId') ? '/' : createPageUrl('Home')}>
                        <Button>Go Back Home</Button>
                    </Link>
                </div>
            </div>
        );
    }

    // ── Branding styles — computed inline (not a hook, safe after early returns) ──
    // brandTokens() returns only validated colours, so everything below is safe CSS.
    // Text colours are derived from each background so dark themes stay readable.
    const safeBranding = sanitizeBranding(restaurant?.branding_config);
    const brand = brandTokens(restaurant);

    // ── New design (colour tiles), see src/lib/orderDesign.js ──
    const tiles = tilesDesignOn(restaurant, typeof window !== 'undefined' ? window.location.search : '');
    const tileColors = { categoryColors: restaurant?.category_colors, categories };
    const menuById = new Map(menuItems.map(i => [i.id, i]));
    const colorOfLine = (line) => itemColor(menuById.get(line.menu_item_id) || {}, tileColors);
    const orderVars = orderAccentVars(brand, contrastRatio);
    const inBasket = {};
    for (const line of cart) inBasket[line.menu_item_id] = (inBasket[line.menu_item_id] || 0) + (Number(line.quantity) || 0);
    const closedNow = !!restaurant?.temporary_closure?.enabled;
    const brandingStyles = (() => {
        const t = brand;
        return `
            .restaurant-page {
                font-family: ${t.fontFamily};
                --brand-primary: ${t.primary};
                --brand-on-primary: ${t.onPrimary};
                --brand-page-text: ${t.pageText};
                --brand-page-muted: ${t.pageMuted};
            }
            .restaurant-page .bg-orange-500,
            .restaurant-page [class*="bg-orange-500"] {
                background-color: ${t.primary} !important;
                color: ${t.onPrimary} !important;
            }
            /* Text and icons inside brand-coloured buttons and badges */
            .restaurant-page [class*="bg-orange-500"] .text-white { color: ${t.onPrimary} !important; }
            .restaurant-page .text-orange-500,
            .restaurant-page [class*="text-orange-500"] { color: ${t.primary} !important; }
            .restaurant-page .border-orange-300 { border-color: ${t.primary}60 !important; }
            .restaurant-page .bg-orange-50 { background-color: ${t.primary}10 !important; }
            .restaurant-page .hover\\:bg-orange-100:hover { background-color: ${t.primary}20 !important; }
            .restaurant-page .hover\\:bg-orange-600:hover { background-color: ${t.primary}dd !important; }
            .restaurant-page .hover\\:text-orange-600:hover { color: ${t.primary} !important; }
            .restaurant-page .category-heading { color: ${t.heading} !important; }
            .restaurant-page .add-to-cart-btn {
                background-color: ${t.addToCart} !important;
                color: ${t.onAddToCart} !important;
            }
            .restaurant-page .add-to-cart-btn:hover {
                background-color: ${t.addToCart}dd !important;
                opacity: 0.9;
            }
            .restaurant-page .nav-bar-custom { background-color: ${t.nav} !important; }
            .restaurant-page .menu-card-custom { background-color: ${t.surface} !important; }
            .restaurant-page .menu-card-compact-item:hover {
                background-color: ${t.on ? t.surface : '#f9fafb'} !important;
            }
            /* Text sitting directly on the page background */
            .restaurant-page .brand-page-text,
            .restaurant-page h2.text-gray-900 { color: ${t.pageText} !important; }
            ${t.on ? `
            .restaurant-page .brand-page-muted { color: ${t.pageMuted} !important; }
            .restaurant-page .hero-overlay-custom {
                background: linear-gradient(to top, rgba(0,0,0,${t.heroOpacity}), rgba(0,0,0,${t.heroOpacity * 0.4}), rgba(0,0,0,0.1)) !important;
            }
            .restaurant-page .category-heading { border-color: ${t.heading}30 !important; }

            /* Menu cards: text follows the card colour */
            .restaurant-page .menu-card-custom .text-gray-900 { color: ${t.surfaceText} !important; }
            .restaurant-page .menu-card-custom .text-gray-600,
            .restaurant-page .menu-card-custom .text-gray-500 { color: ${t.surfaceMuted} !important; }
            .restaurant-page .menu-card-custom .text-orange-600,
            .restaurant-page .menu-card-custom .text-orange-700 { color: ${t.accentOnSurface} !important; }

            /* Bars that use the navigation colour */
            .restaurant-page .brand-nav-surface,
            .restaurant-page .nav-bar-custom { background-color: ${t.nav} !important; color: ${t.navText}; }
            .restaurant-page .brand-nav-surface .text-gray-600,
            .restaurant-page .brand-nav-surface .text-gray-400,
            .restaurant-page .nav-bar-custom .text-gray-700 { color: ${t.navMuted} !important; }

            /* Buttons and pills: button style + brand colours */
            .restaurant-page .brand-pill-active {
                background-color: ${t.primary} !important;
                color: ${t.onPrimary} !important;
                border-radius: ${t.radius} !important;
            }
            .restaurant-page .brand-pill {
                background-color: ${t.secondary} !important;
                color: ${t.onSecondary} !important;
                border-radius: ${t.radius} !important;
            }
            .restaurant-page .brand-pill:hover { filter: brightness(0.95); }
            .restaurant-page .brand-btn-primary {
                color: ${t.onPrimary} !important;
                border-radius: ${t.radius} !important;
            }

            /* Secondary colour for badges and placeholders */
            .restaurant-page .from-orange-100.to-orange-200,
            .restaurant-page .bg-orange-100 {
                background-image: none !important;
                background-color: ${t.secondary} !important;
                color: ${t.onSecondary} !important;
            }
            .restaurant-page .from-orange-100.to-orange-50 {
                background-image: none !important;
                background-color: ${t.secondary} !important;
            }
            .restaurant-page .from-orange-500.to-orange-600 {
                background-image: none !important;
                background-color: ${t.primary} !important;
            }
            .restaurant-page .border-orange-100 { border-color: ${t.primary}30 !important; }
            ` : ''}
        `;
    })();

    if (dealsError) {
        return (
            <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
                <div className="text-center max-w-md">
                    <h2 className="text-2xl font-bold text-gray-900 mb-2">Unable to load meal deals</h2>
                    <p className="text-gray-600 mb-4">{dealsError.message || 'Please try again later'}</p>
                    <Link to={sessionStorage.getItem('customDomainRestaurantId') ? '/' : createPageUrl('Home')}>
                        <Button>Go Back Home</Button>
                    </Link>
                </div>
            </div>
        );
    }

    // Prices in this restaurant's currency (src/lib/money.js); UK shops show £ as before.
    const money = (amount) => formatMoney(amount, restaurant);
    return (
        <MoneyProvider restaurant={restaurant}>
        <div
            className="restaurant-page min-h-screen pb-32 md:pb-8"
            style={safeBranding.enabled && safeBranding.background_color
                ? { backgroundColor: safeBranding.background_color }
                : { backgroundColor: '#f9fafb' }
            }
        >
            <style id="restaurant-branding-styles">{brandingStyles}</style>
            {(() => {
                const seasonalNow = activeSeasonal(safeBranding.seasonal_effect);
                return seasonalNow ? (
                    <Suspense fallback={null}>
                        <SeasonalEffect type={seasonalNow.type} intensity={seasonalNow.intensity} restaurantId={restaurant.id} />
                    </Suspense>
                ) : null;
            })()}
            {/* Hero */}
            <div className="relative h-56 sm:h-72 md:h-80 -mx-4 md:mx-0">
                <img
                    src={(safeBranding.enabled && safeBranding.hero_image_url) ? safeBranding.hero_image_url : (restaurant.image_url || 'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=1200')}
                    alt={restaurant.name}
                    className="w-full h-full object-cover object-center"
                    loading="eager"
                    fetchpriority="high"
                    style={{ objectPosition: `center ${brand.heroFocusY}%` }}
                />
                {/* Gradient — uses custom class when branding enabled */}
                <div className={`absolute inset-0 ${safeBranding.enabled ? 'hero-overlay-custom' : 'bg-gradient-to-t from-black/85 via-black/40 to-black/10'}`} />

                {/* Top action buttons */}
                <div className="absolute top-4 left-4 md:left-8 flex gap-2 z-10">
                    <Link to={sessionStorage.getItem('customDomainRestaurantId') ? '/' : createPageUrl('Home')}>
                        <Button size="icon" variant="secondary" className="rounded-full bg-white/90 hover:bg-white shadow-lg h-10 w-10">
                            <ArrowLeft className="h-5 w-5" />
                        </Button>
                    </Link>
                    <Button 
                        size="icon" 
                        variant="secondary" 
                        className="rounded-full bg-white/90 hover:bg-white shadow-lg h-10 w-10"
                        onClick={() => setShowInfoDialog(true)}
                    >
                        <Info className="h-5 w-5" />
                    </Button>
                </div>

                {/* Hero content */}
                <div className="absolute bottom-0 left-0 right-0 p-4 md:p-6">
                    <div className="max-w-4xl mx-auto">
                        {/* Logo + name row */}
                        <div className="flex items-end gap-3 mb-3">
                            {restaurant.logo_url && (
                                <img 
                                    src={sizedImage(restaurant.logo_url, 320)} 
                                    alt={`${restaurant.name} logo`}
                                    className="w-14 h-14 md:w-20 md:h-20 rounded-2xl object-cover border-2 border-white/30 shadow-xl flex-shrink-0"
                                />
                            )}
                            <div className="flex-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                                    {restaurant.cuisine_type && (
                                        <Badge className="bg-white/20 backdrop-blur-sm text-white border border-white/30 text-xs">{restaurant.cuisine_type}</Badge>
                                    )}
                                    {restaurant.is_halal && (
                                        <img
                                            src="https://media.base44.com/images/public/694f32ea1bcdfa212c621404/868686656_IMG_2995.jpg"
                                            alt="Halal Certified"
                                            className="w-10 h-10 rounded-full object-cover border-2 border-white shadow"
                                        />
                                    )}
                                    {restaurant.special_offers && restaurant.special_offers.length > 0 && (
                                        <Badge className="bg-orange-500/90 text-white text-xs animate-pulse">
                                            🔥 Special Offer
                                        </Badge>
                                    )}
                                </div>
                                <h1 className="text-2xl md:text-4xl font-extrabold text-white leading-tight drop-shadow-lg">{restaurant.name}</h1>
                            </div>
                        </div>

                        {/* Stats pills */}
                        <div className="flex flex-wrap items-center gap-2">
                            <div className="flex items-center gap-1.5 bg-black/30 backdrop-blur-sm rounded-full px-3 py-1.5 border border-white/10">
                                <Star className="h-4 w-4 fill-yellow-400 text-yellow-400 flex-shrink-0" />
                                <span className="text-white font-semibold text-sm">
                                    {restaurant.review_count > 0 && restaurant.rating ? restaurant.rating.toFixed(1) : 'New'}
                                </span>
                                {restaurant.show_review_count !== false && restaurant.review_count > 0 && (
                                    <span className="text-white/70 text-xs">({restaurant.review_count || 0})</span>
                                )}
                            </div>
                            <div className="flex items-center gap-1.5 bg-black/30 backdrop-blur-sm rounded-full px-3 py-1.5 border border-white/10">
                                <Clock className="h-4 w-4 text-white/80 flex-shrink-0" />
                                <span className="text-white text-sm">{restaurant.delivery_time || '25-35 min'}</span>
                            </div>
                            <div className="flex items-center gap-1.5 bg-black/30 backdrop-blur-sm rounded-full px-3 py-1.5 border border-white/10">
                                <Bike className="h-4 w-4 text-white/80 flex-shrink-0" />
                                <span className="text-white text-sm">{restaurant.delivery_fee ? `${money(restaurant.delivery_fee)}` : 'Free delivery'}</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Info Bar */}
            <div className="bg-white border-b brand-nav-surface">
                <div className="max-w-4xl mx-auto px-4 py-4">
                    <div className="flex items-center justify-between">
                        <div className="hidden md:flex items-center gap-6 text-sm text-gray-600">
                            {restaurant.address && (
                                <div className="flex items-center gap-2">
                                    <MapPin className="h-4 w-4 text-gray-400" />
                                    <span>{restaurant.address}</span>
                                </div>
                            )}
                            {restaurant.minimum_order > 0 && (
                                <div className="flex items-center gap-2">
                                    <Info className="h-4 w-4 text-gray-400" />
                                    <span>Min. order {moneyPrefix(restaurant?.country)}{restaurant.minimum_order}</span>
                                </div>
                            )}
                        </div>
                        <div className="flex items-center gap-2 w-full md:w-auto">
                            <Button 
                                variant="outline" 
                                size="sm"
                                onClick={() => setShowInfoDialog(true)}
                                className="flex items-center gap-2 flex-1 md:flex-initial"
                            >
                                <Info className="h-4 w-4" />
                                Restaurant Info
                            </Button>
                        </div>
                    </div>
                </div>
            </div>

            {tiles ? (
                <div data-pos-v2="light" style={orderVars} className="order-v2 bg-pos-surface border-b border-pos-line">
                    <div className="max-w-6xl mx-auto px-4 py-3">
                        <OrderTypeSwitch value={orderType} onChange={setOrderType} collectionEnabled={restaurant?.collection_enabled} />
                    </div>
                </div>
            ) : (
                        <div className="bg-white border-b sticky top-0 z-10 brand-nav-surface">
                <div className="max-w-4xl mx-auto px-4 py-3">
                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => setOrderType('delivery')}
                            className={`flex-1 py-3 px-4 rounded-lg font-medium transition-all ${
                                orderType === 'delivery'
                                    ? 'bg-orange-500 text-white shadow-md brand-pill-active'
                                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200 brand-pill'
                            }`}
                        >
                            🚚 Delivery
                        </button>
                        {restaurant?.collection_enabled && (
                            <button
                                onClick={() => setOrderType('collection')}
                                className={`flex-1 py-3 px-4 rounded-lg font-medium transition-all ${
                                    orderType === 'collection'
                                        ? 'bg-orange-500 text-white shadow-md brand-pill-active'
                                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200 brand-pill'
                                }`}
                            >
                                🏪 Collection
                                {orderType === 'collection' && <span className="ml-2 text-xs">FREE</span>}
                            </button>
                        )}
                    </div>
                </div>
            </div>
            )}

            {/* Content */}
            <div className={tiles ? 'max-w-6xl mx-auto px-4 py-6 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6 lg:items-start' : 'max-w-4xl mx-auto px-4 py-8'}>
            <div className={tiles ? 'min-w-0' : undefined}>
                {/* Temporary Closure Banner — shown prominently before menu */}
                <TemporaryClosureBanner temporaryClosure={restaurant?.temporary_closure} />

                <RestaurantSectionErrorBoundary sectionName="restaurant-top-sections">
                    <Suspense fallback={<Skeleton className="h-40 w-full mb-8" />}>
                        {/* Image Gallery */}
                        {restaurant.gallery_images && restaurant.gallery_images.length > 0 && (
                            <div className="mb-8">
                                <h2 className="text-2xl font-bold text-gray-900 mb-4">Photos</h2>
                                <ImageGallery images={restaurant.gallery_images} restaurantName={restaurant.name} />
                            </div>
                        )}

                        {/* Special Offers */}
                        {restaurant.special_offers && restaurant.special_offers.length > 0 && (
                            <div className="mb-8">
                                <SpecialOffers offers={restaurant.special_offers} />
                            </div>
                        )}

                        {/* Info Section */}
                        <InfoSection infoSection={restaurant.info_section} />

                        {/* Active Promotions */}
                        <ActivePromotionsBanner restaurantId={restaurantId} />

                        {/* Opening Hours */}
                        <div className="mb-8">
                            <OpeningHours openingHours={restaurant.opening_hours} isOpen={restaurant.is_open} />
                        </div>
                    </Suspense>
                </RestaurantSectionErrorBoundary>

                {/* Popular Items */}
                <RestaurantSectionErrorBoundary sectionName="popular-items">
                    <Suspense fallback={<Skeleton className="h-40 w-full mb-8" />}>
                        <PopularItems restaurantId={restaurantId} menuItems={menuItems} offHours={offHours} onItemClick={handleItemClick} />
                    </Suspense>
                </RestaurantSectionErrorBoundary>

                {/* Meal Deals Section */}
                <RestaurantSectionErrorBoundary sectionName="meal-deals">
                    <Suspense fallback={<Skeleton className="h-40 w-full mb-8" />}>
                        <MealDealsSection 
                            deals={mealDeals}
                            onAddToCart={addMealDealToCart}
                            onCustomize={handleCustomizeDeal}
                        />
                    </Suspense>
                </RestaurantSectionErrorBoundary>

                <h2 className="text-2xl font-bold text-gray-900 mb-6">Full Menu</h2>

                {/* Menu Search */}
                <div className="mb-6 relative">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400 z-10" />
                    <Input
                        type="text"
                        placeholder="Search menu items..."
                        value={menuSearchQuery}
                        onChange={(e) => {
                            setMenuSearchQuery(e.target.value);
                            setShowSearchSuggestions(true);
                        }}
                        onFocus={() => setShowSearchSuggestions(true)}
                        onBlur={() => setTimeout(() => setShowSearchSuggestions(false), 200)}
                        className="pl-12 h-12 bg-white border-gray-200"
                    />

                    {/* Search Suggestions Dropdown */}
                    {showSearchSuggestions && searchSuggestions.length > 0 && (
                        <div className="absolute top-full left-0 right-0 mt-2 bg-white border rounded-xl shadow-lg z-50 max-h-80 overflow-y-auto">
                            {searchSuggestions.map((item) => (
                                <button
                                    key={item.id}
                                    onClick={() => {
                                        setMenuSearchQuery(item.name);
                                        setShowSearchSuggestions(false);
                                        const category = item.category;
                                        setTimeout(() => scrollToCategory(category), 100);
                                    }}
                                    className="w-full flex items-center gap-3 p-3 hover:bg-gray-50 transition-colors border-b last:border-b-0"
                                >
                                    {item.image_url && (
                                        <MenuPhoto 
                                            url={item.image_url} width={320} 
                                            alt={item.name}
                                            className="w-12 h-12 rounded-lg object-cover"
                                        />
                                    )}
                                    <div className="flex-1 text-left">
                                        <p className="font-medium text-gray-900">{item.name}</p>
                                        <p className="text-xs text-gray-500 line-clamp-1">{item.description}</p>
                                        <p className="text-sm font-semibold text-orange-500 mt-1">{money(item.price)}</p>
                                    </div>
                                    <div className="text-xs text-gray-400 capitalize">{item.category}</div>
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                {tiles && categories.length > 0 && (
                    <div data-pos-v2="light" className="order-v2 sticky top-[68px] z-20 -mx-4 px-4 py-2 mb-3 bg-pos-surface/95 backdrop-blur border-b border-pos-line lg:mx-0 lg:px-2 lg:rounded-2xl lg:border">
                        <OrderCategoryChips
                            categories={categories.filter(cat => Object.keys(itemsByCategory).some(k => k.toLowerCase() === cat.toLowerCase()))}
                            active={activeCategoryScroll}
                            colorOf={(cat) => categoryColor(cat, tileColors)}
                            iconOf={(cat) => restaurant?.category_images?.[cat]}
                            onPick={scrollToCategory} />
                    </div>
                )}
                {!tiles && categories.length > 0 && (
                    <div className="nav-bar-custom border rounded-xl p-3 mb-6 sticky top-14 z-20 shadow-md">
                        <div className="relative">
                            {showLeftArrow && (
                                <button
                                    onClick={() => scrollCategories('left')}
                                    className="absolute left-0 top-1/2 -translate-y-1/2 z-10 nav-bar-custom shadow-lg rounded-full p-2 border"
                                    style={{ marginLeft: '-12px' }}
                                >
                                    <ChevronLeft className="h-5 w-5 text-gray-700" />
                                </button>
                            )}
                            <div 
                                ref={categoryNavRef}
                                className="flex items-center gap-2 overflow-x-auto scrollbar-hide pb-1"
                            >
                                {categories.map(cat => {
                                    // Only show categories that have items
                                    const matchingKey = Object.keys(itemsByCategory).find(key => 
                                        key.toLowerCase() === cat.toLowerCase()
                                    );
                                    if (!matchingKey) return null;
                                    
                                    return (
                                    <button
                                        key={cat}
                                        data-category={cat}
                                        onClick={() => scrollToCategory(cat)}
                                        className={`px-4 py-2 rounded-lg whitespace-nowrap capitalize text-sm font-medium transition-all flex-shrink-0 ${
                                            activeCategoryScroll === cat
                                                ? 'bg-orange-500 text-white shadow-sm brand-pill-active'
                                                : 'bg-gray-100 text-gray-700 hover:bg-orange-50 hover:text-orange-600 brand-pill'
                                        }`}
                                    >
                                        {cat}
                                    </button>
                                    );
                                })}
                            </div>
                            {showRightArrow && (
                                <button
                                    onClick={() => scrollCategories('right')}
                                    className="absolute right-0 top-1/2 -translate-y-1/2 z-10 nav-bar-custom shadow-lg rounded-full p-2 border"
                                    style={{ marginRight: '-12px' }}
                                >
                                    <ChevronRight className="h-5 w-5 text-gray-700" />
                                </button>
                            )}
                        </div>
                    </div>
                )}

                {menuLoading ? (
                    <div className="space-y-4">
                        {[1, 2, 3, 4].map(i => (
                            <Skeleton key={i} className="h-32 w-full rounded-2xl" />
                        ))}
                    </div>
                ) : Object.keys(itemsByCategory).length === 0 ? (
                    <div className="text-center py-12">
                        <p className="text-gray-500">No items found</p>
                    </div>
                ) : (
                    <div className="space-y-12">
                         {categories.map((category) => {
                             // Find items for this category (case-insensitive match)
                             const matchingKey = Object.keys(itemsByCategory).find(key => 
                                 key.toLowerCase() === category.toLowerCase()
                             );
                             const categoryItems = matchingKey ? itemsByCategory[matchingKey] : [];
                             if (!categoryItems || categoryItems.length === 0) return null;
                             return (
                             <div 
                                 key={matchingKey} 
                                 ref={el => categoryRefs.current[category] = el}
                                 data-category={category}
                                 style={{ scrollMarginTop: '180px' }}
                             >
                                 <h3 className="text-2xl font-bold mb-4 capitalize pb-2 border-b category-heading">
                                     {matchingKey}
                                 </h3>
                                 {tiles ? (
                                     <div data-pos-v2="light" style={orderVars} className="order-v2">
                                         <OrderTileGrid>
                                             {categoryItems.map(item => (
                                                 <OrderTile key={item.id} item={item} color={itemColor(item, tileColors)}
                                                     icon={restaurant?.category_images?.[item.category]}
                                                     inBasket={inBasket[item.id] || 0}
                                                     promotion={getActivePromotionForItem(item.id)}
                                                     offLabel={offHours?.has(item.id) ? offHours.get(item.id) : undefined}
                                                     onAdd={handleItemClick} />
                                             ))}
                                         </OrderTileGrid>
                                     </div>
                                 ) : (
                                 <MenuLayoutWrapper
                                     items={categoryItems}
                                     layout={restaurant?.menu_layout || 'list'}
                                     getPromotion={getActivePromotionForItem}
                                     onAddToCart={handleItemClick}
                                     offHours={offHours}
                                 />
                                 )}
                             </div>
                         );
                         })}
                     </div>
                 )}

                <ItemCustomizationModal
                    item={selectedItem}
                    open={customizationModalOpen}
                    onClose={() => {
                        setCustomizationModalOpen(false);
                        setSelectedItem(null);
                    }}
                    onAddToCart={addToCartWithCustomizations}
                    design={tiles ? 'tiles' : undefined}
                    color={selectedItem ? itemColor(selectedItem, tileColors) : 'grey'}
                    vars={orderVars}
                />

                <Suspense fallback={null}>
                    <CategoryDealCustomizationModal
                        deal={selectedDeal}
                        menuItems={menuItems}
                        open={categoryDealModalOpen}
                        onClose={() => {
                            setCategoryDealModalOpen(false);
                            setSelectedDeal(null);
                        }}
                        onAddToCart={addCategoryDealToCart}
                    />
                </Suspense>

                <RestaurantSectionErrorBoundary sectionName="restaurant-bottom-sections">
                    <Suspense fallback={<Skeleton className="h-60 w-full mt-12" />}>
                        {/* Profile Section (About Us, Story, Awards, Social) */}
                        <div className="mt-12">
                            <RestaurantProfileSection restaurant={restaurant} />
                        </div>

                        {/* Reviews Section */}
                        <div className="mt-12">
                            <ReviewsSection restaurantId={restaurantId} />
                        </div>
                    </Suspense>
                </RestaurantSectionErrorBoundary>
                </div>
                {tiles && (
                    <div data-pos-v2="light" style={orderVars} className="order-v2 hidden lg:block sticky top-[88px]">
                        <OrderBasketPanel cart={cart} colorOf={colorOfLine} subtotal={cartTotal} orderType={orderType}
                            disabled={closedNow} onQuantity={(line, q) => updateQuantity(line.menu_item_id, q, lineKey(line))}
                            onCheckout={() => setCartOpen(true)} />
                    </div>
                )}
                </div>

            {tiles && cart.length > 0 && (
                <div data-pos-v2="light" style={orderVars} className="order-v2 lg:hidden">
                    <OrderBasketBar count={cartItemCount} total={cartTotal} disabled={closedNow} onOpen={() => !closedNow && setCartOpen(true)} />
                </div>
            )}

            {/* Floating Cart Button */}
            {!tiles && cart.length > 0 && (
                <motion.div
                    initial={{ y: 100 }}
                    animate={{ y: 0 }}
                    className="fixed bottom-0 left-0 right-0 p-4 pb-20 md:pb-4 bg-white border-t shadow-lg z-40 brand-nav-surface"
                >
                    <div className="max-w-4xl mx-auto">
                        <Button
                            onClick={() => !restaurant?.temporary_closure?.enabled && setCartOpen(true)}
                            disabled={!!restaurant?.temporary_closure?.enabled}
                            className={`brand-btn-primary w-full h-14 text-white font-semibold rounded-xl text-lg flex items-center justify-between px-6 ${
                                restaurant?.temporary_closure?.enabled
                                    ? 'bg-gray-400 cursor-not-allowed'
                                    : 'bg-orange-500 hover:bg-orange-600'
                            }`}
                        >
                            <div className="flex items-center gap-3">
                                <div className="bg-white/20 rounded-full px-3 py-1">
                                    <span>{cartItemCount}</span>
                                </div>
                                <span>View Cart</span>
                            </div>
                            <span>{money(cartTotal)}</span>
                        </Button>
                    </div>
                </motion.div>
            )}

            <CartDrawer
                open={cartOpen}
                onOpenChange={setCartOpen}
                cart={cart}
                updateQuantity={updateQuantity}
                removeFromCart={removeFromCart}
                clearCart={clearCart}
                restaurantName={restaurant.name}
                restaurantId={restaurantId}
                orderType={orderType}
                onOrderTypeChange={setOrderType}
                onProceedToCheckout={handleProceedToCheckout}
                collectionEnabled={restaurant.collection_enabled}
                restaurant={restaurant}
                onPromotionApply={setAppliedPromotions}
                onAddItem={addToCartDirect}
                design={tiles ? 'tiles' : undefined}
                colorOf={colorOfLine}
                vars={orderVars}
                />

                <RestaurantSectionErrorBoundary sectionName="restaurant-info-dialog">
                    {showInfoDialog && (
                        <Suspense fallback={null}>
                            <RestaurantInfoDialog
                                open={showInfoDialog}
                                onClose={() => setShowInfoDialog(false)}
                                restaurant={restaurant}
                            />
                        </Suspense>
                    )}
                </RestaurantSectionErrorBoundary>

                {/* Time Warning Dialog */}
            {showTimeWarning && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
                    <motion.div
                        initial={{ scale: 0.9, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl"
                    >
                        <div className="text-center">
                            <div className="w-16 h-16 bg-orange-100 rounded-full flex items-center justify-center mx-auto mb-4">
                                <Clock className="h-8 w-8 text-orange-500" />
                            </div>
                            <h3 className="text-xl font-bold text-gray-900 mb-2">
                                {orderType === 'collection' ? 'Collection' : 'Delivery'} Unavailable
                            </h3>
                            <p className="text-gray-600 mb-6">{timeWarningMessage}</p>
                            <Button
                                onClick={() => setShowTimeWarning(false)}
                                className="w-full bg-orange-500 hover:bg-orange-600"
                            >
                                Got it
                            </Button>
                        </div>
                    </motion.div>
                </div>
            )}

            {/* Cart Conflict Dialog */}
            {showCartConflictDialog && previousCartData && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
                    <motion.div
                        initial={{ scale: 0.9, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl"
                    >
                        <div className="text-center">
                            <div className="w-16 h-16 bg-orange-100 rounded-full flex items-center justify-center mx-auto mb-4">
                                <ShoppingBag className="h-8 w-8 text-orange-500" />
                            </div>
                            <h3 className="text-xl font-bold text-gray-900 mb-2">
                                Replace cart?
                            </h3>
                            <p className="text-gray-600 mb-6">
                                You have {previousCartData.cart.length} item{previousCartData.cart.length !== 1 ? 's' : ''} from {previousCartData.restaurantName}. 
                                Starting a new order will clear your current cart.
                            </p>
                            <div className="space-y-2">
                                <Button
                                    onClick={handleStartNewCart}
                                    className="w-full bg-orange-500 hover:bg-orange-600"
                                >
                                    Start New Order
                                </Button>
                                <Button
                                    onClick={handleKeepOldCart}
                                    variant="outline"
                                    className="w-full"
                                >
                                    Keep Current Cart
                                </Button>
                            </div>
                        </div>
                    </motion.div>
                </div>
            )}

            {/* Outside Hours Confirmation Dialog */}
            {showOutsideHoursConfirmation && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[100] p-4">
                    <motion.div
                        initial={{ scale: 0.9, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="text-center">
                            <div className="w-16 h-16 bg-orange-100 rounded-full flex items-center justify-center mx-auto mb-4">
                                <Clock className="h-8 w-8 text-orange-500" />
                            </div>
                            <h3 className="text-xl font-bold text-gray-900 mb-2">
                                Outside {orderType === 'collection' ? 'Collection' : 'Delivery'} Hours
                            </h3>
                            <p className="text-gray-600 mb-6">
                                {checkOrderingAvailable(orderType).message}. You can still place your order and we'll prepare it when we're open.
                            </p>
                            <div className="space-y-2">
                                <Button
                                    onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        proceedToCheckoutFinal();
                                    }}
                                    className="w-full bg-orange-500 hover:bg-orange-600"
                                >
                                    Continue to Checkout
                                </Button>
                                <Button
                                    onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setShowOutsideHoursConfirmation(false);
                                        setCartOpen(true);
                                    }}
                                    variant="outline"
                                    className="w-full"
                                >
                                    Go Back
                                </Button>
                            </div>
                        </div>
                    </motion.div>
                </div>
            )}
        </div>
        </MoneyProvider>
    );
}