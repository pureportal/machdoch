"use client";

import { Integrations } from "@pureportal/integrations-react";
import { useSearchParams } from "next/navigation";
import { CloudAuth } from "./cloud-auth";
import { RecipeList } from "./recipe-list";

export function IntegrationSettings({ manage }: { manage: boolean }) {
  const search = useSearchParams();
  return (
    <div className="cloud-settings">
      <CloudAuth locale="en">
        <Integrations
          search={`?${search.toString()}`}
          bearer
          organization={manage ? "manage" : "view"}
        />
      </CloudAuth>
      <RecipeList />
    </div>
  );
}
