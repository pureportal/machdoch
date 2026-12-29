import { spawn } from "node:child_process";
import { once } from "node:events";
import { describe, expect, it } from "vitest";
import { readProcessStartTimes } from "./read-process-start-time.helper.ts";

const CLOCK_TOLERANCE_MS = 1_000;

describe("readProcessStartTimes", () => {
  it("reports running processes and leaves out missing ones", async () => {
    const spawnedAt = Date.now();
    const children = [1, 2].map(() =>
      spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"], {
        stdio: "ignore",
        windowsHide: true,
      }),
    );

    try {
      await Promise.all(children.map((child) => once(child, "spawn")));
      const runningAt = Date.now();
      const pids = children.map((child) => child.pid as number);
      const startTimes = await readProcessStartTimes([
        process.pid,
        2_000_000_000,
        ...pids,
      ]);

      expect(new Set(startTimes.keys())).toEqual(
        new Set([process.pid, ...pids]),
      );
      expect(startTimes.get(process.pid)).toBeLessThan(spawnedAt);
      for (const pid of pids) {
        expect(startTimes.get(pid)).toBeGreaterThan(
          spawnedAt - CLOCK_TOLERANCE_MS,
        );
        expect(startTimes.get(pid)).toBeLessThan(
          runningAt + CLOCK_TOLERANCE_MS,
        );
      }
    } finally {
      for (const child of children) child.kill();
    }
  }, 30_000);
});
