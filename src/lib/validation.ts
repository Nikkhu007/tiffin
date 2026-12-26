import { z } from "zod";
import { isSafeExternalUrl } from "./security";

export const uuidSchema = z.string().uuid("Invalid identifier");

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

export const emailOtpVerifySchema = z.object({
  email: emailSchema,
  token: z.string().trim().regex(/^\d{6,8}$/, "Enter the 6-to-8 digit code from your email"),
});

export const sessionSetSchema = z.object({
  access_token: z.string().trim().min(10, "Missing access token").max(8192),
  refresh_token: z.string().trim().min(6, "Missing refresh token").max(4096),
});

export const kitchenCreateSchema = z.object({
  name: z.string().trim().min(2, "Kitchen name is required").max(80),
  description: z.string().trim().max(400).optional(),
  area: z.string().trim().min(2).max(60).default("Ravet"),
  address: z.string().trim().min(5, "Address is required").max(200),
  is_veg: z.boolean().default(true),
  image_url: z
    .string()
    .url()
    .refine((u) => isSafeExternalUrl(u), "Image URL must be a public HTTPS URL")
    .optional(),
});

export const kitchenStatusSchema = z.object({
  kitchen_id: uuidSchema,
  status: z.enum(["approved", "rejected", "suspended"]),
});

export const planCreateSchema = z
  .object({
    kitchen_id: uuidSchema,
    name: z.string().trim().min(2, "Plan name is required").max(60),
    interval: z.enum(["weekly", "monthly"]),
    duration_days: z.union([z.literal(7), z.literal(30)]),
    meals_per_day: z.number().int().min(1).max(3).default(2),
    price_paise: z.number().int().positive("Price must be positive integer paise").max(5_000_000),
  })
  .refine(
    (p) => (p.interval === "weekly" ? p.duration_days === 7 : p.duration_days === 30),
    { message: "Weekly plans must be 7 days and monthly plans must be 30 days", path: ["duration_days"] }
  );

export const menuPublishSchema = z.object({
  kitchen_id: uuidSchema,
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
    .min(1, "Add at least one menu item")
    .max(30, "Maximum 30 items per daily menu"),
});

export const subscribeSchema = z.object({
  kitchen_id: uuidSchema,
  plan_id: uuidSchema,
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format"),
  idempotency_key: z.string().trim().min(8).max(120),
});

export const paymentVerifySchema = z.object({
  razorpay_order_id: z.string().trim().min(4).max(100),
  razorpay_payment_id: z.string().trim().min(4).max(100),
  razorpay_signature: z.string().trim().min(16).max(200),
});

export const skipSchema = z.object({
  subscription_day_id: uuidSchema,
  reason: z.string().trim().max(200).optional(),
});

export const deliveryMarkSchema = z.object({
  subscription_day_id: uuidSchema,
  delivered: z.boolean(),
  notes: z.string().trim().max(200).optional(),
});

export const bulkDeliveryMarkSchema = z.object({
  subscription_day_ids: z.array(uuidSchema).min(1, "Select at least one delivery").max(100),
  delivered: z.boolean(),
});

export const notificationReadSchema = z.object({
  notification_id: uuidSchema,
});

/**
 * Strips PostgREST filter/LIKE metacharacters (%, _, *, commas, parens, quotes)
 * from user search terms so ILIKE queries stay safe and predictable.
 */
export function sanitizeSearchTerm(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[%_*(),."'\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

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
