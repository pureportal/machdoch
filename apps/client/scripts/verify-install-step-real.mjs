import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const [harness, bridge, moveTo] = process.argv.slice(2);
assert.ok(
  harness && bridge && moveTo,
  "usage: <index.html> <bridge url> <move folder>",
);

const browser = await chromium.launch({
  channel: "msedge",
  headless: true,
  args: ["--allow-file-access-from-files", "--disable-web-security"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(120_000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const confirmations = [];
page.on("dialog", (dialog) => {
  confirmations.push(dialog.message());
  void dialog.accept();
});
const query = new URLSearchParams({ bridge, folder: moveTo });
await page.goto(`${pathToFileURL(path.resolve(harness)).href}?${query}`);

const dialog = page.getByRole("dialog", { name: "Install components" });
await dialog.waitFor();
const row = (id) => dialog.locator(`[data-component="${id}"]`);
const state = (id, value) =>
  row(id)
    .locator(":scope > div")
    .first()
    .locator(`[data-state="${value}"]`)
    .waitFor();
const search = dialog.getByRole("searchbox", { name: "Search components" });
const step = (label) => console.log(`${new Date().toISOString()} ${label}`);

await dialog.getByRole("button", { name: "Skip" }).waitFor();
assert.ok((await dialog.locator("[data-component]").count()) > 40);
step("real component list loaded");

await search.fill("Whisper tiny");
await row("speech-whisper-tiny")
  .getByRole("button", { name: "Install" })
  .click();
await dialog
  .getByRole("region", { name: "Activity" })
  .getByRole("status")
  .waitFor();
await state("speech-whisper-tiny", "complete");
await search.fill("Vulkan");
await state("runtime-vulkan-loader", "complete");
step("whisper tiny and its Vulkan requirement installed");

await search.fill("Real-ESRGAN");
const upscale = row("model-workflow-upscale");
await upscale.getByRole("button", { name: "Install" }).click();
await state("model-workflow-upscale", "downloading");
await upscale.getByRole("button", { name: "Pause" }).click();
await state("model-workflow-upscale", "paused");
await upscale.getByRole("button", { name: "Resume" }).click();
await state("model-workflow-upscale", "complete");
step("upscaler paused, resumed and verified");

await dialog.getByRole("button", { name: "Change" }).click();
await dialog
  .getByRole("region", { name: "Storage location" })
  .getByText(moveTo, { exact: true })
  .waitFor();
await state("model-workflow-upscale", "complete");
assert.ok(
  existsSync(path.join(moveTo, "models/workflow/upscale/RealESRGAN_x4.pth")),
);
step("components moved to the new folder");

await search.fill("Whisper tiny");
await row("speech-whisper-tiny")
  .getByRole("button", { name: "Delete" })
  .click();
await state("speech-whisper-tiny", "missing");
assert.match(confirmations.at(-1) ?? "", /^Delete Whisper tiny \(/i);
assert.ok(!existsSync(path.join(moveTo, "speech/whisper/ggml-tiny-q5_1.bin")));
step("whisper tiny deleted");

const license = path.join(moveTo, "models/workflow/upscale/LICENSE.txt");
const original = readFileSync(license);
writeFileSync(license, "tampered");
await search.fill("Real-ESRGAN");
await dialog.getByRole("button", { name: "Verify all" }).click();
await state("model-workflow-upscale", "corrupt");
await upscale
  .getByTestId("component-problem")
  .filter({ hasText: "checksum" })
  .waitFor();
await upscale.getByRole("button", { name: "Repair" }).click();
await state("model-workflow-upscale", "complete");
assert.deepEqual(readFileSync(license), original);
step("tampered file detected by Verify all and repaired");

await search.fill("Hy-MT3 1.8B");
const translator = row("model-hy-mt3-1.8b");
await translator.getByRole("button", { name: "Install" }).click();
await state("model-hy-mt3-1.8b", "downloading");
await translator.getByRole("button", { name: "Cancel" }).click();
await state("model-hy-mt3-1.8b", "missing");
const translatorFolder = path.join(moveTo, "models/hy-mt3-1.8b");
const leftovers = existsSync(translatorFolder)
  ? readdirSync(translatorFolder).filter((name) => name.endsWith(".part"))
  : [];
assert.deepEqual(leftovers, []);
step("large real download cancelled without leftovers");

const inside = path.join(moveTo, "inside");
const retry = new URLSearchParams({ bridge, folder: inside });
await page.goto(`${pathToFileURL(path.resolve(harness)).href}?${retry}`);
await dialog.getByRole("button", { name: "Change" }).click();
await dialog
  .getByRole("alert")
  .filter({ hasText: "outside the current component folder" })
  .waitFor();
await dialog
  .getByRole("region", { name: "Storage location" })
  .getByText(moveTo, { exact: true })
  .waitFor();
step("moving into the current folder is refused with a message");

await search.fill("");
await dialog.getByRole("button", { name: "Done" }).click();
await dialog.waitFor({ state: "detached" });
assert.deepEqual(errors, []);
await fetch(bridge, {
  method: "POST",
  body: JSON.stringify({ command: "bridge_stop" }),
});
await browser.close();
console.log("Real install UI verification passed");
