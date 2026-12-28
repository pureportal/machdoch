export const planSlug = "machdoch";

export const planFeatures = ["loops", "releases", "branding"] as const;
export type PlanFeature = (typeof planFeatures)[number];

export interface CloudWorkspacePlan {
  features: PlanFeature[];
  moreProjects: boolean;
}
