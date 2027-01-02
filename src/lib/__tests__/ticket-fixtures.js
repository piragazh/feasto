// Tilbury's printer as it was saved before the layouts printed (Jan 2027), and some of its orders.
export const SHOP = { name: 'Tilbury Chicken', address: '175 St. Chads Rd, Tilbury RM18 8NL', phone: '01375 000000', vat_number: 'GB123456789', logo_url: 'https://x/logo.png' };
export const SAVED = { name: 'Printer A (Primary)', role: 'receipt', printer_width: '80mm', command_set: 'esc_pos', template: 'detailed', font_size: 'large', show_logo: true, show_order_number: true, show_customer_details: true, show_cash_details: true, header_text: '', footer_text: '' };
const at = '2026-12-08T17:17:49Z';
export const ORDERS = [
    { order_number: 'P-001', order_type: 'takeaway', created_date: at, subtotal: 13.69, total: 13.69, payment_method: 'cash', cash_amount: 13.69, cash_tendered: 20, change_due: 6.31,
        items: [{ name: 'Chicken Pieces', quantity: 2, price: 3.7, customizations: { 'Chicken Pieces:': '1 Piece', 'Add Fries?:': ['Fries', 'Dip'] }, specialInstructions: 'No salt' }, { name: 'Naga spicy Wrap meal with everything on it and more besides', quantity: 1, price: 6.29 }] },
    { order_number: 'C-266687', order_type: 'delivery', created_date: at, guest_name: 'Test', phone: '07123', delivery_address: '1 Long Street Name, Some Town, County, RM18 8NL, United Kingdom', notes: 'Ring the bell', subtotal: 10, delivery_fee: 2.5, discount: 1, total: 11.5, payment_method: 'card', items: [{ name: 'Café £5 deal', quantity: 1, price: 10 }] },
    { order_number: 'P-002', order_type: 'dine_in', table_number: '4', created_date: at, subtotal: 20, total: 20, card_amount: 12, cash_amount: 11, tip_amount: 1, service_charge: 2, service_charge_percent: 10, items: [{ name: 'Box', quantity: 4, price: 5 }] },
    { order_number: 'P-003', order_type: 'collection', created_date: at, guest_name: 'Sam', subtotal: 5, total: 5, pay_on: 'collection', payment_status: 'pending_payment', items: [{ name: 'Box', quantity: 1, price: 5 }] },
];
