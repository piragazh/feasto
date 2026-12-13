// Realistic data: two real Tilbury menu items (Smash Box Meal still with its old
// empty option group, so the code must cope with it), tables, orders and staff.
const ago = (m) => new Date(Date.now() - m * 60000).toISOString();
export function makeRestaurant(over = {}) {
  return { id: 'r1', name: 'Smoke Chicken', pos_enabled: true, country: 'GB', currency: 'GBP', max_pos_count: 1,
    menu_categories: ['Box Meals', 'Seasonal Special', 'Drinks'], category_order: [], item_order: {},
    pos_layout: 'standard', pos_customization_layout: 'classic',
    kds_stations: [{ id: 'kitchen', name: 'Kitchen' }, { id: 'bar', name: 'Bar', categories: ['Drinks'] }],
    printer_config: { centralized_printers: [] }, phone: '01375 000000', vat_number: 'GB123456789',
    address: '1 High Street, Tilbury', kiosk_config: {}, opening_hours: {}, category_images: {}, pos_quick_sale_items: [], timezone: 'UTC', ...over };
}
const boxMeal = {"restaurant_id":"r1","availability_channel":"both","price":10.99,"pos_price":9.99,"is_available":true,"name":"Smash Box Meal ","category":"Box Meals","id":"m2","allergens":[],"price_windows":[],"availability_windows":[],
 "customization_options":[{"name":"Choose A Drink:","options":[{"pos_price":null,"price":0,"label":"Pepsi Max 330ml Can"},{"pos_price":null,"price":0,"label":"7UP 330ml"}],"type":"single","required":true,"meal_customizations":[]},
 {"name":"","options":[{"pos_price":null,"price":0,"label":"Plain"},{"pos_price":null,"price":0.8,"label":"Add extra Cheese "}],"type":"multiple","required":false,"meal_customizations":[]},
 {"name":"","options":[],"type":"single","required":false,"meal_customizations":[]}]};
const wrapMeal = {"restaurant_id":"r1","price":5.29,"pos_price":4.99,"availability_channel":"both","category":"Seasonal Special","is_available":true,"id":"m1","name":"Naga spicy Wrap meal","allergens":[],"price_windows":[],"availability_windows":[],
 "customization_options":[{"name":"Naga spicy Wrap meal:","type":"meal_upgrade","required":true,"max_quantity":1,"options":[{"label":"On its Own","price":0,"pos_price":null},{"label":"Meal","price":2,"pos_price":null}],
 "meal_customizations":[{"name":"Drink","type":"single","required":true,"options":[{"label":"Pepsi 330ml Can","price":0,"pos_price":null},{"label":"Water 500ml","price":0,"pos_price":null}]}]}]};
const pepsi = { id: 'm3', restaurant_id: 'r1', name: 'Pepsi Can', price: 1.5, pos_price: 1.2, category: 'Drinks', is_available: true, availability_channel: 'both', customization_options: [], allergens: [] };
export const staff = [
  { id: 's1', restaurant_id: 'r1', full_name: 'Alice Cashier', role: 'cashier', is_active: true, staff_number: '101' },
  { id: 's2', restaurant_id: 'r1', full_name: 'Wes Waiter', role: 'waiter', is_active: true, staff_number: '102' },
  { id: 's3', restaurant_id: 'r1', full_name: 'Kit Kitchen', role: 'kitchen_staff', is_active: true, staff_number: '103' },
  { id: 's4', restaurant_id: 'r1', full_name: 'Mo Manager', role: 'manager', is_active: true, staff_number: '104' },
  { id: 's5', restaurant_id: 'r1', full_name: 'Nopin Newbie', role: 'cashier', is_active: true, staff_number: '105' },
];
export function makeData() {
  const items = [{ menu_item_id: 'm3', name: 'Pepsi Can', quantity: 2, price: 1.2 }];
  const base = { restaurant_id: 'r1', items, subtotal: 2.4, total: 2.4, created_date: ago(10), updated_date: ago(5) };
  return {
    Restaurant: [makeRestaurant()], MenuItem: [boxMeal, wrapMeal, pepsi],
    Order: [
      { ...base, id: 'o1', order_number: 'P-001', status: 'completed', order_type: 'takeaway', order_source: 'pos', payment_status: 'payment_confirmed', payment_method: 'cash', terminal: 1 },
      { ...base, id: 'o2', order_number: 'P-002', status: 'preparing', order_type: 'dine_in', order_source: 'pos', payment_status: 'pending', table_id: 't1', table_number: '1' },
      { ...base, id: 'o3', order_number: 'C-266687', status: 'pending', order_type: 'delivery', order_source: 'online', payment_status: 'payment_confirmed', payment_method: 'card' },
    ],
    RestaurantTable: [
      { id: 't1', restaurant_id: 'r1', table_number: '1', capacity: 4, status: 'occupied', current_order_id: 'o2', is_active: true, position_x: 40, position_y: 40 },
      { id: 't2', restaurant_id: 'r1', table_number: '2', capacity: 2, status: 'available', is_active: true },
    ],
    StaffMember: [], WaitlistEntry: [], Customer: [], TimeEntry: [], PosAuditLog: [],
    Coupon: [{ id: 'c1', restaurant_id: 'r1', code: 'TEN', discount_type: 'percentage', discount_value: 10, is_active: true }],
  };
}
// posVerifyStaffPin as the server behaves: PIN 1111 for everyone except s5, who has none.
export function verifyStaffPin(args) {
  const st = staff.find(s => (args.staff_id && s.id === args.staff_id) || (args.staff_number && s.staff_number === args.staff_number));
  const ok = (st) => ({ valid: true, staff: st, session: `tok-${st.id}.sig`, session_expires: new Date(Date.now() + 8 * 3600e3).toISOString() });
  if (!st) return { valid: false, error: 'Incorrect staff number or PIN' };
  if (st.id === 's5') return ok(st);
  if (!args.pin) { const e = new Error('Request failed with status code 400'); e.response = { status: 400, data: { valid: false, error: 'PIN required' } }; throw e; }
  return args.pin === '1111' ? ok(st) : { valid: false, error: 'Incorrect staff number or PIN' };
}
// restaurantData as the server behaves for a manager of r1 (no PIN data in staff lists).
export function restaurantData(fx) {
  return (a) => {
    const strip = ({ pin, pin_hash, pin_salt, ...s }) => ({ ...s, has_pin: s.id !== 's5' });
    if (a.action === 'list_staff') return { staff: (fx.data.StaffMember || []).filter(s => s.restaurant_id === a.restaurant_id && (!a.active_only || s.is_active)).map(strip) };
    if (a.action === 'my_staff') return { staff: [] };
    if (a.action === 'list_pay_rates') return { rates: [] };
    if (a.action === 'list_coupons') return { coupons: (fx.data.Coupon || []).filter(c => c.restaurant_id === a.restaurant_id || (a.include_global && !c.restaurant_id)) };
    if (a.action === 'lookup_coupon') return { coupons: (fx.data.Coupon || []).filter(c => (a.code && c.code === String(a.code).trim().toUpperCase()) || (a.ids || []).includes(c.id)) };
    if (a.action === 'find_customers') return { customers: (fx.data.Customer || []).filter(c => c.restaurant_id === a.restaurant_id && (!a.phone || c.phone_number === a.phone)) };
    if (a.action === 'write') return { record: { id: a.id || 'w1', ...(a.data || {}), has_pin: !!a.data?.pin }, records: a.items || [], count: (a.items || []).length };
    return { error: 'unknown' };
  };
}
