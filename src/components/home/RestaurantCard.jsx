import React from 'react';
import { Link } from 'react-router-dom';
import { createPageUrl } from '@/utils';
import { Star, Clock, Bike, MapPin, Heart, Tag } from 'lucide-react';
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { motion } from 'framer-motion';
import RestaurantImage from './RestaurantImage';
import { useActivePromotions } from '@/hooks/useActivePromotions';
import { useFavouriteRestaurant } from '@/hooks/useFavouriteRestaurant';
import { restaurantOpenNow } from '@/lib/restaurant-open';
import { milesToDisplay, distanceUnit } from '@/lib/distance';
import { formatMoney } from '@/lib/money';
import { moneyPrefix } from '@/lib/MoneyContext';

export default function RestaurantCard({ restaurant, distance, showFavoriteButton = true, priority = false }) {
    const restaurantUrl = `${createPageUrl('Restaurant')}?id=${restaurant.id}`;
    const promotions = useActivePromotions(restaurant.id);
    const { canFavourite, isFavourite, toggle } = useFavouriteRestaurant(restaurant);
    const { open, opensAt } = restaurantOpenNow(restaurant);
    const closedText = opensAt ? `Opens ${opensAt}` : 'Currently closed';
    // Some shops saved just a number ("30")
    const deliveryTime = /^\d+$/.test(String(restaurant.delivery_time || '').trim()) ? `${restaurant.delivery_time} min` : restaurant.delivery_time || '25-35 min';
    
    return (
        <div className="relative">
            {showFavoriteButton && canFavourite && (
                <Button
                    variant="ghost"
                    size="icon"
                    onClick={toggle}
                    aria-label={isFavourite ? `Remove ${restaurant.name} from favourites` : `Add ${restaurant.name} to favourites`}
                    aria-pressed={isFavourite}
                    className="absolute top-2 right-2 z-10 bg-white/90 hover:bg-white rounded-full shadow-md h-8 w-8 md:h-10 md:w-10"
                >
                    <Heart className={`h-4 w-4 md:h-5 md:w-5 ${isFavourite ? 'fill-red-500 text-red-500' : 'text-gray-600'}`} aria-hidden="true" />
                </Button>
            )}
            <Link to={restaurantUrl}>
                <motion.div
                    whileHover={{ y: -6, scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    className="group bg-white rounded-3xl overflow-hidden shadow-md hover:shadow-2xl active:shadow-lg transition-all duration-300 border-0"
                >
                    <div className="relative h-40 md:h-48 overflow-hidden">
                        <RestaurantImage
                            restaurant={restaurant}
                            priority={priority}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                        />
                        {!open && (
                            <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                                <span className="text-white font-semibold text-sm md:text-lg">{closedText}</span>
                            </div>
                        )}
                        <div className="absolute top-3 left-3 flex flex-wrap gap-1 max-w-[70%]">
                            {(restaurant.cuisine_types?.length ? restaurant.cuisine_types : restaurant.cuisine_type ? [restaurant.cuisine_type] : []).slice(0, 2).map((ct) => (
                                <Badge key={ct} className="bg-white/95 backdrop-blur-sm text-gray-900 hover:bg-white font-semibold px-2 py-1 text-xs shadow-lg border-0">
                                    {ct}
                                </Badge>
                            ))}
                        </div>
                        {promotions.length > 0 && (
                            <div className="absolute bottom-2 md:bottom-3 left-2 md:left-3">
                                <Badge className="bg-orange-500 text-white hover:bg-orange-600 font-medium px-2 md:px-3 py-0.5 md:py-1 text-xs md:text-sm">
                                    <Tag className="h-3 w-3 mr-1 inline" />
                                    {promotions.length} {promotions.length === 1 ? 'Deal' : 'Deals'}
                                </Badge>
                            </div>
                        )}
                        {distance !== null && distance !== undefined && (
                            <div className="absolute bottom-2 md:bottom-3 right-2 md:right-3">
                                <Badge className="bg-orange-500 text-white font-medium px-2 md:px-3 py-0.5 md:py-1 text-xs md:text-sm">
                                    <MapPin className="h-3 w-3 mr-1 inline" />
                                    {milesToDisplay(distance, restaurant).toFixed(1)} {distanceUnit(restaurant)}
                                </Badge>
                            </div>
                        )}
                    </div>
                    
                    <div className="p-4 md:p-5">
                        <div className="flex items-start justify-between mb-3 gap-2">
                            <h3 className="font-bold text-lg md:text-xl text-gray-900 group-hover:text-orange-600 transition-colors line-clamp-1 flex-1">
                                {restaurant.name}
                            </h3>
                            <div className="flex items-center gap-1 bg-gradient-to-br from-orange-50 to-orange-100 px-2.5 py-1.5 rounded-xl whitespace-nowrap shadow-sm">
                                <Star className="h-4 w-4 fill-orange-500 text-orange-500" />
                                <span className="font-bold text-sm text-gray-900">{restaurant.review_count > 0 && restaurant.rating ? restaurant.rating.toFixed(1) : 'New'}</span>
                                <span className="text-gray-600 text-xs hidden sm:inline">({restaurant.review_count || 0})</span>
                            </div>
                        </div>
                        
                        <p className="text-gray-600 text-sm mb-4 line-clamp-2 leading-relaxed">{restaurant.description}</p>
                        
                        <div className="flex items-center gap-4 text-sm text-gray-600 pt-3 border-t border-gray-100">
                            <div className="flex items-center gap-1.5">
                                <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center">
                                    <Clock className="h-4 w-4 text-blue-600" />
                                </div>
                                <span className="font-medium truncate">{deliveryTime}</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                                <div className="w-8 h-8 rounded-lg bg-green-50 flex items-center justify-center">
                                    <Bike className="h-4 w-4 text-green-600" />
                                </div>
                                <span className="font-bold">{restaurant.delivery_fee ? `${formatMoney(restaurant.delivery_fee, restaurant)}` : 'Free'}</span>
                            </div>
                            {restaurant.minimum_order > 0 && (
                                <span className="text-gray-400 text-xs hidden lg:inline ml-auto">Min {moneyPrefix(restaurant.country)}{restaurant.minimum_order}</span>
                            )}
                        </div>
                    </div>
                </motion.div>
            </Link>
        </div>
    );
}