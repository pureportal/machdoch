"use client";

import { Integrations } from "@pureportal/integrations-react";
import { useSearchParams } from "next/navigation";
import type { CloudRecipeSummary } from "@/lib/cloud-recipes";
import { CloudAuth } from "./cloud-auth";
import { RecipeList } from "./recipe-list";

export function IntegrationSettings({
  recipes,
  manage,
}: {
  recipes: CloudRecipeSummary[];
  manage: boolean;
}) {
  const search = useSearchParams();
  return (
    <div className="cloud-settings">
      <RecipeList catalog={recipes} />
      <CloudAuth locale="en">
        <Integrations
          search={`?${search.toString()}`}
          bearer
          organization={manage ? "manage" : "view"}
        />
      </CloudAuth>
    </div>
  );
}
