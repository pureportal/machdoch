import type { ReactElement, ReactNode } from "react";

export function StandaloneOnly({
  children,
}: {
  children: ReactNode;
}): ReactElement {
  return <div className="cloud-standalone-only">{children}</div>;
}
