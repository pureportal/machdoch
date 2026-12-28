import {
  freeSnapshot,
  getLimit,
  type EntitlementSnapshot,
} from "@pureportal/billing";
import {
  planFeatures,
  planSlug,
  type CloudWorkspacePlan,
  type PlanFeature,
} from "../../../lib/cloud-plan-contract";
import { CloudError } from "../access";
import type { CloudSql } from "../database";

export async function readPlan(sql: CloudSql): Promise<EntitlementSnapshot> {
  const row = (
    await sql.query<
      Pick<
        EntitlementSnapshot,
        "plan" | "entitlements" | "limits" | "validUntil"
      > &
        Record<string, unknown>
    >(
      'SELECT plan,entitlements,limits,valid_until AS "validUntil" FROM cloud_plan WHERE valid_until>now()',
    )
  ).rows[0];
  return row ? { app: planSlug, seats: 1, ...row } : freeSnapshot(planSlug);
}

export async function writePlan(
  sql: CloudSql,
  snapshot: EntitlementSnapshot,
): Promise<void> {
  if (!snapshot.validUntil) {
    await sql.query("DELETE FROM cloud_plan");
    return;
  }
  await sql.query(
    `INSERT INTO cloud_plan (plan,entitlements,limits,valid_until) VALUES ($1,$2,$3,$4)
     ON CONFLICT (id) DO UPDATE SET plan=excluded.plan,entitlements=excluded.entitlements,limits=excluded.limits,valid_until=excluded.valid_until`,
    [
      snapshot.plan,
      snapshot.entitlements,
      JSON.stringify(snapshot.limits),
      snapshot.validUntil,
    ],
  );
}

export async function planIncludes(
  sql: CloudSql,
  feature: PlanFeature,
): Promise<boolean> {
  return (await readPlan(sql)).entitlements.includes(feature);
}

function upgradeRequired(message: string): CloudError {
  return new CloudError(402, "entitlement_required", message);
}

export async function requirePlanFeature(
  sql: CloudSql,
  feature: PlanFeature,
): Promise<void> {
  if (!(await planIncludes(sql, feature)))
    throw upgradeRequired("Upgrade to use this feature.");
}

async function hasProjectCapacity(
  sql: CloudSql,
  plan: EntitlementSnapshot,
): Promise<boolean> {
  const limit = getLimit(planSlug, plan, "projects.count");
  if (limit === null) return true;
  const open = (
    await sql.query<{ count: number }>(
      "SELECT count(*)::integer AS count FROM cloud_projects WHERE status NOT IN ('completed','canceled')",
    )
  ).rows[0]!.count;
  return open < limit;
}

export async function requireProjectCapacity(sql: CloudSql): Promise<void> {
  if (!(await hasProjectCapacity(sql, await readPlan(sql))))
    throw upgradeRequired("Upgrade to add more projects.");
}

export async function readWorkspacePlan(
  sql: CloudSql,
): Promise<CloudWorkspacePlan> {
  const plan = await readPlan(sql);
  return {
    features: planFeatures.filter((feature) =>
      plan.entitlements.includes(feature),
    ),
    moreProjects: await hasProjectCapacity(sql, plan),
  };
}
