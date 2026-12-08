import type { JSX, ReactNode } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import { useEntitlement, type PaidEntitlement } from "./plan-runtime";

export const UpgradePrompt = ({
  onUpgrade,
  className,
}: {
  onUpgrade: () => void;
  className?: string;
}): JSX.Element => (
  <div
    className={cn(
      "flex min-h-0 min-w-0 flex-1 items-center justify-center p-6",
      className,
    )}
  >
    <Button
      type="button"
      onClick={onUpgrade}
      className="bg-sky-600 px-5 text-white hover:bg-sky-700"
    >
      Upgrade
    </Button>
  </div>
);

export const UpgradeGate = ({
  entitlement,
  onUpgrade,
  className,
  children,
}: {
  entitlement: PaidEntitlement;
  onUpgrade: () => void;
  className?: string;
  children: ReactNode;
}): JSX.Element | null => {
  const granted = useEntitlement(entitlement);
  if (granted === null) return null;
  return granted ? (
    <>{children}</>
  ) : (
    <UpgradePrompt onUpgrade={onUpgrade} className={className} />
  );
};
