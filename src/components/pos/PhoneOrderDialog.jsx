import React, { useState, useEffect } from 'react';
import { Phone, User, MapPin, StickyNote, Search, CheckCircle2, Trash2, UserPlus, X, Loader2, ExternalLink, Star } from 'lucide-react';
import { toast } from 'sonner';
import CustomerProfileModal from './CustomerProfileModal';
import { useRegionCountry } from '@/lib/MoneyContext';
import { getRegion } from '@/lib/region';
import { usePosV2 } from '@/lib/PosDesignContext';
import { createRecord, findCustomers } from '@/lib/restaurantData';

const COLLECTION_TIMES = ['ASAP', '10 min', '15 min', '20 min', '25 min', '30 min', '45 min', '1 hour'];

/**
 * Postcode lookup via postcodes.io - free, open, no API key.
 *
 * Both calls take an AbortSignal. Without one, a cashier typing quickly fires a
 * request per keystroke and the responses race: an earlier, shorter query can
 * land after a later one and overwrite the suggestions with stale results. That
 * shows up as the dropdown "fighting" the user.
 */
async function lookupPostcode(postcode, signal) {
    const clean = postcode.replace(/\s/g, '').toUpperCase();
    const res = await fetch(`https://api.postcodes.io/postcodes/${clean}`, { signal });
    if (!res.ok) throw new Error('Postcode not found');
    const data = await res.json();
    return data.result;
}

async function autocompletePostcode(partial, signal) {
    const clean = partial.replace(/\s/g, '').toUpperCase();
    if (clean.length < 3) return [];
    const res = await fetch(`https://api.postcodes.io/postcodes/${clean}/autocomplete`, { signal });
    if (!res.ok) return [];
    const data = await res.json();
    return data.result || [];
}

// Counted from their orders by the server when a number is looked up. total_orders on
// the customer record is never added to, so everyone had "0 previous orders".
const ordersSoFar = (customer) => customer?.order_count ?? customer?.total_orders ?? 0;

