import path from "node:path";
import { REALTIME_TRANSCRIPTION_ORIGINS } from "@pureportal/ai";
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
  serverExternalPackages: [
    "@pureportal/ai",
    "@pureportal/api",
    "@pureportal/auth",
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
      ...[
        "/cloud/setup",
        "/cloud/sign-in",
        "/cloud/sign-in/action",
        "/cloud/security",
        "/cloud/connect",
        "/oauth/consent",
      ].map((page) => ({
        source: page,
        headers: [
          {
            key: "Content-Security-Policy",
            value: securityHeaders
              .find((header) => header.key === "Content-Security-Policy")!
              .value.replace(" https://swetrix.pureportal.io", "")
              .replace(
                "img-src 'self' data: blob:",
                page === "/cloud/connect" || page === "/oauth/consent"
                  ? "img-src 'self' data: blob: https:"
                  : "img-src 'self' data: blob:",
              ),
          },
        ],
      })),
      ...[
        "/settings/integrations",
        "/settings/integrations/add",
        "/cloud/settings/integrations",
      ].map((page) => ({
        source: page,
        headers: [
          {
            key: "Content-Security-Policy",
            value: securityHeaders
              .find((header) => header.key === "Content-Security-Policy")!
              .value.replace(
                "img-src 'self' data: blob:",
                "img-src 'self' data: blob: https:",
              ),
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
                `connect-src 'self' ${Object.values(REALTIME_TRANSCRIPTION_ORIGINS).join(" ")}`,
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
