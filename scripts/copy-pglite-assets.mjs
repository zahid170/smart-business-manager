import { copyFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const from = join(root, "node_modules/@electric-sql/pglite/dist");
const to = join(root, ".vercel/output/functions/__server.func/_libs");
const files = ["pglite.data", "pglite.wasm", "initdb.wasm"];

if (!existsSync(to)) {
  console.log("[pglite] no server bundle yet — skip asset copy");
  process.exit(0);
}

for (const name of files) {
  const source = join(from, name);
  if (!existsSync(source)) {
    console.error(`[pglite] missing ${source}`);
    process.exit(1);
  }
  copyFileSync(source, join(to, name));
}
console.log("[pglite] copied wasm/data next to the server bundle");
