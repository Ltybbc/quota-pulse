import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import { discoverDataDirs } from "./transcripts.js";

export interface ConversationProjectInfo {
  conversationId: string;
  project: string;
  workspacePath: string | null;
  parentConversationId: string | null;
}

export interface SummariesIndex {
  byConversationId: Map<string, ConversationProjectInfo>;
  knownProjects: string[];
}

interface RawSummaryRow {
  conversation_id: string;
  workspace_uris: string;
  parent_conversation_id: string;
  project_id: string;
}

interface RawParentRow {
  conversation_id: string;
  parent_id: string;
}

/**
 * Normalizes file:// URIs or raw filesystem paths across Windows/macOS/Linux.
 */
export function normalizeWorkspaceUri(rawUri: string): string | null {
  const trimmed = rawUri.trim();
  if (!trimmed) return null;

  let decoded = trimmed;
  if (trimmed.toLowerCase().startsWith("file://")) {
    try {
      const url = new URL(trimmed);
      decoded = decodeURIComponent(url.pathname);
    } catch {
      decoded = decodeURIComponent(trimmed.replace(/^file:\/\//i, ""));
    }
  } else {
    try {
      decoded = decodeURIComponent(trimmed);
    } catch {
      decoded = trimmed;
    }
  }

  // Convert backslashes to forward slashes for uniform handling
  let normalized = decoded.replace(/\\/g, "/");

  // Strip leading slash before Windows drive letter: /e:/foo -> E:/foo
  const winDriveMatch = /^\/([a-zA-Z]):(\/.*)?$/.exec(normalized);
  if (winDriveMatch) {
    normalized = `${winDriveMatch[1].toUpperCase()}:${winDriveMatch[2] ?? "/"}`;
  } else {
    const bareWinMatch = /^([a-zA-Z]):(\/.*)?$/.exec(normalized);
    if (bareWinMatch) {
      normalized = `${bareWinMatch[1].toUpperCase()}:${bareWinMatch[2] ?? "/"}`;
    }
  }

  // Strip trailing slash except drive root E:/ or /
  if (normalized.length > 1 && !/^[A-Z]:\/$/.test(normalized)) {
    normalized = normalized.replace(/\/+$/, "");
  }

  return normalized || null;
}

export function projectNameFromPath(workspacePath: string | null): string {
  if (!workspacePath) return "Unassigned";
  const cleaned = workspacePath.replace(/\/+$/, "");
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length === 0) return "Unassigned";
  const last = parts[parts.length - 1];
  if (/^[A-Z]:$/i.test(last)) {
    return last.toUpperCase();
  }
  return last;
}

function parseFirstWorkspaceUri(rawWorkspaceUris: string): string | null {
  const trimmed = rawWorkspaceUris.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (typeof entry === "string" && entry.trim().length > 0) {
            return normalizeWorkspaceUri(entry);
          }
        }
        return null;
      }
    } catch {
      // Fallback below
    }
  }

  return normalizeWorkspaceUri(trimmed);
}

async function readSummariesFromDb(
  dbPath: string,
  rawEntries: Map<string, { workspacePath: string | null; projectId: string; parentId: string | null }>,
  parentLinks: Map<string, string>,
): Promise<void> {
  let db: DatabaseSyncType | null = null;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    db = new DatabaseSync(dbPath, { readOnly: true });

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as Array<{ name: string }>;
    const tableNames = new Set(tables.map((t) => t.name));

    if (tableNames.has("conversation_summaries")) {
      const rows = db
        .prepare(
          "SELECT conversation_id, workspace_uris, parent_conversation_id, project_id FROM conversation_summaries",
        )
        .all() as unknown as RawSummaryRow[];

      for (const row of rows) {
        if (!row.conversation_id) continue;
        const wsPath = parseFirstWorkspaceUri(row.workspace_uris ?? "");
        const parentId =
          typeof row.parent_conversation_id === "string" && row.parent_conversation_id.trim()
            ? row.parent_conversation_id.trim()
            : null;
        if (parentId) {
          parentLinks.set(row.conversation_id, parentId);
        }
        rawEntries.set(row.conversation_id, {
          workspacePath: wsPath,
          projectId: typeof row.project_id === "string" ? row.project_id.trim() : "",
          parentId,
        });
      }
    }

    if (tableNames.has("conversation_parents")) {
      const pRows = db
        .prepare("SELECT conversation_id, parent_id FROM conversation_parents")
        .all() as unknown as RawParentRow[];
      for (const row of pRows) {
        if (row.conversation_id && row.parent_id && !parentLinks.has(row.conversation_id)) {
          parentLinks.set(row.conversation_id, row.parent_id);
        }
      }
    }
  } catch {
    // Ignore locked or missing SQLite DB
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close error
    }
  }
}

