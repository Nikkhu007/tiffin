import { describe, expect, it } from "vitest";
import { CircuitOpenError, resetCircuitBreaker, withResilience } from "@/lib/resilience";

describe("withResilience timeout, retry, and circuit breaker", () => {
  it("retries transient failures and succeeds", async () => {
    resetCircuitBreaker("svc_retry");
    let attempts = 0;
    const val = await withResilience(
      "svc_retry",
      async () => {
        attempts += 1;
        if (attempts < 2) throw new Error("transient");
        return "ok";
      },
      { retries: 2, baseDelayMs: 5 }
    );
    expect(val).toBe("ok");
    expect(attempts).toBe(2);
  });

  it("opens the circuit breaker after reaching failureThreshold", async () => {
    resetCircuitBreaker("svc_open");
    await expect(
      withResilience("svc_open", async () => {
        throw new Error("down");
      }, { retries: 0, failureThreshold: 2, resetTimeoutMs: 5000 })
    ).rejects.toThrow("down");

    await expect(
      withResilience("svc_open", async () => {
        throw new Error("down");
      }, { retries: 0, failureThreshold: 2, resetTimeoutMs: 5000 })
    ).rejects.toThrow("down");

    await expect(
      withResilience("svc_open", async () => "ok", {
        retries: 0,
        failureThreshold: 2,
        resetTimeoutMs: 5000,
      })
    ).rejects.toBeInstanceOf(CircuitOpenError);
  });
});
