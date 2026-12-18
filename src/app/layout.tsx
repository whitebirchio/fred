import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Nav } from "@/components/nav";
import { RegisterSW } from "@/components/register-sw";
import { ScopeBar } from "@/components/scope-bar";
import { currentSession } from "@/lib/session";
import { getScope } from "@/lib/scope";
import { db, persons } from "@/db";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Fred — Finances",
  description: "Personal finance tracking: net worth, savings, house, income.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Fred",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: "/icon.svg",
    apple: "/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fcfcfb" },
    { media: "(prefers-color-scheme: dark)", color: "#1a1a19" },
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await currentSession();
  const html = (body: React.ReactNode) => (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full">{body}</body>
    </html>
  );

  // Signed out: only the sign-in pages get this far (src/proxy.ts), and they
  // show no household data -- so no nav, no scope bar, no database read.
  if (session.enforced && !session.email) {
    return html(<main className="mx-auto max-w-6xl px-4 py-6">{children}</main>);
  }

  const [scope, people] = await Promise.all([
    getScope(),
    db.select().from(persons),
  ]);
  return html(
    <>
      <Nav email={session.email} />
      <div className="border-b border-edge bg-surface-2/40">
        <div className="mx-auto max-w-6xl px-4 py-1.5">
          <ScopeBar scope={scope} people={people} />
        </div>
      </div>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
      <RegisterSW />
    </>,
  );
}
