import { describe, expect, it } from "vitest";
import { createNativeObjective } from "./native-objective.js";

describe("native goal objective", () => {
  it("adds the user's messages and the next step", () => {
    expect(
      createNativeObjective({
        objective: "Ship it",
        guidance: ["Skip the docs."],
        nextStep: "Run the tests.",
        limit: 4_000,
      }),
    ).toBe(
      "Ship it\n\nMessages from the user since, which override the goal where they change it:\n- Skip the docs.\n\nNext step from the last check: Run the tests.",
    );
  });

  it("shortens a long goal but keeps the messages and the next step", () => {
    const objective = createNativeObjective({
      objective: "x".repeat(8_000),
      guidance: ["Skip the docs."],
      nextStep: "Run the tests.",
      limit: 4_000,
    });
    expect(objective.length).toBeLessThanOrEqual(4_000);
    expect(objective).toContain("Skip the docs.");
    expect(objective).toContain("Run the tests.");
    expect(objective).toContain("The complete goal");
  });
});
