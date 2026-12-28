import { Sparkles } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { holderCan, type PermissionHolder } from "@/lib/cloud-permissions";
import { settingsHref } from "@/lib/settings-navigation";

export function UpgradeLink({ actor }: { actor: PermissionHolder }) {
  if (!holderCan(actor, "settings.manage"))
    return (
      <p className="cloud-automation-muted">Ask an administrator to upgrade.</p>
    );
  return (
    <Button asChild>
      <Link href={settingsHref("plan")}>
        <Sparkles />
        Upgrade
      </Link>
    </Button>
  );
}
