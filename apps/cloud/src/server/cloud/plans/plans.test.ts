import { randomUUID } from "node:crypto";
import { billingApp } from "@pureportal/billing-catalog";
import { FakeHub, testKey } from "@pureportal/billing/testing";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { automationInputSchema } from "../../../lib/cloud-automation-contract";
import { planSlug } from "../../../lib/cloud-plan-contract";
import {
  productInputSchema,
  type ProductInput,
} from "../../../lib/cloud-release-contract";
import { pipelineInputSchema } from "../../../lib/cloud-release-pipeline-contract";
import { scheduleInputSchema } from "../../../lib/cloud-schedule-contract";
import { defaultOrganizationBrand } from "../../../lib/organization-brand";
import { SettingsCipher } from "../../settings-crypto";
import { createScheduleFixture } from "../automation/test-fixture";
import { createCloudRuntime, type CloudRuntime } from "../runtime";
import { createTestCloudDatabase, setTestPlan } from "../test-database";

const upgradeRequired = { status: 402, code: "entitlement_required" };
const origin = "https://cloud.example.test";

let database: Awaited<ReturnType<typeof createTestCloudDatabase>>;
let fixture: Awaited<ReturnType<typeof createScheduleFixture>>;

beforeAll(async () => {
  database = await createTestCloudDatabase();
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  fixture = await createScheduleFixture(database);
});
afterEach(async () => {
  await setTestPlan(database, "pro");
});

function createProject(name: string) {
  return fixture.runtime.projects.create(fixture.actor, randomUUID(), {
    name,
    teamId: fixture.teamId,
    description: "",
  });
}

function automation() {
  return automationInputSchema.parse({
    name: "Triage",
    teamId: fixture.teamId,
    trigger: { kind: "manual" },
    actions: [{ kind: "comment", body: "Checked" }],
  });
}

function schedule() {
  return scheduleInputSchema.parse({
    name: "Weekly review",
    teamId: fixture.teamId,
    action: {
      kind: "create-issue",
      issue: { teamId: fixture.teamId, title: "Review dependencies" },
    },
    recurrence: {
      kind: "interval",
      start: new Date(Date.now() - 3_600_000).toISOString(),
      everyMs: 60_000,
    },
    missed: "bounded_all",
    catchUpLimit: 3,
    lookbackHours: 1,
  });
}

function product(): ProductInput {
  return productInputSchema.parse({
    name: "Machdoch",
    key: "machdoch",
    website: "https://machdoch.app",
    hashtags: [],
    brand: {
      primary: "#6356cf",
      accent: "#7bc8ef",
      background: "#141519",
      foreground: "#eeedf2",
    },
    teamIds: [fixture.teamId],
  });
}

describe("projects", () => {
  it("counts open projects only and frees a place when one is completed", async () => {
    await setTestPlan(database, "free");
    const { runtime, actor } = fixture;
    await createProject("Second");
    const third = await createProject("Third");
    expect((await runtime.planning.workspace(actor)).plan).toEqual({
      features: [],
      moreProjects: false,
    });
    await expect(createProject("Fourth")).rejects.toMatchObject(
      upgradeRequired,
    );
    const { statusId: _, ...current } = await runtime.projects.get(
      actor,
      third.id,
    );
    await runtime.projects.update(actor, randomUUID(), third.id, {
      ...current,
      status: "completed",
    });
    await createProject("Fourth");
    const { statusId: __, ...completed } = await runtime.projects.get(
      actor,
      third.id,
    );
    await expect(
      runtime.projects.update(actor, randomUUID(), third.id, {
        ...completed,
        status: "active",
      }),
    ).rejects.toMatchObject(upgradeRequired);
    await setTestPlan(database, "plus");
    await createProject("Fifth");
  });
});

describe("automations", () => {
  it("needs Plus to create, enable and run", async () => {
    const { runtime, actor } = fixture;
    const existing = await runtime.automations.service.create(
      actor,
      randomUUID(),
      automation(),
    );
    await runtime.scheduleDispatcher.tick();
    const due = await runtime.schedules.create(actor, randomUUID(), schedule());
    await runtime.schedules.setEnabled(actor, randomUUID(), due.id, {
      revision: 1,
      enabled: true,
    });
    await database.engine.query(
      "UPDATE cloud_schedules SET next_at=$2 WHERE id=$1",
      [due.id, Date.now() - 1_000],
    );
    await setTestPlan(database, "free");
    await expect(
      runtime.automations.service.create(actor, randomUUID(), automation()),
    ).rejects.toMatchObject(upgradeRequired);
    await expect(
      runtime.schedules.create(actor, randomUUID(), schedule()),
    ).rejects.toMatchObject(upgradeRequired);
    expect(await runtime.scheduleDispatcher.tick()).toBe(0);
    const { revision } = await runtime.automations.service.get(
      actor,
      existing.id,
    );
    await runtime.automations.service.setEnabled(
      actor,
      randomUUID(),
      existing.id,
      {
        revision,
        enabled: false,
      },
    );
    await expect(
      runtime.automations.service.setEnabled(actor, randomUUID(), existing.id, {
        revision: revision + 1,
        enabled: true,
      }),
    ).rejects.toMatchObject(upgradeRequired);
    await setTestPlan(database, "plus");
    await runtime.automations.service.setEnabled(
      actor,
      randomUUID(),
      existing.id,
      {
        revision: revision + 1,
        enabled: true,
      },
    );
    expect(await runtime.scheduleDispatcher.tick()).toBe(1);
  });
});

