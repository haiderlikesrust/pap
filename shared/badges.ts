/** Every badge, in the order profiles show them. The art is public/badges/<id>.webp. */
export const BADGES = [
  { id: "first", name: "First sip", how: "Earn from your first trade" },
  { id: "streak", name: "On fire", how: "Earn on 3 trades in a row" },
  { id: "cap", name: "To the brim", how: "Hit the profit cap" },
  { id: "bear", name: "Bear with a straw", how: "Earn on a short" },
  { id: "both", name: "Mixed drink", how: "Earn on crypto and on a stock" },
  { id: "lever", name: "Rocket fuel", how: "Earn at 50x or more" },
  { id: "big", name: "Extra large", how: "Earn $100 on one trade" },
  { id: "ten", name: "Stacked", how: "Earn on 10 trades" },
] as const;
export type BadgeId = (typeof BADGES)[number]["id"];
