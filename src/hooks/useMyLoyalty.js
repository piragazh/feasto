import { useQuery, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';

export const MY_LOYALTY_QUERY_KEY = ['my-loyalty'];

/**
 * The signed-in customer's ONE loyalty balance.
 *
 * The phone number is the customer's identity (Dec 2026), so points earned as a
 * guest, signed in, in store or over the phone are one balance. The server
 * (functions/getMyLoyalty) picks the right key and merges any older balance kept
 * under the account email into it - never read LoyaltyPoints by user.email here.
 *
 * Returns { key, key_type, record, transactions, coupons }.
 */
export function useMyLoyalty(enabled = true) {
    return useQuery({
        queryKey: MY_LOYALTY_QUERY_KEY,
        queryFn: async () => {
            const res = await base44.functions.invoke('getMyLoyalty', {});
            return res?.data || { record: null, transactions: [], coupons: [] };
        },
        enabled,
        staleTime: 30 * 1000,
    });
}

export function useRefreshMyLoyalty() {
    const queryClient = useQueryClient();
    return () => queryClient.invalidateQueries({ queryKey: MY_LOYALTY_QUERY_KEY });
}
