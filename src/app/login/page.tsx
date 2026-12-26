"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/ToastProvider";

export default function LoginPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const [mode, setMode] = useState<"email" | "phone">("email");
  const [email, setEmail] = useState("");
  const [linkSent, setLinkSent] = useState(false);
  const [phone, setPhone] = useState("+91");
  const [token, setToken] = useState("");
  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const resetMessages = () => {
    setFieldErrors({});
    setFormError(null);
  };

  const sendMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    resetMessages();
    try {
      const res = await fetch("/api/auth/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.fieldErrors) setFieldErrors(json.fieldErrors);
        else setFormError(json.error || "Could not send the sign-in link");
        return;
      }
      setLinkSent(true);
      showToast("Sign-in link sent to your email", "success");
    } catch {
      setFormError("Network error while sending the sign-in link");
    } finally {
      setBusy(false);
    }
  };

  const sendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    resetMessages();
    try {
      const res = await fetch("/api/auth/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.fieldErrors) setFieldErrors(json.fieldErrors);
        else setFormError(json.error || "Could not send OTP");
        return;
      }
      setStep("otp");
      showToast("OTP sent via SMS", "success");
    } catch {
      setFormError("Network error while sending OTP");
    } finally {
      setBusy(false);
    }
  };

  const verifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    resetMessages();
    try {
      const res = await fetch("/api/auth/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify", phone, token }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.fieldErrors) setFieldErrors(json.fieldErrors);
        else setFormError(json.error || "Invalid OTP");
        return;
      }
      showToast("Signed in!", "success");
      router.push("/dashboard");
    } catch {
      setFormError("Network error while verifying OTP");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-sm rounded-2xl border border-border bg-surface p-6 shadow-sm">
      <h1 className="text-xl font-bold text-ink">Sign in</h1>
      <p className="mt-1 text-xs text-muted">
        Use an email link, or your Indian mobile number (+91), to manage your mess plan.
      </p>

      <div className="mt-4 flex gap-1 rounded-full bg-canvas p-1" role="tablist" aria-label="Sign-in method">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "email"}
          onClick={() => {
            setMode("email");
            resetMessages();
          }}
          className={`flex-1 rounded-full py-1.5 text-xs font-semibold ${
            mode === "email" ? "bg-brand text-white" : "text-muted hover:text-ink"
          }`}
        >
          Email link
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "phone"}
          onClick={() => {
            setMode("phone");
            resetMessages();
          }}
          className={`flex-1 rounded-full py-1.5 text-xs font-semibold ${
            mode === "phone" ? "bg-brand text-white" : "text-muted hover:text-ink"
          }`}
        >
          Phone OTP
        </button>
      </div>

      {mode === "email" ? (
        linkSent ? (
          <div className="mt-5 space-y-3">
            <p className="text-sm text-ink">
              Check <span className="font-semibold">{email}</span> for your sign-in link. It works once,
              expires shortly, and you can open it on any device or browser.
            </p>
            <button
              type="button"
              onClick={() => {
                setLinkSent(false);
                resetMessages();
              }}
              className="w-full text-xs font-semibold text-muted hover:text-ink"
            >
              Use a different email
            </button>
          </div>
        ) : (
          <form onSubmit={sendMagicLink} className="mt-5 space-y-4" noValidate>
            <div>
              <label htmlFor="email" className="block text-xs font-semibold text-ink">
                Email address
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
              />
              {fieldErrors.email && (
                <p className="mt-1 text-xs text-danger">{fieldErrors.email[0]}</p>
              )}
            </div>
            {formError && <p className="text-xs text-danger">{formError}</p>}
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-full bg-brand py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
            >
              {busy ? "Sending..." : "Send sign-in link"}
            </button>
          </form>
        )
      ) : step === "phone" ? (
        <form onSubmit={sendOtp} className="mt-5 space-y-4" noValidate>
          <div>
            <label htmlFor="phone" className="block text-xs font-semibold text-ink">
              Phone number
            </label>
            <input
              id="phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+919876543210"
              className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
            />
            {fieldErrors.phone && (
              <p className="mt-1 text-xs text-danger">{fieldErrors.phone[0]}</p>
            )}
          </div>
          {formError && <p className="text-xs text-danger">{formError}</p>}
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-full bg-brand py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
          >
            {busy ? "Sending..." : "Send OTP"}
          </button>
        </form>
      ) : (
        <form onSubmit={verifyOtp} className="mt-5 space-y-4" noValidate>
          <div>
            <label htmlFor="otp" className="block text-xs font-semibold text-ink">
              6-digit OTP sent to {phone}
            </label>
            <input
              id="otp"
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="123456"
              className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm tracking-widest text-ink"
            />
            {fieldErrors.token && (
              <p className="mt-1 text-xs text-danger">{fieldErrors.token[0]}</p>
            )}
          </div>
          {formError && <p className="text-xs text-danger">{formError}</p>}
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-full bg-brand py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
          >
            {busy ? "Verifying..." : "Verify & Continue"}
          </button>
          <button
            type="button"
            onClick={() => setStep("phone")}
            className="w-full text-xs font-semibold text-muted hover:text-ink"
          >
            Change phone number
          </button>
        </form>
      )}
    </div>
  );
}
