import React, { useState, useRef, useEffect } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from "@/components/ui/button";
import { DollarSign, CreditCard, AlertCircle, Trash2, WifiOff, CheckCircle, XCircle, Loader2, Monitor, FileText, Tag, Printer, ArrowLeft, Banknote, Keyboard, Clock } from 'lucide-react';
import { toast } from 'sonner';
import NumericKeypad, { keypadValue, keypadRaw } from './NumericKeypad';
import POSDiscountPanel from './POSDiscountPanel';
import ApplyPromotionDialog from './ApplyPromotionDialog';
import POSLoyaltyPanel from './POSLoyaltyPanel';
import { discountNow } from '@/lib/till-discount';
import { discardPendingOrder, markOrderSynced, newOfflineId, releasePendingOrder } from './POSOfflineDB';
import { publishCustomerDisplay } from './CustomerDisplay';
import { printWithCentralizedConfig, hasPrinterForChannel, openCashDrawer } from '@/lib/printUtils';
import { hasParcelPrinter, parcelTickedFor } from '@/lib/printer-routing';
import { sayMissedTickets } from '@/lib/missedTickets';
import ParcelTick from './ParcelTick';
import { isNetworkError, isServerFault } from '@/lib/networkStatus';
import { isTimedOut } from '@/lib/tillOffline';
import { keepSale, postOrder, sendSaleBehind } from '@/lib/tillFirst';
import { getStaffSessionToken } from '@/lib/posStaffSession';
import { usePosStaff } from '@/lib/PosStaffContext';
import { TIP_PRESETS, tipFromPercent, quickCashOptions } from '@/lib/pos-money-logic';
import { POS_RADIUS, POS_TEXT, POS_TOUCH, POS_FOCUS, POS_TRANSITION } from '@/lib/posDesign';
import { playSuccess, playError, playAlert } from '@/lib/posSound';
import { staffErrorMessage } from '@/lib/function-errors';
import { warmPosBackend } from '@/lib/posWarmup';
import { paidByText, receiptFailedText } from '@/lib/receipt-payment';
import { isNativePrintApp } from '@/lib/nativePrint';
import { usePosV2 } from '@/lib/PosDesignContext';
import { serviceChargeOn } from '@/lib/service-charge';
import ServiceChargeLine from './ServiceChargeLine';
import { useTillOption } from '@/lib/tillOptions';
import { PosButton, PosSectionLabel, PosTotalRow } from './POSUIKit';
import { itemColor } from '@/lib/posTileColors';
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel,
    AlertDialogContent, AlertDialogDescription,
    AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useMoney } from '@/lib/MoneyContext';
import { hasCardPayments, getRegion } from '@/lib/region';
import { readyTillNumbers, takeTillNumber } from '@/lib/tillNumbers';
import { refreshTillTables } from '@/lib/tillTables';
import { optionsText } from '@/lib/item-options-text';

/**
 * The payment screen in the new POS design - the same keys as the classic t,
 * so every dialog below restyles with no change to what it does. Tokens follow
 * light / dark by themselves. Colour keeps its meaning: accent = money and the
 * action that ends the flow, amber = still owed, green = change to hand back.
 */
const T_PAY_V2 = {
    panel:     'bg-pos-surface border-pos-line',
    right:     'bg-pos-surface border-pos-line',
    text:      'text-pos-text',
    subtext:   'text-pos-muted',
    divider:   'border-pos-line',
    row:       'bg-pos-ground',
    inactBtn:  'bg-pos-surface hover:bg-pos-ground text-pos-text border border-pos-line',
    backBtn:   'bg-pos-ground hover:bg-pos-line text-pos-text',
    cancelBtn: 'bg-pos-ground hover:bg-pos-line text-pos-text',
    dialog:    'pos-sheet bg-pos-surface border-pos-line p-6 sm:max-w-lg',
    dialogTxt: 'text-pos-text text-xl font-extrabold',
    dialogDesc:'text-pos-muted text-base',
    cancelDlg: 'pos-sheet-cta px-6 bg-pos-ground hover:bg-pos-line text-pos-text border-pos-line',
    totalBox:  'bg-pos-ground border border-pos-line',
    totalTxt:  'text-pos-muted',
    totalAmt:  'text-pos-text',
    owedBox:   'pos-tone-warning border border-amber-600/30',
    owedTxt:   '',
    owedAmt:   '',
    changeBox: 'pos-tone-success border-2 border-green-600/40',
    changeTxt: '',
    changeAmt: '',
    segTrack:  'bg-pos-ground border border-pos-line',
    segActive: 'bg-pos-surface text-pos-text shadow-sm',
    segIdle:   'text-pos-muted hover:text-pos-text',
    cashBtn:   'bg-accent-500 hover:bg-accent-600 text-white',
    cardBtn:   'bg-accent-500 hover:bg-accent-600 text-white',
    cardBtn2:  'pos-tone-info border border-blue-600/30',
    // Dialog primary actions: 56px, the size of the action that ends a flow.
    cta:       'pos-sheet-cta px-6',
};

/** The note typed on a line ("no onions"). It showed in the cart but was dropped when the sale was saved. */
const noteOf = (item) => (item.specialInstructions ? { specialInstructions: item.specialInstructions } : {});

const ORDER_TYPE_LABEL = {
    takeaway: 'Takeaway', collection: 'Collection', delivery: 'Delivery', dine_in: 'Dine in',
    phone_collection: 'Phone · collection', phone_delivery: 'Phone · delivery',
};

