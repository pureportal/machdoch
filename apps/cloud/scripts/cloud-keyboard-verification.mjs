import assert from "node:assert/strict";

const modalSelector = '[role="dialog"], [role="alertdialog"]';

async function focused(page) {
  return page.evaluate(() => {
    const element = document.activeElement;
    return {
      id: element?.id ?? "",
      text: element?.textContent?.trim() ?? "",
      inModal: !!element?.closest('[role="dialog"], [role="alertdialog"]'),
      inContent: !!element?.closest("#cloud-content"),
    };
  });
}

async function openPage(page, origin, path) {
  await page.goto(`${origin}${path}`, { waitUntil: "networkidle" });
  await page.locator("#cloud-content").waitFor();
}

async function closedModal(page) {
  await page.waitForFunction(
    (selector) => !document.querySelector(selector),
    modalSelector,
  );
}

async function verifyCommandPalette(page, { origin, issue }) {
  await openPage(page, origin, "/cloud/issues");
  const opener = page.getByRole("link", { name: issue.title, exact: true });
  await opener.focus();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command menu" });
  const input = palette.getByRole("combobox");
  await input.waitFor();
  await page.waitForFunction(() =>
    document.activeElement?.matches('[role="combobox"]'),
  );
  await page.keyboard.press("Escape");
  await closedModal(page);
  assert.equal((await focused(page)).text, issue.title);

  await page.keyboard.press("Control+k");
  await input.fill(issue.title);
  await page.keyboard.press("Enter");
  await page.waitForURL(`**/cloud/issues/${issue.id}`);
  await closedModal(page);

  await page.keyboard.press("Control+k");
  await input.fill("Preferences");
  await palette
    .getByRole("option", { name: "Preferences", exact: true, selected: true })
    .waitFor();
  await page.keyboard.press("Enter");
  await page.waitForURL("**/cloud/settings/preferences");
}

async function verifyGoTo(page, { origin }) {
  await openPage(page, origin, "/cloud/issues");
  await page.keyboard.press("g");
  await page.getByRole("status", { name: "Go to" }).waitFor();
  await page.keyboard.press("p");
  await page.waitForURL("**/cloud/projects");
  await page.getByRole("heading", { name: "Projects", exact: true }).waitFor();
}

async function verifyNumberTabs(page, { origin }) {
  await openPage(page, origin, "/cloud/projects");
  const views = page.getByRole("navigation", { name: "Project views" });
  await page.keyboard.press("2");
  await views.getByRole("button", { name: /^Active/, pressed: true }).waitFor();
  await page.keyboard.press("1");
  await views.getByRole("button", { name: /^All/, pressed: true }).waitFor();
}

async function verifySearch(page, { origin }) {
  await openPage(page, origin, "/cloud/projects");
  await page.keyboard.press("/");
  const search = page.getByRole("searchbox", { name: "Search projects" });
  await search.waitFor();
  await page.keyboard.type("g 2 zz");
  assert.equal(await search.inputValue(), "g 2 zz");
  await page.keyboard.press("Escape");
  assert.equal(await search.inputValue(), "");
  await page.keyboard.press("Escape");
  assert.notEqual(
    await search.evaluate((element) => element === document.activeElement),
    true,
  );
}

async function verifyListNavigation(page, { origin }) {
  await openPage(page, origin, "/cloud/issues");
  const items = page.locator("#cloud-content [data-list-item]");
  await items.first().waitFor();
  const position = () =>
    items.evaluateAll((elements) => elements.indexOf(document.activeElement));
  await page.mouse.move(0, 0);
  await page.keyboard.press("j");
  assert.equal(await position(), 0);
  await page.keyboard.press("j");
  assert.equal(await position(), 1);
  await page.keyboard.press("k");
  assert.equal(await position(), 0);
  await page.keyboard.press("ArrowDown");
  assert.equal(await position(), 1);
  const href = await items.nth(1).getAttribute("href");
  await page.keyboard.press("Enter");
  await page.waitForURL(`**${href}`);
}

