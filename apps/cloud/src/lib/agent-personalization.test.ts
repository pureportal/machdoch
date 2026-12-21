import { describe, expect, it } from "vitest";
import { allowedRepositoriesSchema } from "./agent-personalization";
import { handoffModel, handoffWhere } from "./agent-handoff";

describe("allowedRepositoriesSchema", () => {
  it("accepts repository IDs only", () => {
    expect(
      allowedRepositoriesSchema.safeParse({ repositoryIds: ["main"] }).success,
    ).toBe(false);
  });
});

describe("handoff defaults", () => {
  const options = {
    profiles: [
      { id: "pool", name: "Pool", target: "client-linux" as const },
      { id: "sandbox", name: "Sandbox", target: "cloud" as const },
    ],
    devices: [{ id: "laptop", name: "Laptop", profileId: "devices" }],
  };

  it("preselects where a handoff runs from the personal placement", () => {
    expect(handoffWhere(null, options)).toBe("automatic");
    expect(handoffWhere("automatic", options)).toBe("automatic");
    expect(handoffWhere("sandbox", options)).toBe("profile:sandbox");
    expect(handoffWhere("runner_pool", options)).toBe("profile:pool");
    expect(handoffWhere("client", options)).toBe("device:laptop");
    expect(handoffWhere("client", { ...options, devices: [] })).toBe(
      "automatic",
    );
    expect(handoffWhere("sandbox", { ...options, profiles: [] })).toBe(
      "automatic",
    );
  });

  it("preselects the personal model when the harness offers it", () => {
    expect(handoffModel("b", ["a", "b"], "turn")).toBe("b");
    expect(handoffModel("c", ["a", "b"], "turn")).toBe("a");
    expect(handoffModel(null, [], "turn")).toBe("turn");
  });
});
