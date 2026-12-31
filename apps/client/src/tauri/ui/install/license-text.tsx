import { LoaderCircle } from "lucide-react";
import { useEffect, useState, type JSX } from "react";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import { errorText, installApi, type InstallComponent } from "./install-api";

export function LicenseText({
  component: { id, name },
  className,
}: {
  component: InstallComponent;
  className?: string;
}): JSX.Element {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    installApi.license(id).then(
      (license) => {
        if (current) setText(license);
      },
      (failure: unknown) => {
        if (current) setError(errorText(failure));
      },
    );
    return () => {
      current = false;
    };
  }, [id]);

  return (
    <div
      className={cn(
        "overflow-auto rounded-md border border-slate-800 bg-slate-950/60 p-3 text-xs",
        className,
      )}
    >
      {error ? (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      ) : text === null ? (
        <LoaderCircle
          className="size-4 animate-spin text-slate-400"
          aria-label="Loading license"
        />
      ) : (
        <pre
          className="whitespace-pre-wrap text-slate-300"
          aria-label={`${name} license`}
        >
          {text}
        </pre>
      )}
    </div>
  );
}
