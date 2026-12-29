import { describe, expect, it } from "vitest";
import { createMediaModelCatalogSnapshot } from "./catalog.js";
import {
  listMediaSvgImageModels,
  mediaSvgRequestImageModelId,
  resolveMediaSvgImageModel,
} from "./svg-generation.js";

describe("SVG image models", () => {
  const { models } = createMediaModelCatalogSnapshot({
    isOpenAiConfigured: true,
    isLocalFluxInstalled: true,
  });
  const imageModels = listMediaSvgImageModels(models);

  it("offers installed local image models only", () => {
    expect(imageModels.length).toBeGreaterThan(0);
    expect(imageModels.every((model) => model.target === "local")).toBe(true);
    expect(listMediaSvgImageModels(models, [])).toEqual([]);
  });

  it("falls back to the first model but keeps an explicit choice", () => {
    expect(resolveMediaSvgImageModel(imageModels, null)).not.toBeNull();
    expect(resolveMediaSvgImageModel(imageModels, "local:removed")).toBeNull();
  });

  it("sends an image model only when text is turned into an SVG", () => {
    const create = { outputFormat: "svg", svgMode: "generate" } as const;
    const vectorize = { outputFormat: "svg", svgMode: "vectorize" } as const;
    expect(
      mediaSvgRequestImageModelId(
        "local-svg:Unlimited-SVG",
        create,
        imageModels,
      ),
    ).toBe(resolveMediaSvgImageModel(imageModels, null)!.id);
    expect(
      mediaSvgRequestImageModelId(
        "local-svg:Unlimited-SVG",
        vectorize,
        imageModels,
      ),
    ).toBeNull();
    expect(
      mediaSvgRequestImageModelId("recraft:v4", create, imageModels),
    ).toBeNull();
  });
});
