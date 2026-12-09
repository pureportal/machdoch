import path from "node:path";
import type { NextConfig } from "next";

const pureportalWorkspaceRoot = path.resolve(import.meta.dirname, "../../..");
const scriptSources = ["'self'", "'unsafe-inline'"];
if (process.env.NODE_ENV === "development") scriptSources.push("'unsafe-eval'");

const securityHeaders = [
  { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
  {
    key: "Content-Security-Policy",
    value: `default-src 'self'; script-src ${scriptSources.join(" ")}; style-src 'self' 'unsafe-inline'; connect-src 'self' https://swetrix.pureportal.io; img-src 'self' data: blob:; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
  },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];

const nextConfig: NextConfig = {
  devIndicators: false,
  experimental: {
    workerThreads: true,
  },
  poweredByHeader: false,
  outputFileTracingRoot: pureportalWorkspaceRoot,
  turbopack: { root: pureportalWorkspaceRoot },
  serverExternalPackages: ["@pureportal/auth", "@pureportal/oauth"],
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      ...[
        "setup",
        "sign-in",
        "sign-in/action",
        "security",
        "authorize",
        "connect",
      ].map((page) => ({
        source: `/cloud/${page}`,
        headers: [
          {
            key: "Content-Security-Policy",
            value: securityHeaders
              .find((header) => header.key === "Content-Security-Policy")!
              .value.replace(" https://swetrix.pureportal.io", ""),
          },
        ],
      })),
      {
        source: "/instances/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: securityHeaders
              .find((header) => header.key === "Content-Security-Policy")!
              .value.replace("script-src", "script-src blob:")
              .replace(
                "connect-src 'self'",
                "connect-src 'self' wss://api.openai.com wss://generativelanguage.googleapis.com",
              ),
          },
        ],
      },
      {
        source: "/media-studio/:path*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          {
            key: "Content-Security-Policy",
            value: `default-src 'self'; script-src ${scriptSources.join(" ")}; style-src 'self' 'unsafe-inline'; connect-src 'self' https://swetrix.pureportal.io; img-src 'self' data: blob: https:; media-src 'self' blob: https:; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'`,
          },
        ],
      },
    ];
  },
};

export default nextConfig;
