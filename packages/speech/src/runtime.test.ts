import assert from "node:assert/strict";
import test from "node:test";
import { createSpeechRuntime } from "./runtime.ts";

test("native speech failures reject with the backend message as an Error", async () => {
  const runtime = createSpeechRuntime(async () => { throw "The speech connection is missing."; });
  await assert.rejects(runtime.execute("settings", {}), (error: unknown) => error instanceof Error && error.message === "The speech connection is missing.");
});
