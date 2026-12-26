"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

/**
 * Landing page for an email sign-in link opened on any device.
 *
 * The link arrives with the session tokens in the URL fragment (implicit flow),
 * so this page can be opened on a phone even if the link was requested on a
 * laptop. It stores the session as cookies through the SSR browser client and
 * then hard-navigates, so the server sees the session on the next request.
 */
export default function ImplicitAuthPage() {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const run = async () => {
      const hash = window.location.hash.startsWith("#")
        ? window.location.hash.slice(1)
        : window.location.hash;
      const params = new URLSearchParams(hash);

      const described = params.get("error_description") || params.get("error");
      if (described) {
        setError(described);
        return;
      }

      const accessToken = params.get("access_token");
      const refreshToken = params.get("refresh_token");
      if (!accessToken || !refreshToken) {
        setError("This sign-in link is missing its tokens. Request a new link.");
        return;
      }

      try {
        const supabase = createSupabaseBrowserClient();
        const { error: sessionError } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        if (sessionError) {
          setError(sessionError.message);
          return;
        }
        window.location.replace("/dashboard");
      } catch {
        setError("Could not complete sign-in. Request a new link.");
      }
    };

    void run();
  }, []);

  return (
    <div className="mx-auto max-w-sm rounded-2xl border border-border bg-surface p-6 text-center shadow-sm">
      {error ? (
        <>
          <h1 className="text-lg font-bold text-ink">Sign-in link problem</h1>
          <p className="mt-2 text-sm text-danger">{error}</p>
          <Link
            href="/login"
            className="mt-4 inline-block w-full rounded-full bg-brand py-2.5 text-sm font-semibold text-white hover:bg-brand-hover"
          >
            Request a new link
          </Link>
        </>
      ) : (
        <>
          <h1 className="text-lg font-bold text-ink">Signing you in…</h1>
          <p className="mt-2 text-sm text-muted">One moment while we finish setting up your session.</p>
        </>
      )}
    </div>
  );
}
