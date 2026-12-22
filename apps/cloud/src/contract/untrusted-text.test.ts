import { beforeAll, expect, it } from "vitest";
import { cloudDocument } from "./index";
import { UNTRUSTED } from "./shared";

interface Schema {
  $ref?: string;
  description?: string;
  anyOf?: Schema[];
  oneOf?: Schema[];
  allOf?: Schema[];
  items?: Schema;
  properties?: Record<string, Schema>;
}

interface Operation {
  operationId?: string;
  responses?: Record<
    string,
    { content?: Record<string, { schema: Schema }> } | undefined
  >;
}

interface Document {
  paths: Record<string, Record<string, Operation>>;
  components?: { schemas?: Record<string, Schema> };
}

const marked: Record<string, string[]> = {
  get_document: ["sections[].body"],
  get_release: [
    "summary",
    "notes",
    "highlights[].body",
    "posts[].body",
    "posts[].error",
    "posts[].deliveries[].error",
    "jobs[].error",
  ],
  update_release_post: ["body", "error", "deliveries[].error"],
  list_release_assets: [
    "items[].caption",
    "items[].altText",
    "items[].recipe.clips[].caption",
  ],
  start_release_capture: ["prompt"],
  list_subreddit_flairs: ["items[].text"],
  get_product: [
    "product.tagline",
    "product.description",
    "product.voice",
    "product.audience",
    "product.callToAction",
    "product.captureBrief",
    "product.visualStyle",
    "channels[].rules.tone",
    "channels[].rules.instructions",
    "channels[].subreddits[].flairText",
  ],
  list_loops: ["items[].description"],
  get_loop: [
    "description",
    "config.description",
    "memory[].value",
    "lessons[].retiredReason",
    "lessons[].versions[].content",
    "lessons[].versions[].reason",
    "trials[].reason",
    "trials[].expectedEffect",
    "revisions[].reason",
    "revisions[].expectedEffect",
  ],
  get_loop_run: [
    "error",
    "steps[].detail",
    "payload",
    "resolvedContext[].items[]",
    "transcript[].prompt",
    "transcript[].answer",
    "awaitingInput",
  ],
  get_automation: [
    "actions[].body",
    "actions[].description",
    "actions[].prompt",
    "actions[].instructions",
    "actions[].acceptanceCriteria",
    "actions[].objective",
    "actions[].successCriteria",
    "actions[].value",
    "actions[].subject",
  ],
  list_automation_runs: ["items[].error", "items[].steps[].detail"],
  get_pulse_instructions: ["instructions"],
  get_schedule: [
    "action.issue.description",
    "action.issue.acceptanceCriteria",
    "action.run.subject.objective",
    "action.run.subject.acceptanceCriteria",
  ],
  get_view: ["description"],
  list_roles: ["items[].description"],
  get_review_guide: [
    "guide.error",
    "guide.sections[].purpose",
    "guide.sections[].impact",
  ],
  get_pull_request: ["comments[].diffHunk"],
  get_issue_delivery: ["entries[].detail"],
  list_execution_workers: ["items[].hosted.error"],
  list_execution_profile_revisions: [
    "items[].reason",
    "items[].expectedEffect",
  ],
  get_run: ["reviews[].findings[].detail", "delivery.reason"],
  get_poker_round: ["rationale"],
  get_mimorii_settings: ["settings.lastError"],
  get_pipeline_release: ["notes.internal", "notes.external"],
  get_organization_settings: ["agentInstructions"],
  get_team_settings: ["agentInstructions"],
};

let document: Document;

beforeAll(async () => {
  document = (await cloudDocument()) as unknown as Document;
});

function variants(schema: Schema): Schema[] {
  const resolved = schema.$ref
    ? document.components!.schemas![schema.$ref.split("/").at(-1)!]!
    : schema;
  return [
    resolved,
    ...[
      ...(resolved.anyOf ?? []),
      ...(resolved.oneOf ?? []),
      ...(resolved.allOf ?? []),
    ].flatMap(variants),
  ];
}

function responseSchema(operationId: string): Schema {
  for (const operations of Object.values(document.paths))
    for (const operation of Object.values(operations)) {
      if (operation.operationId !== operationId) continue;
      const success = Object.entries(operation.responses ?? {}).find(
        ([status]) => status.startsWith("2"),
      )?.[1];
      return success!.content!["application/json"]!.schema;
    }
  throw new Error(`${operationId} is not in the document.`);
}

function fields(schema: Schema, path: string): Schema[] {
  return path.split(".").reduce(
    (current, segment) => {
      const name = segment.replace(/(\[\])+$/u, "");
      const depth = (segment.length - name.length) / 2;
      let next = current
        .flatMap(variants)
        .flatMap((entry) => entry.properties?.[name] ?? []);
      for (let level = 0; level < depth; level++)
        next = next.flatMap(variants).flatMap((entry) => entry.items ?? []);
      return next;
    },
    [schema],
  );
}

it.each(Object.entries(marked))(
  "%s returns other people's text as untrusted",
  (operationId, paths) => {
    const schema = responseSchema(operationId);
    for (const path of paths) {
      const found = fields(schema, path);
      expect(found, `${operationId} ${path}`).not.toHaveLength(0);
      for (const field of found)
        expect(
          variants(field).some((entry) => entry.description === UNTRUSTED),
          `${operationId} ${path}`,
        ).toBe(true);
    }
  },
);
