import { z } from "zod";

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+91[6-9]\d{9}$/, "Enter a valid Indian phone number (+91XXXXXXXXXX)");

export const emailSchema = z
  .string()
  .trim()
  .min(5, "Enter your email address")
  .max(254)
  .email("Enter a valid email address");

export const otpVerifySchema = z.object({
  phone: phoneSchema,
  token: z.string().trim().regex(/^\d{6}$/, "OTP must be 6 digits"),
});

export const kitchenCreateSchema = z.object({
  name: z.string().trim().min(2, "Kitchen name is required").max(80),
  description: z.string().trim().max(400).optional(),
  area: z.string().trim().min(2).max(60).default("Ravet"),
  address: z.string().trim().min(5, "Address is required").max(200),
  is_veg: z.boolean().default(true),
  image_url: z.string().url().optional(),
});

export const planCreateSchema = z.object({
  kitchen_id: z.string().uuid(),
  name: z.string().trim().min(2).max(60),
  interval: z.enum(["weekly", "monthly"]),
  duration_days: z.union([z.literal(7), z.literal(30)]),
  meals_per_day: z.number().int().min(1).max(3).default(2),
  price_paise: z.number().int().positive("Price must be positive integer paise"),
});

export const menuPublishSchema = z.object({
  kitchen_id: z.string().uuid(),
  service_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format"),
  notes: z.string().trim().max(250).optional(),
  published: z.boolean().default(true),
  items: z
    .array(
      z.object({
        meal_slot: z.enum(["breakfast", "lunch", "dinner"]),
        name: z.string().trim().min(1, "Item name required").max(80),
        description: z.string().trim().max(160).optional(),
        is_veg: z.boolean().default(true),
      })
    )
    .min(1, "Add at least one menu item"),
});

export const subscribeSchema = z.object({
  kitchen_id: z.string().uuid(),
  plan_id: z.string().uuid(),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format"),
  idempotency_key: z.string().trim().min(8).max(120),
});

export const skipSchema = z.object({
  subscription_day_id: z.string().uuid(),
  reason: z.string().trim().max(200).optional(),
});

export const deliveryMarkSchema = z.object({
  subscription_day_id: z.string().uuid(),
  delivered: z.boolean(),
  notes: z.string().trim().max(200).optional(),
});

export const bulkDeliveryMarkSchema = z.object({
  subscription_day_ids: z.array(z.string().uuid()).min(1, "Select at least one delivery").max(100),
  delivered: z.boolean(),
});

/**
 * Checks whether `now` is before the skip cutoff hour (default 21:00 IST)
 * on the day preceding `serviceDate` (YYYY-MM-DD).
 */
export function isBeforeSkipCutoff(
  serviceDate: string,
  cutoffHourIst = 21,
  now: Date = new Date()
): boolean {
  const [y, m, d] = serviceDate.split("-").map(Number);
  if (!y || !m || !d) return false;
  // Previous day at cutoffHourIst in IST (UTC+5:30)
  const cutoffUtcMs = Date.UTC(y, m - 1, d - 1, cutoffHourIst - 5, -30, 0);
  return now.getTime() < cutoffUtcMs;
}
