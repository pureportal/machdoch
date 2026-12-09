import { writeFile } from "node:fs/promises";
import { cloudDocument } from "../src/contract/index.ts";

const target = process.argv[2];
if (!target) throw new Error("Usage: generate-openapi.ts <output file>");
await writeFile(target, `${JSON.stringify(await cloudDocument(), null, 2)}\n`);