export default function POSPayment({ cart: cartProp, cartTotal: cartTotalProp, serviceRate: serviceRateProp = 0, onPaymentComplete, onBackToCart, restaurantId, restaurantName, orderType, posTheme = 'dark', discount: initialDiscount, onApplyDiscount, onRemoveDiscount, restaurant, skipOrderCreation = false, existingOrderIds: existingOrderIdsProp = null, onSettleBill = null, phoneDetails = {}, quickSale = false, terminal = null, ticketTitle = null, ticketActions = null, onOpenTables = null, orderNumber = null }) {
    const { money, prefix, country } = useMoney();
    const { wholeMoney, quickCashSteps } = getRegion(country);
    const toRaw = (amount) => keypadRaw(amount, wholeMoney);
    const { activeStaffMember } = usePosStaff();
    // A table's bill, held as it was the moment it was paid. The table screen
    // reloads its orders every few seconds and paid ones drop off, which would
    // empty this screen while the cashier is still reading the change.
    const [paidBill, setPaidBill] = useState(null);
    const cart = paidBill ? paidBill.cart : cartProp;
    const cartTotal = paidBill ? paidBill.cartTotal : cartTotalProp;
    const existingOrderIds = paidBill ? paidBill.existingOrderIds : existingOrderIdsProp;
    // Held too: once paid, joined tables come apart and may have another rate.
    const serviceRate = paidBill ? paidBill.serviceRate : serviceRateProp;
    // This bill's payment, the same id on every try - see posSettleTable.
    const settlementIdRef = useRef(null);
    const isDark = posTheme === 'dark';
    // New POS design (per-till switch, src/lib/posDesignV2.js): its own layout
    // and tokens below. Classic is unchanged.
    const v2 = usePosV2();
    // Flipped tills have Charge on the left, so taking the money is on the left too.
    const [flipped] = useTillOption('flipLayout');
    const tClassic = {
        panel:    isDark ? 'bg-[#151720] border-white/[0.06]' : 'bg-white border-gray-200',
        right:    isDark ? 'bg-[#151720] border-white/[0.06]' : 'bg-white border-gray-200',
        text:     isDark ? 'text-white' : 'text-gray-900',
        subtext:  isDark ? 'text-gray-300' : 'text-gray-600',
        divider:  isDark ? 'border-white/[0.06]' : 'border-gray-200',
        row:      isDark ? 'bg-white/[0.05]' : 'bg-gray-100',
        inactBtn: isDark ? 'bg-white/5 hover:bg-white/10 text-gray-200 border border-white/[0.08]' : 'bg-gray-100 hover:bg-gray-200 text-gray-800 border border-gray-300',
        backBtn:  isDark ? 'bg-white/5 hover:bg-white/10 text-gray-300' : 'bg-gray-200 hover:bg-gray-300 text-gray-900',
        cancelBtn:isDark ? 'bg-white/5 hover:bg-white/10 text-gray-300' : 'bg-gray-200 hover:bg-gray-300 text-gray-800',
        dialog:   isDark ? 'bg-[#151720] border-white/[0.06]' : 'bg-white border-gray-200',
        dialogTxt:isDark ? 'text-white' : 'text-gray-900',
        dialogDesc:isDark ? 'text-gray-400' : 'text-gray-600',
        cancelDlg:isDark ? 'bg-white/5 hover:bg-white/10 text-gray-300 border-white/[0.08]' : 'bg-gray-100 hover:bg-gray-200 text-gray-900 border-gray-300',
        // Colour is used to signal MEANING, not decoration. Previously the total
        // was blue, the tender segment green, the charge button blue and the
        // coupon green - five competing hues with no hierarchy, none of which
        // followed the restaurant's palette.
        //
        // Now: the accent marks money and primary actions; amber means "action
        // still required" (outstanding balance); green is reserved solely for
        // change owed back to the customer, which is the one thing a cashier
        // must not miss.
        totalBox: isDark ? 'bg-accent-500/10 border border-accent-500/30' : 'bg-accent-50 border border-accent-200',
        totalTxt: isDark ? 'text-accent-300' : 'text-accent-700',
        totalAmt: isDark ? 'text-white' : 'text-gray-900',
        owedBox:  isDark ? 'bg-amber-500/10 border border-amber-500/40' : 'bg-amber-50 border border-amber-300',
        owedTxt:  isDark ? 'text-amber-300' : 'text-amber-700',
        owedAmt:  isDark ? 'text-amber-200' : 'text-amber-900',
        changeBox:isDark ? 'bg-green-500/15 border-2 border-green-500/50' : 'bg-green-50 border-2 border-green-400',
        changeTxt:isDark ? 'text-green-300' : 'text-green-700',
        changeAmt:isDark ? 'text-green-300' : 'text-green-800',
        // Segmented control: a recessed track with one raised active segment, so
        // the selected tender is unambiguous at a glance.
        segTrack:  isDark ? 'bg-black/30 border border-white/[0.06]' : 'bg-gray-100 border border-gray-200',
        segActive: isDark ? 'bg-accent-500 text-white shadow' : 'bg-accent-500 text-white shadow',
        segIdle:   isDark ? 'text-gray-400 hover:text-gray-200 hover:bg-white/5' : 'text-gray-500 hover:text-gray-800 hover:bg-white',
        cashBtn:  'bg-accent-500 hover:bg-accent-400 text-white',
        // Primary actions use the accent so they follow the restaurant palette.
        cardBtn:  'bg-accent-500 hover:bg-accent-400 text-white',
        cardBtn2: isDark ? 'bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 border border-blue-500/30' : 'bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200',
        cta:      '',
    };
    const t = v2 ? T_PAY_V2 : tClassic;
    // Local discount state — initialised from prop (set in cart), can be changed on payment screen too
    const [discount, setDiscount] = useState(initialDiscount || null);
    const handleApplyDiscount = (d) => { setDiscount(d); if (onApplyDiscount) onApplyDiscount(d); };
    const handleRemoveDiscount = () => { setDiscount(null); if (onRemoveDiscount) onRemoveDiscount(); };

    // Coupon state — separate from manual discount; validated server-side via posValidateCoupon
    // POLICY: coupon and manual discount are mutually exclusive.
    // OFFLINE: Coupons are blocked offline to prevent bypass of limit enforcement
    const [coupon, setCoupon] = useState(null);
    const [couponDialogOpen, setCouponDialogOpen] = useState(false);
    const isOffline = !navigator.onLine;
    const handleApplyCoupon = (result) => {
        // Applying a coupon clears any active manual discount
        if (discount) {
            handleRemoveDiscount();
        }
        setCoupon(result);
    };
    // Loyalty (restaurants on the new module): the chosen customer's phone goes
    // on the order so it earns, and a reward arrives as a one-use coupon owned by
    // that phone. Taking the reward off - or leaving this screen without paying -
    // gives its points back.
    const loyaltyEnabled = restaurant?.loyalty_v2_enabled === true;
    const [loyaltyCustomer, setLoyaltyCustomer] = useState(null);
    const releaseLoyaltyReward = async (c) => {
        if (!c?.loyalty) return;
        try {
            const res = await base44.functions.invoke('posLoyalty', { action: 'cancel', restaurant_id: restaurantId, coupon_code: c.coupon_code });
            if (res?.data?.error) throw new Error(res.data.error);
        } catch (e) {
            toast.error(`Reward points could not be returned: ${staffErrorMessage(e, 'try again')}`);
        }
    };
    const handleRemoveCoupon = () => { releaseLoyaltyReward(coupon); setCoupon(null); };
    const loyaltyRewardRef = useRef(null);
    const orderPlacedRef = useRef(false);
    const orderNumberRef = useRef(null); // this sale's P-023, shared by receipt and save
    // This sale's idempotency key, made BEFORE the first attempt to save it.
    // If the server saves the order but the reply is lost (timeout, 502/504),
    // the sale is still on this till - under this same key, so the later sync
    // finds the order already saved instead of creating a second one. It used
    // to get a brand-new key when queued, and the sale was counted twice.
    const saleIdRef = useRef(null);
    useEffect(() => {
        if (skipOrderCreation || !restaurantId) return;
        readyTillNumbers({ restaurant, restaurantId, terminal });
    }, [restaurantId, terminal, skipOrderCreation]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { loyaltyRewardRef.current = coupon?.loyalty ? coupon : null; }, [coupon]);
    useEffect(() => () => {
        // Left the payment screen without completing the sale: return the points.
        if (loyaltyRewardRef.current && !orderPlacedRef.current) releaseLoyaltyReward(loyaltyRewardRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const loyaltyPhone = loyaltyEnabled && loyaltyCustomer?.phone ? loyaltyCustomer.phone : null;

    const itemsTotal = cart.reduce((s, i) => s + (i.pos_price != null ? i.pos_price : i.price) * i.quantity, 0);
    // A table owes what its orders say, not the sum of its items: an order given
    // a discount with Edit was being charged here at full price.
    const cartSubtotal = skipOrderCreation && Number.isFinite(cartTotal) ? cartTotal : itemsTotal;
    const alreadyOff = Math.max(0, Math.round((itemsTotal - cartSubtotal) * 100) / 100);
    // Recompute effective total from cartSubtotal to avoid stale prop
    // Both manual discount and coupon discount are applied
    const couponDiscountAmount = coupon?.discount_amount || 0;
    // Worked out for the bill as it is now: it was given before an item was added or taken off.
    const discountHere = discountNow(discount, cartSubtotal, restaurant);
    const manualDiscountAmount = discountHere?.amount || 0;
    const approval = manualDiscountAmount > 0 && discountHere.approval ? { discount_approval: discountHere.approval } : {};
    const outgrown = !!discount && !discountHere;
    useEffect(() => {
        if (!outgrown) return;
        handleRemoveDiscount();
        toast.warning('The discount was taken off: the order has changed and it is now more than the limit. Add it again.', { duration: 9000 });
    }, [outgrown]); // eslint-disable-line react-hooks/exhaustive-deps
    const effectiveTotal = Math.max(0, cartSubtotal - manualDiscountAmount - couponDiscountAmount);

    // Card terminal config from restaurant
    const cardTerminal = restaurant?.printer_config?.card_terminal;
    // The integrated (Stripe) reader only where the country has that provider.
    // "Card" on the shop's own card machine is still recorded everywhere.
    const hasConfiguredTerminal = hasCardPayments(restaurant) && !!(cardTerminal?.reader_label || cardTerminal?.reader_id);

    // Split payment: array of { method, amount }
    const [payments, setPayments] = useState([]);
    const [activeMethod, setActiveMethod] = useState(null); // 'cash' | 'card' | null
    const [rawValue, setRawValue] = useState('');
    const [showCashConfirm, setShowCashConfirm] = useState(false);
    const [showCashUnderConfirm, setShowCashUnderConfirm] = useState(false);
    const [showCardConfirm, setShowCardConfirm] = useState(false);
    const [isProcessing, setIsProcessing] = useState(false);
    // Success state — holds the last completed order data so the Reprint
    // Receipt button can re-trigger printing without re-running createOrder.
    const [completedOrder, setCompletedOrder] = useState(null);
    const [reprinting, setReprinting] = useState(false);
    const canReprint = hasPrinterForChannel(restaurant, 'pos_order');
    // A copy for the parcel counter's own printer, for this sale only. Not on a table's
    // bill: that food was made long ago.
    const canParcel = hasParcelPrinter(restaurant) && !skipOrderCreation;
    const [parcelChoice, setParcelChoice] = useState(null);   // null = as the shop has it for this kind of order
    const parcel = canParcel && (parcelChoice ?? parcelTickedFor(restaurant, orderType));
    // Set the moment a sale starts completing. A second tap on "Process" (easy on
    // a touchscreen, and the screen stays up while the order saves) must never
    // ring the same sale twice - two orders, two receipts, two drawer kicks.
    const completingRef = useRef(false);
    // The server said no: { reason, cash, part }. On the screen until it is put right.
    const [notSaved, setNotSaved] = useState(null);
    const printedRef = useRef(null);   // the last receipt printed here, so a retry does not print it twice

    // Wake the order function while the cashier is still taking the money, so the
    // save is quick (it sleeps between sales on a quiet till).
    useEffect(() => {
        if (!skipOrderCreation) warmPosBackend();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Terminal payment flow
    const [terminalStep, setTerminalStep] = useState(null); // null | 'waiting' | 'success' | 'failed'
    const [terminalAmount, setTerminalAmount] = useState(0);
    const [terminalTransactionRef, setTerminalTransactionRef] = useState('');
    const [terminalError, setTerminalError] = useState('');
    const terminalCancelRef = useRef(false);

    // Which tender the cashier has selected. Drives the segmented control and
    // guarantees the primary button below never contradicts it.
    const [tenderType, setTenderType] = useState('cash');
    /**
     * Tip and amount due.
     *
     * effectiveTotal stays the ORDER TOTAL - that is what revenue reports read,
     * and tips are not revenue. amountDue is what the customer actually hands
     * over: total + service charge + tip.
     *
     * Every "is it paid / how much change" calculation below must use amountDue,
     * not effectiveTotal. Using effectiveTotal would hand the tip straight back
     * to the customer as change, and let a payment complete before the tip was
     * actually collected.
     */
    const [tipAmount, setTipAmount] = useState(0);
    // Offer tips on dine-in by default. A counter takeaway prompting for a tip on
    // every sale irritates customers and slows the queue, so it is opt-in via
    // restaurant.tips_on_takeaway rather than on everywhere.
    const tipsEnabled = restaurant?.tips_enabled !== false
        && (orderType === 'dine_in' || restaurant?.tips_on_takeaway === true)
        && !(serviceRate > 0);   // a table with a service charge is not asked for a tip as well
    // A table's service charge (src/lib/service-charge.js): on the food after any
    // discount, beside the order total like a tip. off: { reason, override }.
    const [serviceOff, setServiceOff] = useState(null);
    const serviceDue = serviceChargeOn(effectiveTotal, serviceRate, wholeMoney);
    const serviceCharge = serviceOff ? 0 : serviceDue;
    const billTotal = Math.round((effectiveTotal + serviceCharge) * 100) / 100;
    const serviceFields = serviceCharge > 0 ? { service_charge: serviceCharge, service_charge_percent: serviceRate } : {};
    const amountDue = Math.round((billTotal + tipAmount) * 100) / 100;

    const totalPaid = payments.reduce((s, p) => s + p.amount, 0);
    const remaining = Math.max(0, amountDue - totalPaid);
    // A staff meal, or a bill a manager took off altogether: there was no way to finish it.
    const nothingToPay = cart.length > 0 && amountDue <= 0 && payments.length === 0;
    // Denominations recalculate as the amount owed changes (split payments, part-cash).
    const quickCash = quickCashOptions(remaining, quickCashSteps);

    /**
     * Phone orders need a contactable customer.
     *
     * phoneDetails defaults to {} and every field was spread conditionally, so a
     * phone order could be completed with no name, no number and - for delivery -
     * no address. A collection order with no name cannot be handed to the right
     * person; a delivery with no address cannot be delivered at all.
     *
     * Collection: name + phone. Delivery: name + phone + address.
     */
    const phoneOrderMissing = (() => {
        const isPhone = orderType === 'phone_collection' || orderType === 'phone_delivery';
        // Taken already, details and all: this is its customer paying for it (the Orders board).
        if (!isPhone || skipOrderCreation) return [];
        const missing = [];
        if (!phoneDetails?.name?.trim()) missing.push('customer name');
        if (!phoneDetails?.phone?.trim()) missing.push('phone number');
        if (orderType === 'phone_delivery' && !phoneDetails?.address?.trim()) missing.push('delivery address');
        return missing;
    })();
    const blockedForPhoneDetails = phoneOrderMissing.length > 0;

    /**
     * A phone order can be paid for when it is handed over: it goes to the kitchen
     * now, and the Orders board asks for the money. It used to be saved as paid the
     * moment it was keyed, before anybody had paid.
     */
    const payOn = skipOrderCreation ? null : { phone_collection: 'collection', phone_delivery: 'delivery' }[orderType] || null;
    const canPayLater = !!payOn && payments.length === 0;
    const payingLater = canPayLater && tenderType === 'later';

    // Quick sale: land ready to confirm exact cash. The cashier's second tap is
    // the confirmation - we deliberately do NOT auto-complete, so an accidental
    // quick-sale tap can still be backed out of without ringing a sale or
    // kicking the drawer.
    const quickSalePrimed = React.useRef(false);
    useEffect(() => {
        if (!quickSale || quickSalePrimed.current || remaining <= 0) return;
        quickSalePrimed.current = true;
        setTenderType('cash');
        setRawValue(toRaw(remaining));
        setActiveMethod('cash');
        setShowCashConfirm(true);
    }, [quickSale, remaining]);
    const change = totalPaid - amountDue;
    const numericInput = keypadValue(rawValue, wholeMoney);

    // Sync to customer display whenever relevant state changes. Not once a sale is
    // completing: that wiped "Your change" off it the instant it was put up. A
    // refused sale stops processing and the order goes back on the screen.
    React.useEffect(() => {
        if (completingRef.current) return;
        publishCustomerDisplay({
            status: cart.length > 0 ? 'order' : 'idle',
            restaurantName,
            logoUrl: restaurant?.logo_url,
            country: restaurant?.country,
            items: cart,
            subtotal: cartSubtotal,
            discount: (manualDiscountAmount > 0 || couponDiscountAmount > 0)
                ? { amount: manualDiscountAmount + couponDiscountAmount }
                : null,
            service: serviceCharge > 0 ? { amount: serviceCharge, percent: serviceRate } : null,
            total: billTotal,
            remaining,
            paymentMethod: activeMethod,
        });
    }, [cart, discount, coupon, effectiveTotal, serviceCharge, remaining, activeMethod, isProcessing]);

    // A tip is paid in whatever tender the customer used; with a split payment we
    // attribute it to the card portion if any, since a card tip cannot be taken
    // from the drawer and must be handled through payroll instead.
    const dominantTipMethod = (summary = []) =>
        summary.some(p => p.method === 'card') ? 'card' : (summary[0]?.method || 'cash');

    // Two cards are a card sale; any cash makes it a cash one (card_amount has the split).
    const mainMethod = (paid) => (paid.length > 0 && paid.every(p => p.method === 'card') ? 'card' : 'cash');
    // How a finished sale was paid: exact card, the rest cash (net of change), what
    // was handed over, the change and the tip.
    const tenderFields = (paid) => {
        const sum = (method) => Math.round(paid.filter(p => !method || p.method === method).reduce((s, p) => s + Number(p.amount || 0), 0) * 100) / 100;
        const given = sum('cash');
        return {
            card_amount: sum('card'),
            cash_amount: Math.max(0, Math.round((amountDue - sum('card')) * 100) / 100),
            cash_tendered: given,
            change_due: given > 0 ? Math.max(0, Math.round((sum() - amountDue) * 100) / 100) : 0,
            ...(tipAmount > 0 ? { tip_amount: tipAmount, tip_method: dominantTipMethod(paid) } : {}),
            ...serviceFields,
        };
    };

    const createOrder = async (paymentSummary, later = false) => {
        if (blockedForPhoneDetails) {
            throw new Error(`Add the ${phoneOrderMissing.join(' and ')} before taking payment`);
        }
        if (restaurantId && skipOrderCreation && onSettleBill) {
            // A table's bill: its orders already exist. Save how it was paid.
            const result = await onSettleBill({
                settlement_id: settlementIdRef.current,
                order_ids: existingOrderIds || [],
                bill_total: cartSubtotal,
                discount: manualDiscountAmount,
                discount_reason_code: discount?.reason_code || undefined,
                ...approval,
                coupon_code: coupon?.coupon_code || undefined,
                tip_amount: tipAmount,
                tip_method: tipAmount > 0 ? (dominantTipMethod(paymentSummary) || 'cash') : undefined,
                // Worked out again by the server from the table's own setting.
                ...(serviceRate > 0 ? { service_charge: serviceCharge, service_charge_percent: serviceRate } : {}),
                ...(serviceOff && serviceDue > 0 ? { service_charge_off: true, service_charge_off_reason: serviceOff.reason, service_charge_override: serviceOff.override } : {}),
                // Card is the exact figure; the server works cash out as the rest.
                card_amount: Math.round(paymentSummary
                    .filter(p => p.method === 'card')
                    .reduce((sum, p) => sum + Number(p.amount || 0), 0) * 100) / 100,
                total: amountDue,
            });
            orderPlacedRef.current = true;
            return result;
        }
        if (!restaurantId || skipOrderCreation) return { offline: false, skipped: true };
        const dominantMethod = mainMethod(paymentSummary);
        const isPhoneOrder = orderType === 'phone_collection' || orderType === 'phone_delivery';
        const orderNotes = [
            isPhoneOrder && phoneDetails.notes ? phoneDetails.notes : null,
            isPhoneOrder && phoneDetails.collectionTime && orderType === 'phone_collection' ? `Ready in: ${phoneDetails.collectionTime}` : null,
        ].filter(Boolean).join(' | ') || undefined;

        const orderData = {
            restaurant_id: restaurantId,
            restaurant_name: restaurantName || 'POS Order',
            ...(orderNumberRef.current ? { order_number: orderNumberRef.current } : {}),
            // Same key online and offline - see saleIdRef.
            ...(saleIdRef.current ? { offline_id: saleIdRef.current } : {}),
            items: cart.map(item => ({
                menu_item_id: item.menu_item_id || item.id,
                name: item.name,
                price: item.price,
                quantity: item.quantity,
                customizations: item.customizations || {},
                ...noteOf(item),
            })),
            subtotal: cartSubtotal,
            delivery_fee: 0,
            // Decided on this till, with who stood behind it (src/lib/till-discount.js).
            discount: manualDiscountAmount,
            discount_reason_code: discount?.reason_code || undefined,
            ...approval,
            // Coupon — server re-validates + increments usage_count in posCreateOrder
            coupon_code: coupon?.coupon_code || undefined,
            total: effectiveTotal,
            status: 'confirmed',
            order_type: isPhoneOrder ? (orderType === 'phone_delivery' ? 'delivery' : 'collection') : (orderType || 'collection'),
            payment_method: dominantMethod,
            ...(later ? { pay_on: payOn, payment_status: 'pending_payment' } : {}),
            notes: orderNotes,
            ...(isPhoneOrder && phoneDetails.phone ? { phone: phoneDetails.phone } : {}),
            // A loyalty customer chosen at the till: the order earns for this phone.
            ...(!(isPhoneOrder && phoneDetails.phone) && loyaltyPhone ? { phone: loyaltyPhone } : {}),
            ...(isPhoneOrder && phoneDetails.name ? { guest_name: phoneDetails.name } : {}),
            ...(isPhoneOrder && phoneDetails.address ? { delivery_address: phoneDetails.address } : {}),
            ...(isPhoneOrder && (phoneDetails.marketing?.sms || phoneDetails.marketing?.whatsapp)
                ? { marketing_opt_in: { sms: !!phoneDetails.marketing.sms, whatsapp: !!phoneDetails.marketing.whatsapp, email: false, method: 'pos_verbal' } }
                : {}),
        };

        // How it was paid, on which till and by whom. The queued copy carries the
        // same: a sale taken offline used to lose all of it, and a split payment
        // then counted as cash for the whole bill.
        const sale = {
            ...orderData,
            // Sent separately from total and validated server-side. Tips are
            // not revenue, so they must never be folded into the order total.
            tip_amount: tipAmount > 0 && !later ? tipAmount : undefined,
            // Structured tender breakdown. Only the CARD figure is sent - it is
            // exact, because card terminals never give change - and the server
            // derives cash as the remainder so the two always reconcile. A split
            // used to be recorded as the whole bill in cash.
            card_amount: later ? undefined : Math.round(paymentSummary
                .filter(p => p.method === 'card')
                .reduce((sum, p) => sum + Number(p.amount || 0), 0) * 100) / 100,
            // Which till, so each cash drawer counts only its own sales.
            terminal: terminal ?? undefined,
            tip_method: tipAmount > 0 && !later ? (dominantTipMethod(paymentSummary) || 'cash') : undefined,
            staff_session: getStaffSessionToken(restaurantId),
        };
        // On this till before anything is sent (src/lib/tillFirst.js): a power cut or a
        // lost answer can't lose it. Signed in while offline: no signed session, so say
        // who it was.
        const kept = await keepSale({ ...sale, offline_staff_id: activeStaffMember?.id }).then(() => true, (e) => {
            // A private window keeps nothing. With a connection the answer is waited for instead.
            if (!navigator.onLine) throw e;
            console.warn('[POS-PAYMENT] this device keeps nothing:', e?.message || e);
            return false;
        });
        // One to be paid for later is on the Orders board straight away, sent or not.
        const shown = refreshTillTables();
        if (later) await shown;

        // Offline path: coupon limits are enforced when it syncs.
        if (!navigator.onLine) {
            orderPlacedRef.current = true;
            return { offline: true };
        }

        // The usual sale: the money is taken and there is nothing the server could say
        // no to, so the cashier does not wait for the internet.
        if (kept && !coupon) {
            orderPlacedRef.current = true;
            sendSaleBehind(sale);
            return { offline: false };
        }

        // A coupon or a loyalty reward has limits only the server can check
        // (posCreateOrder re-validates it and counts its use), so this one waits.
        //
        // CRITICAL: navigator.onLine only reports whether a network interface is
        // up — it is `true` when the restaurant's WiFi is fine but the internet
        // (or our backend) is unreachable, which is the most common real-world
        // failure. Any network-level failure leaves the sale on this till, and it
        // syncs (idempotently, via offline_id) on reconnect.
        try {
            // Send the signed staff session so the server can attribute the sale.
            // The server ignores any staff fields in the body and reads identity
            // from this token only.
            await postOrder(sale);
            await markOrderSynced(sale.offline_id).catch(() => {});
            orderPlacedRef.current = true;   // the loyalty reward was used, keep it
            return { offline: false };
        } catch (err) {
            if (isNetworkError(err) || isServerFault(err)) {
                console.warn('[POS-PAYMENT] No answer from the server — the order stays on this till:', err?.message || err);
                if (!kept) await keepSale({ ...sale, offline_staff_id: activeStaffMember?.id });
                if (!isTimedOut(err)) await releasePendingOrder(sale.offline_id);
                orderPlacedRef.current = true;   // queued with its reward; it syncs later
                return { offline: true, degraded: true, fault: isServerFault(err) };
            }
            // A genuine server-side rejection (validation, auth, tenant check) is
            // NOT a connectivity problem — surface it rather than silently
            // queueing an order the server has already refused.
            await discardPendingOrder(sale.offline_id).catch(() => {});
            throw err;
        } finally {
            refreshTillTables();
        }
    };

    /**
     * Print the receipt and, for cash, kick the drawer in the SAME print job.
     * Never throws: a printer problem must not fail a sale. If the drawer could
     * not ride along with the receipt (Bluetooth printer, or nothing printed) it
     * is opened on its own.
     */
    const printReceiptAfterPayment = async (orderData, finalPayments, { openDrawer = false } = {}) => {
        let result = { printed: [], failed: [], drawerOpened: false };
        try {
            const dominantMethod = mainMethod(finalPayments);
            const printOrder = {
                ...orderData,
                id: existingOrderIds?.[0] || Date.now().toString(),
                created_date: new Date().toISOString(),
                payment_method: dominantMethod,
            };
            result = await printWithCentralizedConfig(printOrder, restaurant, 'pos_order', undefined, {
                openCashDrawer: openDrawer,
                parcel,
                // The kitchen had its ticket when the order was sent to the table.
                ...(skipOrderCreation ? { role: 'receipt' } : {}),
            });
            // The receipt came out and the kitchen's or the parcel counter's did not:
            // nobody was told, and the food was never made.
            sayMissedTickets(result, { order: printOrder, restaurant, channel: 'pos_order' });
            // No printer set up at all is a choice, not a fault to report on every sale.
            const noReceipt = result.failed.some(f => f.role === 'receipt') && !result.printed.some(p => p.role === 'receipt');
            if (noReceipt || (result.printed.length === 0 && result.failed.length === 0 && restaurant?.printer_config?.centralized_printers?.length > 0)) {
                console.error('[POS-PRINT] Receipt auto-print failed after payment:', result.failed, { restaurantId, orderTotal: effectiveTotal });
                toast.error(receiptFailedText({ online: navigator.onLine, inApp: isNativePrintApp(), later: orderData.pay_on && orderData.payment_status === 'pending_payment' }), { duration: 6000 });
            }
        } catch (e) {
            console.error('[POS-PRINT] Receipt auto-print failed after payment:', e?.message || e, { restaurantId, orderTotal: effectiveTotal });
            toast.error(receiptFailedText({ online: navigator.onLine, inApp: isNativePrintApp(), later: orderData.pay_on && orderData.payment_status === 'pending_payment' }), { duration: 6000 });
            result = { printed: [], failed: [e?.message || 'error'], drawerOpened: false };
        }
        if (openDrawer && !result.drawerOpened) {
            try { await openCashDrawer(restaurant); } catch (e) { console.warn('[POS] Cash drawer open failed:', e?.message || e); }
        }
        return result;
    };

    // Reprint the last completed order's receipt — one-tap retry from the
    // payment success view. Reuses the same centralized print dispatch.
    const handleReprintReceipt = async () => {
        if (!completedOrder) return;
        setReprinting(true);
        try {
            const result = await printWithCentralizedConfig(completedOrder, restaurant, 'pos_order', undefined, { role: 'receipt' });
            if (result.printed.length > 0) {
                toast.success('Receipt reprinted');
            } else {
                toast.error('Reprint failed — check printer connection', { duration: 6000 });
            }
        } catch (e) {
            toast.error('Reprint failed: ' + (e?.message || 'unknown error'));
        } finally {
            setReprinting(false);
        }
    };

    /**
     * Complete a sale.
     *
     * HARDWARE FIRST. The receipt prints and (for cash) the drawer opens the
     * moment the payment is confirmed, while the order saves alongside it. This
     * used to wait for the server before printing anything, then print, then
     * send the drawer as a second job - 2-4 seconds of a customer staring at a
     * closed drawer on a quiet till, where the order function had gone to sleep.
     *
     * TILL FIRST. The sale is on this till before it is sent, so New sale is ready at
     * once, whatever the internet is doing (src/lib/tillFirst.js). Only a sale with a
     * coupon or a reward waits for the answer, because the server may say
     * no: the receipt has printed by then, and the cashier gets a loud error that the
     * sale was NOT saved. Connection problems are not refusals - those sales sync.
     *
     * THE CHANGE STAYS UP. When there is change to give, the paid screen opens the
     * moment the money is taken (the drawer is already open) and stays until New
     * sale. It used to wait for the server's answer, and a till with no receipt
     * printer never showed it: just a toast, over the next sale.
     *
     * ONE notification per sale: the paid screen when there is change to give or a
     * printer to reprint on, otherwise a single toast. Parent screens must not
     * add their own "payment completed" toast on top.
     *
     * later: a phone order to be paid for when it is handed over. The same save and
     * the same tickets, with nothing taken and the drawer left shut.
     */
    const completePayment = async (finalPayments, { later = false } = {}) => {
        if (completingRef.current) return;
        // Checked before anything prints: a phone order without contact details
        // must not produce a receipt for a sale that cannot be saved.
        if (blockedForPhoneDetails) {
            playError();
            toast.error(`Payment failed: Add the ${phoneOrderMissing.join(' and ')} before taking payment`);
            return;
        }
        completingRef.current = true;
        setIsProcessing(true);

        const hasCash = finalPayments.find(p => p.method === 'cash' && p.amount > 0);
        const totalPaidNow = finalPayments.reduce((s, p) => s + p.amount, 0);
        const changeNow = later ? 0 : Math.max(0, totalPaidNow - amountDue);

        // This sale's number, on the receipt AND the saved order.
        // Taken again after a refusal, it is still the same sale: same number, same id.
        if (!skipOrderCreation && !orderNumberRef.current) orderNumberRef.current = takeTillNumber({ restaurant, restaurantId, terminal });
        if (!saleIdRef.current) saleIdRef.current = newOfflineId();
        setNotSaved(null);
        if (skipOrderCreation) {
            if (!settlementIdRef.current) settlementIdRef.current = newOfflineId();
            setPaidBill({ cart, cartTotal, existingOrderIds, serviceRate });
        }

        // Same shape that createOrder builds
        const orderDataForPrint = {
                restaurant_id: restaurantId,
                ...(orderNumberRef.current || orderNumber ? { order_number: orderNumberRef.current || orderNumber } : {}),
                restaurant_name: restaurantName || 'POS Order',
                items: cart.map(i => ({ menu_item_id: i.menu_item_id || i.id, name: i.name, price: i.price, quantity: i.quantity, customizations: i.customizations || {}, ...noteOf(i), ...(i.category ? { category: i.category } : {}) })),
                subtotal: cartSubtotal + alreadyOff,
                delivery_fee: 0,
                discount: alreadyOff + manualDiscountAmount + couponDiscountAmount,
                coupon_code: coupon?.coupon_code || undefined,
                total: effectiveTotal,
                status: 'confirmed',
                order_type: (() => { const isPh = orderType === 'phone_collection' || orderType === 'phone_delivery'; return isPh ? (orderType === 'phone_delivery' ? 'delivery' : 'collection') : (orderType || (skipOrderCreation ? 'dine_in' : 'collection')); })(),
                ...(skipOrderCreation && ticketTitle && !orderNumber ? { table_number: ticketTitle } : {}),
                payment_method: mainMethod(finalPayments),
                // How it was paid, for the receipt (receipt-payment.js). This went in the
                // notes before, so it printed as "!! NOTES" and the kitchen saw it too.
                ...(later ? { pay_on: payOn, payment_status: 'pending_payment' } : tenderFields(finalPayments)),
                notes: (() => {
                    const isPh = orderType === 'phone_collection' || orderType === 'phone_delivery';
                    return [isPh && phoneDetails.notes ? phoneDetails.notes : null, isPh && phoneDetails.collectionTime && orderType === 'phone_collection' ? `Ready in: ${phoneDetails.collectionTime}` : null].filter(Boolean).join(' | ') || undefined;
                })(),
                ...(() => { const isPh = orderType === 'phone_collection' || orderType === 'phone_delivery'; return { ...(isPh && phoneDetails.phone ? { phone: phoneDetails.phone } : {}), ...(!(isPh && phoneDetails.phone) && loyaltyPhone ? { phone: loyaltyPhone } : {}), ...(isPh && phoneDetails.name ? { guest_name: phoneDetails.name } : {}), ...(isPh && phoneDetails.address ? { delivery_address: phoneDetails.address } : {}), ...(isPh && (phoneDetails.marketing?.sms || phoneDetails.marketing?.whatsapp) ? { marketing_opt_in: { sms: !!phoneDetails.marketing.sms, whatsapp: !!phoneDetails.marketing.whatsapp, email: false, method: 'pos_verbal' } } : {}) }; })(),
        };

        // Receipt + drawer start NOW, in parallel with the save. Not awaited:
        // it reports its own problems, and a slow printer must not hold the till.
        // Trying a refused sale again with nothing changed: the customer has that
        // receipt already, and the drawer has been opened for it.
        const printed = JSON.stringify([orderDataForPrint, finalPayments]);
        if (printedRef.current !== printed) printReceiptAfterPayment(orderDataForPrint, finalPayments, { openDrawer: !!hasCash });
        printedRef.current = printed;
        publishCustomerDisplay({
            status: later ? 'idle' : 'paid',
            restaurantName,
            logoUrl: restaurant?.logo_url,
            country: restaurant?.country,
            change: changeNow,
        });

        // Kept for Reprint too, with the cash fields, so a reprint is the ORIGINAL
        // receipt exactly, change line included.
        const showPaidScreen = !later && (canReprint || (hasCash && changeNow > 0.005));
        if (showPaidScreen) {
            setCompletedOrder(orderDataForPrint);
        }

        try {
            const result = await createOrder(finalPayments, later);

            if (result?.offline) {
                playAlert();
                toast.success(
                    result.fault
                        ? 'The server had a problem, so this is kept on this till and sent again by itself. Carry on.'
                        : result.waiting
                        ? "Payment saved. It goes to the cloud right after the table's order."
                        : skipOrderCreation
                        ? 'Payment saved on this till. It will sync when the connection returns.'
                        : later ? `Order ${orderNumberRef.current} is saved on this till, ${money(effectiveTotal)} to pay on ${payOn}. It will sync when the connection returns.`
                        : `Order saved offline. Will sync when connection restores.`,
                    { icon: <WifiOff className="h-4 w-4 text-yellow-400" />, duration: 4000 }
                );
            } else {
                playSuccess();
                // Table bills: the table screen confirms once it has marked the
                // orders paid. With the paid screen, that is the confirmation.
                if (later) toast.success(`Order ${orderNumberRef.current} saved: ${money(effectiveTotal)} to pay on ${payOn}`, { duration: 6000 });
                else if (!showPaidScreen && !skipOrderCreation) toast.success('Payment complete');
            }
            // Nothing to hand back and nothing to reprint: straight to the next sale.
            if (!showPaidScreen) onPaymentComplete();
        } catch (e) {
            completingRef.current = false;   // let the cashier retry after fixing it
            setCompletedOrder(null);
            playError();
            // Half a table's bill was saved: keep the bill as it was, so taking the
            // same payment again finishes it. The usual words would say hand it back.
            if (e?.code === 'PART_SAVED') {
                setNotSaved({ part: true, reason: e.message });
                toast.error(e.message, { duration: 8000 });
                return;
            }
            setPaidBill(null);
            // The server's reason ("Price changed..."), not axios's
            // "Request failed with status code 400". It stays on the screen until it
            // is dealt with: the message went after a few seconds and left
            // "Paid in full" over a sale that was not recorded.
            const reason = String(staffErrorMessage(e, 'Unknown error')).trim().replace(/([^.!?])$/, '$1.');
            setNotSaved({ reason, cash: !!hasCash, later });
            toast.error(`${later ? 'Order' : 'Sale'} NOT saved: ${reason}`, { duration: 8000 });
        } finally {
            setIsProcessing(false);
        }
    };

    // Add a payment entry
    const addPayment = (method, amount) => {
        if (amount <= 0) return;
        if (completingRef.current) return;   // sale already completing - ignore a double tap
        const allPayments = [...payments, { method, amount }];
        setPayments(allPayments);
        setActiveMethod(null);
        setRawValue('');

        const newTotalPaid = allPayments.reduce((s, p) => s + p.amount, 0);
        if (newTotalPaid >= amountDue) {
            // Auto complete
            completePayment(allPayments);
        }
    };

    const removePayment = (idx) => {
        setPayments(prev => prev.filter((_, i) => i !== idx));
        setNotSaved(null);
    };

    // Cash quick button — always pre-fill keypad and show confirm dialog
    const handleQuickCash = (amount) => {
        setActiveMethod('cash');
        setRawValue(toRaw(amount));
        setShowCashConfirm(true);
    };

    const handleCashConfirm = () => {
        if (numericInput <= 0) {
            toast.error('Enter an amount');
            return;
        }
        // Warn if cash given is less than amount owed
        if (numericInput < remaining - 0.001) {
            setShowCashUnderConfirm(true);
            return;
        }
        // Confirm full/over cash payment
        setShowCashConfirm(true);
    };

    // Card confirm — route through terminal if configured
    const processCard = async () => {
        const amount = numericInput > 0 ? numericInput : remaining;
        setShowCardConfirm(false);
        terminalCancelRef.current = false;

        if (hasConfiguredTerminal) {
            setTerminalAmount(amount);
            const txnRef = `TXN-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
            setTerminalTransactionRef(txnRef);
            setTerminalError('');
            setTerminalStep('waiting');
            await sendToTerminal(amount, txnRef);
        } else {
            addPayment('card', amount);
        }
    };

    const sendToTerminal = async (amount, txnRef) => {
        try {
            const response = await base44.functions.invoke('processCardTerminal', {
                restaurantId,
                amount,
                terminalConfig: cardTerminal,
                transactionRef: txnRef
            });
            if (terminalCancelRef.current) return; // User cancelled while waiting
            if (response.data?.success) {
                handleTerminalSuccess();
            } else {
                setTerminalError(response.data?.error || 'Transaction failed');
                setTerminalStep('failed');
            }
        } catch (error) {
            if (terminalCancelRef.current) return;
            setTerminalError('Failed to communicate with terminal: ' + staffErrorMessage(error, 'Unknown error'));
            setTerminalStep('failed');
        }
    };

    const handleTerminalSuccess = () => {
        setTerminalStep('success');
        setTimeout(() => {
            setTerminalStep(null);
            addPayment('card', terminalAmount);
            toast.success(`Card payment approved (Ref: ${terminalTransactionRef})`);
        }, 1500);
    };

    const handleTerminalFailure = () => {
        setTerminalStep(null);
        toast.error(terminalError || 'Card payment declined. Please try again.');
    };

    const handleTerminalRetry = async () => {
        setTerminalError('');
        setTerminalStep('waiting');
        await sendToTerminal(terminalAmount, terminalTransactionRef);
    };

    if (cart.length === 0) {
        return (
            <div className={`flex flex-col items-center justify-center h-64 ${t.panel} rounded-2xl border`}>
                {v2 && <Banknote className="h-10 w-10 text-pos-muted mb-3" aria-hidden="true" />}
                <p className={`${t.subtext} text-lg ${v2 ? 'font-bold' : ''}`}>No items to pay for</p>
                {onOpenTables && (<>
                    <p className={`${t.subtext} mt-1 mb-4`}>To pay a table&apos;s bill, open the table.</p>
                    <button type="button" onClick={onOpenTables} className="h-12 px-5 rounded-xl bg-accent-700 hover:bg-accent-800 text-white text-base font-bold">Open tables</button>
                </>)}
            </div>
        );
    }

    // Print the bill before payment, in both designs.
    const handlePrintBill = async () => {
        const orderData = {
            id: Date.now().toString(),
            created_date: new Date().toISOString(),
            items: cart,
            subtotal: cartSubtotal + alreadyOff,
            delivery_fee: 0,
            discount: alreadyOff + manualDiscountAmount + couponDiscountAmount,
            total: effectiveTotal,
            // Not paid yet: the bill says what is left to pay, not "Payment: Cash".
            to_pay: remaining,
            paid_so_far: payments,
            ...(tipAmount > 0 ? { tip_amount: tipAmount } : {}),
            ...serviceFields,
            order_type: orderType || (skipOrderCreation ? 'dine_in' : 'takeaway'),
            ...(skipOrderCreation && ticketTitle && !orderNumber ? { table_number: ticketTitle } : {}),
            ...(orderNumber ? { order_number: orderNumber } : {}),
        };
        try {
            const result = await printWithCentralizedConfig(orderData, restaurant, 'pos_order', undefined, { role: 'receipt' });
            if (result.printed.length > 0) toast.success(`Printed via ${result.printed.map(p => p.name).join(', ')}`);
            else toast.error(result.failed[0]?.error || 'No printer available');
        } catch (e) {
            toast.error('Print failed: ' + e.message);
        }
    };

    const notSavedNotice = notSaved && !isProcessing && (
        <div data-not-saved="" role="alert" className={`${v2 ? 'mt-4 pos-tone-danger p-4 rounded-2xl' : 'mb-3 p-4 rounded-xl border border-red-500/50 bg-red-500/10 text-red-500'}`}>
            <p className="text-lg font-extrabold">{notSaved.part ? 'Only part of this bill is saved' : `This ${notSaved.later ? 'order' : 'sale'} is NOT saved`}</p>
            <p className="mt-1 text-sm font-semibold">{notSaved.reason}</p>
            {notSaved.later && <p className="mt-1 text-sm font-medium">The kitchen may already have its ticket. Put it right and save the order again, or tell the kitchen not to make it.</p>}
            {!notSaved.part && !notSaved.later && <p className="mt-1 text-sm font-medium">The receipt has already printed{notSaved.cash ? ' and the drawer has opened' : ''}. Put it right and try again, or give the money back.</p>}
            {remaining <= 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={() => completePayment(payments)} className="h-12 px-5 rounded-xl bg-red-700 hover:bg-red-800 text-white text-base font-bold">Try again</button>
                    {!notSaved.part && <button type="button" onClick={() => { setPayments([]); setNotSaved(null); }} className="h-12 px-5 rounded-xl border-2 border-current text-base font-bold">Remove the payment</button>}
                </div>
            )}
        </div>
    );

    const serviceLine = serviceRate > 0 && serviceDue > 0 && (
        <ServiceChargeLine percent={serviceRate} amount={serviceDue} off={serviceOff} onChange={setServiceOff} disabled={payments.length > 0 || isProcessing}
            restaurant={restaurant} orderId={existingOrderIds?.[0]} terminal={terminal} isDark={isDark} text={t.text} muted={t.subtext} />
    );

    const finishFree = () => completePayment([{ method: 'cash', amount: 0 }]);
    const itemCount = cart.reduce((n, i) => n + (Number(i.quantity) || 0), 0);
    const changeOwed = Math.max(0, totalPaid - amountDue);
    const startExactCash = () => {
        setRawValue(remaining > 0 ? toRaw(remaining) : '');
        setActiveMethod('cash');
        setShowCashConfirm(true);
    };
    const startFullCard = () => {
        setRawValue(toRaw(remaining));
        setActiveMethod('card');
        setShowCardConfirm(true);
    };

    /**
     * New POS design layout (Square / Toast standard).
     *   Left  - the ticket: every line with its options, adjustments, totals.
     *   Right - taking the money: the amount due as the largest figure on the
     *           screen, the tender, then big cash tiles or the card action, with
     *           the action that ends the sale at the bottom, in thumb reach.
     * Same state, same handlers, same dialogs as classic - only the layout.
     */
    const v2Body = v2 && (
        <>
            {/* LEFT: the ticket */}
            <section aria-label="Order" className={`${flipped ? 'order-2' : ''} min-h-0 flex flex-col rounded-2xl bg-pos-surface border border-pos-line shadow-sm overflow-hidden`}>
                <div className="flex items-center gap-3 px-5 py-3 border-b border-pos-line flex-shrink-0">
                    {onBackToCart && (
                        <PosButton variant="soft" size="lg" icon={ArrowLeft} onClick={onBackToCart} aria-label={skipOrderCreation ? 'Back' : 'Back to the order'}>
                            {skipOrderCreation ? 'Back' : 'Edit'}
                        </PosButton>
                    )}
                    <div className="min-w-0">
                        <h2 className="text-xl font-extrabold text-pos-text leading-tight truncate">{ticketTitle || 'Current sale'}</h2>
                        <p className="text-sm font-semibold text-pos-muted truncate">
                            {itemCount} {itemCount === 1 ? 'item' : 'items'}{ORDER_TYPE_LABEL[orderType] ? ` · ${ORDER_TYPE_LABEL[orderType]}` : ''}
                        </p>
                    </div>
                    <div className="ml-auto flex items-center gap-2 flex-shrink-0">
                        {ticketActions}
                        {hasPrinterForChannel(restaurant, 'pos_order') && (
                            <PosButton variant="secondary" size="lg" icon={FileText} onClick={handlePrintBill}>
                                Print bill
                            </PosButton>
                        )}
                    </div>
                </div>

                <ul className="flex-1 min-h-0 overflow-y-auto px-5 divide-y divide-pos-line">
                    {cart.map((item, idx) => {
                        const unit = item.pos_price != null ? item.pos_price : item.price;
                        const mods = optionsText(item.customizations);
                        return (
                            <li key={item.id || `${item.menu_item_id || item.name}-${idx}`} className="flex items-start gap-3 py-3">
                                <span className={`pos-tint-${itemColor(item, { categoryColors: restaurant?.category_colors, categories: restaurant?.menu_categories })} pos-tile-tint min-w-[40px] h-10 px-2 rounded-xl text-pos-text text-base font-extrabold tabular-nums flex items-center justify-center flex-shrink-0`}>
                                    {item.quantity}
                                </span>
                                <div className="flex-1 min-w-0 pt-1.5">
                                    <p className="text-base font-bold text-pos-text leading-snug">{item.name}</p>
                                    {mods && <p className="text-sm font-medium text-pos-muted leading-snug mt-0.5">{mods}</p>}
                                </div>
                                <span className="pt-1.5 text-base font-extrabold tabular-nums text-pos-text">{money(unit * item.quantity)}</span>
                            </li>
                        );
                    })}
                </ul>

                {/* Scrolls when an open discount is taller than a short screen: Apply and Coupon were cut off at 600px. */}
                <div className="px-5 py-4 border-t border-pos-line bg-pos-raised space-y-3 flex-shrink-0 max-h-[78%] overflow-y-auto">
                    <div className="space-y-2">
                        <POSDiscountPanel
                            cartSubtotal={cartSubtotal}
                            discount={discountHere}
                            onApply={handleApplyDiscount}
                            onRemove={handleRemoveDiscount}
                            restaurant={restaurant}
                            t={t}
                            isDark={isDark}
                            couponActive={!!coupon}
                            terminal={terminal}
                        />
                        {coupon ? (
                            <div className="pos-tone-success flex items-center justify-between gap-2 h-11 px-3 rounded-xl">
                                <span className="flex items-center gap-2 min-w-0 text-sm font-extrabold truncate">
                                    <Tag className="h-4 w-4 flex-shrink-0" aria-hidden="true" />{coupon.coupon_code} −{money(coupon.discount_amount)}
                                </span>
                                <button onClick={handleRemoveCoupon} className="h-11 w-11 -mr-3 flex items-center justify-center rounded-xl" aria-label="Remove coupon">
                                    <XCircle className="h-5 w-5" />
                                </button>
                            </div>
                        ) : (
                            <button
                                onClick={() => setCouponDialogOpen(true)}
                                disabled={!!discount || isOffline}
                                title={discount ? 'Remove the manual discount to add a coupon' : isOffline ? 'Coupons are unavailable offline' : undefined}
                                className="w-full h-11 rounded-xl border border-pos-line bg-pos-surface hover:bg-pos-ground text-pos-text text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                                <Tag className="h-4 w-4" aria-hidden="true" />Coupon
                            </button>
                        )}
                    </div>
                    {loyaltyEnabled && !skipOrderCreation && (
                        <POSLoyaltyPanel
                            restaurantId={restaurantId}
                            cartSubtotal={cartSubtotal}
                            cartItems={cart}
                            isDark={isDark}
                            customer={loyaltyCustomer}
                            onCustomerChange={setLoyaltyCustomer}
                            onRewardApplied={handleApplyCoupon}
                            onRewardLate={releaseLoyaltyReward}
                            couponActive={!!coupon}
                            discountActive={!!discount}
                            isOffline={isOffline}
                        />
                    )}
                    <div className="space-y-1.5 pt-1">
                        {alreadyOff > 0 && <PosTotalRow label="Already taken off this bill" value={`−${money(alreadyOff)}`} tone="success" />}
                        {(manualDiscountAmount > 0 || couponDiscountAmount > 0) && (
                            <>
                                <PosTotalRow label="Subtotal" value={money(cartSubtotal)} />
                                {manualDiscountAmount > 0 && <PosTotalRow label="Discount" value={`−${money(manualDiscountAmount)}`} tone="success" />}
                                {couponDiscountAmount > 0 && <PosTotalRow label="Coupon" value={`−${money(couponDiscountAmount)}`} tone="success" />}
                            </>
                        )}
                        {serviceLine && !(manualDiscountAmount > 0 || couponDiscountAmount > 0) && <PosTotalRow label="Food" value={money(effectiveTotal)} />}
                        {serviceLine}
                        {tipAmount > 0 && <PosTotalRow label="Tip" value={money(tipAmount)} />}
                        <PosTotalRow label="Total" value={money(billTotal)} strong className="pt-1" />
                    </div>
                </div>
            </section>

            {/* RIGHT: taking the money */}
            <section aria-label="Payment" className="min-h-0 flex flex-col rounded-2xl bg-pos-surface border border-pos-line shadow-sm p-5 overflow-y-auto">
                {/* Amount due - the figure the whole screen is about */}
                <div className="flex items-end justify-between gap-4 flex-wrap">
                    <div className="min-w-0">
                        <p className="text-sm font-extrabold uppercase tracking-wider text-pos-muted">
                            {remaining > 0 ? (payments.length > 0 ? 'Still to pay' : 'Amount due') : notSaved ? 'Not saved' : 'Paid in full'}
                        </p>
                        <p className={`${activeMethod ? 'text-5xl' : 'text-6xl'} font-extrabold tabular-nums tracking-tight leading-none mt-1.5 ${remaining > 0 && payments.length > 0 ? 'pos-tone-text-warning' : 'text-pos-text'}`}>
                            {money(remaining > 0 ? remaining : amountDue)}
                        </p>
                        {tipAmount > 0 && <p className="mt-2 text-sm font-semibold text-pos-muted">Includes {money(tipAmount)} tip</p>}
                        {serviceCharge > 0 && <p className="mt-2 text-sm font-semibold text-pos-muted">Includes {money(serviceCharge)} service charge</p>}
                    </div>
                    {canParcel && (remaining > 0 || nothingToPay) && <ParcelTick v2 on={parcel} onChange={setParcelChoice} disabled={isProcessing} />}
                    {payments.length > 0 && remaining <= 0 && changeOwed > 0.005 && (
                        <div className="pos-tone-success rounded-2xl px-5 py-3 text-right">
                            <p className="text-xs font-extrabold uppercase tracking-wider">Change due</p>
                            <p className="text-4xl font-extrabold tabular-nums leading-tight">{money(changeOwed)}</p>
                        </div>
                    )}
                </div>

                {notSavedNotice}

                {/* Tenders already taken (split payments) */}
                {payments.length > 0 && (
                    <div className="mt-4 flex flex-wrap gap-2">
                        {payments.map((p, i) => (
                            <span key={i} className="inline-flex items-center gap-2 h-12 pl-3 pr-0.5 rounded-xl bg-pos-ground border border-pos-line text-sm font-bold text-pos-text">
                                {p.method === 'card' ? <CreditCard className="h-4 w-4 text-pos-muted" /> : <Banknote className="h-4 w-4 text-pos-muted" />}
                                <span className="capitalize">{p.method}</span>
                                <span className="tabular-nums">{money(p.amount)}</span>
                                <button onClick={() => removePayment(i)} disabled={isProcessing} className="h-11 w-11 rounded-xl flex items-center justify-center text-red-600 hover:bg-red-600/10 disabled:opacity-40" aria-label={`Remove ${p.method} payment of ${money(p.amount)}`}>
                                    <Trash2 className="h-4 w-4" />
                                </button>
                            </span>
                        ))}
                    </div>
                )}

                {blockedForPhoneDetails && (
                    <div className="mt-4 p-4 rounded-2xl pos-tone-warning">
                        <p className="text-base font-extrabold">Customer details required</p>
                        <p className="text-sm font-medium mt-0.5">
                            Add the {phoneOrderMissing.join(' and ')} before taking payment — tap <strong>Phone Order</strong> at the top of the POS.
                        </p>
                    </div>
                )}

                {nothingToPay && !notSaved && (
                    <div className="flex-1 min-h-0 flex flex-col">
                        <div className="pos-tint-green pos-tile-tint mt-5 flex-1 min-h-[120px] flex flex-col items-center justify-center text-center rounded-2xl p-6">
                            <p className="text-lg font-extrabold text-pos-text">Nothing to pay</p>
                            <p className="mt-1 text-sm font-semibold pos-tile-ink max-w-sm">The discount covers the whole bill. The drawer stays shut.</p>
                        </div>
                        <PosButton variant="primary" size="hero" block className="mt-5" icon={CheckCircle} disabled={blockedForPhoneDetails || isProcessing} onClick={finishFree}>
                            {isProcessing ? 'Saving…' : 'Finish the sale'}
                        </PosButton>
                    </div>
                )}

                {/* Choosing how to pay */}
                {!activeMethod && !nothingToPay && !(notSaved && remaining <= 0) && (
                    <>
                        {tipsEnabled && (
                            <div className="mt-5">
                                <PosSectionLabel right={tipAmount > 0 && <span className="text-sm font-bold tabular-nums text-pos-text">+{money(tipAmount)}</span>}>Tip</PosSectionLabel>
                                <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Tip amount">
                                    {TIP_PRESETS.map(pct => {
                                        const value = tipFromPercent(effectiveTotal, pct, wholeMoney);
                                        const selected = Math.abs(tipAmount - value) < 0.005;
                                        return (
                                            <button key={pct} type="button" role="radio" aria-checked={selected}
                                                disabled={payments.length > 0} onClick={() => setTipAmount(value)}
                                                className={`h-14 rounded-xl text-base font-extrabold transition-colors disabled:opacity-40 border ${
                                                    selected ? 'bg-accent-500 text-white border-transparent' : 'bg-pos-surface hover:bg-pos-ground text-pos-text border-pos-line'}`}>
                                                {pct === 0 ? 'No tip' : `${pct}%`}
                                                {pct > 0 && <span className="block text-xs font-semibold opacity-80 tabular-nums">{money(value)}</span>}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {/* Cash and card as two coloured tiles, like the menu: cash is
                            always green, card always blue, on every screen of the till. */}
                        <div role="radiogroup" aria-label="Payment method" className={`mt-5 grid gap-3 ${canPayLater ? 'grid-cols-3' : 'grid-cols-2'}`}>
                            {[{ value: 'cash', label: 'Cash', icon: Banknote, color: 'green' }, { value: 'card', label: 'Card', icon: CreditCard, color: 'blue' }, ...(canPayLater ? [{ value: 'later', label: `Pay on ${payOn}`, icon: Clock, color: 'amber' }] : [])].map(({ value, label, icon: Icon, color }) => {
                                const on = tenderType === value;
                                return (
                                    <button key={value} type="button" role="radio" aria-checked={on} onClick={() => setTenderType(value)}
                                        className={`pos-tint-${color} pos-tile-tint ${on ? 'pos-tile-selected' : ''} h-20 rounded-2xl px-4 flex items-center gap-3 text-left text-pos-text transition-transform active:scale-[0.98]`}>
                                        <span className={`w-12 h-12 flex-shrink-0 rounded-xl flex items-center justify-center ${on ? 'pos-tile-chosen' : 'bg-pos-surface pos-tile-ink'}`} aria-hidden="true"><Icon className="h-6 w-6" /></span>
                                        <span className={value === 'later' ? 'text-base font-extrabold leading-tight' : 'text-2xl font-extrabold'}>{label}</span>
                                    </button>
                                );
                            })}
                        </div>

                        {payingLater && (
                            <>
                                <div className="pos-tint-amber pos-tile-tint mt-5 [@media(max-height:700px)]:mt-3 flex-1 min-h-[160px] [@media(max-height:700px)]:min-h-0 [@media(max-height:700px)]:flex-none flex flex-col items-center justify-center text-center rounded-2xl p-6 [@media(max-height:700px)]:py-3">
                                    <span className="w-16 h-16 flex-shrink-0 rounded-2xl pos-tile-chosen flex items-center justify-center [@media(max-height:700px)]:hidden" aria-hidden="true"><Clock className="h-8 w-8" /></span>
                                    <p className="mt-3 text-lg font-extrabold text-pos-text">The customer pays {money(effectiveTotal)} {payOn === 'delivery' ? 'when it is delivered' : 'when they collect it'}</p>
                                    <p className="mt-1 text-sm font-semibold pos-tile-ink max-w-sm">The kitchen gets the order now. Take the money from the Orders board.</p>
                                </div>
                                <div className="pt-5 [@media(max-height:700px)]:pt-3">
                                    <PosButton variant="primary" size="hero" block icon={Clock} disabled={blockedForPhoneDetails || isProcessing} onClick={() => { setTipAmount(0); completePayment([], { later: true }); }}>
                                        {isProcessing ? 'Saving…' : 'Save order, pay later'}
                                    </PosButton>
                                </div>
                            </>
                        )}

                        {tenderType === 'cash' && (
                            <>
                                <PosSectionLabel className="mt-5">Cash received</PosSectionLabel>
                                <div className="grid grid-cols-4 gap-3">
                                    {quickCash.map(amt => (
                                        <button key={amt} type="button" disabled={blockedForPhoneDetails} onClick={() => handleQuickCash(amt)}
                                            className="pos-tint-green pos-tile-tint h-20 rounded-2xl text-3xl font-extrabold tabular-nums tracking-tight text-pos-text transition-transform active:scale-[0.98] disabled:opacity-40">
                                            {prefix}{amt}
                                        </button>
                                    ))}
                                </div>
                                <div className="mt-auto pt-5 grid grid-cols-2 gap-3">
                                    <PosButton variant="secondary" size="hero" icon={Keyboard} disabled={blockedForPhoneDetails} onClick={() => setActiveMethod('cash')}>
                                        Other amount
                                    </PosButton>
                                    <PosButton variant="primary" size="hero" icon={Banknote} disabled={blockedForPhoneDetails || remaining <= 0} onClick={startExactCash}>
                                        Exact {money(remaining)}
                                    </PosButton>
                                </div>
                            </>
                        )}

                        {tenderType === 'card' && (
                            <>
                                <div className="pos-tint-blue pos-tile-tint mt-5 [@media(max-height:700px)]:mt-3 flex-1 min-h-[160px] [@media(max-height:700px)]:min-h-0 [@media(max-height:700px)]:flex-none flex flex-col items-center justify-center text-center rounded-2xl p-6 [@media(max-height:700px)]:py-3">
                                    <span className="w-16 h-16 flex-shrink-0 rounded-2xl pos-tile-chosen flex items-center justify-center [@media(max-height:700px)]:hidden" aria-hidden="true"><CreditCard className="h-8 w-8" /></span>
                                    <p className="mt-3 text-lg font-extrabold text-pos-text">
                                        {hasConfiguredTerminal ? `Sends to ${cardTerminal.reader_label || cardTerminal.reader_id}` : 'Take the card on the card machine'}
                                    </p>
                                    <p className="mt-1 text-sm font-semibold pos-tile-ink max-w-sm">
                                        {hasConfiguredTerminal ? 'The customer taps or inserts their card on the reader.' : 'Then confirm here to record the payment.'}
                                    </p>
                                </div>
                                <div className="pt-5 [@media(max-height:700px)]:pt-3 grid grid-cols-2 gap-3">
                                    <PosButton variant="secondary" size="hero" icon={Keyboard} disabled={blockedForPhoneDetails} onClick={() => { setRawValue(''); setActiveMethod('card'); }}>
                                        Part amount
                                    </PosButton>
                                    <PosButton variant="primary" size="hero" icon={CreditCard} disabled={blockedForPhoneDetails || remaining <= 0} onClick={startFullCard}>
                                        Charge {money(remaining)}
                                    </PosButton>
                                </div>
                            </>
                        )}
                    </>
                )}

                {/* Cash: any amount on the keypad */}
                {activeMethod === 'cash' && (
                    <div className="mt-4 flex flex-col gap-3">
                        {/* The note tiles are one screen back; here the keypad
                            gets the room, so the whole flow fits a 768px-high tablet. */}
                        <NumericKeypad rawValue={rawValue} onRawChange={setRawValue} onComplete={handleCashConfirm} isDark={isDark} />
                        <PosButton variant="soft" size="xl" block onClick={() => { setActiveMethod(null); setRawValue(''); }}>Cancel</PosButton>
                    </div>
                )}

                {/* Card: full or part amount */}
                {activeMethod === 'card' && (
                    <div className="mt-4 flex flex-col gap-3">
                        <div className="grid grid-cols-2 gap-3">
                            <PosButton variant="primary" size="hero" onClick={() => { setRawValue(toRaw(remaining)); setShowCardConfirm(true); }}>
                                Full {money(remaining)}
                            </PosButton>
                            <PosButton variant="secondary" size="hero" disabled={numericInput <= 0} onClick={() => setShowCardConfirm(true)}>
                                {numericInput > 0 ? `Charge ${money(numericInput)}` : 'Enter amount below'}
                            </PosButton>
                        </div>
                        <NumericKeypad rawValue={rawValue} onRawChange={setRawValue} onComplete={() => setShowCardConfirm(true)} isDark={isDark} />
                        <PosButton variant="soft" size="xl" block onClick={() => { setActiveMethod(null); setRawValue(''); }}>Cancel</PosButton>
                    </div>
                )}
            </section>
        </>
    );

    return (
        <div className={v2 ? `grid ${flipped ? 'grid-cols-[minmax(0,7fr)_minmax(0,5fr)]' : 'grid-cols-[minmax(0,5fr)_minmax(0,7fr)]'} gap-4 h-full min-h-0` : `grid grid-cols-2 gap-4 h-full ${t.bg}`}>
            {v2 ? v2Body : (<>
            {/* LEFT: Summary */}
            <div className={`${t.panel} ${flipped ? 'order-2' : ''} ${POS_RADIUS.panel} border p-4 flex flex-col`}>
                <div className="flex justify-between items-center mb-3">
                    <h2 className={`${t.text} font-bold text-lg`}>Order Summary</h2>
                    {onBackToCart && (
                        <Button onClick={onBackToCart} size="sm" className={`h-11 ${t.backBtn} ${POS_TOUCH.control} px-4 text-sm ${POS_RADIUS.control} ${POS_FOCUS}`}>
                            ← Back
                        </Button>
                    )}
                </div>

                <div className="space-y-1 flex-1 min-h-0 overflow-y-auto mb-3">
                    {cart.map((item, i) => (
                        <div key={item.id || i} className={`flex justify-between ${t.subtext} text-sm`}>
                            <span>{item.quantity}x {item.name}</span>
                            <span>{money(((item.pos_price != null ? item.pos_price : item.price) * item.quantity))}</span>
                        </div>
                    ))}
                </div>

                {/* Reprint button — only show if a POS printer is configured */}
                {hasPrinterForChannel(restaurant, 'pos_order') && (
                    <div className="mb-2">
                        <Button
                            size="sm"
                            onClick={handlePrintBill}
                            className={`h-11 w-full ${POS_TOUCH.control} text-xs font-semibold ${POS_RADIUS.control} ${POS_FOCUS} ${t.inactBtn}`}
                        >
                            <FileText className="h-3.5 w-3.5 mr-1.5" /> Print bill
                        </Button>
                    </div>
                )}

                {/* Totals */}
                <div className={`border-t ${t.divider} pt-3 space-y-2`}>
                    <POSDiscountPanel
                        cartSubtotal={cartSubtotal}
                        discount={discountHere}
                        onApply={handleApplyDiscount}
                        onRemove={handleRemoveDiscount}
                        restaurant={restaurant}
                        t={t}
                        isDark={isDark}
                        couponActive={!!coupon}
                        terminal={terminal}
                    />

                    {/* Table bills settle orders that already exist; loyalty is taken on new sales. */}
                    {loyaltyEnabled && !skipOrderCreation && (
                        <POSLoyaltyPanel
                            restaurantId={restaurantId}
                            cartSubtotal={cartSubtotal}
                            cartItems={cart}
                            isDark={isDark}
                            customer={loyaltyCustomer}
                            onCustomerChange={setLoyaltyCustomer}
                            onRewardApplied={handleApplyCoupon}
                            onRewardLate={releaseLoyaltyReward}
                            couponActive={!!coupon}
                            discountActive={!!discount}
                            isOffline={isOffline}
                        />
                    )}

                    {/* Coupon section — server-validated, mutually exclusive with manual discount */}
                    {coupon ? (
                        <div className={`flex items-center justify-between px-3 py-2 rounded-xl ${isDark ? 'bg-green-500/10 border border-green-500/30' : 'bg-green-50 border border-green-200'}`}>
                            <div className="flex items-center gap-2">
                                <Tag className="h-3.5 w-3.5 text-green-500" />
                                <span className={`text-xs font-semibold ${isDark ? 'text-green-400' : 'text-green-700'}`}>
                                    {coupon.coupon_code}
                                </span>
                                <span className={`text-xs ${isDark ? 'text-green-300' : 'text-green-600'}`}>
                                    −{money(coupon.discount_amount)}
                                </span>
                            </div>
                            <button onClick={handleRemoveCoupon} className="text-red-400 hover:text-red-300 transition-colors" aria-label="Remove">
                                <XCircle className="h-3.5 w-3.5" />
                            </button>
                        </div>
                    ) : discount ? (
                        <div className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs border ${isDark ? 'bg-white/5 border-white/[0.08] text-gray-500' : 'bg-gray-50 border-gray-200 text-gray-400'}`}>
                            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-accent-400" />
                            <span>Manual discount applied — remove it to add a coupon</span>
                        </div>
                    ) : isOffline ? (
                        <div className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs border ${isDark ? 'bg-red-500/10 border-red-500/20 text-red-400' : 'bg-red-50 border-red-200 text-red-600'}`}>
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                            <span>Coupons unavailable offline. Full price applies.</span>
                        </div>
                    ) : (
                        <button
                            onClick={() => setCouponDialogOpen(true)}
                            className={`w-full flex items-center justify-center gap-2 ${POS_TOUCH.control} rounded-xl text-xs font-semibold border transition-colors ${
                                isDark
                                    ? 'bg-white/5 hover:bg-white/10 border-white/[0.08] text-gray-400 hover:text-accent-400'
                                    : 'bg-gray-50 hover:bg-gray-100 border-gray-200 text-gray-500 hover:text-accent-500'
                            }`}
                        >
                            <Tag className="h-3.5 w-3.5" />
                            Add Coupon
                        </button>
                    )}

                    {/* The total is the anchor figure on this screen, so it stays
                        the largest number - previously "Still owed" was rendered
                        heavier than it, inverting the hierarchy. */}
                    {alreadyOff > 0 && (
                        <p className={`flex justify-between text-xs font-semibold ${t.subtext}`}>
                            <span>Already taken off this bill</span><span>−{money(alreadyOff)}</span>
                        </p>
                    )}
                    {serviceLine}
                    <div className={`${t.totalBox} px-4 py-3 rounded-xl flex items-baseline justify-between gap-3`}>
                        <p className={`${t.totalTxt} text-xs font-semibold uppercase tracking-wide`}>
                            Total{(manualDiscountAmount > 0 || couponDiscountAmount > 0) ? ` (was ${money(cartSubtotal)})` : ''}
                        </p>
                        <p className={`${t.totalAmt} text-4xl font-bold tabular-nums leading-none`}>{money(billTotal)}</p>
                    </div>

                    {payments.length > 0 && (
                        <>
                            <div className="space-y-1">
                                {payments.map((p, i) => (
                                    <div key={i} className={`flex items-center justify-between ${t.row} rounded-xl px-3 py-1.5`}>
                                        <span className={`${t.subtext} text-sm capitalize`}>{p.method}</span>
                                        <span className={`${t.text} text-sm font-semibold`}>{money(p.amount)}</span>
                                        <button onClick={() => removePayment(i)} className="text-red-400 hover:text-red-300 ml-2">
                                            <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                    </div>
                                ))}
                            </div>

                            {remaining > 0 ? (
                                <div className={`${t.owedBox} px-4 py-2.5 rounded-xl flex items-baseline justify-between gap-3`}>
                                    <p className={`${t.owedTxt} text-xs font-semibold uppercase tracking-wide`}>Still owed</p>
                                    <p className={`${t.owedAmt} ${POS_TEXT.money}`}>{money(remaining)}</p>
                                </div>
                            ) : (
                                /* Change is the one figure a cashier must not miss -
                                   it keeps green and a heavier border so it reads
                                   differently from every other panel. */
                                <div className={`${t.changeBox} px-4 py-3 rounded-xl flex items-baseline justify-between gap-3`}>
                                    <p className={`${t.changeTxt} text-xs font-semibold uppercase tracking-wide`}>Change due</p>
                                    <p className={`${t.changeAmt} ${POS_TEXT.moneyLarge}`}>{money(Math.max(0, totalPaid - amountDue))}</p>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>

            {/* RIGHT: Payment */}
            <div className={`${t.right} ${POS_RADIUS.panel} border p-4 flex flex-col min-h-0 overflow-y-auto`}>
                {notSavedNotice}
                {canParcel && !activeMethod && (remaining > 0 || nothingToPay) && <div className="mb-3 flex-shrink-0"><ParcelTick block isDark={isDark} on={parcel} onChange={setParcelChoice} disabled={isProcessing} /></div>}
                {nothingToPay && !notSaved && (
                    <div className="flex-1 flex flex-col justify-end gap-4">
                        <p className={`${t.text} text-lg font-bold text-center`}>Nothing to pay<span className={`${t.subtext} block text-sm font-medium`}>The discount covers the whole bill. The drawer stays shut.</span></p>
                        <Button onClick={finishFree} disabled={blockedForPhoneDetails || isProcessing} className={`w-full h-16 text-xl font-bold disabled:opacity-40 ${t.cardBtn}`}>{isProcessing ? 'Saving…' : 'Finish the sale'}</Button>
                    </div>
                )}
                {/* Method buttons */}
                {!activeMethod && !nothingToPay && !(notSaved && remaining <= 0) && (
                    <>
                        {blockedForPhoneDetails && (
                            <div className="mb-4 p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-sm">
                                <p className="font-bold mb-0.5">Customer details required</p>
                                <p className="text-xs opacity-90">
                                    Add the {phoneOrderMissing.join(' and ')} before taking payment &mdash;
                                    tap <strong>Phone Order</strong> at the top of the POS.
                                </p>
                            </div>
                        )}

                        {/* Tip selector.
                            'No tip' is always first and always available - tipping
                            must never be forced or pre-selected. Locked once any
                            payment is taken, so the amount owed can't shift under a
                            partly-paid bill. */}
                        {tipsEnabled && (
                            <div className="mb-4">
                                <p className={`${t.subtext} text-xs mb-2 flex justify-between`}>
                                    <span>Tip</span>
                                    {tipAmount > 0 && <span className="tabular-nums">+{money(tipAmount)}</span>}
                                </p>
                                <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Tip amount">
                                    {TIP_PRESETS.map(pct => {
                                        const value = tipFromPercent(effectiveTotal, pct, wholeMoney);
                                        const selected = Math.abs(tipAmount - value) < 0.005;
                                        return (
                                            <button
                                                key={pct}
                                                type="button"
                                                role="radio"
                                                aria-checked={selected}
                                                disabled={payments.length > 0}
                                                onClick={() => setTipAmount(value)}
                                                className={`h-12 rounded-xl text-sm font-bold transition-colors disabled:opacity-40 ${
                                                    selected ? 'bg-accent-500 text-white' : t.inactBtn
                                                }`}
                                            >
                                                {pct === 0 ? 'No tip' : `${pct}%`}
                                                {pct > 0 && <span className="block text-[11px] font-normal opacity-80 tabular-nums">{money(value)}</span>}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {/* Segmented control rather than two competing solid buttons.
                            Both being equally prominent gave no sense of which tender
                            was selected, and the primary action below could contradict
                            it (e.g. "Charge to Card" while Cash was highlighted). */}
                        <div className={`grid ${canPayLater ? 'grid-cols-3' : 'grid-cols-2'} gap-1 p-1 rounded-xl mb-4 ${t.segTrack}`}>
                            {[
                                { key: 'cash', label: 'Cash', icon: DollarSign },
                                { key: 'card', label: 'Card', icon: CreditCard },
                                ...(canPayLater ? [{ key: 'later', label: `Pay on ${payOn}`, icon: Clock }] : []),
                            ].map(({ key, label, icon: Icon }) => (
                                <button
                                    key={key}
                                    type="button"
                                    aria-pressed={tenderType === key}
                                    onClick={() => setTenderType(key)}
                                    className={`pos-tender ${POS_TOUCH.controlLarge} ${POS_RADIUS.control} text-base font-bold flex items-center justify-center gap-2 ${POS_TRANSITION} ${POS_FOCUS} ${
                                        tenderType === key ? t.segActive : t.segIdle
                                    }`}
                                >
                                    <Icon className="h-5 w-5 flex-shrink-0" />{label}
                                </button>
                            ))}
                        </div>

                        {payingLater && (<>
                            <div className={`rounded-xl p-4 ${t.row}`}>
                                <p className={`${t.text} text-base font-bold`}>The customer pays {money(effectiveTotal)} {payOn === 'delivery' ? 'when it is delivered' : 'when they collect it'}</p>
                                <p className={`${t.subtext} text-sm mt-1`}>The kitchen gets the order now. Take the money from the Queue.</p>
                            </div>
                            <Button onClick={() => { setTipAmount(0); completePayment([], { later: true }); }} disabled={blockedForPhoneDetails || isProcessing} className={`w-full h-16 text-xl font-bold mt-auto disabled:opacity-40 ${t.cardBtn}`}>
                                {isProcessing ? 'Saving…' : 'Save order, pay later'}
                            </Button>
                        </>)}

                        {tenderType === 'cash' && (
                        <>
                        <p className={`${t.subtext} text-xs mb-2`}>Quick cash</p>
                        <div className="grid grid-cols-4 gap-2 mb-4">
                            {quickCash.map(amt => (
                                <Button key={amt} disabled={blockedForPhoneDetails} onClick={() => handleQuickCash(amt)} className={`pos-quick-cash ${POS_TOUCH.control} disabled:opacity-40 ${POS_RADIUS.control} text-base font-bold ${POS_TRANSITION} ${POS_FOCUS} ${t.inactBtn}`}>
                                    {prefix}{amt}
                                </Button>
                            ))}
                        </div>

                        <Button onClick={() => {
                            setRawValue(remaining > 0 ? toRaw(remaining) : '');
                            setActiveMethod('cash');
                            setShowCashConfirm(true);
                        }} className={`w-full ${POS_TOUCH.control} ${POS_RADIUS.control} text-sm font-bold ${POS_TRANSITION} ${POS_FOCUS} ${t.inactBtn} mb-3`}>
                            Exact Cash ({money(remaining)})
                        </Button>

                        {/* Pinned to the bottom of the panel: the right column is
                            much taller than its content, and a primary action
                            floating mid-screen left ~500px of dead space while
                            putting the button out of natural thumb reach. */}
                        <Button onClick={() => setActiveMethod('cash')}
                            disabled={blockedForPhoneDetails}
                            className={`w-full h-16 text-lg font-bold mt-auto disabled:opacity-40 ${t.cashBtn}`}>
                            Other Amount &mdash; Enter on Keypad
                        </Button>
                        </>
                        )}

                        {/* The primary action always matches the selected tender. */}
                        {tenderType === 'card' && (
                            <Button onClick={() => {
                                setRawValue(toRaw(remaining));
                                setActiveMethod('card');
                                setShowCardConfirm(true);
                            }} disabled={blockedForPhoneDetails} className={`w-full h-16 text-xl font-bold mt-auto disabled:opacity-40 ${t.cardBtn}`}>
                                Charge {money(remaining)} to Card
                            </Button>
                        )}
                    </>
                )}

                {/* Cash keypad */}
                {activeMethod === 'cash' && (
                    <div className="flex flex-col gap-2">
                        <p className="text-green-500 text-sm font-semibold">Cash payment — enter amount</p>
                        <div className="grid grid-cols-4 gap-1.5 mb-1">
                            {quickCash.map(amt => (
                                <Button key={amt} onClick={() => setRawValue(toRaw(amt))}
                                    className={`pos-quick-cash ${POS_TOUCH.control} ${POS_RADIUS.control} text-sm font-bold ${numericInput === amt ? 'bg-green-600 text-white border-green-600' : t.inactBtn}`}>
                                    {prefix}{amt}
                                </Button>
                            ))}
                        </div>
                        <NumericKeypad rawValue={rawValue} onRawChange={setRawValue} onComplete={handleCashConfirm} />
                        <Button onClick={() => { setActiveMethod(null); setRawValue(''); }} className={`w-full ${POS_TOUCH.control} ${POS_RADIUS.control} text-sm ${t.cancelBtn} mt-1`}>
                            Cancel
                        </Button>
                    </div>
                )}

                {/* Card — ask amount or full */}
                {activeMethod === 'card' && (
                    <div className="flex flex-col gap-3">
                        <p className="text-blue-500 text-sm font-semibold">Card payment</p>
                        <div className="grid grid-cols-2 gap-3">
                            <Button onClick={() => { setRawValue(toRaw(remaining)); setShowCardConfirm(true); }}
                                className={`h-14 text-sm font-bold ${t.cardBtn}`}>
                                Full remaining<br/>{money(remaining)}
                            </Button>
                            <Button onClick={() => setShowCardConfirm(true)} disabled={numericInput <= 0}
                                className={`h-14 text-sm font-bold ${t.cardBtn2}`}>
                                Custom amount<br/>{numericInput > 0 ? `${money(numericInput)}` : '(enter below)'}
                            </Button>
                        </div>
                        <NumericKeypad rawValue={rawValue} onRawChange={setRawValue} onComplete={() => setShowCardConfirm(true)} />
                        <Button onClick={() => { setActiveMethod(null); setRawValue(''); }} className={`w-full ${POS_TOUCH.control} ${POS_RADIUS.control} text-sm ${t.cancelBtn}`}>
                            Cancel
                        </Button>
                    </div>
                )}
            </div>
            </>)}

            {/* Cash confirm dialog */}
            <AlertDialog open={showCashConfirm} onOpenChange={setShowCashConfirm}>
                <AlertDialogContent className={`${t.dialog} border`}>
                    <AlertDialogHeader>
                        <AlertDialogTitle className={`${t.dialogTxt} flex items-center gap-2`}>
                            <AlertCircle className="h-5 w-5 text-green-500" />
                            Confirm Cash Payment
                        </AlertDialogTitle>
                        <AlertDialogDescription className={t.dialogDesc} asChild={v2}>
                            {v2 ? (
                                <div className="grid grid-cols-2 gap-3 pt-2">
                                    <div className="rounded-2xl bg-pos-ground p-4">
                                        <p className="text-xs font-extrabold uppercase tracking-wider text-pos-muted">Cash received</p>
                                        <p className="text-3xl font-extrabold tabular-nums text-pos-text mt-1">{money(numericInput)}</p>
                                    </div>
                                    <div className={`rounded-2xl p-4 ${numericInput > remaining + 0.001 ? 'pos-tone-success' : 'bg-pos-ground'}`}>
                                        <p className={`text-xs font-extrabold uppercase tracking-wider ${numericInput > remaining + 0.001 ? '' : 'text-pos-muted'}`}>Change due</p>
                                        <p className={`text-3xl font-extrabold tabular-nums mt-1 ${numericInput > remaining + 0.001 ? '' : 'text-pos-text'}`}>{money(Math.max(0, numericInput - remaining))}</p>
                                    </div>
                                </div>
                            ) : (<>
                            Process cash payment of {money(numericInput)}?
                            {numericInput > remaining + 0.001 && (
                                <span className="block mt-1 font-semibold text-accent-400">
                                    Change due: {money((numericInput - remaining))}
                                </span>
                            )}
                            </>)}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    {/* Here too: a quick sale opens this at once, over the tick on the screen behind it. */}
                    {canParcel && <ParcelTick block v2={v2} isDark={isDark} on={parcel} onChange={setParcelChoice} />}
                    <AlertDialogFooter>
                        <AlertDialogCancel className={t.cancelDlg}>Go Back</AlertDialogCancel>
                        <AlertDialogAction onClick={() => { setShowCashConfirm(false); addPayment('cash', numericInput); }} className={`bg-green-600 hover:bg-green-700 text-white ${t.cta}`}>
                            Process {money(numericInput)}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {/* Cash under-amount confirm dialog */}
            <AlertDialog open={showCashUnderConfirm} onOpenChange={setShowCashUnderConfirm}>
                <AlertDialogContent className={`${t.dialog} border`}>
                    <AlertDialogHeader>
                        <AlertDialogTitle className={`${t.dialogTxt} flex items-center gap-2`}>
                            <AlertCircle className="h-5 w-5 text-accent-400" />
                            Cash Under Total
                        </AlertDialogTitle>
                        <AlertDialogDescription className={t.dialogDesc}>
                            You entered {money(numericInput)} but {money(remaining)} is still owed. Accept as partial payment?
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel className={t.cancelDlg}>Go Back</AlertDialogCancel>
                        <AlertDialogAction onClick={() => { setShowCashUnderConfirm(false); addPayment('cash', numericInput); }} className={`bg-accent-500 hover:bg-accent-600 text-white ${t.cta}`}>
                            Accept Partial
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {/* Card Confirm Dialog */}
            <AlertDialog open={showCardConfirm} onOpenChange={setShowCardConfirm}>
                <AlertDialogContent className={`${t.dialog} border`}>
                    <AlertDialogHeader>
                        <AlertDialogTitle className={`${t.dialogTxt} flex items-center gap-2`}>
                            <AlertCircle className="h-5 w-5 text-blue-500" />
                            {hasConfiguredTerminal ? 'Send to Card Terminal?' : 'Confirm Card Payment'}
                        </AlertDialogTitle>
                        <AlertDialogDescription className={t.dialogDesc}>
                            {hasConfiguredTerminal ? (
                                <>
                                    Send <strong>{money((numericInput > 0 ? numericInput : remaining))}</strong> to terminal <strong>{cardTerminal.reader_label || cardTerminal.reader_id}</strong>? The customer will tap/insert their card on the terminal.
                                </>
                            ) : (
                                <>Process card payment for {money((numericInput > 0 ? numericInput : remaining))}?</>
                            )}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel className={t.cancelDlg}>Cancel</AlertDialogCancel>
                        {/* Confirm actions use the accent like every other primary
                            button, so the dialog matches the restaurant palette.
                            The terminal spinner below keeps its own blue - that is
                            a distinct "card machine is working" state, not a
                            primary action. */}
                        <AlertDialogAction onClick={processCard} disabled={isProcessing}
                            className={`bg-accent-500 hover:bg-accent-400 text-white ${t.cta}`}>
                            {hasConfiguredTerminal ? `Send ${money((numericInput > 0 ? numericInput : remaining))} to Terminal` : (isProcessing ? 'Processing...' : 'Confirm')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {/* Terminal waiting screen */}
            <AlertDialog open={terminalStep === 'waiting'}>
                <AlertDialogContent className={`${t.dialog} border`}>
                    <AlertDialogHeader>
                        <AlertDialogTitle className={`${t.dialogTxt} flex items-center gap-2`}>
                            <Monitor className="h-5 w-5 text-blue-400" />
                            Sending to Card Terminal
                        </AlertDialogTitle>
                        <AlertDialogDescription className={t.dialogDesc} asChild>
                            <div className="space-y-4">
                                <div className="flex flex-col items-center py-6 gap-4">
                                    <div className="relative">
                                        <div className="w-20 h-20 rounded-full bg-blue-500/10 border-2 border-blue-500/30 flex items-center justify-center">
                                            <CreditCard className="h-9 w-9 text-blue-400" />
                                        </div>
                                        <div className="absolute inset-0 rounded-full border-4 border-blue-500 border-t-transparent animate-spin" />
                                    </div>
                                    <div className="text-center">
                                        <p className={`${POS_TEXT.moneyLarge} ${t.text}`}>{money(terminalAmount)}</p>
                                        <p className={`${t.subtext} text-sm mt-1`}>
                                            Processing on <strong>{cardTerminal?.reader_label || 'the terminal'}</strong>
                                        </p>
                                    </div>
                                </div>
                                <p className={`${t.subtext} text-xs text-center`}>
                                    Customer should tap or insert their card.
                                </p>
                            </div>
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <Button
                            onClick={() => {
                                terminalCancelRef.current = true;
                                setTerminalStep(null);
                                setActiveMethod(null);
                                toast.info('Card payment cancelled');
                            }}
                            variant="outline"
                            className={`flex-1 ${t.cancelDlg}`}
                        >
                            Cancel
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {/* Terminal success screen */}
            <AlertDialog open={terminalStep === 'success'}>
                <AlertDialogContent className={v2 ? `${t.dialog} border` : `${isDark ? 'bg-[#151720] border-green-500/30' : 'bg-white border-green-200'} border`}>
                    <AlertDialogHeader>
                        <AlertDialogTitle className={`${t.dialogTxt} flex items-center gap-2`}>
                            <CheckCircle className="h-6 w-6 text-green-500" />
                            Payment Approved
                        </AlertDialogTitle>
                        <AlertDialogDescription className={t.dialogDesc} asChild>
                            <div className="space-y-3">
                                <div className="text-center py-4">
                                    <p className={`${POS_TEXT.moneyLarge} text-green-500`}>{money(terminalAmount)}</p>
                                    <p className={`${t.subtext} text-sm mt-2`}>Transaction approved</p>
                                    <p className={`${t.subtext} text-xs mt-1 font-mono`}>{terminalTransactionRef}</p>
                                </div>
                            </div>
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                </AlertDialogContent>
            </AlertDialog>

            {/* Coupon picker dialog — disabled offline */}
            {!isOffline && (
                <ApplyPromotionDialog
                    open={couponDialogOpen}
                    onClose={() => setCouponDialogOpen(false)}
                    onApplyCoupon={handleApplyCoupon}
                    restaurantId={restaurantId}
                    cartSubtotal={cartSubtotal}
                    customerPhone={phoneDetails?.phone || null}
                    customerEmail={null}
                    hasManualDiscount={!!discount}
                    posTheme={posTheme}
                />
            )}

            {/* Terminal failed screen */}
            <AlertDialog open={terminalStep === 'failed'}>
                <AlertDialogContent className={v2 ? `${t.dialog} border` : `${isDark ? 'bg-[#151720] border-red-500/30' : 'bg-white border-red-200'} border`}>
                    <AlertDialogHeader>
                        <AlertDialogTitle className={`${t.dialogTxt} flex items-center gap-2`}>
                            <XCircle className="h-6 w-6 text-red-500" />
                            Transaction Failed
                        </AlertDialogTitle>
                        <AlertDialogDescription className={t.dialogDesc} asChild>
                            <div className="space-y-4">
                                <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-3">
                                    <p className="text-red-400 text-sm font-medium">{terminalError || 'Card was declined'}</p>
                                </div>
                                <p className={`${t.subtext} text-xs`}>Try another payment method or card.</p>
                            </div>
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="gap-2">
                        <Button onClick={() => { setTerminalStep(null); setActiveMethod(null); }} variant="outline" className={`flex-1 ${t.cancelDlg}`}>
                            Back to Methods
                        </Button>
                        <Button onClick={handleTerminalRetry} className={`flex-1 bg-accent-500 hover:bg-accent-600 text-white ${t.cta}`}>
                            Retry
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {/* Payment success view — new design: the change to hand back is the
                largest thing on the screen, then Reprint / New sale at 56px. Up
                while the sale saves. New sale is ready as soon as the sale is on
                this till; with a coupon it waits for the server, so
                a refused sale is never left behind. */}
            {completedOrder && v2 && (
                <div data-paid className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-6" role="dialog" aria-modal="true" aria-labelledby="pos-paid-title">
                    <div className="pos-sheet border border-pos-line bg-pos-surface w-full max-w-md p-8 text-center shadow-2xl">
                        <div className="w-20 h-20 rounded-full pos-tone-success flex items-center justify-center mx-auto">
                            <CheckCircle className="h-11 w-11" aria-hidden="true" />
                        </div>
                        <h3 id="pos-paid-title" className="mt-4 text-2xl font-extrabold text-pos-text">Payment complete</h3>
                        <p className="mt-1 text-base font-semibold text-pos-muted">
                            {completedOrder.change_due > 0.005
                                ? `${money(totalPaid)} received for ${money(amountDue)}`
                                : `${money(amountDue)} · ${paidByText({ ...completedOrder, payment_status: 'payment_confirmed' }, money)}`}
                        </p>
                        {completedOrder.change_due > 0.005 && (
                            <div className="mt-6 rounded-2xl pos-tone-success py-5 px-4">
                                <p className="text-sm font-extrabold uppercase tracking-wider">Give change</p>
                                <p className="text-7xl font-extrabold tabular-nums tracking-tight leading-none mt-2">{money(completedOrder.change_due)}</p>
                            </div>
                        )}
                        <div className={`mt-6 grid gap-3 ${canReprint ? 'grid-cols-2' : ''}`}>
                            {canReprint && (
                                <PosButton variant="secondary" size="xl" icon={reprinting ? Loader2 : Printer} disabled={reprinting} onClick={handleReprintReceipt}>
                                    Reprint
                                </PosButton>
                            )}
                            {/* Not focused while there is change to give: a scanner or a second Enter would close it. */}
                            <PosButton key={isProcessing ? 'saving' : 'ready'} variant="primary" size="xl" disabled={isProcessing} autoFocus={!(completedOrder.change_due > 0.005)} onClick={() => { setCompletedOrder(null); onPaymentComplete(); }}>
                                {isProcessing ? 'Saving' : 'New sale'}
                            </PosButton>
                        </div>
                    </div>
                </div>
            )}

            {/* Payment success view — Reprint Receipt + New Order */}
            {completedOrder && !v2 && (
                <div data-paid className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className={`${t.dialog} border rounded-2xl p-8 max-w-sm w-full text-center shadow-2xl`}>
                        <div className="w-16 h-16 rounded-full bg-green-500/15 border-2 border-green-500/30 flex items-center justify-center mx-auto mb-4">
                            <CheckCircle className="h-9 w-9 text-green-500" />
                        </div>
                        <h3 className={`${t.text} text-xl font-bold mb-1`}>Payment Complete</h3>
                        <p className={`${t.subtext} text-sm ${completedOrder.change_due > 0.005 ? 'mb-3' : 'mb-6'}`}>
                            {money(amountDue)} · {paidByText({ ...completedOrder, payment_status: 'payment_confirmed' }, money)}
                        </p>
                        {/* This view is the sale's only confirmation (no toast as well),
                            so it must carry the one figure the cashier needs. */}
                        {completedOrder.change_due > 0.005 && (
                            <div className={`${t.changeBox} px-4 py-3 rounded-xl flex items-baseline justify-between gap-3 mb-6`}>
                                <p className={`${t.changeTxt} text-xs font-semibold uppercase tracking-wide`}>Change due</p>
                                <p className={`${t.changeAmt} ${POS_TEXT.moneyLarge}`}>{money(completedOrder.change_due)}</p>
                            </div>
                        )}
                        <div className="flex flex-col gap-2">
                            {canReprint && <Button
                                onClick={handleReprintReceipt}
                                disabled={reprinting}
                                variant="outline"
                                className={`w-full h-11 ${t.cancelDlg}`}
                            >
                                {reprinting ? (
                                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                ) : (
                                    <Printer className="h-4 w-4 mr-2" />
                                )}
                                Reprint Receipt
                            </Button>}
                            <Button
                                onClick={() => { setCompletedOrder(null); onPaymentComplete(); }}
                                disabled={isProcessing}
                                className="w-full h-11 bg-accent-500 hover:bg-accent-600 text-white"
                            >
                                {isProcessing ? 'Saving' : 'New Order'}
                            </Button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}