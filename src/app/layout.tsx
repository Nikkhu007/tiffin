import type { Metadata, Viewport } from "next";
import { Navbar } from "@/components/Navbar";
import { ToastProvider } from "@/components/ToastProvider";
import { PwaInstall } from "@/components/PwaInstall";
import "./globals.css";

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
  themeColor: "#1b4d3e",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen antialiased">
        <ToastProvider>
          <Navbar />
          <main className="mx-auto max-w-4xl px-4 py-6">{children}</main>
          <PwaInstall />
        </ToastProvider>
      </body>
    </html>
  );
}
