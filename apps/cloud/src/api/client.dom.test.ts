// @vitest-environment jsdom

import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { handleStepUp } from "./step-up";

let client: typeof import("./client");

beforeAll(async () => {
  const NodeRequest = Request;
  globalThis.Request = class extends NodeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(
        typeof input === "string" ? new URL(input, location.origin) : input,
        init,
      );
    }
  };
  client = await import("./client");
});

afterEach(() => {
  handleStepUp(null);
  vi.unstubAllGlobals();
});

const body = {
  title: "Triager",
  scope: "organization" as const,
  permissions: [],
};

it("retries a change once after step-up and stops when step-up is cancelled", async () => {
  const methods = { passkey: true, password: false, email: false };
  const keys: (string | null)[] = [];
  let calls = 0;
  const transport = vi.fn<typeof fetch>(async (input) => {
    keys.push((input as Request).headers.get("idempotency-key"));
    return ++calls === 1
      ? Response.json({ error: "step_up_required", methods }, { status: 403 })
      : Response.json({ id: "role-1" }, { status: 201 });
  });
  vi.stubGlobal("fetch", transport);
  const stepUp = vi.fn(async () => true);
  handleStepUp(stepUp);
  const { api, call } = client;
  await expect(call(api.POST("/roles", { body }))).resolves.toEqual({
    id: "role-1",
  });
  expect(stepUp).toHaveBeenCalledWith(methods);
  expect(transport).toHaveBeenCalledTimes(2);
  expect(keys[1]).toBe(keys[0]);

  calls = 0;
  transport.mockClear();
  handleStepUp(async () => false);
  await expect(call(api.POST("/roles", { body }))).rejects.toMatchObject({
    status: 403,
    code: "step_up_required",
  });
  expect(transport).toHaveBeenCalledTimes(1);
});
