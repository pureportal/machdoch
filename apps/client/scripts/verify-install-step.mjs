import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const harness = pathToFileURL(
  path.resolve(
    process.argv[2] ?? "apps/client/dist/install-step-verification/index.html",
  ),
).href;
const browser = await chromium.launch({
  channel: "msedge",
  headless: true,
  args: ["--allow-file-access-from-files"],
});
const errors = [];

const openPage = async (url) => {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
  });
  page.setDefaultTimeout(15_000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  const dialog = page.getByRole("dialog", { name: "Components" });
  const activity = dialog.getByRole("region", { name: "Activity" });
  return {
    page,
    dialog,
    activity,
    row: (id) => dialog.locator(`[data-component="${id}"]`),
    state: (id, value) =>
      dialog
        .locator(`[data-component="${id}"][data-state="${value}"]`)
        .waitFor(),
    category: (name) =>
      dialog
        .getByRole("navigation", { name: "Categories" })
        .getByRole("button", { name: new RegExp(`^${name}`) }),
    summary: (text) =>
      activity.getByRole("status").filter({ hasText: text }).waitFor(),
  };
};

const verifyFirstRun = async () => {
  const { page, dialog, activity, row, state, category, summary } =
    await openPage(harness);
  const confirmations = [];
  page.on("dialog", (prompt) => {
    confirmations.push(prompt.message());
    void prompt.accept();
  });
  await dialog.waitFor();
  assert.ok((await dialog.boundingBox()).width > 960, "the dialog is narrow");

  await dialog.getByRole("button", { name: "Skip" }).waitFor();
  assert.equal(await dialog.locator("[data-component]").count(), 2);
  assert.ok(
    await row("speech-whisper-base").getByRole("checkbox").isChecked(),
    "recommended components are not selected",
  );
  await summary("2 components · 96 MB");

  const size = await dialog.boundingBox();
  await category("All").click();
  assert.equal(
    await row("model-hy-mt3-7b").getByRole("checkbox").isChecked(),
    false,
  );
  await row("model-hy-mt3-7b").getByText("Slower on this GPU").waitFor();

  const search = dialog.getByRole("searchbox", { name: "Search components" });
  await search.fill("upscaling");
  await row("model-alpha").waitFor();
  assert.equal(await row("speech-whisper-base").count(), 0);
  await search.fill("nothing like this");
  await dialog.getByText("No matching components").waitFor();
  assert.deepEqual(await dialog.boundingBox(), size, "the dialog resized");
  await search.fill("");

  await row("runtime-onnx-directml").getByRole("checkbox").uncheck();
  await summary("1 component · 60 MB");
  await row("model-alpha").getByText("Alpha upscaler").click();
  await summary("3 components · 100 MB");
  const required = row("runtime-onnx-directml").getByRole("checkbox");
  assert.ok(await required.isChecked());
  assert.ok(await required.isDisabled());
  await row("runtime-onnx-directml")
    .getByText("Needed by Alpha upscaler")
    .waitFor();

  await row("model-broken")
    .getByTestId("component-problem")
    .filter({ hasText: "HTTP 404" })
    .waitFor();
  await row("model-broken").getByRole("button", { name: "Retry" }).click();
  await state("model-broken", "complete");

  await row("speech-whisper-base")
    .getByRole("button", { name: "Whisper base details" })
    .click();
  await row("speech-whisper-base").getByRole("button", { name: "MIT" }).click();
  await dialog
    .getByLabel("Whisper base license")
    .filter({ hasText: "Full license text for speech-whisper-base." })
    .waitFor();

  const footer = await activity.boundingBox();
  await dialog.getByRole("button", { name: "Install", exact: true }).click();
  await dialog.getByRole("button", { name: "Done" }).waitFor();
  await summary("active");
  assert.deepEqual(
    await activity.boundingBox(),
    footer,
    "the footer moved while installing",
  );
  await row("speech-whisper-base")
    .getByTestId("component-problem")
    .filter({ hasText: "Retrying" })
    .waitFor();

  await activity.getByRole("button", { name: "Pause all" }).click();
  await summary("paused");
  await state("runtime-onnx-directml", "paused");
  await category("Downloads").click();
  await row("runtime-onnx-directml")
    .getByRole("button", { name: "ONNX Runtime DirectML details" })
    .click();
  await row("runtime-onnx-directml")
    .getByRole("button", { name: "Resume DirectML.dll" })
    .click();
  await activity.getByRole("button", { name: "Resume all" }).click();
  await summary(/\/s · .* left/);
  await category("Installed").click();
  await state("runtime-onnx-directml", "complete");
  await state("speech-whisper-base", "complete");
  await state("model-alpha", "complete");

  await category("Runtimes").click();
  const mediaRuntime = row("runtime-media-python");
  await mediaRuntime.getByRole("checkbox").check();
  await summary("1 component · 20 MB download · 120 MB on disk");
  await dialog.getByRole("button", { name: "Install", exact: true }).click();
  await state("runtime-media-python", "preparing");
  await mediaRuntime
    .getByRole("button", { name: "Pause Media runtime" })
    .click();
  await state("runtime-media-python", "paused");
  await summary("1 paused");
  await mediaRuntime
    .getByRole("button", { name: "Resume Media runtime" })
    .click();
  await state("runtime-media-python", "complete");

  await row("runtime-onnx-directml")
    .getByRole("button", { name: "Delete ONNX Runtime DirectML" })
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
};

