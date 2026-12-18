import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function writeFakeCli(
  directory: string,
  name: string,
  source: string,
): Promise<string> {
  const script = join(directory, `${name}.mjs`);
  await writeFile(script, source);
  if (process.platform === "win32") {
    const launcher = join(directory, `${name}.cmd`);
    await writeFile(launcher, `@"${process.execPath}" "${script}" %*\r\n`);
    return launcher;
  }
  const launcher = join(directory, name);
  await writeFile(
    launcher,
    `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`,
  );
  await chmod(launcher, 0o755);
  return launcher;
}