function readHistoryFallback(
  dataDir: string,
  rawEntries: Map<string, { workspacePath: string | null; projectId: string; parentId: string | null }>,
): void {
  const historyPath = path.join(dataDir, "history.jsonl");
  try {
    if (!fs.existsSync(historyPath)) return;
    const raw = fs.readFileSync(historyPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        continue;
      }
      const convId =
        typeof parsed.conversation_id === "string"
          ? parsed.conversation_id
          : typeof parsed.id === "string"
            ? parsed.id
            : null;
      if (!convId || rawEntries.has(convId)) continue;

      const rawWs =
        typeof parsed.workspace === "string"
          ? parsed.workspace
          : typeof parsed.cwd === "string"
            ? parsed.cwd
            : typeof parsed.workspace_uri === "string"
              ? parsed.workspace_uri
              : "";
      const wsPath = rawWs ? normalizeWorkspaceUri(rawWs) : null;
      if (wsPath) {
        rawEntries.set(convId, {
          workspacePath: wsPath,
          projectId: "",
          parentId: null,
        });
      }
    }
  } catch {
    // Ignore fallback read errors
  }
}

export async function collectConversationProjects(
  overrideDataDir?: string,
): Promise<SummariesIndex> {
  const dataDirs = discoverDataDirs(overrideDataDir);
  const rawEntries = new Map<
    string,
    { workspacePath: string | null; projectId: string; parentId: string | null }
  >();
  const parentLinks = new Map<string, string>();

  for (const dataDir of dataDirs) {
    const dbPath = path.join(dataDir, "conversation_summaries.db");
    if (fs.existsSync(dbPath)) {
      await readSummariesFromDb(dbPath, rawEntries, parentLinks);
    }
    readHistoryFallback(dataDir, rawEntries);
  }

  const allConversationIds = new Set<string>([
    ...rawEntries.keys(),
    ...parentLinks.keys(),
  ]);

  const byConversationId = new Map<string, ConversationProjectInfo>();
  const projectSet = new Set<string>();

  const resolveProject = (convId: string): { workspacePath: string | null; project: string } => {
    const visited = new Set<string>();
    let current: string | undefined = convId;

    while (current && !visited.has(current)) {
      visited.add(current);
      const entry = rawEntries.get(current);
      if (entry?.workspacePath) {
        return {
          workspacePath: entry.workspacePath,
          project: projectNameFromPath(entry.workspacePath),
        };
      }
      if (entry?.projectId) {
        return {
          workspacePath: null,
          project: entry.projectId,
        };
      }
      current = entry?.parentId ?? parentLinks.get(current);
    }

    return { workspacePath: null, project: "Unassigned" };
  };

  for (const convId of allConversationIds) {
    const resolved = resolveProject(convId);
    if (resolved.project !== "Unassigned") {
      projectSet.add(resolved.project);
    }
    byConversationId.set(convId, {
      conversationId: convId,
      project: resolved.project,
      workspacePath: resolved.workspacePath,
      parentConversationId:
        rawEntries.get(convId)?.parentId ?? parentLinks.get(convId) ?? null,
    });
  }

  const knownProjects = [...projectSet].sort((a, b) => a.localeCompare(b));
  return { byConversationId, knownProjects };
}
