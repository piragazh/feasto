import React from 'react';
import ReactDOM from 'react-dom/client';
import '@/index.css';
import { PosDesignProvider } from '@/lib/PosDesignContext';
import { MoneyProvider } from '@/lib/MoneyContext';
import KioskConfirmation from '@/components/kiosk/KioskConfirmation';
import { StaffHelpScreen } from '@/components/kiosk/KioskStaffHelp';
import { WifiOff } from 'lucide-react';
const q = new URLSearchParams(location.search); const v = q.get('v') || 'counter'; const theme = q.get('dark') ? 'dark' : 'light';
const r = { name: 'Tilbury Chicken', kiosk_config: { auto_print_receipt: false } };
const order = { order_number: '47', total: 7.79 };
const view = v === 'help' ? <StaffHelpScreen icon={WifiOff} iconColor="text-red-400" title="Menu unavailable" subtitle="We couldn't load the menu right now." detail="A member of staff can take your order at the counter." onBack={() => {}} />
  : <KioskConfirmation order={order} orderType="takeaway" restaurant={r} onDone={() => {}} paymentMethod={v === 'card' ? 'card' : 'pay_at_counter'} printerFailed={false} />;
ReactDOM.createRoot(document.getElementById('root')).render(<MoneyProvider restaurant={r}><PosDesignProvider v2><div data-pos-v2={theme} className="bg-pos-ground text-pos-text">{view}</div></PosDesignProvider></MoneyProvider>);
