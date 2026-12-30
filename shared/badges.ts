/** Every badge, in the order profiles show them. The art is public/badges/<id>.webp. */
export const BADGES = [
  { id: "first", name: "First sprout", how: "Earn from your first trade" },
  { id: "streak", name: "On fire", how: "Earn on 3 trades in a row" },
  { id: "cap", name: "Capped out", how: "Hit the profit cap" },
  { id: "bear", name: "Paper bear", how: "Earn on a short" },
  { id: "both", name: "All-rounder", how: "Earn on crypto and on a stock" },
  { id: "lever", name: "Lift-off", how: "Earn at 50x or more" },
  { id: "big", name: "Big one", how: "Earn $100 on one trade" },
  { id: "ten", name: "Stacked", how: "Earn on 10 trades" },
] as const;
export type BadgeId = (typeof BADGES)[number]["id"];
