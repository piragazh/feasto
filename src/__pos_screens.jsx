import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import '@fontsource-variable/plus-jakarta-sans';
import '@/index.css';
import { base44 } from '@/api/base44Client';
import { PosDesignProvider } from '@/lib/PosDesignContext';
import { MoneyProvider } from '@/lib/MoneyContext';
import POSPayment from '@/components/pos/POSPayment';
import POSTablesView from '@/components/pos/POSTablesView';
import POSOrderQueue from '@/components/pos/POSOrderQueue';
import POSOrderHistory from '@/components/pos/POSOrderHistory';
import HeldOrdersDrawer from '@/components/pos/HeldOrdersDrawer';
const qs = new URLSearchParams(location.search); const id = '694fdbd378c562f1444a3302';
const s = qs.get('s') || 'payment'; const dark = qs.get('dark') === '1';
const ago = m => new Date(Date.now() - m * 60000).toISOString();
const line = (name, price, quantity = 1, customizations = {}) => ({ id: name, menu_item_id: name, name, price, quantity, customizations, category: 'Burgers and Burger Meals' });
const orders = [
  { id: 'o1', order_number: 'P-1042', status: 'pending', order_type: 'takeaway', source: 'pos', payment_status: 'paid', customer_name: 'Sam', items: [line('Tower Burger', 7.79, 1, { Flaver: 'Spicy', 'Make it a meal?': 'Meal' }), line('Fries', 1.89, 2)], total: 11.57, created_date: ago(3) },
  { id: 'o2', order_number: 'K-77', status: 'confirmed', order_type: 'takeaway', source: 'kiosk', payment_status: 'pending_payment', items: [line('Margherita Pizza', 6.49)], total: 6.49, created_date: ago(7) },
  { id: 'o3', order_number: 'W-310', status: 'preparing', order_type: 'delivery', source: 'online', payment_status: 'paid', customer_name: 'Priya', delivery_address: '12 High St, Tilbury', items: [line('12 Chicken Pieces Sharing Bucket', 21.99), line('Pepsi 1.5L Bottle', 2.99)], total: 24.98, created_date: ago(14) },
  { id: 'o4', order_number: 'P-1039', status: 'ready_for_collection', order_type: 'phone_collection', source: 'pos', payment_status: 'paid', customer_name: 'Jo', items: [line('Classic burger', 5.29, 2)], total: 10.58, created_date: ago(22) },
  { id: 'o5', order_number: 'T-12', status: 'preparing', order_type: 'dine_in', table_id: 't2', table_number: 'Table 2', source: 'pos', payment_status: 'pending_payment', items: [line('Half Peri Peri Chicken', 6.99, 2)], total: 13.98, created_date: ago(18) },
];
const tables = [1,2,3,4,5,6,7,8].map(n => ({ id: 't' + n, table_number: 'Table ' + n, capacity: n % 3 === 0 ? 6 : 4, is_active: true, status: n === 2 ? 'occupied' : n === 5 ? 'reserved' : 'available', restaurant_id: id, position_x: (n - 1) % 4 * 160, position_y: Math.floor((n - 1) / 4) * 160 }));
const cart = [line('Tower Burger', 7.79, 1, { Flaver: 'Spicy', 'Make it a meal?': 'Meal', 'Choose A Drink': 'Pepsi 330ml Can' }), line('Fries', 1.89, 2), line('Pepsi 330ml Can', 1.10)];
const held = [{ id: 'h1', heldAt: ago(5), items: cart, total: 12.67, label: 'Takeaway Order', orderType: 'takeaway' }, { id: 'h2', heldAt: ago(25), items: [line('Kids Meal', 3.99, 2)], total: 7.98, label: 'Table 4', orderType: 'dine_in' }];
const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchInterval: false } } });
qc.setQueryData(['pos-tables', id], tables); qc.setQueryData(['pos-table-orders', id], orders.filter(o => o.order_type === 'dine_in'));
qc.setQueryData(['pos-orders', id], orders); qc.setQueryData(['pos-order-history', id], [...orders, { ...orders[0], id: 'o9', order_number: 'P-1001', status: 'completed', created_date: ago(120) }, { ...orders[2], id: 'o8', order_number: 'W-300', status: 'cancelled', created_date: ago(200) }]);
function H() {
  const [r, setR] = useState(null);
  useEffect(() => { base44.entities.Restaurant.filter({ id }).then(x => setR(x[0])); }, []);
  if (!r) return 'loading';
  qc.setQueryData(['restaurant', id], r);
  const theme = dark ? 'dark' : 'light';
  const view = s === 'payment' ? <POSPayment cart={cart} cartTotal={12.67} restaurantId={id} restaurantName={r.name} restaurant={r} orderType="takeaway" posTheme={theme} onPaymentComplete={() => {}} onBackToCart={() => {}} skipOrderCreation />
    : s === 'tables' ? <POSTablesView restaurantId={id} posTheme={theme} restaurant={r} />
    : s === 'queue' ? <POSOrderQueue restaurantId={id} posTheme={theme} restaurant={r} />
    : s === 'history' ? <POSOrderHistory restaurantId={id} posTheme={theme} restaurant={r} />
    : <HeldOrdersDrawer open heldOrders={held} onClose={() => {}} onRecall={() => {}} onDelete={() => {}} onUpdate={() => {}} isDark={dark} t={{}} />;
  return <MoneyProvider restaurant={r}><PosDesignProvider v2><div data-pos-root data-pos-v2={theme} className="h-screen bg-pos-ground text-pos-text p-4 overflow-auto">{view}</div></PosDesignProvider><Toaster /></MoneyProvider>;
}
ReactDOM.createRoot(document.getElementById('root')).render(<QueryClientProvider client={qc}><BrowserRouter><H /></BrowserRouter></QueryClientProvider>);
