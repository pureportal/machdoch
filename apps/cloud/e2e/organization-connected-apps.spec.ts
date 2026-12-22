import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

test("admins see and revoke the apps members connected to the organization", async ({
  page,
  baseURL,
}) => {
  const output = execFileSync(
    process.execPath,
    ["--import", "@oxc-node/core/register", "e2e/seed-organization-apps.ts"],
    {
      cwd: ROOT,
      env: { ...process.env, MACHDOCH_CLOUD_ORIGIN: baseURL },
      encoding: "utf8",
    },
  );
  const { cookie } = JSON.parse(output.slice(output.indexOf("{"))) as {
    cookie: string;
  };
  const [name, value] = cookie.split("=") as [string, string];
  await page
    .context()
    .addCookies([
      {
        name,
        value,
        url: baseURL!,
        secure: true,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

  await page.goto("/cloud/settings/organization-apps", {
    waitUntil: "networkidle",
  });
  const app = page.getByRole("group", { name: "Nightly sync" });
  await expect(app).toContainText("Robin Weber");
  await expect(app).toContainText("Tool calls in the last 30 days: 0");
  await app.getByRole("button", { name: "Remove access" }).click();
  await expect(app).toContainText(
    "The app can no longer access their account.",
  );
  await app.getByRole("button", { name: "Remove access" }).click();
  await expect(app).toHaveCount(0);
  await expect(page.getByText("None", { exact: true })).toBeVisible();
});
