import type { ReactElement, ReactNode } from "react";
import "./top-layer.css";

const showInTopLayer = (element: HTMLDivElement | null): void => {
  if (!element?.showPopover) return;
  element.popover = "manual";
  element.showPopover();
};

export function TopLayer({ children }: { children: ReactNode }): ReactElement {
  return (
    <div ref={showInTopLayer} className="m-top-layer">
      {children}
    </div>
  );
}
