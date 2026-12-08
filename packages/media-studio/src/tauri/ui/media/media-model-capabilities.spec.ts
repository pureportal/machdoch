import { describe, expect, it } from "vitest";
import { createMediaModelCatalogSnapshot } from "../../../core/media/catalog.js";
import type { MediaModelDescriptor } from "../../../core/media/contracts.js";
import { createMediaModelCapabilitySheets } from "./media-model-capabilities";

const catalog = createMediaModelCatalogSnapshot({
  isOpenAiConfigured: true,
  isCodexCliConfigured: true,
  isLocalFluxInstalled: true,
});
const sheets = createMediaModelCapabilitySheets(catalog.models);
const sheet = (id: string) => sheets.find((entry) => entry.id === id)!;
const value = (sheetId: string, modelId: string, columnId: string) => {
  const entry = sheet(sheetId);
  const model = entry.models.find((candidate) => candidate.id === modelId)!;
  return entry.columns.find((column) => column.id === columnId)?.read(model);
};

describe("createMediaModelCapabilitySheets", () => {
  it("reports reference image limits per model", () => {
    expect(
      value("image", "local:flux-2-klein-4b", "reference-images"),
    ).toBe(7);
    expect(
      value("image", "openai:gpt-image-2.5-sunburst", "reference-images"),
    ).toBe(8);
    expect(value("image", "codex-cli:image-generation", "reference-images")).toBe(
      0,
    );
  });

  it("marks unsupported features", () => {
    expect(value("image", "codex-cli:image-generation", "text-to-image")).toBe(
      true,
    );
    expect(value("image", "codex-cli:image-generation", "image-to-image")).toBe(
      false,
    );
    expect(
      value("image", "openai:gpt-image-2.5-sunburst", "masked-image-edit"),
    ).toBe(false);
  });

  it("groups models by what they generate and skips utilities", () => {
    expect(
      sheet("video").models.some((model) => model.id === "local:wan2.2-ti2v-5b"),
    ).toBe(true);
    expect(
      sheets
        .flatMap((entry) => entry.models)
        .some((model) => model.capabilities.includes("background-remove")),
    ).toBe(false);
  });

  it("drops columns no listed model supports", () => {
    expect(sheet("svg").columns.map((column) => column.id)).toEqual([
      "text-to-svg",
      "image-to-svg",
    ]);
    const textOnly: MediaModelDescriptor = {
      ...catalog.models.find(
        (model) => model.id === "codex-cli:image-generation",
      )!,
    };
    const [imageSheet] = createMediaModelCapabilitySheets([textOnly]);
    expect(imageSheet?.columns.map((column) => column.id)).toEqual([
      "text-to-image",
    ]);
  });

  it("lists ready models first and hides removed ones", () => {
    const flux = catalog.models.find(
      (model) => model.id === "local:flux-2-klein-4b",
    )!;
    const removed = { ...flux, id: "removed", lifecycle: "removed" as const };
    const pending = {
      ...flux,
      id: "pending",
      displayName: "A pending model",
      installed: false,
      installationStatus: "not-installed" as const,
    };
    const [imageSheet] = createMediaModelCapabilitySheets([
      pending,
      removed,
      flux,
    ]);
    expect(imageSheet?.models.map((model) => model.id)).toEqual([
      flux.id,
      "pending",
    ]);
  });
});
