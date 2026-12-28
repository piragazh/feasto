import React, { useState, useEffect } from 'react';
import { base44 } from '@/api/base44Client';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Navigation, MapPin, Clock, Phone, Bike, Star } from 'lucide-react';
import { useRealtimeETA } from '@/components/tracking/ETACalculator';
import { distanceText } from '@/lib/driver-logic';
import DriverLocationMap from '@/components/driver/DriverLocationMap';
import 'leaflet/dist/leaflet.css';

export default function LiveDriverTracking({ order, country }) {
    const [lastNotified, setLastNotified] = useState({});

    // Fetch driver data and live location
    const { data: driver } = useQuery({
        queryKey: ['driver-tracking', order.driver_id],
        queryFn: async () => {
            if (!order.driver_id) return null;
            // The server returns only what a customer may see (first name, rating,
            // phone, position) - never the full driver record.
            const response = await base44.functions.invoke('getOrderDriver', { orderId: order.id });
            return (response?.data || response)?.driver || null;
        },
        enabled: !!order.driver_id && order.status === 'out_for_delivery',
        staleTime: 8000, // 8s cache
        // The driver's phone sends its place every 20 seconds: asking more often shows nothing new,
        // and each time is a server function run (credits).
        refetchInterval: 20000,
        refetchIntervalInBackground: false,
    });

    // Only a place sent in the last 10 minutes (getOrderDriver): never an old one shown as live.
    const driverLocation = driver?.current_location || null;
    const deliveryCoords = order.delivery_coordinates;

    const { eta, distance } = useRealtimeETA(driverLocation, deliveryCoords, driver?.vehicle_type);

    // Calculate distance and check for proximity notifications
    useEffect(() => {
        if (driverLocation && deliveryCoords && deliveryCoords.lat && distance) {

            // Notify when driver is within 1km (nearby)
            if (distance <= 1 && !lastNotified.nearby) {
                setLastNotified(prev => ({ ...prev, nearby: true }));
                
                // Send push notification
                if ('Notification' in window && Notification.permission === 'granted') {
                    new Notification('Driver is Nearby! 🚴', {
                        body: `Your delivery driver is less than 1km away from your location.`,
                        icon: '/icon-192.png',
                        tag: 'driver-nearby'
                    });
                }
            }

            // Notify when driver is within 500m (arriving soon)
            if (distance <= 0.5 && !lastNotified.arriving) {
                setLastNotified(prev => ({ ...prev, arriving: true }));
                
                if ('Notification' in window && Notification.permission === 'granted') {
                    new Notification('Driver Arriving Soon! 📍', {
                        body: `Your driver will be there in about ${eta} minute${eta === 1 ? '' : 's'}.`,
                        icon: '/icon-192.png',
                        tag: 'driver-arriving'
                    });
                }
            }
        }
    }, [driverLocation, deliveryCoords, lastNotified, distance, eta]);

    if (!driver || !driverLocation || !deliveryCoords || !deliveryCoords.lat) {
        return (
            <Card>
                <CardContent className="text-center py-8">
                    <Navigation className="h-12 w-12 text-gray-300 mx-auto mb-3" />
                    <p className="text-gray-600 text-sm">
                        {driver ? `${driver.full_name} is on the way. The map appears when their phone shares where they are.` : 'Your order is on the way.'}
                    </p>
                </CardContent>
            </Card>
        );
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <Navigation className="h-5 w-5 text-orange-500 animate-pulse" />
                        <span>Live Tracking</span>
                    </div>
                    <Badge className="bg-green-500 text-white">
                        <span className="w-2 h-2 bg-white rounded-full mr-2 animate-pulse"></span>
                        Live
                    </Badge>
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
                {/* Driver Info */}
                <div className="flex items-center gap-3 p-3 bg-gradient-to-r from-orange-50 to-amber-50 rounded-lg border border-orange-200">
                    <div className="w-12 h-12 bg-orange-500 rounded-full flex items-center justify-center">
                        <Bike className="h-6 w-6 text-white" />
                    </div>
                    <div className="flex-1">
                        <p className="font-semibold text-gray-900">{driver.full_name}</p>
                        <div className="flex items-center gap-2 text-sm text-gray-600">
                            <Star className="h-3 w-3 fill-orange-400 text-orange-400" />
                            <span>{driver.rating?.toFixed(1) || '5.0'}</span>
                            <span>•</span>
                            <span>{driver.total_deliveries || 0} deliveries</span>
                        </div>
                    </div>
                    {driver.phone && (
                        <a 
                            href={`tel:${driver.phone}`}
                            onClick={() => {
                                // Google Ads PHONE_CALL_LEAD conversion (click-to-call)
                                if (typeof window !== 'undefined' && window.gtag) {
                                    window.gtag('event', 'conversion', {
                                        send_to: 'AW-18537041821/_6aTCMfkuKkdEJ2fk4dF',
                                    });
                                }
                            }}
                            className="w-10 h-10 bg-white rounded-full flex items-center justify-center border border-orange-300 hover:bg-orange-50 transition-colors"
                        >
                            <Phone className="h-4 w-4 text-orange-600" />
                        </a>
                    )}
                </div>

                {/* ETA Display */}
                <div className="grid grid-cols-2 gap-3">
                    <div className="bg-blue-50 rounded-lg p-3 border border-blue-200">
                        <div className="flex items-center gap-2 text-blue-700 mb-1">
                            <Clock className="h-4 w-4" />
                            <span className="text-xs font-medium">Arriving in</span>
                        </div>
                        <p className="text-lg font-bold text-blue-900">
                            {eta ? `about ${eta} min${eta !== 1 ? 's' : ''}` : '–'}
                        </p>
                    </div>
                    <div className="bg-green-50 rounded-lg p-3 border border-green-200">
                        <div className="flex items-center gap-2 text-green-700 mb-1">
                            <MapPin className="h-4 w-4" />
                            <span className="text-xs font-medium">Distance</span>
                        </div>
                        <p className="text-lg font-bold text-green-900">
                            {distance ? distanceText(distance, country) : '–'}
                        </p>
                    </div>
                </div>

                {/* Live Map */}
                <DriverLocationMap
                    driverLocation={driverLocation}
                    deliveryCoords={deliveryCoords}
                    height="280px"
                />

                {/* Status indicator */}
                <div className="flex items-center justify-center gap-2 text-sm text-gray-600">
                    <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse"></div>
                    <span>Location updates automatically</span>
                </div>

                {/* Privacy note */}
                <p className="text-xs text-center text-gray-500 italic">
                    Driver location is only shared during active delivery for your order
                </p>
            </CardContent>
        </Card>
    );
}