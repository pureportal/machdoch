import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const page_ = path.resolve(
  process.argv[2] ?? "apps/client/dist/install-step-verification/index.html",
);
const browser = await chromium.launch({
  channel: "msedge",
  headless: true,
  args: ["--allow-file-access-from-files"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(15_000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const confirmations = [];
page.on("dialog", (dialog) => {
  confirmations.push(dialog.message());
  void dialog.accept();
});
await page.goto(pathToFileURL(page_).href);

const dialog = page.getByRole("dialog", { name: "Install components" });
await dialog.waitFor();
for (const group of ["Speech", "Runtimes", "Models"])
  await dialog.getByRole("region", { name: group }).waitFor();
const row = (id) => dialog.locator(`[data-component="${id}"]`);
const state = (id, value) =>
  row(id)
    .locator(":scope > div")
    .first()
    .locator(`[data-state="${value}"]`)
    .waitFor();
const activity = dialog.getByRole("region", { name: "Activity" });

await dialog.getByRole("button", { name: "Skip" }).waitFor();
await row("model-hy-mt3-7b").locator('[data-fit="needs-offloading"]').waitFor();
assert.equal(
  await row("model-hy-mt3-7b").getByRole("checkbox").isChecked(),
  false,
);
assert.equal(
  await row("speech-whisper-base").getByRole("checkbox").isChecked(),
  true,
);
await page
  .getByTestId("install-space")
  .filter({ hasText: "96 MB required" })
  .waitFor();

const search = dialog.getByRole("searchbox", { name: "Search components" });
await search.fill("upscaler");
await row("model-alpha").waitFor();
assert.equal(await row("speech-whisper-base").count(), 0);
await search.fill("nothing like this");
await dialog.getByText("No matching components").waitFor();
await search.fill("");
await row("speech-whisper-base").waitFor();

await row("runtime-onnx-directml").getByRole("checkbox").uncheck();
await page
  .getByTestId("install-space")
  .filter({ hasText: "60 MB required" })
  .waitFor();
await row("model-alpha").getByRole("checkbox").check();
await page
  .getByTestId("install-space")
  .filter({ hasText: "100 MB required" })
  .waitFor();

await row("model-broken")
  .getByTestId("component-problem")
  .filter({ hasText: "HTTP 404" })
  .waitFor();
await row("model-broken").getByRole("button", { name: "Retry" }).click();
await state("model-broken", "complete");

await row("speech-whisper-base").getByRole("button", { name: "MIT" }).click();
await dialog
  .getByLabel("Whisper base license")
  .filter({ hasText: "Full license text for speech-whisper-base." })
  .waitFor();

await dialog.getByRole("button", { name: "Install selected" }).click();
await dialog.getByRole("button", { name: "Done" }).waitFor();
await activity.getByRole("status").filter({ hasText: "active" }).waitFor();
await row("speech-whisper-base")
  .getByTestId("component-problem")
  .filter({ hasText: "Retrying" })
  .waitFor();

await activity.getByRole("button", { name: "Pause all" }).click();
await activity.getByRole("status").filter({ hasText: "paused" }).waitFor();
await state("runtime-onnx-directml", "paused");
await row("runtime-onnx-directml")
  .getByRole("button", { name: "Files" })
  .click();
await row("runtime-onnx-directml")
  .locator('[data-file="runtimes/onnxruntime-directml/DirectML.dll"]')
  .getByRole("button", { name: "Resume" })
  .click();
await activity.getByRole("button", { name: "Resume all" }).click();
await activity
  .getByRole("status")
  .filter({ hasText: /\/s · .* left/ })
  .waitFor();

await state("runtime-onnx-directml", "complete");
await state("speech-whisper-base", "complete");
await state("model-alpha", "complete");
await activity.waitFor({ state: "detached" });

await row("runtime-media-python")
  .getByRole("button", { name: "Install" })
  .click();
await state("runtime-media-python", "preparing");
await row("runtime-media-python")
  .getByRole("button", { name: "Pause" })
  .click();
await state("runtime-media-python", "paused");
await activity.getByRole("status").filter({ hasText: "1 paused" }).waitFor();
await row("runtime-media-python")
  .getByRole("button", { name: "Resume" })
  .click();
await state("runtime-media-python", "complete");

await row("runtime-onnx-directml")
  .getByRole("button", { name: "Delete" })
  .click();
await state("runtime-onnx-directml", "missing");
assert.match(
  confirmations.at(-1) ?? "",
  /Delete ONNX Runtime DirectML \(36 MB\).*Alpha upscaler will stop working/,
);

await dialog.getByRole("button", { name: "Done" }).click();
await dialog.waitFor({ state: "detached" });
const calls = await page.evaluate(() => globalThis.__installCalls);
for (const command of [
  "install_start",
  "install_pause",
  "install_resume",
  "install_repair",
  "install_delete",
  "install_license",
  "install_finish_setup",
])
  assert.ok(calls.includes(command), `${command} was not called`);
const settings = await browser.newPage({
  viewport: { width: 1280, height: 700 },
});
settings.setDefaultTimeout(15_000);
settings.on("pageerror", (error) => errors.push(error.message));
await settings.goto(`${pathToFileURL(page_).href}?settings`);
const panel = settings.getByLabel("Components", { exact: true });
await panel.getByRole("button", { name: "Install selected" }).click();
const settingsActivity = panel.getByRole("region", { name: "Activity" });
await settingsActivity
  .getByRole("status")
  .filter({ hasText: "2 active · 0 KB of 96 MB" })
  .waitFor();
await panel
  .getByRole("button", { name: "Verify all" })
  .scrollIntoViewIfNeeded();
const viewport = await settings
  .locator("[data-slot=scroll-area-viewport]")
  .boundingBox();
const pinned = await settingsActivity.boundingBox();
assert.ok(viewport && pinned, "the settings activity bar is not rendered");
assert.ok(
  Math.abs(pinned.y - viewport.y) <= 1,
  `the activity bar is ${pinned.y - viewport.y}px from the top of the settings view`,
);
if (process.env.INSTALL_STEP_SCREENSHOT)
  await settings.screenshot({ path: process.env.INSTALL_STEP_SCREENSHOT });

assert.deepEqual(errors, []);
await browser.close();
console.log("Install step verification passed");
