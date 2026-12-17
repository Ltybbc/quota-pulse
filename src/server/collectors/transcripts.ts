import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

export interface TranscriptTokenEvent {
  conversationId: string;
  timestampMs: number;
  model: string;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
}

export interface CollectTranscriptsOptions {
  dataDir?: string;
  sinceMs?: number;
  nowMs?: number;
}

const DEFAULT_DATA_SUBDIRS = ["antigravity", "antigravity-cli", "antigravity-ide"];

export function discoverDataDirs(overrideDataDir?: string): string[] {
  const envDir = overrideDataDir ?? process.env.ANTIGRAVITY_DATA_DIR;
  if (envDir && envDir.trim().length > 0) {
    const resolved = path.resolve(envDir.trim());
    return fs.existsSync(resolved) ? [resolved] : [];
  }

  const geminiRoot = path.join(os.homedir(), ".gemini");
  const found: string[] = [];
  for (const sub of DEFAULT_DATA_SUBDIRS) {
    const candidate = path.join(geminiRoot, sub);
    try {
      if (fs.existsSync(candidate)) {
        found.push(candidate);
      }
    } catch {
      // Ignore unreadable directories
    }
  }
  return found;
}

export function discoverBrainRoots(overrideDataDir?: string): string[] {
  const roots: string[] = [];
  for (const dataDir of discoverDataDirs(overrideDataDir)) {
    const brainDir = path.join(dataDir, "brain");
    try {
      if (fs.existsSync(brainDir) && fs.statSync(brainDir).isDirectory()) {
        roots.push(brainDir);
      }
    } catch {
      // Ignore unreadable brain dirs
    }
  }
  return roots;
}

function findTranscriptFile(convDir: string): { filePath: string; mtimeMs: number } | null {
  const candidates = [
    path.join(convDir, ".system_generated", "logs", "transcript_full.jsonl"),
    path.join(convDir, ".system_generated", "logs", "transcript.jsonl"),
    path.join(convDir, "transcript_full.jsonl"),
    path.join(convDir, "transcript.jsonl"),
  ];

  for (const candidate of candidates) {
    try {
      const stat = fs.statSync(candidate);
      if (stat.isFile()) {
        return { filePath: candidate, mtimeMs: stat.mtimeMs };
      }
    } catch {
      // Ignore missing or EPERM files
    }
  }
  return null;
}

function toNonNegativeInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

function parseTimestampMs(raw: unknown, fallbackMs: number): number {
  if (typeof raw === "string" && raw.trim().length > 0) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  } else if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return raw < 1e12 ? raw * 1000 : raw;
  }
  return fallbackMs;
}

async function parseTranscriptFile(
  conversationId: string,
  filePath: string,
  fallbackMs: number,
  sinceMs?: number,
): Promise<TranscriptTokenEvent[]> {
  const events: TranscriptTokenEvent[] = [];
  let lastModel = "unknown";

  let stream: fs.ReadStream | null = null;
  try {
    stream = fs.createReadStream(filePath, { encoding: "utf8" });
    const rl = readline.createInterface({
      input: stream,
      crlfDelay: Infinity,
    });

    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (!parsed || typeof parsed !== "object") continue;

      if (typeof parsed.model === "string" && parsed.model.trim().length > 0) {
        lastModel = parsed.model.trim();
      }

      const inputTokens = toNonNegativeInt(parsed.input_tokens);
      const cacheReadTokens = toNonNegativeInt(parsed.cache_read_tokens);
      const outputTokens = toNonNegativeInt(parsed.output_tokens);

      if (inputTokens === 0 && cacheReadTokens === 0 && outputTokens === 0) {
        continue;
      }

      const timestampMs = parseTimestampMs(parsed.created_at, fallbackMs);
      if (sinceMs !== undefined && timestampMs < sinceMs) {
        continue;
      }

      events.push({
        conversationId,
        timestampMs,
        model: lastModel,
        inputTokens,
        cacheReadTokens,
        outputTokens,
      });
    }
  } catch {
    // Gracefully skip unreadable transcripts
  } finally {
    stream?.destroy();
  }

  return events;
}

export async function collectTranscriptEvents(
  options: CollectTranscriptsOptions = {},
): Promise<TranscriptTokenEvent[]> {
  const brainRoots = discoverBrainRoots(options.dataDir);
  const allEvents: TranscriptTokenEvent[] = [];
  const seenConversations = new Set<string>();

  for (const brainRoot of brainRoots) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(brainRoot, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const conversationId = entry.name;
      if (seenConversations.has(conversationId)) continue;

      const found = findTranscriptFile(path.join(brainRoot, conversationId));
      if (!found) continue;

      // Skip files untouched before sinceMs when mtime is strictly older
      if (options.sinceMs !== undefined && found.mtimeMs < options.sinceMs - 60_000) {
        continue;
      }

      seenConversations.add(conversationId);
      const events = await parseTranscriptFile(
        conversationId,
        found.filePath,
        found.mtimeMs,
        options.sinceMs,
      );
      for (const ev of events) {
        allEvents.push(ev);
      }
    }
  }

  allEvents.sort((a, b) => a.timestampMs - b.timestampMs);
  return allEvents;
}
