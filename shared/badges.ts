/** Every badge, in the order profiles show them. The art is public/badges/<id>.webp. */
export const BADGES = [
  { id: "first", name: "First sprout", how: "Win your first paid trade" },
  { id: "streak", name: "On fire", how: "Win 3 trades in a row" },
  { id: "cap", name: "Capped out", how: "Hit the profit cap" },
  { id: "bear", name: "Paper bear", how: "Win a short" },
  { id: "both", name: "All-rounder", how: "Win on crypto and on a stock" },
  { id: "lever", name: "Lift-off", how: "Win at 50x or more" },
  { id: "big", name: "Big one", how: "Win $100 on one trade" },
  { id: "ten", name: "Stacked", how: "Win 10 trades" },
] as const;
export type BadgeId = (typeof BADGES)[number]["id"];
