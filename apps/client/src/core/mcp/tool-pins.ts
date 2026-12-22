import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { getUserConfigPath } from "../env.js";
import { withCooperativeFileLock } from "../_helpers/with-cooperative-file-lock.helper.js";
import { writeJsonAtomically } from "../_helpers/write-file-atomically.helper.js";
import {
  createMcpMetadataHash,
  mcpToolDefinition,
  type McpToolDefinition,
} from "./discovery-metadata.js";
import type {
  McpDiscoveredTool,
  McpEffectiveServerConfig,
  McpServerDiscovery,
} from "./types.js";

const TOOL_PINS_SCHEMA_VERSION = 1;
const TOOL_PINS_FILE_NAME = "mcp-tool-pins.json";

export interface McpToolPin {
  definitionHash: string;
  definition: McpToolDefinition;
}

export interface McpServerToolPins {
  serverId: string;
  tools: Record<string, McpToolPin>;
  declined: Record<string, string>;
}

export interface McpToolPinsFile {
  schemaVersion: typeof TOOL_PINS_SCHEMA_VERSION;
  servers: Record<string, McpServerToolPins>;
}

export type McpToolChangeField = Exclude<keyof McpToolDefinition, "name">;

export interface McpToolChange {
  name: string;
  kind: "added" | "changed" | "removed";
  fields: McpToolChangeField[];
  before: McpToolDefinition | null;
  after: McpToolDefinition | null;
  definitionHash: string | null;
  declined: boolean;
}

