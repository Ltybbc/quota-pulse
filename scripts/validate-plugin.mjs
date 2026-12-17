import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const rootDir = path.resolve(import.meta.dirname, "..");
const errors = [];

const ALLOWED_PLUGIN_KEYS = new Set([
  "$schema",
  "name",
  "displayName",
  "version",
  "description",
  "logo",
  "suggestedPrompts",
  "author",
  "homepage",
  "repository",
  "disabled",
]);

const FORBIDDEN_DISPLAY_WORDS = [
  "antigravity",
  "google",
  "official",
  "plugin",
  "mcp",
  "extension",
  "app",
];

function readJson(relPath) {
  const fullPath = path.join(rootDir, relPath);
  if (!fs.existsSync(fullPath)) {
    errors.push(`Missing required file: ${relPath}`);
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(fullPath, "utf8"));
  } catch (err) {
    errors.push(`Invalid JSON in ${relPath}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

const plugin = readJson("plugin.json");
if (plugin && typeof plugin === "object" && !Array.isArray(plugin)) {
  for (const key of Object.keys(plugin)) {
    if (!ALLOWED_PLUGIN_KEYS.has(key)) {
      errors.push(`plugin.json has disallowed top-level field: "${key}"`);
    }
  }
  if (typeof plugin.name !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(plugin.name)) {
    errors.push(`plugin.json "name" must be lowercase kebab-case; got ${JSON.stringify(plugin.name)}`);
  }
  if (typeof plugin.displayName !== "string" || plugin.displayName.trim().length === 0) {
    errors.push(`plugin.json "displayName" must be a non-empty string`);
  } else {
    const words = plugin.displayName.toLowerCase().split(/[\s\-_]+/);
    for (const bad of FORBIDDEN_DISPLAY_WORDS) {
      if (words.includes(bad)) {
        errors.push(`plugin.json "displayName" contains forbidden word "${bad}"`);
      }
    }
  }
  if (typeof plugin.version !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(plugin.version)) {
    errors.push(`plugin.json "version" must be semver; got ${JSON.stringify(plugin.version)}`);
  }
  if (typeof plugin.description !== "string" || plugin.description.trim().length === 0) {
    errors.push(`plugin.json "description" must be a non-empty string`);
  }
  if (plugin.logo !== undefined) {
    if (
      typeof plugin.logo !== "string" ||
      plugin.logo.includes("..") ||
      plugin.logo.includes("\\") ||
      plugin.logo.startsWith("/") ||
      /^https?:/i.test(plugin.logo) ||
      !/\.(png|svg|jpe?g|webp)$/i.test(plugin.logo)
    ) {
      errors.push(`plugin.json "logo" must be a relative path with forward slashes and image extension`);
    } else if (!fs.existsSync(path.join(rootDir, plugin.logo))) {
      errors.push(`plugin.json "logo" target not found: ${plugin.logo}`);
    }
  }
  if (plugin.suggestedPrompts !== undefined) {
    if (
      !Array.isArray(plugin.suggestedPrompts) ||
      plugin.suggestedPrompts.length === 0 ||
      plugin.suggestedPrompts.length > 3 ||
      plugin.suggestedPrompts.some((p) => typeof p !== "string" || p.trim().length === 0)
    ) {
      errors.push(`plugin.json "suggestedPrompts" must be an array of 1..3 non-empty strings`);
    }
  }
}

const mcpConfig = readJson("mcp_config.json");
if (mcpConfig && typeof mcpConfig === "object" && !Array.isArray(mcpConfig)) {
  if ("variables" in mcpConfig) {
    errors.push(`mcp_config.json must not define "variables"`);
  }
  if (!mcpConfig.mcpServers || typeof mcpConfig.mcpServers !== "object" || Object.keys(mcpConfig.mcpServers).length === 0) {
    errors.push(`mcp_config.json must define at least one entry in "mcpServers"`);
  } else {
    for (const [serverName, srv] of Object.entries(mcpConfig.mcpServers)) {
      if (!srv || typeof srv !== "object") {
        errors.push(`mcp_config.json server "${serverName}" must be an object`);
        continue;
      }
      if ("variables" in srv) {
        errors.push(`mcp_config.json server "${serverName}" must not define "variables"`);
      }
      if (typeof srv.command !== "string" || srv.command.trim().length === 0) {
        errors.push(`mcp_config.json server "${serverName}" missing "command"`);
      }
      if (!Array.isArray(srv.args) || srv.args.length === 0) {
        errors.push(`mcp_config.json server "${serverName}" must define non-empty "args"`);
      }
      if (typeof srv.timeoutSeconds !== "number" || srv.timeoutSeconds <= 0) {
        errors.push(`mcp_config.json server "${serverName}" must define positive numeric "timeoutSeconds"`);
      }
    }
  }
}

const serverBundlePath = path.join(rootDir, "dist/server.mjs");
if (!fs.existsSync(serverBundlePath) || fs.statSync(serverBundlePath).size === 0) {
  errors.push("Missing or empty build artifact: dist/server.mjs");
}

const uiHtmlPath = path.join(rootDir, "dist/ui/index.html");
if (!fs.existsSync(uiHtmlPath)) {
  errors.push("Missing build artifact: dist/ui/index.html");
} else {
  const stat = fs.statSync(uiHtmlPath);
  if (stat.size === 0) {
    errors.push("Build artifact dist/ui/index.html is empty");
  } else if (stat.size > 10 * 1024 * 1024) {
    errors.push(`Build artifact dist/ui/index.html exceeds 10 MiB (${stat.size} bytes)`);
  }
  const html = fs.readFileSync(uiHtmlPath, "utf8");
  if (/<script[^>]+src=["']https?:\/\//i.test(html) || /<link[^>]+href=["']https?:\/\//i.test(html)) {
    errors.push("dist/ui/index.html contains external http(s) script or stylesheet references (violates CSP)");
  }
}

if (errors.length > 0) {
  for (const err of errors) {
    console.error(`[validate] ERROR: ${err}`);
  }
  process.exit(1);
}

const agyProbe = spawnSync("agy", ["--version"], {
  cwd: rootDir,
  encoding: "utf8",
  timeout: 5000,
  windowsHide: true,
});

if (agyProbe.status === 0) {
  const strictRes = spawnSync("agy", ["plugin", "validate", "--strict", "."], {
    cwd: rootDir,
    encoding: "utf8",
    timeout: 15000,
    windowsHide: true,
  });
  if (strictRes.stdout) process.stderr.write(strictRes.stdout);
  if (strictRes.stderr) process.stderr.write(strictRes.stderr);
  if (strictRes.status !== 0) {
    console.error(`[validate] ERROR: agy plugin validate --strict . failed with exit code ${strictRes.status}`);
    process.exit(strictRes.status ?? 1);
  }
  console.error("[validate] OK (local checks + agy plugin validate --strict passed)");
} else {
  console.error("[validate] OK (local checks passed; agy CLI not found in PATH, skipped agy validate)");
}
process.exit(0);
