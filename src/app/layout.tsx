import type { Metadata } from "next";
import { Navbar } from "@/components/Navbar";
import { ToastProvider } from "@/components/ToastProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tiffin — Ravet Mess Subscriptions",
  description: "Weekly and monthly tiffin subscriptions for PG students in Ravet.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen antialiased">
        <ToastProvider>
          <Navbar />
          <main className="mx-auto max-w-4xl px-4 py-6">{children}</main>
        </ToastProvider>
      </body>
    </html>
  );
}
