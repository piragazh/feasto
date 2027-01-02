import { toast } from 'sonner';
import { missedTicketText, printMissed } from '@/lib/printUtils';

/**
 * Say which tickets did not come out, with a button to print just those again.
 * Returns true when there was something to say.
 */
export function sayMissedTickets(result, { order, restaurant, channel, receipts = false }) {
    const text = missedTicketText(result, { receipts });
    if (!text) return false;
    toast.error(text, {
        duration: 30000,
        action: {
            label: 'Print again',
            onClick: async () => {
                const next = await printMissed(order, restaurant, channel, result);
                if (!sayMissedTickets(next, { order, restaurant, channel, receipts: true }) && next.printed.length) toast.success(`Printed via ${next.printed.map((p) => p.name).join(', ')}`);
            },
        },
    });
    return true;
}