describe("releases", () => {
  it("needs Pro to add products and pipelines", async () => {
    const { runtime, actor, teamId } = fixture;
    const pipeline = pipelineInputSchema.parse({
      name: "Web",
      teamIds: [teamId],
      repositoryId: null,
      paths: [],
      type: "continuous",
      source: "webhook",
      environments: ["production"],
    });
    await setTestPlan(database, "plus");
    await expect(
      runtime.releases.products.create(actor, randomUUID(), product()),
    ).rejects.toMatchObject(upgradeRequired);
    await expect(
      runtime.releases.pipelines.create(actor, randomUUID(), pipeline),
    ).rejects.toMatchObject(upgradeRequired);
    await setTestPlan(database, "pro");
    await runtime.releases.products.create(actor, randomUUID(), product());
    await runtime.releases.pipelines.create(actor, randomUUID(), pipeline);
  });
});

describe("branding", () => {
  it("needs Pro to change the look but not to rename or restore the default", async () => {
    const { runtime, actor } = fixture;
    const branded = {
      ...defaultOrganizationBrand,
      color: "#6ea8fe",
      signIn: true,
    };
    const save = async (name: string, brand: typeof branded) =>
      runtime.administration.updateOrganization(actor, randomUUID(), {
        revision: (await runtime.administration.get(actor)).organization
          .revision,
        name,
        brand,
        logoDark: null,
        logoLight: null,
      });
    await save("Northstar", branded);
    await setTestPlan(database, "plus");
    await save("Renamed", branded);
    await expect(
      save("Renamed", { ...branded, color: "#f39ad6" }),
    ).rejects.toMatchObject(upgradeRequired);
    await save("Renamed", { ...defaultOrganizationBrand, signIn: true });
    await expect(save("Renamed", branded)).rejects.toMatchObject(
      upgradeRequired,
    );
  });
});

describe("purchases", () => {
  let hub: FakeHub;
  let runtime: CloudRuntime;

  beforeEach(async () => {
    await database.engine.exec("DELETE FROM cloud_licence");
    await setTestPlan(database, "free");
    hub = new FakeHub({
      app: planSlug,
      signingKey: testKey("live-cloud-test"),
    });
    hub.completeAfterPolls = Number.POSITIVE_INFINITY;
    runtime = createCloudRuntime(database, origin, {
      credentialsCipher: new SettingsCipher(Buffer.alloc(32, 8)),
      billingHub: { hub: hub.hubClient(), keys: hub.keys },
    });
  });

  async function buyPro() {
    const { actor } = fixture;
    const checkout = await runtime.billing.checkout(
      actor,
      "machdoch.pro.monthly.v2",
    );
    const intent = hub.intents.get(checkout.intentId)!;
    const { entitlements, limits } = billingApp(planSlug).plans.pro!;
    hub.grant(intent.holderId, "pro", [...entitlements], { limits });
    intent.status = "completed";
    expect(
      await runtime.billing.checkoutStatus(actor, checkout.intentId),
    ).toMatchObject({ status: "completed" });
    return intent.holderId;
  }

  it("unlocks the server as soon as the checkout completes", async () => {
    const { actor } = fixture;
    expect(await runtime.billing.plan(actor)).toMatchObject({ plan: "free" });
    await buyPro();
    expect(await runtime.billing.plan(actor)).toMatchObject({
      plan: "pro",
      entitlements: ["loops", "releases", "branding"],
      limits: { "projects.count": null },
    });
    expect((await runtime.planning.workspace(actor)).plan).toEqual({
      features: ["loops", "releases", "branding"],
      moreProjects: true,
    });
  });

  it("keeps the plan during an outage and drops it once it is revoked", async () => {
    const { actor } = fixture;
    const holderId = await buyPro();
    hub.outage = true;
    expect(await runtime.billing.plan(actor)).toMatchObject({ plan: "pro" });
    hub.outage = false;
    hub.revoke(holderId);
    expect(await runtime.billing.plan(actor)).toMatchObject({ plan: "free" });
  });

  it("stores the hub credential encrypted", async () => {
    const holderId = await buyPro();
    const { rows } = await database.engine.query<{ credential: Uint8Array }>(
      "SELECT credential FROM cloud_licence",
    );
    expect(Buffer.from(rows[0]!.credential).toString("latin1")).not.toContain(
      hub.holders.get(holderId)!.credential,
    );
  });

  it("is limited to people who manage settings", async () => {
    const member = { ...fixture.actor, userId: randomUUID() };
    await database.engine.query(
      "INSERT INTO users (id,email,display_name) VALUES ($1,'member@example.test','Member')",
      [member.userId],
    );
    await database.engine.query(
      "INSERT INTO organization_members (organization_id,user_id,role) VALUES ($1,$2,'member')",
      [member.organizationId, member.userId],
    );
    await expect(runtime.billing.plan(member)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      runtime.billing.checkout(member, "machdoch.pro.monthly.v2"),
    ).rejects.toMatchObject({ status: 403 });
  });
});
