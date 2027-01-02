/**
 * The till and the waiter's phone read the restaurant once, when they open, and may
 * stay open for days. The owner may change the service charge meanwhile, on another
 * screen: read it again every two minutes, and at once when a bill is refused because
 * of it, or the cashier would be refused until somebody reloads the page. The same for
 * the discount a cashier may give without a manager, the time after which a kitchen
 * without a screen is done, and the printers: another till or the office may set those.
 */
import { useEffect, useRef } from 'react';
import { base44 } from '@/api/base44Client';
import { chargeRate } from '@/lib/service-charge';
import { cashierPercent } from '@/lib/till-discount';
import { autoMinutes } from '@/lib/auto-kitchen';

const EVERY_MS = 2 * 60 * 1000;
const ASK = 'mealdrop:service-rate';
export const askForServiceRate = () => window.dispatchEvent(new Event(ASK));

export default function useFreshServiceRate(restaurant, onChange) {
    const now = useRef({});
    now.current = { rate: chargeRate(restaurant?.service_charge_percent), limit: cashierPercent(restaurant), auto: autoMinutes(restaurant), printers: JSON.stringify(restaurant?.printer_config || null), onChange };
    const id = restaurant?.id;
    useEffect(() => {
        if (!id) return undefined;
        let stopped = false;
        const read = async () => {
            if (!navigator.onLine) return;
            const [fresh] = await base44.entities.Restaurant.filter({ id }).catch(() => []);
            if (stopped || !fresh || (chargeRate(fresh.service_charge_percent) === now.current.rate && cashierPercent(fresh) === now.current.limit
                && autoMinutes(fresh) === now.current.auto && JSON.stringify(fresh.printer_config || null) === now.current.printers)) return;
            now.current.onChange({
                service_charge_percent: fresh.service_charge_percent ?? null, cashier_discount_percent: fresh.cashier_discount_percent ?? null,
                kitchen_auto_minutes: fresh.kitchen_auto_minutes ?? null, printer_config: fresh.printer_config ?? null,
            });
        };
        const timer = setInterval(read, EVERY_MS);
        window.addEventListener(ASK, read);
        return () => { stopped = true; clearInterval(timer); window.removeEventListener(ASK, read); };
    }, [id]);
}
