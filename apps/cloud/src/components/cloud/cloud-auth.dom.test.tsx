// @vitest-environment jsdom

import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { browserAppearanceStorageKey } from "@machdoch/product-ui/appearance";
import {
  CloudAuth,
  CloudOrganizationAccess,
  CloudSignInAction,
} from "./cloud-auth";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = "";
  window.localStorage.clear();
});

it.each(["dark", "light"])("draws the sign-in in the %s app theme", (theme) => {
  window.localStorage.setItem(
    browserAppearanceStorageKey,
    JSON.stringify({ version: 1, theme }),
  );
  const { container } = render(<CloudAuth>Sign in</CloudAuth>);
  expect(container.querySelector(".pp-auth")?.getAttribute("data-mode")).toBe(
    theme,
  );
});

it("opens the destination the action page reports after a recovery link signs in", async () => {
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const path = new URL(String(input), "https://cloud.example.test")
        .pathname;
      requests.push(`${init?.method ?? "GET"} ${path}`);
      return path === "/auth/setup/recover"
        ? Response.json({ status: "signed_in" })
        : Response.json({ error: "not_found" }, { status: 404 });
    }),
  );
  window.location.hash = "#action=recover&token=operator-token";
  const assign = vi.fn();
  vi.stubGlobal("location", {
    origin: window.location.origin,
    hash: window.location.hash,
    assign,
  });
  render(<CloudSignInAction />);
  await waitFor(() => expect(assign).toHaveBeenCalledWith("/cloud/security"));
  expect(assign).toHaveBeenCalledTimes(1);
  expect(requests).toContain("POST /auth/setup/recover");
});

it("leaves members to the cloud members page on the access page", async () => {
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const path = new URL(String(input), "https://cloud.example.test")
        .pathname;
      requests.push(`${init?.method ?? "GET"} ${path}`);
      return path.endsWith("/invitations")
        ? Response.json({ invitations: [] })
        : Response.json({ error: "not_found" }, { status: 404 });
    }),
  );
  render(<CloudOrganizationAccess organizationId="org-1" />);
  await waitFor(() =>
    expect(requests).toEqual(
      expect.arrayContaining([
        "GET /auth/organizations/org-1/sso",
        "GET /auth/organizations/org-1/invitations",
      ]),
    ),
  );
  expect(requests.some((request) => request.includes("/members"))).toBe(false);
});
