import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeLocale } from "../../shared/i18n.js";
import type { AnomalyWarning, Locale } from "../../shared/types.js";

const TAIL_BYTES = 64 * 1024;
const MAX_FILES_TO_SCAN = 5;

async function readTailUtf8(filePath: string, maxBytes = TAIL_BYTES): Promise<string> {
  let handle: fs.promises.FileHandle | null = null;
  try {
    handle = await fs.promises.open(filePath, "r");
    const stat = await handle.stat();
    if (stat.size <= 0) return "";
    const bytesToRead = Math.min(stat.size, maxBytes);
    const offset = Math.max(0, stat.size - bytesToRead);
    const buffer = Buffer.alloc(bytesToRead);
    await handle.read(buffer, 0, bytesToRead, offset);
    return buffer.toString("utf8");
  } catch {
    return "";
  } finally {
    await handle?.close().catch(() => {});
  }
}

export async function collectLogAnomalies(
  overrideDataDir?: string,
  locale?: Locale,
): Promise<AnomalyWarning[]> {
  const candidates: string[] = [];
  const envDir = overrideDataDir ?? process.env.ANTIGRAVITY_DATA_DIR;
  if (envDir && envDir.trim().length > 0) {
    candidates.push(path.join(path.resolve(envDir.trim()), "log"));
  } else {
    candidates.push(path.join(os.homedir(), ".gemini", "antigravity-cli", "log"));
    candidates.push(path.join(os.homedir(), ".gemini", "antigravity", "log"));
  }

  const logFiles: Array<{ filePath: string; mtimeMs: number }> = [];
  for (const logDir of candidates) {
    try {
      if (!fs.existsSync(logDir)) continue;
      for (const entry of fs.readdirSync(logDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        if (/^(cli|acp)-.*\.log$/i.test(entry.name)) {
          const full = path.join(logDir, entry.name);
          const stat = fs.statSync(full);
          logFiles.push({ filePath: full, mtimeMs: stat.mtimeMs });
        }
      }
    } catch {
      // Ignore inaccessible log directories
    }
  }

  if (logFiles.length === 0) {
    return [];
  }

  logFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
  let agentScriptHits = 0;
  let rateLimit429Hits = 0;

  for (const item of logFiles.slice(0, MAX_FILES_TO_SCAN)) {
    const tail = await readTailUtf8(item.filePath);
    if (!tail) continue;
    const agentMatches = tail.match(/agentScript\s*=\s*true/gi);
    if (agentMatches) {
      agentScriptHits += agentMatches.length;
    }
    const err429Matches = tail.match(/\b429\b|RESOURCE_EXHAUSTED|rate[_\s-]?limit/gi);
    if (err429Matches) {
      rateLimit429Hits += err429Matches.length;
    }
  }

  const lang = normalizeLocale(locale);
  const warnings: AnomalyWarning[] = [];
  if (rateLimit429Hits >= 3) {
    warnings.push({
      code: "LOG_RATE_LIMIT_429",
      severity: "danger",
      message:
        lang === "en"
          ? `Detected ${rateLimit429Hits} rate-limit (429) events in recent CLI/ACP logs.`
          : lang === "es"
            ? `Se detectaron ${rateLimit429Hits} eventos de límite (429) en los registros recientes de CLI/ACP.`
            : `Обнаружено ${rateLimit429Hits} ошибок 429 (rate-limit) в недавних логах CLI/ACP.`,
    });
  }
  if (agentScriptHits > 0) {
    warnings.push({
      code: "LOG_AGENT_SCRIPT",
      severity: "info",
      message:
        lang === "en"
          ? `Detected ${agentScriptHits} automated agentScript=true run(s) in recent logs.`
          : lang === "es"
            ? `Se detectaron ${agentScriptHits} ejecuciones automáticas agentScript=true en registros recientes.`
            : `Обнаружено ${agentScriptHits} автозапусков agentScript=true в недавних логах.`,
    });
  }
  return warnings;
}
