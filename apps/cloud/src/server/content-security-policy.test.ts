import { describe, expect, it } from "vitest";
import { contentSecurityPolicy } from "./content-security-policy";

describe("content security policy", () => {
  it("allows blob images on instance pages for remote file previews", () => {
    expect(contentSecurityPolicy("/instances/desk", null)).toMatch(
      /img-src [^;]*\bblob:/u,
    );
  });

  it("allows live voice only on instance pages", () => {
    const instancePolicy = contentSecurityPolicy("/instances/desk", null);
    const defaultPolicy = contentSecurityPolicy("/cloud", null);

    expect(instancePolicy).toMatch(/script-src [^;]*\bblob:/u);
    expect(instancePolicy).toMatch(
      /connect-src [^;]*wss:\/\/api\.openai\.com/u,
    );
    expect(instancePolicy).toMatch(
      /connect-src [^;]*wss:\/\/generativelanguage\.googleapis\.com/u,
    );
    expect(defaultPolicy).not.toMatch(/script-src [^;]*\bblob:/u);
    expect(defaultPolicy).not.toContain("wss:");
  });

  it("lets only embedded tools appear in a frame", () => {
    expect(contentSecurityPolicy("/media-studio/index.html", null)).toContain(
      "frame-ancestors 'self'",
    );
    expect(contentSecurityPolicy("/cloud", null)).toContain(
      "frame-ancestors 'none'",
    );
  });

  it("allows the analytics server the operator chose and no other", () => {
    expect(
      contentSecurityPolicy("/cloud", "https://stats.example.com"),
    ).toContain("connect-src 'self' https://stats.example.com;");
    expect(contentSecurityPolicy("/cloud", null)).toContain(
      "connect-src 'self';",
    );
  });
});
