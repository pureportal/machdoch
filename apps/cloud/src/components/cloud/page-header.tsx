"use client";

import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { createContext, useContext, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { IntentLink } from "./intent-link";
import { useShortcuts } from "./keyboard/shortcut-provider";
import type { NavigationSection } from "./navigation";

const SectionContext = createContext<NavigationSection | null>(null);

export function SectionProvider({
  section,
  children,
}: {
  section: NavigationSection | null;
  children: ReactNode;
}) {
  return (
    <SectionContext.Provider value={section}>
      {children}
    </SectionContext.Provider>
  );
}

export function useNavigationSection(): NavigationSection | null {
  return useContext(SectionContext);
}

function SectionTabs({ section }: { section: NavigationSection }) {
  return (
    <nav
      aria-label={section.label}
      className="cloud-section-tabs"
      data-number-tabs=""
    >
      {section.pages.map((page) => (
        <IntentLink
          key={page.href}
          href={page.href}
          aria-current={page === section.page ? "page" : undefined}
        >
          {page.label}
        </IntentLink>
      ))}
    </nav>
  );
}

export function PageHeader({
  title,
  back,
  meta,
  className,
  children,
}: {
  title: ReactNode;
  back?: { href: string; label: string };
  meta?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  const router = useRouter();
  const section = useNavigationSection();
  const tabs = !back && section && section.pages.length > 1 ? section : null;
  useShortcuts(
    back
      ? [
          {
            keys: ["escape"],
            label: `Back to ${back.label}`,
            group: "This page",
            run: () => router.push(back.href),
          },
        ]
      : [],
  );
  return (
    <header className={cn("cloud-page-header", className)}>
      {back && (
        <IntentLink
          className="cloud-page-back"
          href={back.href}
          aria-label={`Back to ${back.label}`}
          title={back.label}
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </IntentLink>
      )}
      {tabs ? (
        <>
          <h1 className="sr-only">{title}</h1>
          <SectionTabs section={tabs} />
        </>
      ) : (
        <h1>{title}</h1>
      )}
      {meta && <div className="cloud-page-meta">{meta}</div>}
      {children && <div className="cloud-page-actions">{children}</div>}
    </header>
  );
}
