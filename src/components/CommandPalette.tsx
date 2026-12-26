"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { FLAGS } from "@/lib/flags";

interface CommandItem {
  id: string;
  label: string;
  hint: string;
  action: () => void;
}

export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!FLAGS.COMMAND_PALETTE) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
        setQuery("");
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const commands = useMemo<CommandItem[]>(
    () => [
      { id: "home", label: "Browse Kitchens", hint: "Ravet mess plans", action: () => router.push("/") },
      { id: "dashboard", label: "My Tiffin Plan", hint: "Skip day & credits", action: () => router.push("/dashboard") },
      { id: "owner", label: "Kitchen Owner", hint: "Publish daily menu", action: () => router.push("/owner") },
      { id: "delivery", label: "Delivery Checklist", hint: "Mark today's tiffins", action: () => router.push("/delivery") },
      { id: "admin", label: "Super Admin", hint: "Kitchen approvals", action: () => router.push("/admin") },
      { id: "login", label: "Sign in", hint: "Phone or email OTP", action: () => router.push("/login") },
      {
        id: "theme",
        label: "Toggle Dark / Light Theme",
        hint: "Switch appearance",
        action: () => {
          const isDark = document.documentElement.classList.toggle("dark");
          try {
            localStorage.setItem("tiffin-theme", isDark ? "dark" : "light");
          } catch {
            // ignore storage errors
          }
        },
      },
    ],
    [router]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) => c.label.toLowerCase().includes(q) || c.hint.toLowerCase().includes(q)
    );
  }, [commands, query]);

  if (!FLAGS.COMMAND_PALETTE || !open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-24 backdrop-blur-sm"
      onClick={() => setOpen(false)}
    >
      <div
        className="card w-full max-w-md overflow-hidden p-2 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          autoFocus
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Type a command or page..."
          className="field border-0 bg-transparent focus:ring-0"
        />
        <ul className="mt-1 max-h-72 overflow-y-auto border-t border-border pt-1">
          {filtered.length === 0 ? (
            <li className="px-3 py-4 text-center text-sm text-muted">No matching commands</li>
          ) : (
            filtered.map((cmd) => (
              <li key={cmd.id}>
                <button
                  type="button"
                  onClick={() => {
                    cmd.action();
                    setOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm text-ink transition hover:bg-surface-2"
                >
                  <span className="font-semibold">{cmd.label}</span>
                  <span className="text-xs text-muted">{cmd.hint}</span>
                </button>
              </li>
            ))
          )}
        </ul>
        <p className="border-t border-border px-3 py-1.5 text-[11px] text-muted">
          Press <kbd className="rounded border border-border px-1">Esc</kbd> to close ·{" "}
          <kbd className="rounded border border-border px-1">Ctrl</kbd>+
          <kbd className="rounded border border-border px-1">K</kbd> anytime
        </p>
      </div>
    </div>
  );
}
