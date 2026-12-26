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
      // Strip tokens from the address bar and history immediately.
      if (window.location.hash) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      }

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
          setError("This sign-in link has expired or was already used. Request a new link.");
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
    <div className="card mx-auto mt-4 max-w-md p-8 text-center sm:mt-10">
      {error ? (
        <>
          <h1 className="text-xl font-bold text-ink">Sign-in link problem</h1>
          <p className="mt-2 text-sm text-danger">{error}</p>
          <Link
            href="/login"
            className="btn-primary mt-6 min-h-[48px] w-full text-base"
          >
            Request a new link
          </Link>
        </>
      ) : (
        <>
          <h1 className="text-xl font-bold text-ink">Signing you in…</h1>
          <p className="mt-2 text-sm text-muted">One moment while we finish setting up your session.</p>
        </>
      )}
    </div>
  );
}
