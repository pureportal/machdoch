import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const project = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(project, "dist/mcp-views");
const views = [
  { name: "issue-card", title: "Issue" },
  { name: "run-progress", title: "Task progress" },
  { name: "board", title: "Board" },
];

async function bundle(name) {
  const results = await build({
    configFile: false,
    root: project,
    logLevel: "warn",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    oxc: { jsx: { runtime: "automatic" } },
    build: {
      write: false,
      minify: true,
      target: "es2022",
      cssTarget: ["chrome123", "edge123", "firefox120", "safari17.5"],
      lib: {
        entry: resolve(project, `src/mcp-views/${name}/main.tsx`),
        formats: ["iife"],
        name: "view",
      },
    },
  });
  const files = [results].flat().flatMap((result) => result.output);
  const script = files.find((file) => file.type === "chunk");
  if (!script) throw new Error(`The ${name} view has no script`);
  const styles = files
    .filter((file) => file.type === "asset" && file.fileName.endsWith(".css"))
    .map((file) => String(file.source))
    .join("");
  return { script: script.code, styles };
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const view of views) {
  const { script, styles } = await bundle(view.name);
  const html = [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${view.title}</title>`,
    `<style>${styles}</style>`,
    "</head>",
    "<body>",
    '<div id="root"></div>',
    `<script>${script.replaceAll("</script", "<\\/script")}</script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
  await writeFile(resolve(output, `${view.name}.html`), html);
}
