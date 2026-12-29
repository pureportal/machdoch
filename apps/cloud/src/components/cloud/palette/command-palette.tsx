"use client";

import { Command } from "cmdk";
import { Search } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import type { SavedView } from "@/lib/cloud-view-contract";
import { shortcutStep } from "@/lib/shortcuts";
import { Kbd } from "../keyboard/kbd";
import {
  arrangeEntries,
  outranksIssues,
  type PaletteEntry,
} from "./palette-entry";
import { useIssueSearch } from "./use-issue-search";
import { usePaletteEntries } from "./use-palette-entries";

const steeringKeys = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);

function EntryLabel({ entry }: { entry: PaletteEntry }) {
  return (
    <span className="cloud-palette-label">
      {entry.title ? (
        <>
          <span className="cloud-issue-key">{entry.label}</span>
          {entry.title}
        </>
      ) : (
        entry.label
      )}
    </span>
  );
}

export function CommandPalette({
  workspace,
  views,
  onClose,
  onSignOut,
}: {
  workspace: CloudWorkspace;
  views: SavedView[];
  onClose: () => void;
  onSignOut: () => void;
}) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const steering = useRef(false);
  const confirmed = useRef(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  const afterClose = useRef<(() => void) | null>(null);
  const { issues, searching } = useIssueSearch(query);
  const groups = arrangeEntries(
    usePaletteEntries({ workspace, views, issues, query, close, onSignOut }),
    query,
  );
  const entries = groups.flatMap((group) => group.entries);
  const selected =
    entries.find((entry) => entry.value === chosen) ?? entries[0];

  function close(action?: () => void) {
    afterClose.current = action ?? null;
    onClose();
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (steeringKeys.has(event.key)) {
      steering.current = true;
      return;
    }
    const step = shortcutStep(event);
    const direct = entries.find(
      (entry) => entry.keys === step && step?.startsWith("mod+"),
    );
    if (direct) {
      event.preventDefault();
      direct.run();
      return;
    }
    if (event.key !== "Enter" || !searching || chosen || !selected) return;
    if (outranksIssues(selected, query)) return;
    event.preventDefault();
    confirmed.current = true;
  }

  useEffect(() => {
    if (searching || !confirmed.current) return;
    confirmed.current = false;
    selected?.run();
  }, [searching, selected]);

  return (
    <Dialog.Root open onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fleet-overlay" />
        <Dialog.Content
          className="cloud-palette"
          aria-describedby={undefined}
          onOpenAutoFocus={() => {
            returnFocus.current =
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (returnFocus.current?.isConnected)
              returnFocus.current.focus({ preventScroll: true });
            afterClose.current?.();
          }}
        >
          <Dialog.Title className="sr-only">Command menu</Dialog.Title>
          <Command
            className="cloud-command"
            label="Command menu"
            loop
            shouldFilter={false}
            vimBindings={false}
            value={selected?.value ?? ""}
            onValueChange={(value) => steering.current && setChosen(value)}
            onKeyDown={onKeyDown}
          >
            <div className="cloud-palette-input">
              <Search size={16} aria-hidden="true" />
              <Command.Input
                placeholder="Search or run a command…"
                value={query}
                onValueChange={(value) => {
                  setQuery(value);
                  setChosen(null);
                  steering.current = false;
                  confirmed.current = false;
                }}
              />
              <Kbd keys="escape" />
            </div>
            <Command.List
              className="cloud-palette-list"
              onPointerMoveCapture={() => {
                steering.current = true;
              }}
            >
              {groups.map((group) => (
                <Command.Group key={group.name} heading={group.name}>
                  {group.entries.map((entry) => (
                    <Command.Item
                      key={entry.value}
                      value={entry.value}
                      onSelect={entry.run}
                    >
                      {entry.icon}
                      <EntryLabel entry={entry} />
                      {entry.meta && (
                        <span className="cloud-palette-meta">{entry.meta}</span>
                      )}
                      {entry.keys && <Kbd keys={entry.keys} />}
                    </Command.Item>
                  ))}
                </Command.Group>
              ))}
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
