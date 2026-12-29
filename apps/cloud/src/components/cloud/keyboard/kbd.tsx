import { shortcutKeyLabels } from "@/lib/shortcuts";

export function Kbd({ keys }: { keys: string }) {
  return (
    <span className="cloud-keys" aria-hidden="true">
      {shortcutKeyLabels(keys).map((label, index) =>
        label === "mod" ? (
          <kbd key={index}>
            <span className="cloud-key-mac">⌘</span>
            <span className="cloud-key-other">Ctrl</span>
          </kbd>
        ) : (
          <kbd key={index}>{label}</kbd>
        ),
      )}
    </span>
  );
}
