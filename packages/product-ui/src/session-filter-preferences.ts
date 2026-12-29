import {
  sessionDataCommands,
  type SessionIndexQuery,
} from "@machdoch/fleet-protocol/session-data";
import type { SessionSidebarStatus } from "./session-sidebar-commands-state";
import type {
  SessionProjectFilter,
  SessionProjectFilterMode,
} from "./session-sidebar-model";
import { DEFAULT_SESSION_PROJECT_FILTER } from "./session-project-filter";

export interface SessionFilterPreferences {
  scope: SessionIndexQuery["scope"];
  status: readonly SessionSidebarStatus[];
  projectFilter: SessionProjectFilter;
  tags: readonly string[];
}

export const SESSION_FILTER_STORAGE_KEY = "machdoch.session-filters";

export const DEFAULT_SESSION_FILTER_PREFERENCES: SessionFilterPreferences = {
  scope: "open",
  status: ["any"],
  projectFilter: DEFAULT_SESSION_PROJECT_FILTER,
  tags: [],
};

const SCOPE_IDS: readonly SessionIndexQuery["scope"][] =
  sessionDataCommands.get_session_index.shape.scope.options;
const CONCRETE_STATUS_IDS: readonly SessionIndexQuery["statuses"][number][] =
  sessionDataCommands.get_session_index.shape.statuses.element.options;
const PROJECT_FILTER_MODES: readonly SessionProjectFilterMode[] = [
  "include",
  "exclude",
];

const uniqueTexts = (value: unknown): string[] =>
  Array.isArray(value)
    ? [
        ...new Set(
          value.filter(
            (entry): entry is string =>
              typeof entry === "string" && entry.length > 0,
          ),
        ),
      ]
    : [];

const projectFilterFrom = (value: unknown): SessionProjectFilter => {
  if (!value || typeof value !== "object") {
    return DEFAULT_SESSION_PROJECT_FILTER;
  }

  const record = value as Record<string, unknown>;
  const mode = PROJECT_FILTER_MODES.find((entry) => entry === record.mode);

  return {
    mode: mode ?? DEFAULT_SESSION_PROJECT_FILTER.mode,
    projectIds: uniqueTexts(record.projectIds),
  };
};

const statusFrom = (value: unknown): SessionSidebarStatus[] => {
  const statuses = uniqueTexts(value).filter(
    (status): status is SessionIndexQuery["statuses"][number] =>
      (CONCRETE_STATUS_IDS as readonly string[]).includes(status),
  );
  return statuses.length > 0 ? statuses : ["any"];
};

export const parseSessionFilterPreferences = (
  raw: string | null,
): SessionFilterPreferences => {
  if (!raw) {
    return DEFAULT_SESSION_FILTER_PREFERENCES;
  }

  let value: unknown;

  try {
    value = JSON.parse(raw);
  } catch {
    return DEFAULT_SESSION_FILTER_PREFERENCES;
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return DEFAULT_SESSION_FILTER_PREFERENCES;
  }

  const record = value as Record<string, unknown>;

  return {
    scope:
      SCOPE_IDS.find((scope) => scope === record.scope) ??
      DEFAULT_SESSION_FILTER_PREFERENCES.scope,
    status: statusFrom(record.status),
    projectFilter: projectFilterFrom(record.projectFilter),
    tags: uniqueTexts(record.tags),
  };
};

export const readSessionFilterPreferences = (
  storageKey: string,
): SessionFilterPreferences => {
  try {
    return parseSessionFilterPreferences(
      window.localStorage.getItem(storageKey),
    );
  } catch (error) {
    console.warn("Failed to read session filter preferences", error);
    return DEFAULT_SESSION_FILTER_PREFERENCES;
  }
};

export const writeSessionFilterPreferences = (
  storageKey: string,
  preferences: SessionFilterPreferences,
): void => {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(preferences));
  } catch (error) {
    console.warn("Failed to save session filter preferences", error);
  }
};
