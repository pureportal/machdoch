import type {
  FileState,
  InstallComponent,
  InstallOverview,
} from "../../install/install-api";

type Spec = Omit<
  InstallComponent,
  "state" | "received" | "files" | "remainingBytes"
> & {
  files: { path: string; size: number; derived?: boolean }[];
};

const MB = 1024 ** 2;
const base: Pick<
  Spec,
  "licenseRequiresAcceptance" | "recommended" | "requires" | "fit"
> = {
  licenseRequiresAcceptance: false,
  recommended: false,
  requires: [],
  fit: "fits",
};

const specs: Spec[] = [
  {
    ...base,
    id: "speech-whisper-base",
    group: "audio",
    name: "Whisper base",
    purpose: "Speech to text",
    licenseName: "MIT",
    downloadBytes: 60 * MB,
    diskBytes: 60 * MB,
    recommended: true,
    files: [
      { path: "speech/whisper/ggml-base-q5_1.bin", size: 59 * MB },
      { path: "speech/whisper/LICENSE", size: MB },
    ],
  },
  {
    ...base,
    id: "runtime-onnx-directml",
    group: "runtimes",
    name: "ONNX Runtime DirectML",
    purpose: "Runs local models on any GPU",
    licenseName: "MIT and Microsoft DirectML License",
    downloadBytes: 36 * MB,
    diskBytes: 36 * MB,
    recommended: true,
    files: [
      { path: "runtimes/onnxruntime-directml/onnxruntime.dll", size: 18 * MB },
      { path: "runtimes/onnxruntime-directml/DirectML.dll", size: 18 * MB },
    ],
  },
  {
    ...base,
    id: "runtime-media-python",
    group: "runtimes",
    name: "Media runtime",
    purpose: "Runs local Media Studio models",
    licenseName: "PSF-2.0",
    downloadBytes: 20 * MB,
    diskBytes: 120 * MB,
    files: [
      { path: "runtimes/media-python/python.tar.gz", size: 20 * MB },
      { path: "runtimes/media-python/env", size: 100 * MB, derived: true },
    ],
  },
  {
    ...base,
    id: "model-hy-mt3-7b",
    group: "audio",
    name: "Hy-MT3 7B",
    purpose: "Translation for dictation and speech, higher quality",
    licenseName: "Apache-2.0",
    downloadBytes: 15000 * MB,
    diskBytes: 30000 * MB,
    fit: "needs-offloading",
    files: [
      {
        path: "models/hy-mt3-7b/model-00001-of-00004.safetensors",
        size: 15000 * MB,
      },
    ],
  },
  {
    ...base,
    id: "runtime-cuda",
    group: "runtimes",
    name: "NVIDIA CUDA 12 and cuDNN 9",
    purpose: "Runs local models on NVIDIA GPUs",
    licenseName: "NVIDIA Software License Agreement",
    licenseRequiresAcceptance: true,
    downloadBytes: 12 * MB,
    diskBytes: 12 * MB,
    files: [{ path: "runtimes/cuda/cudnn.dll", size: 12 * MB }],
  },
  {
    ...base,
    id: "model-hunyuan3d-2mv",
    group: "3d",
    name: "Hunyuan3D-2mv",
    purpose: "3D models from images",
    licenseName: "Tencent Hunyuan 3D 2.0 Community License",
    licenseRequiresAcceptance: true,
    downloadBytes: 8 * MB,
    diskBytes: 8 * MB,
    requires: ["runtime-cuda"],
    files: [{ path: "models/hunyuan3d-2mv/model.safetensors", size: 8 * MB }],
  },
  {
    ...base,
    id: "model-broken",
    group: "image",
    name: "Broken model",
    purpose: "Image generation",
    licenseName: "MIT",
    downloadBytes: 8 * MB,
    diskBytes: 8 * MB,
    files: [{ path: "models/broken/weights.bin", size: 8 * MB }],
  },
  ...["Alpha", "Beta", "Gamma", "Delta", "Epsilon"].map(
    (name): Spec => ({
      ...base,
      id: `model-${name.toLowerCase()}`,
      group: "image",
      name: `${name} upscaler`,
      purpose: "Image upscaling",
      licenseName: "MIT",
      downloadBytes: 4 * MB,
      diskBytes: 4 * MB,
      requires: name === "Alpha" ? ["runtime-onnx-directml"] : [],
      files: [
        { path: `models/${name.toLowerCase()}/model.onnx`, size: 4 * MB },
      ],
    }),
  ),
];

