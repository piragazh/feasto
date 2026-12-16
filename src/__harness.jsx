import React, { useState, useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import '@fontsource-variable/plus-jakarta-sans';
import '@/index.css';
import { base44 } from '@/api/base44Client';
import { PosDesignProvider } from '@/lib/PosDesignContext';
import { MoneyProvider } from '@/lib/MoneyContext';
import POSOrderEntry from '@/components/pos/POSOrderEntry';
const qs = new URLSearchParams(location.search); const id = qs.get('r') || '694fdbd378c562f1444a3302';
const dark = qs.get('dark') === '1', v2 = qs.get('v2') !== '0';
function H() {
  const [r, setR] = useState(null); const [cart, setCart] = useState([]); const [type, setType] = useState(qs.get('type') || 'takeaway');
  useEffect(() => { base44.entities.Restaurant.filter({ id }).then(x => setR({ ...x[0], pos_layout: qs.get('layout') || 'standard', pos_customization_layout: qs.get('opt') || 'classic' })); }, []);
  if (!r) return 'loading';
  const add = (i) => { const custom = Object.keys(i.customizations || {}).length || i.specialInstructions; const base = i.menu_item_id || i.id;
    setCart(p => { const e = !custom && p.find(x => x.menu_item_id === base && !Object.keys(x.customizations || {}).length); return e ? p.map(x => x === e ? { ...x, quantity: x.quantity + 1 } : x) : [...p, { ...i, id: base + '_' + Date.now(), menu_item_id: base, quantity: i.quantity || 1 }]; }); };
  qc.setQueryData(['restaurant', id], r);
  return <MoneyProvider restaurant={r}><PosDesignProvider v2={v2}><div data-pos-root data-pos-v2={v2 ? (dark ? 'dark' : 'light') : undefined} className="h-screen bg-pos-ground text-pos-text p-4 overflow-hidden">
    <POSOrderEntry restaurantId={id} restaurant={r} cart={cart} terminal={1} onAddItem={add} onRemoveItem={(x) => setCart(p => p.filter(i => i.id !== x))} onUpdateQuantity={(x, q) => setCart(p => q < 1 ? p.filter(i => i.id !== x) : p.map(i => i.id === x ? { ...i, quantity: q } : i))}
      onClearCart={() => setCart([])} onReplaceItem={(x, n) => setCart(p => p.map(i => i.id === x ? { ...n, id: x, menu_item_id: n.menu_item_id || n.id } : i))} cartTotal={cart.reduce((s, i) => s + (i.pos_price ?? i.price) * i.quantity, 0)} orderType={type} setOrderType={setType} posTheme={dark ? 'dark' : 'light'} newDesign={v2} />
  </div></PosDesignProvider><Toaster /></MoneyProvider>;
}
const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 1e9 } } });
ReactDOM.createRoot(document.getElementById('root')).render(<QueryClientProvider client={qc}><BrowserRouter><H /></BrowserRouter></QueryClientProvider>);
(async () => { const taps = (qs.get('tap') || '').split('|').filter(Boolean); const w = ms => new Promise(r => setTimeout(r, ms));
  for (const t of taps) { for (let k = 0; k < 40; k++) { await w(250); const b = [...document.querySelectorAll('button')].find(x => !x.disabled && ((x.getAttribute('aria-label') || '') + ' ' + x.textContent).includes(t)); if (b) { b.click(); break; } } }
  document.title = 'TAPPED'; })();
import CategoryDialog from '@/components/restaurant/CategoryDialog';
if (qs.get('dlg')) { const d = document.createElement('div'); document.body.appendChild(d); const R = { category_images: {}, category_colors: { Pizzas: 'purple' }, menu_categories: ['Pizzas'] };
  ReactDOM.createRoot(d).render(<CategoryDialog open onOpenChange={() => {}} editingCategory="Pizzas" restaurant={R} onSave={v => { document.title = JSON.stringify(v); }} />); }
