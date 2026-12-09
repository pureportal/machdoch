// @vitest-environment jsdom

import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CloudSignInAction } from "./cloud-auth";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = "";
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
