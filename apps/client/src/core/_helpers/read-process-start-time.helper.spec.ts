import { spawn } from "node:child_process";
import { once } from "node:events";
import { describe, expect, it } from "vitest";
import { readProcessStartTime } from "./read-process-start-time.helper.ts";

describe("readProcessStartTime", () => {
  it("reports the start time of another running process", async () => {
    const spawnedAt = Date.now();
    const child = spawn(
      process.execPath,
      ["-e", "setTimeout(() => {}, 30_000)"],
      {
        stdio: "ignore",
        windowsHide: true,
      },
    );

    try {
      await once(child, "spawn");
      const startedAt = await readProcessStartTime(child.pid as number);

      expect(startedAt).not.toBeNull();
      expect(Math.abs((startedAt as number) - spawnedAt)).toBeLessThan(3_000);
    } finally {
      child.kill();
    }
  });

  it("returns null for a process that does not exist", async () => {
    await expect(readProcessStartTime(2_000_000_000)).resolves.toBeNull();
  });
});