async function verifyPropertyMenu(page, { origin, issue }) {
  await openPage(page, origin, `/cloud/issues/${issue.id}`);
  const priority = page.locator(
    '[data-issue-properties] [data-property="priority"]',
  );
  await priority.waitFor();
  const initial = await priority.innerText();
  const options = page.getByRole("option");
  const choose = async (label) => {
    await page.keyboard.press("p");
    await options.first().waitFor();
    const labels = await options.evaluateAll((elements) =>
      elements.map(
        (element) => element.querySelector(".cloud-menu-label")?.textContent,
      ),
    );
    const index = labels.findIndex((entry) => entry === label);
    const target = index === -1 ? 0 : index;
    await page.keyboard.press(String(target + 1));
    await options.first().waitFor({ state: "detached" });
    await priority.filter({ hasText: labels[target] }).waitFor();
    return labels[target];
  };
  const changed = await choose(initial === "Urgent" ? "Low" : "Urgent");
  assert.notEqual(changed, initial);
  await choose(initial);
}

async function verifyDialog(page, { origin }) {
  await openPage(page, origin, "/cloud/issues");
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New issue" });
  const title = dialog.getByLabel("Title", { exact: true });
  await title.waitFor();
  await page.waitForFunction(
    () => document.activeElement?.id === "issue-title",
  );
  const stops = await dialog
    .locator(
      "a[href], button:enabled, input:enabled, textarea:enabled, [tabindex='0']",
    )
    .count();
  for (let index = 0; index <= stops; index += 1) {
    await page.keyboard.press("Tab");
    assert.equal((await focused(page)).inModal, true, "Focus left the dialog.");
  }
  await page.keyboard.press("Escape");
  await closedModal(page);

  await page.keyboard.press("c");
  await title.fill("Created from the keyboard");
  await page.keyboard.press("Control+Enter");
  await closedModal(page);
  await page.waitForURL(/\/cloud\/issues\/[0-9a-f-]{36}$/u);
  await page
    .getByRole("textbox", { name: "Title", exact: true })
    .or(page.getByRole("heading", { name: "Created from the keyboard" }))
    .first()
    .waitFor();
}

async function verifyHelp(page, { origin }) {
  await openPage(page, origin, "/cloud/issues");
  await page.keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await help.getByRole("region", { name: "Go to" }).waitFor();
  await page.keyboard.press("Escape");
  await closedModal(page);
}

async function verifyFocusOrder(page, { origin }) {
  await openPage(page, origin, "/cloud/projects");
  await page.keyboard.press("Tab");
  assert.equal((await focused(page)).text, "Skip to content");
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => document.activeElement?.id === "cloud-content",
  );
  await page.keyboard.press("Tab");
  assert.equal((await focused(page)).inContent, true);
}

async function verifySettings(page, { origin }) {
  await openPage(page, origin, "/cloud/projects");
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  await page.waitForURL("**/cloud/settings/**");
  await page.getByRole("searchbox", { name: "Search settings" }).waitFor();
  await page.keyboard.press("/");
  await page.keyboard.type("branding");
  await page.keyboard.press("Enter");
  await page.waitForURL("**/cloud/settings/branding");
  const themes = page.getByRole("radiogroup", { name: "Preview theme" });
  await themes.getByRole("radio", { checked: true }).focus();
  await page.keyboard.press("ArrowRight");
  await themes.getByRole("radio", { name: "Light", checked: true }).waitFor();
  assert.equal((await focused(page)).text, "Light");
  await page.keyboard.press("Escape");
  await page.waitForURL("**/cloud/projects");
}

const verifications = {
  "command palette": verifyCommandPalette,
  "go-to shortcuts": verifyGoTo,
  "number tabs": verifyNumberTabs,
  "page search": verifySearch,
  "list navigation": verifyListNavigation,
  "numbered property menu": verifyPropertyMenu,
  "dialog focus and submit": verifyDialog,
  "shortcut help": verifyHelp,
  "focus order": verifyFocusOrder,
  "settings navigation": verifySettings,
};

export async function verifyCloudKeyboard(page, context) {
  for (const [name, verify] of Object.entries(verifications)) {
    await verify(page, context);
    console.log(`PASS ${name}`);
  }
}
