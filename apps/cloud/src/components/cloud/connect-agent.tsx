"use client";

import type { ConnectTarget } from "@pureportal/catalog";
import { Check, Copy, ExternalLink } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "./toast";

function CopyField({
  target,
}: {
  target: Extract<ConnectTarget, { kind: "command" | "copy" }>;
}) {
  const text = target.kind === "command" ? target.command : target.text;
  const [copied, setCopied] = useState(false);
  const toast = useToast();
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
              .then(() => setCopied(true))
              .catch(() =>
                toast("Copying failed. Select the text instead.", "error"),
              )
          }
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        </Button>
      </div>
    </div>
  );
}

export function ConnectAgent({ targets }: { targets: ConnectTarget[] }) {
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
