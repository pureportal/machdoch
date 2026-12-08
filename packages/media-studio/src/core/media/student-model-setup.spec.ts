import { expect, it } from "vitest";
import installManifest from "../../../../../apps/client/src-tauri/src/install/manifest.json" with { type: "json" };
import { studentModelSetup } from "./student-model-setup.js";
import { createOpenMediaModels } from "./open-model-profiles.js";

it("downloads both SDXL students as complete packages without teacher UNet weights", () => {
  const students = installManifest.components.filter((component) =>
    component.id.startsWith("model-stable-diffusion-xl-dmad-"),
  );
  expect(students).toHaveLength(2);
  for (const component of students) {
    const modelId = "mediaModel" in component ? component.mediaModel : undefined;
    const model = createOpenMediaModels("test").find((entry) => entry.id === modelId)!;
    const setup = studentModelSetup(model.architecture)!;
    const root = `models/${component.id.replace(/^model-/u, "")}/`;
    const paths = component.files.map((file) => file.path.slice(root.length));
    expect(model.management.acquisition).toBe("managed-install");
    expect(paths.some((path) => path.startsWith("unet/") && path !== "unet/config.json")).toBe(false);
    expect(
      component.files.filter((file) => file.path.startsWith(`${root}distillation/`)),
    ).toEqual([expect.objectContaining({ url: setup.checkpointUrl })]);
    for (const path of setup.requiredPaths) {
      expect(
        paths.some((entry) => (path.endsWith("/") ? entry.startsWith(path) : entry === path)),
      ).toBe(true);
    }
    for (const file of component.files) {
      expect(file.url).toMatch(/^https:\/\/huggingface\.co\/.+\/resolve\/[a-f0-9]{40}\//u);
    }
  }
});

it.each(["minimax-h3-pdmd-2step", "minimax-h3-pdmd-4step"])(
  "links the released %s adapter while specifying its renamed import path",
  (architecture) => {
    const setup = studentModelSetup(architecture)!;
    expect(setup.checkpointUrl).toMatch(/\/lora_model_0\.safetensors$/u);
    expect(setup.baseUrl).toBe("https://huggingface.co/MiniMaxAI/MiniMax-H3");
    expect(setup.requiredPaths).toContain(
      architecture.endsWith("2step")
        ? "distillation/pdmd_2nfe.safetensors"
        : "distillation/pdmd_4nfe.safetensors",
    );
    expect(setup.requiredPaths).toContain("text_encoder/");
  },
);

it("offers no student setup for an ordinary SDXL or Ref2VA model", () => {
  expect(studentModelSetup("stable-diffusion-xl")).toBeNull();
  expect(studentModelSetup("minimax-h3-ref2va")).toBeNull();
});
