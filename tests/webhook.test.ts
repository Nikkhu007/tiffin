import crypto from "crypto";
import { describe, expect, it } from "vitest";
import { verifyRazorpayWebhookSignature } from "@/lib/razorpay";

describe("Razorpay webhook signature verification", () => {
  const secret = "test_webhook_secret_only_for_unit_tests";
  const body = JSON.stringify({
    event: "payment.captured",
    payload: { payment: { entity: { id: "pay_test_123", order_id: "order_test_123", amount: 300000 } } },
  });

  it("accepts a valid HMAC-SHA256 signature", () => {
    const sig = crypto.createHmac("sha256", secret).update(body, "utf8").digest("hex");
    expect(verifyRazorpayWebhookSignature(body, sig, secret)).toBe(true);
  });

  it("rejects a forged signature", () => {
    expect(verifyRazorpayWebhookSignature(body, "deadbeef".repeat(8), secret)).toBe(false);
  });

  it("rejects a valid signature when the payload has been tampered with", () => {
    const sig = crypto.createHmac("sha256", secret).update(body, "utf8").digest("hex");
    const tampered = body.replace("300000", "1");
    expect(verifyRazorpayWebhookSignature(tampered, sig, secret)).toBe(false);
  });

  it("rejects missing signature or missing secret", () => {
    expect(verifyRazorpayWebhookSignature(body, null, secret)).toBe(false);
    expect(verifyRazorpayWebhookSignature(body, "abc", "")).toBe(false);
  });
});
