"use client";

import { useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { shortcutKeyLabels, type Shortcut } from "@/lib/shortcuts";
import { Kbd } from "./kbd";
import { useShortcutRegistry } from "./shortcut-provider";

const groups = ["This page", "Lists", "General", "Go to"] as const;

interface ShortcutRow {
  label: string;
  group: Shortcut["group"];
  keys: string[];
}

function shortcutRows(shortcuts: Shortcut[]): ShortcutRow[] {
  const taken = new Set<string>();
  const rows = new Map<string, ShortcutRow>();
  for (const shortcut of shortcuts) {
    const keys = shortcut.display ?? shortcut.keys[0]!;
    if (taken.has(keys)) continue;
    taken.add(keys);
    const id = `${shortcut.group}:${shortcut.label}`;
    const row = rows.get(id);
    if (row) row.keys.push(keys);
    else
      rows.set(id, {
        label: shortcut.label,
        group: shortcut.group,
        keys: [keys],
      });
  }
  return [...rows.values()];
}

export function ShortcutDialog({ onClose }: { onClose: () => void }) {
  const { list } = useShortcutRegistry();
  const [rows] = useState(() => shortcutRows(list()));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg" aria-describedby={undefined}>
        <DialogTitle>Keyboard shortcuts</DialogTitle>
        <div className="cloud-shortcut-groups" tabIndex={0}>
          {groups.map((group) => {
            const entries = rows.filter((row) => row.group === group);
            if (!entries.length) return null;
            return (
              <section key={group} aria-label={group}>
                <h3>{group}</h3>
                <dl>
                  {entries.map((entry) => (
                    <div key={entry.label}>
                      <dt>{entry.label}</dt>
                      <dd>
                        {entry.keys.map((keys) => (
                          <span key={keys}>
                            <Kbd keys={keys} />
                            <span className="sr-only">
                              {shortcutKeyLabels(keys).join(" ")}
                            </span>
                          </span>
                        ))}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
