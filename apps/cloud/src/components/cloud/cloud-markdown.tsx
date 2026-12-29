"use client";

import Link from "next/link";
import { useMemo, type ComponentProps } from "react";
import { MarkdownContent } from "@machdoch/client-ui/conversation/markdown-content";
import { referenceLinkRemarkPlugin } from "@/lib/reference-links";
import { useTeamKeys } from "./team-keys";

type MarkdownComponents = NonNullable<
  ComponentProps<typeof MarkdownContent>["components"]
>;

const linkComponents: MarkdownComponents = {
  a: ({ href, children }) =>
    href?.startsWith("/") ? (
      <Link className="app-markdown-link" href={href}>
        {children}
      </Link>
    ) : (
      <a
        className="app-markdown-link"
        href={href}
        target="_blank"
        rel="noopener noreferrer"
      >
        {children}
      </a>
    ),
};

export function CloudMarkdown({
  content,
  className,
  components,
}: {
  content: string;
  className?: string;
  components?: MarkdownComponents;
}) {
  const keys = useTeamKeys();
  const remarkPlugins = useMemo(() => [referenceLinkRemarkPlugin(keys)], [keys]);
  const merged = useMemo(
    () => ({ ...linkComponents, ...components }),
    [components],
  );
  return (
    <MarkdownContent
      content={content}
      className={className}
      remarkPlugins={remarkPlugins}
      components={merged}
    />
  );
}
