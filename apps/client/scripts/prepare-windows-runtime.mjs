import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { prepareWindowsRuntime } from "./windows-runtime.mjs";

if (process.platform === "win32") {
  const { windowsRuntime } = JSON.parse(
    await readFile(
      new URL("windows-runtime-assets.json", import.meta.url),
      "utf8",
    ),
  );
  await prepareWindowsRuntime(
    windowsRuntime,
    resolve(import.meta.dirname, "../src-tauri/resources"),
    resolve(
      import.meta.dirname,
      "../src-tauri/resources/windows-runtime-legal",
    ),
    resolve(import.meta.dirname, "../../../LICENSE.md"),
  );
}
