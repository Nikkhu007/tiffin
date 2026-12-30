import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import { Navbar } from "@/components/Navbar";
import { ToastProvider } from "@/components/ToastProvider";
import { PwaInstall } from "@/components/PwaInstall";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { CommandPalette } from "@/components/CommandPalette";
import "./globals.css";

// Self-hosted at build time by next/font, so the CSP (font-src via default-src 'self') stays intact.
const sans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
  variable: "--font-sans",
});

export const metadata: Metadata = {
  title: "Tiffin — Ravet Mess Subscriptions",
  description: "Weekly and monthly tiffin subscriptions for PG students in Ravet.",
  applicationName: "Tiffin",
  appleWebApp: { capable: true, title: "Tiffin", statusBarStyle: "default" },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/icons/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#c2410c" },
    { media: "(prefers-color-scheme: dark)", color: "#14110f" },
  ],
  width: "device-width",
  initialScale: 1,
};

const THEME_INIT_SCRIPT = `(function(){try{if(localStorage.getItem('tiffin-theme')==='dark'){document.documentElement.classList.add('dark');}}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={sans.variable} suppressHydrationWarning>
      <body className="min-h-screen font-sans antialiased">
        {/* Applies the saved theme before first paint. Next owns <head> in the App
            Router, so this lives in the body rather than in a manual <head>. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <ToastProvider>
          <Navbar />
          <main className="mx-auto w-full max-w-6xl px-4 pb-[calc(7rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 sm:pt-8 md:pb-16 lg:px-8">
            <ErrorBoundary>{children}</ErrorBoundary>
          </main>
          <CommandPalette />
          <PwaInstall />
        </ToastProvider>
      </body>
    </html>
  );
}
