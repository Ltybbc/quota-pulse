import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  collectConversationProjects,
  normalizeWorkspaceUri,
} from "../src/server/collectors/summaries.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("summaries collector", () => {
  it("normalizes Windows and POSIX file:// URIs", () => {
    expect(normalizeWorkspaceUri("file:///c%3A/Synthetic/MyApp/")).toBe("C:/Synthetic/MyApp");
    expect(normalizeWorkspaceUri("file:///D:/work/demo-repo")).toBe("D:/work/demo-repo");
    expect(normalizeWorkspaceUri("file:///Users/dev/project-x/")).toBe("/Users/dev/project-x");
  });

  it("maps parent and subagent conversations read-only from SQLite schema", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "qp-summaries-"));
    tempDirs.push(tmpRoot);

    const dbPath = path.join(tmpRoot, "conversation_summaries.db");
    const db = new DatabaseSync(dbPath);
    try {
      db.exec(`
        CREATE TABLE conversation_summaries (
          conversation_id text PRIMARY KEY,
          title text NOT NULL DEFAULT "",
          preview text NOT NULL DEFAULT "",
          step_count integer NOT NULL DEFAULT 0,
          last_modified_time datetime NOT NULL,
          workspace_uris text NOT NULL,
          status text NOT NULL DEFAULT "",
          source text NOT NULL DEFAULT "",
          project_id text NOT NULL DEFAULT "",
          agent_name text NOT NULL DEFAULT "",
          parent_conversation_id text NOT NULL DEFAULT ""
        );
        CREATE TABLE conversation_parents (
          conversation_id TEXT PRIMARY KEY,
          parent_id TEXT NOT NULL
        ) WITHOUT ROWID;
      `);

      db.prepare(
        `INSERT INTO conversation_summaries (conversation_id, last_modified_time, workspace_uris, parent_conversation_id)
         VALUES (?, ?, ?, ?)`,
      ).run("parent-1", "2026-12-17 10:00:00", '["file:///d%3A/Repos/alpha-app"]', "");

      db.prepare(
        `INSERT INTO conversation_summaries (conversation_id, last_modified_time, workspace_uris, parent_conversation_id)
         VALUES (?, ?, ?, ?)`,
      ).run("child-1", "2026-12-17 10:05:00", "[]", "parent-1");

      db.prepare(`INSERT INTO conversation_parents (conversation_id, parent_id) VALUES (?, ?)`).run(
        "grandchild-1",
        "child-1",
      );
    } finally {
      db.close();
    }

    const index = await collectConversationProjects(tmpRoot);
    expect(index.byConversationId.get("parent-1")?.project).toBe("alpha-app");
    expect(index.byConversationId.get("child-1")?.project).toBe("alpha-app");
    expect(index.byConversationId.get("grandchild-1")?.project).toBe("alpha-app");
    expect(index.knownProjects).toEqual(["alpha-app"]);
  });
});
