import assert from "node:assert/strict";
import { cloudBrowserFixture } from "./cloud-browser-fixture.mjs";
import { seedCloudDesign } from "./cloud-design-fixture.mjs";
import { verifyCloudKeyboard } from "./cloud-keyboard-verification.mjs";

const fixture = await cloudBrowserFixture();
try {
  const seeded = await seedCloudDesign(fixture);
  const page = await fixture.ownerContext.newPage();
  await verifyCloudKeyboard(page, {
    origin: fixture.origin,
    issue: seeded.issues[0],
  });
  assert.deepEqual(fixture.pageErrors, []);
} finally {
  await fixture.close();
}
