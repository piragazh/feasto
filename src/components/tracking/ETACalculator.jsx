import { useMemo } from 'react';
import { estimateArrival } from '@/lib/driver-logic';

/**
 * About how long until the driver is there.
 *
 * This asked a routing service from the customer's browser, with our key in the page. The
 * service closed that address on 28 April 2026, so for months every "traffic-aware" time was
 * the fallback (a straight line at 3 minutes a kilometre) under a label that said otherwise.
 * It is now worked out here, the same way the server does it for the customer's text, and
 * the screens say "about".
 */
export function useRealtimeETA(driverLocation, deliveryLocation, vehicle) {
    const { lat, lng } = driverLocation || {};
    const { lat: toLat, lng: toLng } = deliveryLocation || {};
    return useMemo(() => estimateArrival({ lat, lng }, { lat: toLat, lng: toLng }, vehicle), [lat, lng, toLat, toLng, vehicle]);
}
