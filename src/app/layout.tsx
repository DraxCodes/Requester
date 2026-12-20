import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { GeistSans } from "geist/font/sans";
import "./globals.css";

const THEME_COOKIE = "requester-theme";
type ThemePreference = "dark" | "light" | "system";

function parseTheme(raw: string | undefined): ThemePreference {
  return raw === "light" || raw === "system" ? raw : "dark";
}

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
  themeColor: "#0b0b0d",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const theme = parseTheme(cookieStore.get(THEME_COOKIE)?.value);

  return (
    <html lang="en-GB" data-theme={theme} suppressHydrationWarning>
      <body className={`${GeistSans.variable} font-sans antialiased`}>{children}</body>
    </html>
  );
}