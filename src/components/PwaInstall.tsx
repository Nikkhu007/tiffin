"use client";

import { useEffect } from "react";
import { setInstallPrompt } from "@/lib/install";

/**
 * Registers the service worker and captures the browser's install prompt.
 * It renders nothing: the "Install app" action lives in the account menu, so it
 * never floats over page content.
 */
export function PwaInstall() {
  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as Parameters<typeof setInstallPrompt>[0]);
    };
    const onInstalled = () => setInstallPrompt(null);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  return null;
}
