import { readAnalyticsConfig } from "@pureportal/analytics/config";
import type { Metadata, Viewport } from "next";
import { Geist_Mono, Manrope } from "next/font/google";
import { FleetAppearance } from "@/components/fleet-appearance";
import { UsageAnalytics } from "@/components/usage-analytics";
import { initialThemeScript } from "@/lib/initial-theme";
import "./globals.css";
import "@machdoch/product-ui/styles.css";
import "./fleet-shell.css";
import "./cloud/cloud.css";

const manrope = Manrope({
  variable: "--app-font-sans",
  subsets: ["latin"],
  adjustFontFallback: false,
  fallback: ["Manrope Fallback", "ui-sans-serif", "system-ui", "sans-serif"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  adjustFontFallback: false,
  fallback: [
    "Geist Mono Fallback",
    "ui-monospace",
    "Menlo",
    "Consolas",
    "monospace",
  ],
});

export const metadata: Metadata = {
  title: "machdoch.cloud",
};

export const dynamic = "force-dynamic";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      data-theme="dark"
      data-accent="sky"
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: initialThemeScript }} />
      </head>
      <body
        className={`${manrope.variable} ${geistMono.variable} font-sans antialiased`}
        data-analytics-mask
      >
        <FleetAppearance />
        <UsageAnalytics config={readAnalyticsConfig(process.env)}>
          {children}
        </UsageAnalytics>
      </body>
    </html>
  );
}
