import "./.engine.ts";
import { store, call, check, done } from "./mock.ts";

// Kiosk Scan to Pay in restaurant payouts (21 Dec 2026).
// The money is in MealDrop's Stripe, so it is paid to the restaurant:
// no commission, Stripe's card fee deducted (kept by Stripe even on refunds).
store.Restaurant = [
  { id: "r1", name: "Tilbury Chicken", commission_rate: 5, commission_type: "percentage", reserve_percent: 0 },
  { id: "r2", name: "New Kebab House", commission_rate: 5, commission_type: "percentage" }, // new: 10% reserve
];
const O = (id: string, rid: string, date: string, total: number, extra: any = {}) => ({
  id, restaurant_id: rid, created_date: date + "T12:00:00.000Z", total, order_source: "online",
  status: "delivered", payment_method: "card", payment_status: "payment_confirmed", order_type: "delivery", ...extra,
});
const QR = (id: string, rid: string, date: string, total: number, extra: any = {}) => O(id, rid, date, total, {
  order_source: "kiosk", kiosk_scan_to_pay: true, payment_method: "apple_pay", payment_status: "paid_card",
  status: "pending", order_status: "new", order_type: "takeaway", ...extra,
});
store.Order = [
  O("A", "r1", "2026-12-01", 100),
  QR("Q1", "r1", "2026-12-02", 20, { stripe_fee: 0.5 }),                                   // never bumped on the KDS
  QR("Q2", "r1", "2026-12-03", 10, { stripe_fee: 0.35, status: "refunded", refund_amount: 10, refund_paid_by: "restaurant" }),
  QR("Q3", "r1", "2026-12-04", 5),                                                         // fee not reported: estimate
  QR("Q4", "r1", "2026-12-05", 30, { status: "cancelled" }),
  QR("Q5", "r1", "2026-12-06", 12, { stripe_fee: 0.38, status: "refund_requested" }),
  O("K", "r1", "2026-12-07", 50, { order_source: "kiosk", payment_method: "pay_at_counter", payment_status: "payment_confirmed", status: "collected" }),
  O("C", "r1", "2026-12-08", 8, { order_source: "kiosk", payment_method: "card", payment_status: "paid_card", status: "collected" }), // card reader: not ours
  QR("R1", "r2", "2026-12-02", 40, { stripe_fee: 0.8, payment_method: "card" }),
];

const p = (await call("generate_payout", { restaurant_id: "r1", frequency: "custom", start_date: "2026-12-01", end_date: "2026-12-15" })).payout;
check("Scan to Pay orders are paid (even not marked collected)", ["Q1", "Q2", "Q3"].every((x) => p.order_ids.includes(x)), p.order_ids);
check("counter and card-reader kiosk orders are not", !p.order_ids.includes("K") && !p.order_ids.includes("C"), p.order_ids);
check("cancelled Scan to Pay excluded", !p.order_ids.includes("Q4"));
check("refund being decided is held", !p.order_ids.includes("Q5") && p.held_orders === 1, p);
check("commission only on online sales: 5% of 100 = 5", p.platform_commission === 5 && p.gross_earnings === 100, p);
check("Scan to Pay takings 20 + 0 (refunded) + 5 = 25", p.scan_to_pay_amount === 25 && p.scan_to_pay_orders === 2, p);
check("card fees 0.50 + 0.35 (refunded) + 0.28 est. = 1.13", p.scan_to_pay_card_fees === 1.13, p.scan_to_pay_card_fees);
check("card takings unchanged (online only)", p.card_payment_amount === 100, p.card_payment_amount);
check("net = 100 - 5 + 25 - 1.13 = 118.87", p.net_payout === 118.87, p.net_payout);
check("note explains it, incl. the estimate", /Scan to Pay/.test(p.notes || "") && /estimated/.test(p.notes || ""), p.notes);

// Reserve on a new restaurant covers Scan to Pay takings too (chargeback risk).
const r = (await call("preview_payout", { restaurant_id: "r2", frequency: "custom", start_date: "2026-12-01", end_date: "2026-12-15" })).preview;
check("new restaurant: 10% reserve of 40 = 4", r.reserve_held === 4, r);
check("net = 40 - 0.80 fee - 4 reserve = 35.20, no commission", r.net_payout === 35.2 && r.platform_commission === 0, r);

// A Scan to Pay order refunded after it was paid out comes back off the next payout.
Object.assign(store.Order.find((o: any) => o.id === "Q1"), { status: "refunded", refund_amount: 20, refund_paid_by: "restaurant" });
store.Order.find((o: any) => o.id === "Q5").status = "refund_rejected_by_restaurant";
const p2 = (await call("generate_payout", { restaurant_id: "r1", frequency: "custom", end_date: "2026-12-20" })).payout;
check("earlier Scan to Pay refund deducted once", p2.refunds_paid_by_restaurant === 20, p2);
check("held order paid once settled, with its fee", p2.order_ids.includes("Q5") && p2.scan_to_pay_amount === 12 && p2.scan_to_pay_card_fees === 0.38, p2);
check("fee of Q1 not charged twice", p2.scan_to_pay_card_fees === 0.38, p2.scan_to_pay_card_fees);

done();
