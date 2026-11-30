import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import "./globals.css";

export const metadata: Metadata = {
  title: "Requester",
  description: "Ask for a film or a show, and it lands in Radarr or Sonarr.",
  // The shelf is a phone-in-one-hand surface, so it installs to a home screen
  // and opens without browser chrome rather than competing with a browser tab.
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Requester", statusBarStyle: "black-translucent" },
  // Declaring `icons` replaces the file-convention icon, so the SVG that
  // `app/icon.svg` was serving has to be named here or the tab goes blank.
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0b0b0d" },
    { media: "(prefers-color-scheme: light)", color: "#fbfbf9" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB" data-theme="dark" suppressHydrationWarning>
      <body className={`${GeistSans.variable} font-sans antialiased`}>{children}</body>
    </html>
  );
}