interface FileRecord {
  state: FileState;
  received: number;
  reason?: string;
  retried?: boolean;
}

const files = new Map<string, FileRecord>();
for (const spec of specs)
  for (const file of spec.files)
    files.set(file.path, { state: "missing", received: 0 });
files.set("models/broken/weights.bin", {
  state: "failed",
  received: 0,
  reason: "https://huggingface.co returned HTTP 404",
});
let setupDone = false;
let location = "C:/Users/test/AppData/Roaming/com.machdoch.desktop/components";
const calls: string[] = [];
const RETRY_PATH = "speech/whisper/ggml-base-q5_1.bin";

const aggregate = (states: FileState[]): FileState => {
  if (states.every((state) => state === "complete")) return "complete";
  const requested = !states.includes("missing");
  const inProgress: FileState[] = [
    "queued",
    "downloading",
    "verifying",
    "preparing",
    "paused",
  ];
  for (const state of [
    "downloading",
    "verifying",
    "preparing",
    "queued",
    "failed",
    "corrupt",
    "outdated",
    "paused",
  ] as FileState[])
    if ((requested || !inProgress.includes(state)) && states.includes(state))
      return state;
  return states.includes("partial") ? "partial" : "missing";
};

const tick = () => {
  for (const spec of specs)
    for (const file of spec.files) {
      const record = files.get(file.path)!;
      if (file.derived) {
        const inputsReady = spec.files
          .filter((other) => !other.derived)
          .every((other) => files.get(other.path)!.state === "complete");
        if (record.state === "queued" && inputsReady)
          record.state = "preparing";
        else if (record.state === "preparing") {
          record.received = Math.min(
            file.size,
            record.received + Math.ceil(file.size / 4),
          );
          if (record.received === file.size) record.state = "complete";
        }
        continue;
      }
      if (record.state === "queued") record.state = "downloading";
      else if (record.state === "downloading") {
        if (file.path === RETRY_PATH && !record.retried) {
          record.retried = true;
          record.reason = "Retrying: huggingface.co returned HTTP 503";
          continue;
        }
        record.reason = undefined;
        record.received = Math.min(
          file.size,
          record.received + Math.ceil(file.size / 4),
        );
        if (record.received === file.size) record.state = "verifying";
      } else if (record.state === "verifying") record.state = "complete";
    }
};

const componentView = (spec: Spec): InstallComponent => {
  const views = spec.files.map((file) => {
    const record = files.get(file.path)!;
    return {
      path: file.path,
      size: file.size,
      state: record.state,
      received: record.received,
      reason: record.reason,
      derived: file.derived ?? false,
    };
  });
  return {
    ...spec,
    files: views,
    state: aggregate(views.map((view) => view.state)),
    received: views
      .filter((view) => !view.derived)
      .reduce((total, view) => total + view.received, 0),
    remainingBytes: views
      .filter((view) => view.state !== "complete")
      .reduce((total, view) => total + view.size - view.received, 0),
  };
};

const overview = (): InstallOverview => ({
  location,
  defaultLocation:
    "C:/Users/test/AppData/Roaming/com.machdoch.desktop/components",
  freeBytes: 200_000 * MB,
  setupDone,
  backendChoice: "auto",
  backend: "directml",
  device: {
    gpu: {
      name: "AMD Radeon RX 9070",
      vendor: "amd",
      vramBytes: 16 * 1024 * MB,
    },
    ramBytes: 32 * 1024 * MB,
  },
  busy: [...files.values()].some((file) =>
    ["queued", "downloading", "verifying", "preparing"].includes(file.state),
  ),
  moving: false,
  components: specs.map(componentView),
});

