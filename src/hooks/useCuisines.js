import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { useListedRestaurants, cuisinesOf } from '@/hooks/useListedRestaurants';

/** Active cuisines that at least one listed shop actually serves. */
export function useCuisines({ enabled = true } = {}) {
    const { restaurants, isLoading } = useListedRestaurants({ enabled });
    const { data = [], isLoading: typesLoading } = useQuery({
        queryKey: ['cuisine-types'],
        queryFn: () => base44.entities.CuisineType.filter({ is_active: true }),
        staleTime: 30 * 60 * 1000,
        enabled,
    });
    const cuisines = useMemo(() => {
        const served = new Set(restaurants.flatMap(cuisinesOf));
        return data.filter((c) => served.has(c.name)).map((c) => ({ name: c.name, emoji: c.icon || '🍽️' }));
    }, [data, restaurants]);
    return { cuisines, isLoading: isLoading || typesLoading };
}