const verifySettings = async () => {
  const { page, dialog, row, summary } = await openPage(`${harness}?settings`);
  const manage = page.getByRole("button", { name: "Manage components" });
  await page.getByText("None installed").waitFor();
  for (const close of [
    () => dialog.getByRole("button", { name: "Done" }).click(),
    () => page.keyboard.press("Escape"),
  ]) {
    await manage.click();
    await dialog.waitFor();
    assert.equal(await dialog.locator("input:checked").count(), 0);
    await close();
    await dialog.waitFor({ state: "detached" });
    assert.ok(
      await page.getByRole("dialog", { name: "Settings" }).isVisible(),
      "closing the components dialog closed settings",
    );
  }
  await manage.click();
  await row("speech-whisper-base").getByRole("checkbox").check();
  await summary("1 component · 60 MB");
  await dialog.getByRole("button", { name: "Install", exact: true }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await page.getByText("1 installed · 60 MB").waitFor();

  await manage.click();
  await row("model-hunyuan3d-2mv").getByRole("checkbox").check();
  await summary("2 components · 20 MB");
  const install = dialog.getByRole("button", { name: "Install", exact: true });
  const licenses = page.getByRole("dialog", { name: "Accept licenses" });
  await install.click();
  await licenses
    .getByLabel("Hunyuan3D-2mv license")
    .filter({ hasText: "Full license text for model-hunyuan3d-2mv." })
    .waitFor();
  const size = await licenses.boundingBox();
  await licenses.getByRole("button", { name: /^NVIDIA CUDA 12/ }).click();
  await licenses
    .getByLabel("NVIDIA CUDA 12 and cuDNN 9 license")
    .filter({ hasText: "Full license text for runtime-cuda." })
    .waitFor();
  assert.deepEqual(
    await licenses.boundingBox(),
    size,
    "the license dialog resized",
  );
  if (process.env.MACHDOCH_SCREENSHOTS)
    await page.screenshot({
      path: path.join(process.env.MACHDOCH_SCREENSHOTS, "licenses.png"),
    });
  const starts = () =>
    page.evaluate(
      () =>
        globalThis.__installCalls.filter((call) => call === "install_start")
          .length,
    );
  const started = await starts();
  await licenses.getByRole("button", { name: "Cancel" }).click();
  await licenses.waitFor({ state: "detached" });
  await summary("2 components · 20 MB");
  assert.equal(await starts(), started, "cancelling started the install");

  await install.click();
  await licenses.getByRole("button", { name: "Accept and install" }).click();
  await licenses.waitFor({ state: "detached" });
  await row("model-hunyuan3d-2mv")
    .and(dialog.locator('[data-state="complete"]'))
    .waitFor();
  await row("runtime-cuda")
    .and(dialog.locator('[data-state="complete"]'))
    .waitFor();
  const calls = await page.evaluate(() => globalThis.__installCalls);
  assert.ok(!calls.includes("install_finish_setup"));
};

const results = await Promise.allSettled([verifyFirstRun(), verifySettings()]);
await browser.close();
for (const result of results)
  if (result.status === "rejected") throw result.reason;
assert.deepEqual(errors, []);
console.log("Install step verification passed");
