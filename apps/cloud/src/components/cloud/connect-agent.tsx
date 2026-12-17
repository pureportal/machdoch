"use client";

import { connectTargets, type ConnectTarget } from "@pureportal/catalog";
import { Check, Copy, ExternalLink } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SLUG, TITLE } from "@/contract/shared";

function CopyField({
  target,
}: {
  target: Extract<ConnectTarget, { kind: "command" | "copy" }>;
}) {
  const text = target.kind === "command" ? target.command : target.text;
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="cloud-connect-copy">
      <h2>{target.label}</h2>
      <div>
        <pre>{text}</pre>
        <Button
          variant="outline"
          size="icon"
          aria-label={`Copy ${target.label}`}
          onClick={() =>
            void navigator.clipboard
              .writeText(text)
              .then(() => {
                setError("");
                setCopied(true);
              })
              .catch(() => setError("Copying failed. Select the text instead."))
          }
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        </Button>
      </div>
      {error && (
        <p role="alert" className="cloud-error">
          {error}
        </p>
      )}
    </div>
  );
}

export function ConnectAgent({ mcpUrl }: { mcpUrl: string }) {
  const targets = connectTargets({ slug: SLUG, name: TITLE, mcpUrl });
  return (
    <div className="cloud-settings">
      <section className="cloud-connect-links">
        {targets.map((target) =>
          target.kind === "link" ? (
            <Button key={target.id} asChild variant="outline">
              <a href={target.href}>
                {target.label} <ExternalLink aria-hidden="true" />
              </a>
            </Button>
          ) : null,
        )}
      </section>
      {targets.map((target) =>
        target.kind === "command" || target.kind === "copy" ? (
          <CopyField key={target.id} target={target} />
        ) : null,
      )}
    </div>
  );
}
