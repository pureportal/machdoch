import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "@pureportal/parity/playwright";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const PAGES = [
  "/cloud/issues",
  "/cloud/inbox",
  "/cloud/triage",
  "/cloud/projects",
  "/cloud/cycles",
  "/cloud/initiatives",
  "/cloud/roadmap",
  "/cloud/views",
  "/cloud/teams",
  "/cloud/pull-requests",
  "/cloud/reviews",
  "/cloud/tasks",
  "/cloud/chat",
  "/cloud/automations",
  "/cloud/loops",
  "/cloud/schedules",
  "/cloud/releases",
  "/cloud/pulse",
  "/cloud/activity",
  "/cloud/settings/preferences",
  "/cloud/settings/members",
  "/cloud/settings/issue-labels",
  "/settings/connected-apps",
  "/settings/access-tokens",
  "/settings/connect-agent",
  "/settings/webhooks",
];

function seededCookie(origin: string): { name: string; value: string } {
  const output = execFileSync(
    process.execPath,
    ["--import", "@oxc-node/core/register", "e2e/seed.ts"],
    {
      cwd: ROOT,
      env: { ...process.env, MACHDOCH_CLOUD_ORIGIN: origin },
      encoding: "utf8",
    },
  );
  const { cookie } = JSON.parse(output.slice(output.indexOf("{"))) as {
    cookie: string;
  };
  const [name, value] = cookie.split("=") as [string, string];
  return { name, value };
}

test("the signed-in UI uses only agent-reachable operations", async ({
  page,
  baseURL,
}) => {
  await page.context().addCookies([
    {
      ...seededCookie(baseURL!),
      url: baseURL!,
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);

  await page.goto("/cloud/issues", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "New issue" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Title", { exact: true }).fill("Ship webhooks");
  await dialog.getByRole("button", { name: "Create issue" }).click();
  await expect(page).toHaveURL(/\/cloud\/issues\/[0-9a-f-]+$/);
  await expect(page.getByText("Ship webhooks").first()).toBeVisible();

  await page.goto("/settings/access-tokens", { waitUntil: "networkidle" });
  await page.getByLabel("Name", { exact: true }).fill("Parity");
  await page.getByRole("button", { name: "Create token" }).click();
  await expect(page.getByLabel("Token", { exact: true })).toBeVisible();

  await page.goto("/settings/webhooks", { waitUntil: "networkidle" });
  await page
    .getByLabel("URL", { exact: true })
    .fill("https://hooks.example.com/machdoch-cloud");
  await page.getByRole("checkbox", { name: "An issue was created." }).check();
  await page.getByRole("button", { name: "Create webhook" }).click();
  await expect(
    page.getByLabel("Signing secret", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Deliveries" }).click();
  await expect(page.getByText("No deliveries yet.")).toBeVisible();

  for (const path of PAGES) {
    const response = await page.goto(path, { waitUntil: "networkidle" });
    expect(response?.status(), path).toBe(200);
  }
});
