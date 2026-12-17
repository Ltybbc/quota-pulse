import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const rootDir = path.resolve(import.meta.dirname, "..");
const outDir = path.join(rootDir, "dist");
fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.join(rootDir, "src/server/index.ts")],
  outfile: path.join(outDir, "server.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["node:*"],
  sourcemap: false,
  minify: false,
  banner: {
    js: 'import { createRequire as __qpCreateRequire } from "node:module"; const require = __qpCreateRequire(import.meta.url);',
  },
});
