import { useQuery } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';

export const unreadMessagesKey = (restaurantId) => ['pos-unread-messages', restaurantId];

/** Unread customer messages for a restaurant, checked every 15 s and when the till wakes. */
export function useUnreadOrderMessages(restaurantId, enabled = true) {
    const { data } = useQuery({
        queryKey: unreadMessagesKey(restaurantId),
        queryFn: () => base44.entities.Message.filter({ restaurant_id: restaurantId, sender_type: 'customer', is_read: false }, '-created_date', 50),
        enabled: !!restaurantId && enabled,
        refetchInterval: 15000,
        refetchIntervalInBackground: true,
        refetchOnWindowFocus: 'always',
        staleTime: 0,
    });
    return data || [];
}
