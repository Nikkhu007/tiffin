"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ThemeToggle } from "./ThemeToggle";

type IconName = "home" | "plan" | "owner" | "delivery" | "admin";

const LINKS: Array<{ href: string; label: string; icon: IconName }> = [
  { href: "/", label: "Kitchens", icon: "home" },
  { href: "/dashboard", label: "My Plan", icon: "plan" },
  { href: "/owner", label: "Owner", icon: "owner" },
  { href: "/delivery", label: "Delivery", icon: "delivery" },
  { href: "/admin", label: "Admin", icon: "admin" },
];

function isActive(pathname: string | null, href: string) {
  if (!pathname) return false;
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

function NavIcon({ name, className = "h-5 w-5" }: { name: IconName; className?: string }) {
  const common = {
    className,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.9,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (name) {
    case "home":
      return (
        <svg {...common}>
          <path d="M3 10.5 12 3l9 7.5" />
          <path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5" />
        </svg>
      );
    case "plan":
      return (
        <svg {...common}>
          <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
          <path d="M3.5 10h17M8 3v4M16 3v4M8 14h3" />
        </svg>
      );
    case "owner":
      return (
        <svg {...common}>
          <path d="M6 13.5a4 4 0 0 1-.5-7.9 5 5 0 0 1 9.8-.6A4 4 0 1 1 18 13.5" />
          <path d="M6 13.5V20h12v-6.5M6 17h12" />
        </svg>
      );
    case "delivery":
      return (
        <svg {...common}>
          <circle cx="6.5" cy="17.5" r="2.5" />
          <circle cx="17.5" cy="17.5" r="2.5" />
          <path d="M9 17.5h6M3.5 14V8h9v9.5M12.5 10.5h4l3.5 4v3" />
        </svg>
      );
    case "admin":
      return (
        <svg {...common}>
          <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.3 7.5 9.5 4.3-1.2 7.5-4.9 7.5-9.5V6L12 3Z" />
          <path d="m9 12 2 2 4-4" />
        </svg>
      );
  }
}

export function Navbar() {
  const pathname = usePathname();
  const [signedIn, setSignedIn] = React.useState(false);

  React.useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/session", { signal: controller.signal, cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data.authenticated === "boolean") {
          setSignedIn(data.authenticated);
        }
      })
      .catch(() => {
        // fail soft in navbar
      });
    return () => controller.abort();
  }, []);

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-border/60 bg-canvas/75 backdrop-blur-xl backdrop-saturate-150">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <Link href="/" className="group flex items-center gap-2.5" aria-label="Tiffin Ravet — home">
            <span
              aria-hidden="true"
              className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-brand-bright to-[#c2410c] text-lg font-extrabold text-white shadow-brand transition motion-safe:group-hover:-rotate-6"
            >
              T
            </span>
            <span className="text-lg font-extrabold tracking-tight text-ink">
              Tiffin<span className="text-brand">.</span>
              <span className="ml-1.5 hidden rounded-full bg-accent-soft px-2 py-0.5 align-middle text-[11px] font-bold uppercase tracking-wider text-accent sm:inline">
                Ravet
              </span>
            </span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-1 rounded-2xl bg-surface-2/70 p-1 md:flex">
            {LINKS.map((l) => {
              const active = isActive(pathname, l.href);
              return (
                <Link
                  key={l.href}
                  href={l.href}
                  aria-current={active ? "page" : undefined}
                  className={`inline-flex min-h-[40px] items-center rounded-xl px-4 text-sm font-semibold transition ${
                    active ? "bg-surface text-brand shadow-soft" : "text-muted hover:text-ink"
                  }`}
                >
                  {l.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <ThemeToggle />
            {signedIn ? (
              <Link href="/dashboard" className="btn-secondary min-h-[40px] px-4">
                Account
              </Link>
            ) : (
              <Link href="/login" className="btn-primary min-h-[40px] px-4">
                Sign in
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* Mobile bottom tab bar */}
      <nav
        aria-label="Mobile"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border/70 bg-surface/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden"
      >
        <ul className="mx-auto grid max-w-md grid-cols-5">
          {LINKS.map((l) => {
            const active = isActive(pathname, l.href);
            return (
              <li key={l.href}>
                <Link
                  href={l.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-[60px] flex-col items-center justify-center gap-1 text-[11px] font-semibold transition ${
                    active ? "text-brand" : "text-muted hover:text-ink"
                  }`}
                >
                  <span
                    className={`grid h-8 w-12 place-items-center rounded-full transition ${
                      active ? "bg-brand-soft" : ""
                    }`}
                  >
                    <NavIcon name={l.icon} />
                  </span>
                  {l.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
