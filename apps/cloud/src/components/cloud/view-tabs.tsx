import type { ReactNode } from "react";
import { IntentLink } from "./intent-link";

export interface ViewTab<Id extends string = string> {
  id: Id;
  label: string;
  count?: number;
  href?: string;
  icon?: ReactNode;
}

export function ViewTabs<Id extends string>({
  label,
  tabs,
  current,
  onSelect,
}: {
  label: string;
  tabs: readonly ViewTab<Id>[];
  current: Id | null;
  onSelect?: (id: Id) => void;
}) {
  return (
    <nav className="cloud-view-tabs" aria-label={label} data-number-tabs="">
      {tabs.map((tab) => {
        const content = (
          <>
            {tab.icon}
            {tab.label}
            {tab.count !== undefined && (
              <span className={tab.count ? undefined : "invisible"}>
                {tab.count}
              </span>
            )}
          </>
        );
        return tab.href ? (
          <IntentLink
            key={tab.id}
            href={tab.href}
            aria-current={tab.id === current ? "page" : undefined}
          >
            {content}
          </IntentLink>
        ) : (
          <button
            key={tab.id}
            type="button"
            aria-pressed={tab.id === current}
            onClick={() => onSelect?.(tab.id)}
          >
            {content}
          </button>
        );
      })}
    </nav>
  );
}