const withRequirements = (ids: string[]): string[] => {
  const result = new Set<string>();
  const visit = (id: string) => {
    if (result.has(id)) return;
    result.add(id);
    specs.find((spec) => spec.id === id)?.requires.forEach(visit);
  };
  ids.forEach(visit);
  return [...result];
};

const pathsOf = (target: { components?: string[]; paths?: string[] }) => [
  ...(target.paths ?? []),
  ...specs
    .filter((spec) => target.components?.includes(spec.id))
    .flatMap((spec) => spec.files.map((file) => file.path)),
];

const setStates = (paths: string[], from: FileState[], to: FileState) => {
  for (const path of paths) {
    const record = files.get(path)!;
    if (from.includes(record.state)) {
      record.state = to;
      if (to === "queued") record.reason = undefined;
    }
  }
};

const handlers: Record<string, (args: Record<string, unknown>) => unknown> = {
  install_overview: () => {
    tick();
    return overview();
  },
  install_start: ({ components, acceptedLicenses }) => {
    const ids = withRequirements(components as string[]);
    const unaccepted = overview().components.find(
      ({ id, state, licenseRequiresAcceptance }) =>
        ids.includes(id) &&
        licenseRequiresAcceptance &&
        state === "missing" &&
        !(acceptedLicenses as string[]).includes(id),
    );
    if (unaccepted)
      throw new Error(`${unaccepted.name} requires accepting its license.`);
    setStates(
      pathsOf({ components: ids }),
      ["missing", "outdated", "partial", "paused", "failed"],
      "queued",
    );
    return overview();
  },
  install_pause: ({ target }) => {
    setStates(
      pathsOf(target as never),
      ["queued", "downloading", "preparing"],
      "paused",
    );
    return overview();
  },
  install_resume: ({ target }) => {
    setStates(pathsOf(target as never), ["paused", "partial"], "queued");
    return overview();
  },
  install_cancel: ({ target }) => {
    for (const path of pathsOf(target as never))
      files.set(path, { state: "missing", received: 0 });
    return overview();
  },
  install_verify: () => overview(),
  install_repair: ({ components }) => {
    setStates(
      pathsOf({ components: components as string[] }),
      ["failed", "corrupt"],
      "queued",
    );
    return overview();
  },
  install_delete: ({ component }) => {
    for (const path of pathsOf({ components: [component as string] }))
      files.set(path, { state: "missing", received: 0 });
    return overview();
  },
  install_set_location: ({ location: next }) => {
    location = (next as string | null) ?? overview().defaultLocation;
    return overview();
  },
  install_set_backend: () => overview(),
  install_finish_setup: () => {
    setupDone = true;
    return overview();
  },
  install_license: ({ component }) =>
    `Full license text for ${component as string}.`,
};

const query = new URLSearchParams(globalThis.location.search);
const bridge = query.get("bridge");

const forward = async (command: string, args: Record<string, unknown>) => {
  if (command === "plugin:dialog|open") return query.get("folder");
  const response = await fetch(bridge!, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ command, args }),
  });
  const reply = (await response.json()) as
    | { ok: true; value: unknown }
    | { ok: false; error: string };
  if (!reply.ok) throw reply.error;
  return reply.value;
};

Object.assign(globalThis, {
  isTauri: true,
  __installCalls: calls,
  __TAURI_INTERNALS__: {
    invoke: async (command: string, args: Record<string, unknown>) => {
      calls.push(command);
      if (bridge) return forward(command, args ?? {});
      const handler = handlers[command];
      if (!handler) throw new Error(`Unexpected command ${command}`);
      return handler(args ?? {});
    },
    transformCallback: () => 0,
    unregisterCallback: () => {},
  },
});