const CHANGE_FIELDS: readonly McpToolChangeField[] = [
  "title",
  "description",
  "inputSchema",
  "outputSchema",
  "annotations",
  "taskSupport",
  "ui",
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const getMcpToolPinsPath = (): string =>
  join(dirname(getUserConfigPath()), TOOL_PINS_FILE_NAME);

const isServerToolPins = (value: unknown): value is McpServerToolPins =>
  isRecord(value) &&
  typeof value.serverId === "string" &&
  isRecord(value.tools) &&
  Object.values(value.tools).every(
    (pin) =>
      isRecord(pin) &&
      typeof pin.definitionHash === "string" &&
      isRecord(pin.definition),
  ) &&
  isRecord(value.declined) &&
  Object.values(value.declined).every((hash) => typeof hash === "string");

const parseToolPins = (raw: string | undefined): McpToolPinsFile => {
  if (raw === undefined)
    return { schemaVersion: TOOL_PINS_SCHEMA_VERSION, servers: {} };
  const parsed: unknown = JSON.parse(raw);
  if (
    !isRecord(parsed) ||
    parsed.schemaVersion !== TOOL_PINS_SCHEMA_VERSION ||
    !isRecord(parsed.servers) ||
    !Object.values(parsed.servers).every(isServerToolPins)
  )
    throw new Error(
      `The MCP tool pins file is invalid: ${getMcpToolPinsPath()}`,
    );
  return parsed as unknown as McpToolPinsFile;
};

const missingAsUndefined = (error: unknown): undefined => {
  if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
  throw error;
};

export const loadMcpToolPinsSync = (): McpToolPinsFile => {
  let raw: string | undefined;
  try {
    raw = readFileSync(getMcpToolPinsPath(), "utf8");
  } catch (error) {
    raw = missingAsUndefined(error);
  }
  return parseToolPins(raw);
};

export const loadMcpToolPins = async (): Promise<McpToolPinsFile> =>
  parseToolPins(
    await readFile(getMcpToolPinsPath(), "utf8").catch(missingAsUndefined),
  );

const pinKey = (server: McpEffectiveServerConfig): string =>
  createMcpMetadataHash({ id: server.id, transport: server.transport });

export const serverToolPins = (
  file: McpToolPinsFile,
  server: McpEffectiveServerConfig,
): McpServerToolPins | undefined => file.servers[pinKey(server)];

const definitionHash = (definition: McpToolDefinition): string =>
  createMcpMetadataHash(definition);

export const isPinnedMcpTool = (
  pins: McpServerToolPins | undefined,
  tool: McpDiscoveredTool,
): boolean =>
  !pins ||
  pins.tools[tool.name]?.definitionHash ===
    definitionHash(mcpToolDefinition(tool));

export const withPinnedMcpTools = (
  server: McpEffectiveServerConfig,
  discovery: McpServerDiscovery,
  file: McpToolPinsFile,
): McpServerDiscovery => {
  const pins = serverToolPins(file, server);
  return {
    ...discovery,
    tools: discovery.tools.filter((tool) => isPinnedMcpTool(pins, tool)),
  };
};

const changedFields = (
  before: McpToolDefinition | null,
  after: McpToolDefinition | null,
): McpToolChangeField[] =>
  after
    ? CHANGE_FIELDS.filter((field) =>
        before
          ? createMcpMetadataHash(before[field]) !==
            createMcpMetadataHash(after[field])
          : after[field] !== null,
      )
    : [];

export const reviewMcpToolPins = (
  pins: McpServerToolPins | undefined,
  tools: readonly McpDiscoveredTool[],
): McpToolChange[] => {
  if (!pins) return [];
  const current = new Map(
    tools.map((tool) => [tool.name, mcpToolDefinition(tool)] as const),
  );
  const changes: McpToolChange[] = [];
  for (const [name, after] of current) {
    const hash = definitionHash(after);
    const pin = pins.tools[name];
    if (pin?.definitionHash === hash) continue;
    const before = pin?.definition ?? null;
    changes.push({
      name,
      kind: pin ? "changed" : "added",
      fields: changedFields(before, after),
      before,
      after,
      definitionHash: hash,
      declined: pins.declined[name] === hash,
    });
  }
  for (const [name, pin] of Object.entries(pins.tools)) {
    if (current.has(name)) continue;
    changes.push({
      name,
      kind: "removed",
      fields: [],
      before: pin.definition,
      after: null,
      definitionHash: null,
      declined: false,
    });
  }
  return changes.sort((left, right) => left.name.localeCompare(right.name));
};

const pinTools = (
  tools: readonly McpDiscoveredTool[],
): Record<string, McpToolPin> =>
  Object.fromEntries(
    tools.map((tool) => {
      const definition = mcpToolDefinition(tool);
      return [
        tool.name,
        { definitionHash: definitionHash(definition), definition },
      ] as const;
    }),
  );

const updateServerToolPins = async (
  server: McpEffectiveServerConfig,
  update: (pins: McpServerToolPins | undefined) => McpServerToolPins,
): Promise<McpServerToolPins> => {
  const path = getMcpToolPinsPath();
  return withCooperativeFileLock(path, async () => {
    const file = await loadMcpToolPins();
    const key = pinKey(server);
    const next = update(file.servers[key]);
    if (next !== file.servers[key])
      await writeJsonAtomically(path, {
        ...file,
        servers: { ...file.servers, [key]: next },
      } satisfies McpToolPinsFile);
    return next;
  });
};

export const pinMcpToolsOnFirstUse = async (
  server: McpEffectiveServerConfig,
  tools: readonly McpDiscoveredTool[],
): Promise<McpServerToolPins> =>
  serverToolPins(await loadMcpToolPins(), server) ??
  updateServerToolPins(
    server,
    (pins) =>
      pins ?? { serverId: server.id, tools: pinTools(tools), declined: {} },
  );

const pendingChange = (
  pins: McpServerToolPins | undefined,
  tools: readonly McpDiscoveredTool[],
  name: string,
  hash: string | null,
): McpToolChange => {
  const change = reviewMcpToolPins(pins, tools).find(
    (candidate) => candidate.name === name,
  );
  if (!change || change.definitionHash !== hash)
    throw new Error(
      `The definition of MCP tool \`${name}\` changed again. Review it again.`,
    );
  return change;
};

export const approveMcpToolChange = (
  server: McpEffectiveServerConfig,
  tools: readonly McpDiscoveredTool[],
  name: string,
  hash: string | null,
): Promise<McpServerToolPins> =>
  updateServerToolPins(server, (pins) => {
    const change = pendingChange(pins, tools, name, hash);
    const { [name]: _approved, ...declined } = pins?.declined ?? {};
    const { [name]: _previous, ...pinned } = pins?.tools ?? {};
    return {
      serverId: server.id,
      tools:
        change.after && change.definitionHash
          ? {
              ...pinned,
              [name]: {
                definitionHash: change.definitionHash,
                definition: change.after,
              },
            }
          : pinned,
      declined,
    };
  });

export const declineMcpToolChange = (
  server: McpEffectiveServerConfig,
  tools: readonly McpDiscoveredTool[],
  name: string,
  hash: string,
): Promise<McpServerToolPins> =>
  updateServerToolPins(server, (pins) => {
    pendingChange(pins, tools, name, hash);
    return {
      serverId: server.id,
      tools: pins?.tools ?? {},
      declined: { ...pins?.declined, [name]: hash },
    };
  });
