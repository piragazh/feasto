import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';

const FIELDS = ['id', 'restaurant_id', 'start_date', 'end_date', 'usage_limit', 'usage_count'];

/** Deals running now at this shop. All cards share one request instead of one each. */
export function useActivePromotions(restaurantId) {
    const { data = [] } = useQuery({
        queryKey: ['active-promotions'],
        queryFn: () => base44.entities.Promotion.filter({ is_active: true }, undefined, undefined, undefined, FIELDS),
        staleTime: 5 * 60 * 1000,
    });
    return useMemo(() => {
        const now = Date.now();
        return data.filter((p) => p.restaurant_id === restaurantId
            && Date.parse(p.start_date) <= now && now <= Date.parse(p.end_date)
            && (!p.usage_limit || (p.usage_count || 0) < p.usage_limit));
    }, [data, restaurantId]);
}
