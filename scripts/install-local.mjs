import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const rootDir = path.resolve(import.meta.dirname, "..");
const pluginJsonPath = path.join(rootDir, "plugin.json");

if (!fs.existsSync(pluginJsonPath)) {
  console.error("[install:local] ERROR: plugin.json not found in project root.");
  process.exit(1);
}

const plugin = JSON.parse(fs.readFileSync(pluginJsonPath, "utf8"));
const pluginName = typeof plugin.name === "string" && plugin.name.trim() ? plugin.name.trim() : "quota-pulse";

const requiredItems = [
  { rel: "plugin.json", type: "file" },
  { rel: "mcp_config.json", type: "file" },
  { rel: "assets", type: "dir" },
  { rel: "dist", type: "dir" },
];

for (const item of requiredItems) {
  const srcPath = path.join(rootDir, item.rel);
  if (!fs.existsSync(srcPath)) {
    console.error(`[install:local] ERROR: Missing ${item.rel}. Run "npm run build" first if dist/ is missing.`);
    process.exit(1);
  }
}

const pluginsRoot = path.join(os.homedir(), ".gemini", "config", "plugins");
const targetDir = path.join(pluginsRoot, pluginName);

fs.mkdirSync(targetDir, { recursive: true });

for (const item of requiredItems) {
  const srcPath = path.join(rootDir, item.rel);
  const destPath = path.join(targetDir, item.rel);

  fs.rmSync(destPath, { recursive: true, force: true });
  fs.cpSync(srcPath, destPath, {
    recursive: item.type === "dir",
    force: true,
    dereference: true,
  });
}

console.log(`[install:local] Installed "${pluginName}" to ${targetDir}`);
