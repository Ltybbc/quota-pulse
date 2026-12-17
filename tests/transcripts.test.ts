import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { collectTranscriptEvents } from "../src/server/collectors/transcripts.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("transcripts collector", () => {
  it("streams synthetic transcript_full.jsonl, inherits model, and ignores malformed lines", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "qp-transcripts-"));
    tempDirs.push(tmpRoot);

    const logsDir = path.join(tmpRoot, "brain", "conv-alpha", ".system_generated", "logs");
    fs.mkdirSync(logsDir, { recursive: true });

    const lines = [
      JSON.stringify({
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        status: "DONE",
        created_at: "2026-12-17T10:00:00Z",
        content: "synthetic prompt",
      }),
      "{broken-json",
      JSON.stringify({
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-17T10:01:00Z",
        model: "gemini-4-hydrogen-medium",
        input_tokens: 1500,
        cache_read_tokens: 3000,
        output_tokens: 250,
      }),
      JSON.stringify({
        step_index: 2,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        created_at: "2026-12-17T10:02:00Z",
        input_tokens: 500,
        cache_read_tokens: 0,
        output_tokens: 100,
      }),
    ];

    fs.writeFileSync(path.join(logsDir, "transcript_full.jsonl"), lines.join("\n"), "utf8");

    const events = await collectTranscriptEvents({
      dataDir: tmpRoot,
      sinceMs: Date.parse("2026-12-17T09:00:00Z"),
    });

    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      conversationId: "conv-alpha",
      model: "gemini-4-hydrogen-medium",
      inputTokens: 1500,
      cacheReadTokens: 3000,
      outputTokens: 250,
    });
    expect(events[1]).toMatchObject({
      conversationId: "conv-alpha",
      model: "gemini-4-hydrogen-medium",
      inputTokens: 500,
      cacheReadTokens: 0,
      outputTokens: 100,
    });
  });
});
