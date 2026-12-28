import path from "node:path";
import type { NextConfig } from "next";

const pureportalWorkspaceRoot = path.resolve(import.meta.dirname, "../../..");
const securityHeaders = [
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];

const nextConfig: NextConfig = {
  devIndicators: false,
  experimental: {
    staleTimes: { static: 30 },
    workerThreads: true,
  },
  poweredByHeader: false,
  outputFileTracingRoot: pureportalWorkspaceRoot,
  turbopack: { root: pureportalWorkspaceRoot },
  serverExternalPackages: [
    "@pureportal/ai",
    "@pureportal/api",
    "@pureportal/auth",
    "@pureportal/billing",
    "@pureportal/host",
    "@pureportal/oauth",
    "@pureportal/server",
    "@pureportal/webhooks",
  ],
  async rewrites() {
    return [
      { source: "/oauth/consent", destination: "/cloud/connect" },
      {
        source:
          "/settings/:section(connected-apps|access-tokens|connect-agent|webhooks|integrations)",
        destination: "/cloud/settings/:section",
      },
      {
        source: "/settings/integrations/add",
        destination: "/cloud/settings/integrations",
      },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        source: "/((?!_next/static/).*)",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
        ],
      },
      {
        source: "/media-studio/:path*",
        headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }],
      },
    ];
  },
};

export default nextConfig;
