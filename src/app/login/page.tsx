"use client";

import React, { useEffect, useState } from "react";
import { useToast } from "@/components/ToastProvider";

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  missing_code: "That sign-in link was incomplete. Please request a new one.",
  missing_token: "That sign-in link was incomplete. Please request a new one.",
  supabase_unconfigured: "Authentication is not configured on this server yet.",
  auth_callback_failed: "That sign-in link has expired or was already used.",
  link_invalid_or_expired: "That sign-in link has expired or was already used.",
};

export default function LoginPage() {
  const { showToast } = useToast();
  const [mode, setMode] = useState<"email" | "phone">("email");
  const [email, setEmail] = useState("");
  const [emailOtp, setEmailOtp] = useState("");
  const [linkSent, setLinkSent] = useState(false);
  const [phone, setPhone] = useState("+91");
  const [phoneUnavailable, setPhoneUnavailable] = useState(false);
  const [token, setToken] = useState("");
  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("error");
    if (code && AUTH_ERROR_MESSAGES[code]) {
      setFormError(AUTH_ERROR_MESSAGES[code]);
    }
  }, []);

  const resetMessages = () => {
    setFieldErrors({});
    setFormError(null);
  };

  const sendEmailLink = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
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

  const verifyEmailOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    resetMessages();
    try {
      const res = await fetch("/api/auth/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify", email, token: emailOtp }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.fieldErrors) setFieldErrors(json.fieldErrors);
        else setFormError(json.error || "Invalid or expired code");
        return;
      }
      showToast("Signed in!", "success");
      window.location.assign("/dashboard");
    } catch {
      setFormError("Network error while verifying the code");
    } finally {
      setBusy(false);
    }
  };

  const sendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setPhoneUnavailable(false);
    resetMessages();
    try {
      const res = await fetch("/api/auth/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (res.status === 503) setPhoneUnavailable(true);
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
      window.location.assign("/dashboard");
    } catch {
      setFormError("Network error while verifying OTP");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-md py-4 sm:py-10">
      <div className="card relative overflow-hidden p-6 sm:p-8">
        <div
          aria-hidden="true"
          className="absolute -right-12 -top-12 h-40 w-40 rounded-full bg-gradient-to-br from-brand-bright/25 to-transparent blur-xl"
        />
        <span
          aria-hidden="true"
          className="relative grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-brand-bright to-[#c2410c] text-2xl font-extrabold text-white shadow-brand"
        >
          T
        </span>
        <h1 className="relative mt-5 text-2xl font-extrabold text-ink sm:text-3xl">Welcome back</h1>
        <p className="relative mt-2 text-sm text-muted sm:text-base">
          Sign in with your email (link or code), or your Indian mobile number (+91) when SMS is enabled.
        </p>

        <div className="mt-6 flex gap-1 rounded-2xl bg-surface-2 p-1.5" role="tablist" aria-label="Sign-in method">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "email"}
            onClick={() => {
              setMode("email");
              resetMessages();
            }}
            className={`min-h-[44px] flex-1 rounded-xl text-sm font-semibold transition ${
              mode === "email" ? "bg-surface text-brand shadow-soft" : "text-muted hover:text-ink"
            }`}
          >
            Email
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "phone"}
            onClick={() => {
              setMode("phone");
              resetMessages();
            }}
            className={`min-h-[44px] flex-1 rounded-xl text-sm font-semibold transition ${
              mode === "phone" ? "bg-surface text-brand shadow-soft" : "text-muted hover:text-ink"
            }`}
          >
            Phone OTP
          </button>
        </div>

        {mode === "email" ? (
          linkSent ? (
            <div className="mt-6 space-y-5">
              <p className="rounded-2xl bg-accent-soft p-4 text-sm text-ink">
                Check <span className="font-semibold">{email}</span> for your sign-in link. It works once,
                expires shortly, and you can open it on any device or browser.
              </p>

              <form onSubmit={verifyEmailOtp} className="space-y-4 border-t border-border/70 pt-4" noValidate>
                <div>
                  <label htmlFor="email-otp" className="field-label">
                    Got a code instead? Enter it here
                  </label>
                  <input
                    id="email-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={8}
                    value={emailOtp}
                    onChange={(e) => setEmailOtp(e.target.value)}
                    placeholder="123456"
                    className="field text-center text-lg font-semibold tracking-[0.35em]"
                  />
                  {fieldErrors.token && (
                    <p role="alert" className="mt-1.5 text-sm font-medium text-danger">{fieldErrors.token[0]}</p>
                  )}
                  <p className="mt-1.5 text-xs text-muted">
                    Works automatically when your Supabase Magic Link template includes{" "}
                    <code className="rounded bg-surface-2 px-1 py-0.5">{"{{ .Token }}"}</code>.
                  </p>
                </div>
                {formError && (
                  <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
                    {formError}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={busy}
                  className="btn-primary min-h-[48px] w-full text-base"
                >
                  {busy ? "Verifying..." : "Verify email code"}
                </button>
              </form>

              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => sendEmailLink()}
                  className="btn-secondary min-h-[44px] w-full text-sm"
                >
                  Resend email
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLinkSent(false);
                    setEmailOtp("");
                    resetMessages();
                  }}
                  className="btn min-h-[44px] w-full text-muted hover:text-ink"
                >
                  Use a different email
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={sendEmailLink} className="mt-6 space-y-5" noValidate>
              <div>
                <label htmlFor="email" className="field-label">
                  Email address
                </label>
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="field"
                />
                {fieldErrors.email && (
                  <p role="alert" className="mt-1.5 text-sm font-medium text-danger">{fieldErrors.email[0]}</p>
                )}
              </div>
              {formError && (
                <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
                  {formError}
                </p>
              )}
              <button
                type="submit"
                disabled={busy}
                className="btn-primary min-h-[48px] w-full text-base"
              >
                {busy ? "Sending..." : "Send sign-in link"}
              </button>
            </form>
          )
        ) : step === "phone" ? (
          <form onSubmit={sendOtp} className="mt-6 space-y-5" noValidate>
            <div>
              <label htmlFor="phone" className="field-label">
                Phone number
              </label>
              <input
                id="phone"
                type="tel"
                autoComplete="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+919876543210"
                className="field"
              />
              {fieldErrors.phone && (
                <p role="alert" className="mt-1.5 text-sm font-medium text-danger">{fieldErrors.phone[0]}</p>
              )}
            </div>
            {formError && (
              <div role="alert" className="space-y-3 rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
                <p>{formError}</p>
                {phoneUnavailable && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode("email");
                      setPhoneUnavailable(false);
                      resetMessages();
                    }}
                    className="btn-secondary min-h-[40px] w-full bg-surface text-ink"
                  >
                    Switch to Email sign-in
                  </button>
                )}
              </div>
            )}
            <button
              type="submit"
              disabled={busy}
              className="btn-primary min-h-[48px] w-full text-base"
            >
              {busy ? "Sending..." : "Send OTP"}
            </button>
          </form>
        ) : (
          <form onSubmit={verifyOtp} className="mt-6 space-y-5" noValidate>
            <div>
              <label htmlFor="otp" className="field-label">
                6-digit OTP sent to {phone}
              </label>
              <input
                id="otp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="123456"
                className="field text-center text-lg font-semibold tracking-[0.4em]"
              />
              {fieldErrors.token && (
                <p role="alert" className="mt-1.5 text-sm font-medium text-danger">{fieldErrors.token[0]}</p>
              )}
            </div>
            {formError && (
              <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
                {formError}
              </p>
            )}
            <button
              type="submit"
              disabled={busy}
              className="btn-primary min-h-[48px] w-full text-base"
            >
              {busy ? "Verifying..." : "Verify & Continue"}
            </button>
            <button
              type="button"
              onClick={() => {
                setStep("phone");
                resetMessages();
              }}
              className="btn min-h-[44px] w-full text-muted hover:text-ink"
            >
              Change phone number
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
