export type UserRole = "student" | "kitchen_owner" | "delivery_staff" | "super_admin";

export function formatInr(paise: number): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: rupees % 1 === 0 ? 0 : 2,
  }).format(rupees);
}

/** Integer division rounding down; remainder stays on final day in allocation. */
export function perDayPaise(totalPaise: number, durationDays: number): number {
  if (!Number.isInteger(totalPaise) || totalPaise < 0) {
    throw new Error("totalPaise must be a non-negative integer");
  }
  if (!Number.isInteger(durationDays) || durationDays <= 0) {
    throw new Error("durationDays must be a positive integer");
  }
  return Math.floor(totalPaise / durationDays);
}