export default function PhoneOrderDialog({ open, onClose, orderType, onOrderTypeChange, isDark, restaurantId, onDetailsChange }) {
    const v2 = usePosV2();
    // postcodes.io only knows UK postcodes. Elsewhere the address is typed by
    // hand (and customers can still be searched by what was typed).
    const country = useRegionCountry();
    const ukPostcodes = getRegion(country).addressLookup === 'uk_postcode';
    const [customerPhone, setCustomerPhone] = useState('');
    const [customerName, setCustomerName] = useState('');
    const [deliveryAddress, setDeliveryAddress] = useState('');
    const [postcode, setPostcode] = useState('');
    const [collectionTime, setCollectionTime] = useState('ASAP');
    const [notes, setNotes] = useState('');
    // Marketing consent asked by the cashier; never pre-ticked.
    const [marketingSms, setMarketingSms] = useState(false);
    const [marketingWhatsapp, setMarketingWhatsapp] = useState(false);
    const [searching, setSearching] = useState(false);
    const [foundCustomer, setFoundCustomer] = useState(null);
    const [searchMode, setSearchMode] = useState('phone');
    const [showNewCustomerForm, setShowNewCustomerForm] = useState(false);
    const [postcodeResults, setPostcodeResults] = useState([]);
    const [postcodeSearching, setPostcodeSearching] = useState(false);
    const [postcodeAutocomplete, setPostcodeAutocomplete] = useState([]);
    const [showPostcodeDropdown, setShowPostcodeDropdown] = useState(false);
    const [incomingCall, setIncomingCall] = useState(null);
    const [showProfileModal, setShowProfileModal] = useState(false);
    const [newAddressLine, setNewAddressLine] = useState('');
    const [newPostcode, setNewPostcode] = useState('');
    const [newPostcodeAuto, setNewPostcodeAuto] = useState([]);
    const [showNewPostcodeDropdown, setShowNewPostcodeDropdown] = useState(false);
    const [postcodeInfo, setPostcodeInfo] = useState(null);
    const autocompleteTimer = React.useRef(null);
    const autocompleteAbort = React.useRef(null);

    // Cancel any in-flight lookup when the dialog closes, so a late response
    // cannot repopulate a dropdown for an order that has already been sent.
    useEffect(() => () => {
        if (autocompleteTimer.current) clearTimeout(autocompleteTimer.current);
        if (autocompleteAbort.current) autocompleteAbort.current.abort();
    }, []);

    // Sync phone order details to parent via callback (replaces window.__phoneOrderDetails global)
    useEffect(() => {
        if (onDetailsChange) {
            onDetailsChange({ phone: customerPhone, name: customerName, address: deliveryAddress, collectionTime, notes, marketing: { sms: marketingSms, whatsapp: marketingWhatsapp } });
        }
    }, [customerPhone, customerName, deliveryAddress, collectionTime, notes, marketingSms, marketingWhatsapp, onDetailsChange]);

    if (!open) return null;

    const doPhoneSearch = async (phone) => {
        if (!phone || phone.length < 5) return;
        setSearching(true);
        try {
            const customers = await findCustomers(restaurantId, { phone });
            if (customers.length > 0) {
                const customer = customers[0];
                const defaultAddr = customer.saved_addresses?.find(a => a.is_default)?.address || customer.delivery_address || '';
                setFoundCustomer({ id: customer.id, name: customer.full_name, address: defaultAddr, orderCount: ordersSoFar(customer), savedAddresses: customer.saved_addresses || [], raw: customer });
                setShowNewCustomerForm(false);
                setCustomerName(customer.full_name || '');
                if (defaultAddr) setDeliveryAddress(defaultAddr);
                toast.success(`Found customer — ${ordersSoFar(customer)} previous order${ordersSoFar(customer) !== 1 ? 's' : ''}`);
            } else {
                setFoundCustomer(null);
                setShowNewCustomerForm(true);
                toast.info('New customer — fill in their details below');
            }
        } catch {
            toast.error('Could not search customer history');
        } finally {
            setSearching(false);
        }
    };

    const doPostcodeSearch = async () => {
        if (!postcode || postcode.length < 3) return;
        setPostcodeSearching(true);
        try {
            // Fetches a capped page and filters client-side. The entity API has
            // no substring/partial match, so an address search cannot be pushed
            // to the server - meaning this only ever searches the most recent
            // 500 customers. Acceptable for a single site; if a restaurant grows
            // past that, a dedicated search function would be needed.
            const customers = await findCustomers(restaurantId, { limit: 500 });
            const matches = customers.filter(c =>
                c.delivery_address?.toLowerCase().includes(postcode.toLowerCase().replace(/\s/g, ''))
                || c.delivery_address?.toLowerCase().includes(postcode.toLowerCase())
                || c.saved_addresses?.some(a => a.address?.toLowerCase().includes(postcode.toLowerCase()))
            );
            setPostcodeResults(matches.slice(0, 10));
            if (!matches.length) toast.info(ukPostcodes ? 'No customers found with that postcode' : 'No customers found with that address');
        } catch {
            toast.error('Search failed');
        } finally {
            setPostcodeSearching(false);
        }
    };

    const handlePostcodeInputChange = (val) => {
        setPostcode(val);
        if (val.length < 3 || !ukPostcodes) {
            setPostcodeAutocomplete([]);
            setShowPostcodeDropdown(false);
            return;
        }
        // Debounce: one request per pause in typing rather than one per
        // keystroke. postcodes.io is a free community service and asks for
        // reasonable use; this also removes the response race described above.
        if (autocompleteTimer.current) clearTimeout(autocompleteTimer.current);
        autocompleteTimer.current = setTimeout(async () => {
            if (autocompleteAbort.current) autocompleteAbort.current.abort();
            const controller = new AbortController();
            autocompleteAbort.current = controller;
            try {
                const suggestions = await autocompletePostcode(val, controller.signal);
                setPostcodeAutocomplete(suggestions);
                setShowPostcodeDropdown(suggestions.length > 0);
            } catch (e) {
                if (e?.name === 'AbortError') return;   // superseded by a newer keystroke
                // Lookup is a convenience, not a requirement - the POS works
                // offline and the address can always be typed by hand.
                setPostcodeAutocomplete([]);
                setShowPostcodeDropdown(false);
            }
        }, 300);
    };

    const selectPostcodeResult = async (pc) => {
        setShowPostcodeDropdown(false);
        setPostcode(pc);
        if (!navigator.onLine) {
            // Address lookup needs the internet, but taking the order does not.
            // Say so plainly rather than failing silently.
            toast.info('Offline — type the address manually, it will still save with the order');
            return;
        }
        try {
            const info = await lookupPostcode(pc);
            setDeliveryAddress(prev => {
                const withoutPostcode = prev.replace(/[A-Z]{1,2}\d{1,2}[A-Z]?\s*\d[A-Z]{2}/gi, '').trim();
                return withoutPostcode ? `${withoutPostcode}, ${info.postcode}` : info.postcode;
            });
        } catch {}
    };

    const handleNewPostcodeChange = async (val) => {
        setNewPostcode(val);
        if (val.length >= 3 && ukPostcodes) {
            const suggestions = await autocompletePostcode(val);
            setNewPostcodeAuto(suggestions);
            setShowNewPostcodeDropdown(suggestions.length > 0);
        } else {
            setNewPostcodeAuto([]);
            setShowNewPostcodeDropdown(false);
            setPostcodeInfo(null);
        }
    };

    const selectNewPostcode = async (pc) => {
        setNewPostcode(pc);
        setShowNewPostcodeDropdown(false);
        try {
            const info = await lookupPostcode(pc);
            setPostcodeInfo(info);
        } catch {
            toast.error('Invalid postcode');
        }
    };

    const saveNewCustomer = async () => {
        if (!customerName) { toast.error('Please enter a name'); return; }
        const fullAddress = [newAddressLine, newPostcode].map(p => p.trim()).filter(Boolean).join(', ');
        setDeliveryAddress(fullAddress);
        try {
            const newCustomer = await createRecord('Customer', {
                phone_number: customerPhone,
                full_name: customerName,
                delivery_address: fullAddress,
                restaurant_id: restaurantId,
                total_orders: 0,
                saved_addresses: fullAddress ? [{ label: 'Default', address: fullAddress, is_default: true }] : [],
            });
            setFoundCustomer({ id: newCustomer.id, name: customerName, address: fullAddress, orderCount: 0, isNew: true, savedAddresses: newCustomer.saved_addresses || [], raw: newCustomer });
            toast.success('New customer saved');
        } catch {
            setFoundCustomer({ name: customerName, address: fullAddress, orderCount: 0, isNew: true, savedAddresses: [] });
            toast.success('Customer details saved');
        }
        setShowNewCustomerForm(false);
    };

    const selectFromPostcodeSearch = (customer) => {
        const defaultAddr = customer.saved_addresses?.find(a => a.is_default)?.address || customer.delivery_address || '';
        setCustomerName(customer.full_name || '');
        setCustomerPhone(customer.phone_number || '');
        setDeliveryAddress(defaultAddr);
        setFoundCustomer({ id: customer.id, name: customer.full_name || '', address: defaultAddr, orderCount: ordersSoFar(customer), savedAddresses: customer.saved_addresses || [], raw: customer });
        setPostcodeResults([]);
        setSearchMode('phone');
        toast.success('Customer loaded');
        // An address search lists customers without their orders; this counts them.
        if (customer.phone_number) findCustomers(restaurantId, { phone: customer.phone_number, limit: 1 })
            .then(([c]) => { if (c) setFoundCustomer(f => (f?.id === customer.id ? { ...f, orderCount: ordersSoFar(c) } : f)); })
            .catch(() => {});
    };

    const clearAll = () => {
        setCustomerPhone(''); setCustomerName(''); setDeliveryAddress('');
        setNotes(''); setFoundCustomer(null); setCollectionTime('ASAP');
        setPostcode(''); setPostcodeResults([]); setShowNewCustomerForm(false);
        setNewAddressLine(''); setNewPostcode(''); setPostcodeInfo(null); setIncomingCall(null);
        setMarketingSms(false); setMarketingWhatsapp(false);
        if (onDetailsChange) onDetailsChange({});
    };

    const confirmAndClose = () => {
        if (!customerName) { toast.error('Please enter a customer name'); return; }
        toast.success(`Phone order ready — ${customerName}`);
        onClose();
    };

    // New POS design (per-till switch): POS tokens, 48px fields and 16px type
    // (a phone number read back to a caller must be legible at a glance),
    // 48px toggles and 56px footer actions. Classic below is unchanged.
    const bg = v2 ? 'bg-pos-surface pos-sheet' : isDark ? 'bg-[#151720]' : 'bg-white';
    const text = v2 ? 'text-pos-text' : isDark ? 'text-white' : 'text-gray-900';
    const textMuted = v2 ? 'text-pos-muted' : isDark ? 'text-gray-400' : 'text-gray-500';
    const borderCls = v2 ? 'border-pos-line' : isDark ? 'border-white/[0.08]' : 'border-gray-200';
    const inputCls = v2
        ? 'w-full min-h-[48px] rounded-xl border px-3 py-3 text-base font-semibold outline-none transition-colors bg-pos-ground border-pos-line text-pos-text placeholder:text-pos-muted focus:border-accent-500'
        : `w-full rounded-xl border px-3 py-2.5 text-sm outline-none transition-colors ${isDark ? 'bg-[#0f1117] border-white/[0.08] text-white placeholder-gray-500 focus:border-accent-500/50' : 'bg-gray-50 border-gray-200 text-gray-900 placeholder-gray-400 focus:border-accent-400'}`;
    const labelCls = v2 ? 'text-sm font-bold mb-1.5 block text-pos-muted' : `text-xs font-semibold mb-1 block ${textMuted}`;
    // Segmented toggles (order type, search mode) and their segments.
    const segWrap = v2 ? 'flex gap-1 p-1 rounded-2xl bg-pos-ground border border-pos-line text-sm font-bold' : `flex rounded-xl overflow-hidden border ${borderCls} text-xs font-semibold`;
    const segOn = v2 ? 'h-12 rounded-xl bg-pos-surface text-pos-text shadow-sm' : null;
    const segOff = v2 ? 'h-12 rounded-xl text-pos-muted hover:text-pos-text' : null;
    const chipOn = 'bg-accent-500 text-white border-accent-500';
    const chipOff = v2 ? 'border-pos-line text-pos-text hover:border-accent-500/60' : null;
    const findBtn = v2 ? 'min-h-[48px] px-5 rounded-xl text-sm font-extrabold flex items-center gap-2 bg-accent-500 hover:bg-accent-600 text-white' : null;

    return (
        <>
            {/* Backdrop */}
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
                <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

                {/* Dialog */}
                <div className={`relative z-10 w-full ${v2 ? 'max-w-2xl' : 'max-w-xl'} max-h-[90dvh] flex flex-col rounded-2xl border ${borderCls} ${bg} shadow-2xl overflow-hidden`}>

                    {/* Header */}
                    <div className={`flex items-center justify-between px-5 py-4 border-b ${borderCls} flex-shrink-0`}>
                        <div className="flex items-center gap-2.5">
                            <div className={`${v2 ? 'w-12 h-12 rounded-2xl' : 'w-8 h-8 rounded-xl'} bg-accent-500/15 flex items-center justify-center`}>
                                <Phone className={`${v2 ? 'h-6 w-6 text-accent-500' : 'h-4 w-4 text-accent-400'}`} />
                            </div>
                            <div>
                                <h2 className={`${v2 ? 'font-extrabold text-xl' : 'font-bold text-base'} ${text}`}>Phone Order</h2>
                                <p className={`${v2 ? 'text-sm font-medium' : 'text-xs'} ${textMuted}`}>Enter customer details to proceed</p>
                            </div>
                            {incomingCall && (
                                <span className="text-xs bg-green-500 text-white px-2 py-0.5 rounded-full animate-pulse ml-2">📞 Incoming</span>
                            )}
                        </div>
                        <button onClick={onClose} className={`${v2 ? 'w-12 h-12 rounded-full bg-pos-ground hover:bg-pos-line text-pos-text' : `w-11 h-11 rounded-xl ${isDark ? 'hover:bg-white/10 text-gray-400' : 'hover:bg-gray-100 text-gray-500'}`} flex items-center justify-center transition-colors`} aria-label="Close">
                            <X className="h-4 w-4" />
                        </button>
                    </div>

                    {/* Scrollable body */}
                    <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">

                        {/* Order type toggle */}
                        <div className={segWrap}>
                            {[
                                { id: 'phone_collection', label: '🏪 Collection' },
                                { id: 'phone_delivery', label: '🚚 Delivery' },
                            ].map(opt => (
                                <button key={opt.id} onClick={() => onOrderTypeChange(opt.id)}
                                    className={v2 ? `flex-1 transition-colors ${orderType === opt.id ? 'h-12 rounded-xl bg-accent-500 text-white shadow-sm' : segOff}` : `flex-1 py-2.5 transition-colors ${orderType === opt.id ? 'bg-accent-500 text-white' : `${textMuted} ${isDark ? 'hover:bg-white/5' : 'hover:bg-gray-50'}`}`}>
                                    {opt.label}
                                </button>
                            ))}
                        </div>

                        {/* Search mode tabs */}
                        <div className={segWrap}>
                            <button onClick={() => setSearchMode('phone')}
                                className={v2 ? `flex-1 transition-colors ${searchMode === 'phone' ? segOn : segOff}` : `flex-1 py-2 transition-colors ${searchMode === 'phone' ? (isDark ? 'bg-white/10 text-white' : 'bg-gray-100 text-gray-800') : textMuted}`}>
                                📞 Search by Phone
                            </button>
                            <button onClick={() => setSearchMode('postcode')}
                                className={v2 ? `flex-1 transition-colors ${searchMode === 'postcode' ? segOn : segOff}` : `flex-1 py-2 transition-colors ${searchMode === 'postcode' ? (isDark ? 'bg-white/10 text-white' : 'bg-gray-100 text-gray-800') : textMuted}`}>
                                {ukPostcodes ? '📮 Search by Postcode' : '📍 Search by Address'}
                            </button>
                        </div>

                        {/* Phone search */}
                        {searchMode === 'phone' && (
                            <div>
                                <label className={labelCls}>Customer Phone *</label>
                                <div className="flex gap-2">
                                    <input
                                        className={inputCls + ' flex-1'}
                                        placeholder={ukPostcodes ? '07xxx xxxxxx' : getRegion(country).phoneExample}
                                        value={customerPhone}
                                        onChange={e => setCustomerPhone(e.target.value)}
                                        onKeyDown={e => e.key === 'Enter' && doPhoneSearch(customerPhone)}
                                        autoFocus
                                    />
                                    <button onClick={() => doPhoneSearch(customerPhone)} disabled={searching}
                                        className={findBtn || `px-4 rounded-xl border text-xs font-semibold transition-colors flex items-center gap-1.5 ${isDark ? 'bg-accent-500/10 border-accent-500/30 text-accent-400 hover:bg-accent-500/20' : 'bg-accent-50 border-accent-200 text-accent-600 hover:bg-accent-100'}`}>
                                        {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                                        {searching ? 'Searching…' : 'Find'}
                                    </button>
                                </div>
                                {foundCustomer && (
                                    <div className={`mt-2 flex items-center justify-between px-3 py-2 rounded-xl border ${isDark ? 'border-green-500/20 bg-green-500/5' : 'border-green-200 bg-green-50'}`}>
                                        <div className={`flex items-center gap-2 text-xs font-semibold ${isDark ? 'text-green-400' : 'text-green-700'}`}>
                                            <CheckCircle2 className="h-3.5 w-3.5" />
                                            {foundCustomer.isNew ? 'New customer saved' : `Returning customer · ${foundCustomer.orderCount} order${foundCustomer.orderCount !== 1 ? 's' : ''}`}
                                        </div>
                                        {foundCustomer.id && (
                                            <button onClick={() => setShowProfileModal(true)}
                                                className={`flex items-center gap-1 text-xs ${isDark ? 'text-gray-400 hover:text-accent-400' : 'text-gray-500 hover:text-accent-600'} transition-colors`}>
                                                <ExternalLink className="h-3 w-3" /> Profile
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Postcode search */}
                        {searchMode === 'postcode' && (
                            <div>
                                <label className={labelCls}>{ukPostcodes ? 'Search by Postcode' : 'Search by street or area'}</label>
                                <div className="flex gap-2">
                                    <input className={inputCls + (ukPostcodes ? ' flex-1 uppercase' : ' flex-1')} placeholder={ukPostcodes ? 'e.g. SW1A 1AA' : 'e.g. Station Road'}
                                        value={postcode} onChange={e => setPostcode(ukPostcodes ? e.target.value.toUpperCase() : e.target.value)}
                                        onKeyDown={e => e.key === 'Enter' && doPostcodeSearch()} />
                                    <button onClick={doPostcodeSearch} disabled={postcodeSearching}
                                        className={findBtn || `px-4 rounded-xl border text-xs font-semibold flex items-center gap-1.5 ${isDark ? 'bg-accent-500/10 border-accent-500/30 text-accent-400 hover:bg-accent-500/20' : 'bg-accent-50 border-accent-200 text-accent-600 hover:bg-accent-100'}`}>
                                        {postcodeSearching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                                        Find
                                    </button>
                                </div>
                                {postcodeResults.length > 0 && (
                                    <div className={`mt-2 rounded-xl border overflow-hidden ${borderCls}`}>
                                        {postcodeResults.map((c, i) => (
                                            <button key={i} onClick={() => selectFromPostcodeSearch(c)}
                                                className={`w-full text-left px-3 py-2.5 text-xs border-b last:border-0 transition-colors ${isDark ? 'border-white/[0.05] hover:bg-white/5 text-gray-300' : 'border-gray-100 hover:bg-accent-50 text-gray-700'}`}>
                                                <p className="font-semibold">{c.full_name || 'Unknown'} · {c.phone_number}</p>
                                                <p className={`truncate ${textMuted}`}>{c.delivery_address}</p>
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* ── New Customer Form ── shown automatically after failed phone search */}
                        {showNewCustomerForm && (
                            <div className={`rounded-xl border p-4 space-y-3 ${isDark ? 'border-accent-500/25 bg-accent-500/5' : 'border-accent-200 bg-accent-50'}`}>
                                <div className={`flex items-center gap-2 text-sm font-bold ${isDark ? 'text-accent-400' : 'text-accent-600'}`}>
                                    <UserPlus className="h-4 w-4" /> New Customer
                                    <span className={`ml-auto text-xs font-normal ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>Phone: {customerPhone}</span>
                                </div>
                                <div>
                                    <label className={labelCls}>Full Name *</label>
                                    <input className={inputCls} placeholder="Customer name" value={customerName}
                                        onChange={e => setCustomerName(e.target.value)} autoFocus />
                                </div>
                                {orderType === 'phone_delivery' && (
                                    <>
                                        <div>
                                            <label className={labelCls}>Address Line</label>
                                            <input className={inputCls} placeholder="House number & street"
                                                value={newAddressLine} onChange={e => setNewAddressLine(e.target.value)} />
                                        </div>
                                        <div className="relative">
                                            <label className={labelCls}>{ukPostcodes ? 'Postcode' : 'Town or area'}</label>
                                            <input className={inputCls + (ukPostcodes ? ' uppercase' : '')} placeholder={ukPostcodes ? 'e.g. SW1A 1AA' : 'Town, village or landmark'}
                                                value={newPostcode} onChange={e => handleNewPostcodeChange(ukPostcodes ? e.target.value.toUpperCase() : e.target.value)} />
                                            {showNewPostcodeDropdown && newPostcodeAuto.length > 0 && (
                                                <div className={`absolute z-50 w-full mt-1 rounded-xl border overflow-hidden shadow-lg ${isDark ? 'bg-[#1a1d27] border-white/[0.08]' : 'bg-white border-gray-200'}`}>
                                                    {newPostcodeAuto.slice(0, 6).map(pc => (
                                                        <button key={pc} onClick={() => selectNewPostcode(pc)}
                                                            className={`w-full text-left px-3 py-2 text-xs transition-colors ${isDark ? 'text-gray-300 hover:bg-white/5' : 'text-gray-700 hover:bg-accent-50'}`}>
                                                            <MapPin className="h-3 w-3 inline mr-1.5 opacity-50" />{pc}
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                            {postcodeInfo && (
                                                <p className={`text-xs mt-1 ${textMuted}`}>📍 {postcodeInfo.admin_district}, {postcodeInfo.region}</p>
                                            )}
                                        </div>
                                    </>
                                )}
                                <button onClick={saveNewCustomer} disabled={!customerName}
                                    className={`w-full ${v2 ? 'h-12 text-base font-extrabold' : 'py-2.5 text-sm font-bold'} rounded-xl bg-accent-500 text-white hover:bg-accent-600 disabled:opacity-50 transition-colors`}>
                                    Save Customer & Continue
                                </button>
                            </div>
                        )}

                        {/* Customer name field (when not in new-customer form) */}
                        {!showNewCustomerForm && (
                            <div>
                                <label className={labelCls}>Customer Name</label>
                                <div className="relative">
                                    <User className={`absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 ${textMuted}`} />
                                    <input className={inputCls + ' pl-9'} placeholder="Full name" value={customerName}
                                        onChange={e => setCustomerName(e.target.value)} />
                                </div>
                            </div>
                        )}

                        {/* Delivery address */}
                        {orderType === 'phone_delivery' && !showNewCustomerForm && (
                            <div>
                                <label className={labelCls}>Delivery Address</label>
                                {foundCustomer?.savedAddresses?.length > 0 && (
                                    <div className="flex gap-1.5 flex-wrap mb-2">
                                        {foundCustomer.savedAddresses.map((addr, i) => (
                                            <button key={i} onClick={() => setDeliveryAddress(addr.address)}
                                                className={v2 ? `flex items-center gap-1.5 text-sm font-bold h-11 px-3 rounded-xl border transition-colors ${deliveryAddress === addr.address ? chipOn : chipOff}` : `flex items-center gap-1 text-xs px-2.5 py-1 rounded-xl border transition-colors ${deliveryAddress === addr.address ? 'bg-accent-500 text-white border-accent-500' : isDark ? 'border-white/[0.08] text-gray-400 hover:border-accent-500/30 hover:text-accent-400' : 'border-gray-200 text-gray-500 hover:border-accent-300 hover:text-accent-500'}`}>
                                                {addr.is_default && <Star className="h-2.5 w-2.5" />}
                                                {addr.label || `Address ${i + 1}`}
                                            </button>
                                        ))}
                                    </div>
                                )}
                                <div className="relative mb-2">
                                    <MapPin className={`absolute left-3 top-3 h-3.5 w-3.5 ${textMuted}`} />
                                    <textarea className={inputCls + ' pl-9 resize-none'} rows={2}
                                        placeholder="Full delivery address" value={deliveryAddress}
                                        onChange={e => setDeliveryAddress(e.target.value)} />
                                </div>
                                {/* Postcode lookup (UK postcodes only) */}
                                {ukPostcodes && <div className="relative">
                                    <input className={inputCls + ' uppercase text-xs py-2'}
                                        placeholder="Postcode lookup (e.g. SW1A 1AA)"
                                        onChange={e => handlePostcodeInputChange(e.target.value.toUpperCase())}
                                        value={postcode} />
                                    {showPostcodeDropdown && postcodeAutocomplete.length > 0 && (
                                        <div className={`absolute z-50 w-full mt-1 rounded-xl border overflow-hidden shadow-lg ${isDark ? 'bg-[#1a1d27] border-white/[0.08]' : 'bg-white border-gray-200'}`}>
                                            {postcodeAutocomplete.slice(0, 6).map(pc => (
                                                <button key={pc} onClick={() => selectPostcodeResult(pc)}
                                                    className={`w-full text-left px-3 py-2 text-xs transition-colors ${isDark ? 'text-gray-300 hover:bg-white/5' : 'text-gray-700 hover:bg-accent-50'}`}>
                                                    <MapPin className="h-3 w-3 inline mr-1.5 opacity-50" />{pc}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>}
                            </div>
                        )}

                        {/* Collection time */}
                        {orderType === 'phone_collection' && (
                            <div>
                                <label className={labelCls}>Ready In</label>
                                <div className="flex gap-2 flex-wrap">
                                    {COLLECTION_TIMES.map(t2 => (
                                        <button key={t2} onClick={() => setCollectionTime(t2)}
                                            className={v2 ? `h-12 px-4 rounded-xl text-sm font-bold border transition-colors ${collectionTime === t2 ? chipOn : chipOff}` : `px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${collectionTime === t2 ? 'bg-accent-500 text-white border-accent-500' : `${isDark ? 'border-white/[0.08] text-gray-400 hover:border-accent-500/30 hover:text-accent-400' : 'border-gray-200 text-gray-500 hover:border-accent-300 hover:text-accent-500'}`}`}>
                                            {t2}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Notes */}
                        <div>
                            <label className={labelCls}>Order Notes</label>
                            <div className="relative">
                                <StickyNote className={`absolute left-3 top-3 h-3.5 w-3.5 ${textMuted}`} />
                                <textarea className={inputCls + ' pl-9 resize-none'} rows={2}
                                    placeholder="Allergies, special instructions…" value={notes}
                                    onChange={e => setNotes(e.target.value)} />
                            </div>
                        </div>

                        {/* Marketing consent — cashier asks, customer must say yes */}
                        {customerPhone && (
                            <div className={`rounded-xl border p-3 space-y-2 ${borderCls}`}>
                                <p className={`text-xs font-semibold ${textMuted}`}>Ask: "Would you like us to text you our offers?"</p>
                                {[
                                    { label: 'Yes — offers by SMS', value: marketingSms, set: setMarketingSms },
                                    { label: 'Yes — offers on WhatsApp', value: marketingWhatsapp, set: setMarketingWhatsapp },
                                ].map(opt => (
                                    <label key={opt.label} className={`flex items-center ${v2 ? 'gap-3 min-h-[44px] text-base font-semibold' : 'gap-2 text-sm'} cursor-pointer ${text}`}>
                                        <input type="checkbox" className={v2 ? 'h-6 w-6 accent-current' : 'h-4 w-4'} checked={opt.value} onChange={e => opt.set(e.target.checked)} />
                                        {opt.label}
                                    </label>
                                ))}
                                <p className={`text-[11px] ${textMuted}`}>Only tick if the customer says yes. They can reply STOP at any time.</p>
                            </div>
                        )}

                        {/* Add new customer CTA — if phone searched but no customer found and form was dismissed */}
                        {!foundCustomer && !showNewCustomerForm && customerPhone && (
                            <button onClick={() => setShowNewCustomerForm(true)}
                                className={`w-full flex items-center justify-center gap-2 py-3 rounded-xl border-2 border-dashed text-sm font-semibold transition-colors ${isDark ? 'border-accent-500/30 text-accent-400 hover:bg-accent-500/10 hover:border-accent-500/50' : 'border-accent-300 text-accent-600 hover:bg-accent-50 hover:border-accent-400'}`}>
                                <UserPlus className="h-4 w-4" /> Add as New Customer
                            </button>
                        )}

                        {/* Clear link */}
                        {(customerPhone || customerName) && (
                            <button onClick={clearAll} className={`flex items-center gap-1.5 text-xs ${isDark ? 'text-gray-500 hover:text-red-400' : 'text-gray-400 hover:text-red-500'} transition-colors`}>
                                <Trash2 className="h-3 w-3" /> Clear all details
                            </button>
                        )}
                    </div>

                    {/* Footer actions */}
                    <div className={`flex gap-3 px-5 py-4 border-t ${borderCls} flex-shrink-0`}>
                        <button onClick={onClose}
                            className={v2 ? 'flex-1 h-14 rounded-xl border border-pos-line bg-pos-ground hover:bg-pos-line text-pos-text text-base font-bold transition-colors' : `flex-1 py-3 rounded-xl border text-sm font-semibold transition-colors ${isDark ? 'border-white/[0.08] text-gray-400 hover:bg-white/5' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
                            Cancel
                        </button>
                        <button onClick={confirmAndClose} disabled={!customerName}
                            className={`flex-2 flex-grow-[2] ${v2 ? 'h-14 text-lg font-extrabold' : 'py-3 text-sm font-bold'} rounded-xl bg-accent-500 hover:bg-accent-600 disabled:opacity-40 text-white transition-colors flex items-center justify-center gap-2`}>
                            <Phone className={v2 ? 'h-5 w-5' : 'h-4 w-4'} />
                            Confirm & Add Items
                        </button>
                    </div>
                </div>
            </div>

            {/* Customer Profile Modal */}
            {showProfileModal && foundCustomer?.raw && (
                <CustomerProfileModal
                    customer={foundCustomer.raw}
                    onClose={() => setShowProfileModal(false)}
                    onUpdated={(updated) => {
                        setFoundCustomer(f => ({ ...f, name: updated.full_name, raw: updated }));
                        setCustomerName(updated.full_name);
                    }}
                    isDark={isDark}
                    restaurantId={restaurantId}
                />
            )}
        </>
    );
}