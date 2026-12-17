import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { QuotaCollector, type CommandRunner } from "../src/server/collectors/quota.js";
import { buildDashboard } from "../src/server/dashboard.js";
import { PluginDataStore } from "../src/server/storage/plugin-data.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const missingAgyRunner: CommandRunner = async () => ({
  stdout: "",
  stderr: "ENOENT",
  exitCode: 127,
});

describe("dashboard integration (two pools, live sparkline, empty brain/)", () => {
  it("handles an empty brain/ directory with clean empty states", async () => {
    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "qp-dash-empty-data-"));
    const tmpPluginDir = fs.mkdtempSync(path.join(os.tmpdir(), "qp-dash-empty-store-"));
    tempDirs.push(tmpDataDir, tmpPluginDir);

    fs.mkdirSync(path.join(tmpDataDir, "brain"), { recursive: true });

    const store = new PluginDataStore(tmpPluginDir);
    const collector = new QuotaCollector();
    const nowMs = Date.parse("2026-12-17T12:00:00Z");

    // Probe missing agy via collector directly first so runner is deterministic
    await collector.collect({
      store,
      settings: store.readSettings(),
      spend5hUsd: 0,
      spend7dUsd: 0,
      nowMs,
      runner: missingAgyRunner,
    });

    const payload = await buildDashboard({
      store,
      quotaCollector: collector,
      window: "24h",
      dataDir: tmpDataDir,
      nowMs,
    });

    expect(payload.topProjects).toEqual([]);
    expect(payload.models).toEqual([]);
    expect(payload.tasks).toEqual([]);
    expect(payload.totals.costUsd).toBe(0);
    expect(payload.quota.pools).toHaveLength(2);
    expect(payload.quota.burnRateSeries).toHaveLength(24);
    expect(payload.quota.burnRateSeries.every((p) => p.costUsd === 0)).toBe(true);
    expect(payload.advisor.activeModel).toBeNull();
  });

  it("splits Gemini vs Claude & GPT pools and builds live sparkline buckets for 5h, 24h, and 7d", async () => {
    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "qp-dash-pools-data-"));
    const tmpPluginDir = fs.mkdtempSync(path.join(os.tmpdir(), "qp-dash-pools-store-"));
    tempDirs.push(tmpDataDir, tmpPluginDir);

    const logsDir = path.join(tmpDataDir, "brain", "conv-1", ".system_generated", "logs");
    fs.mkdirSync(logsDir, { recursive: true });

    const nowMs = Date.parse("2026-12-17T12:00:00Z");
    const t2hAgo = new Date(nowMs - 2 * 60 * 60 * 1000).toISOString();
    const t10mAgo = new Date(nowMs - 10 * 60 * 1000).toISOString();

    const lines = [
      // Gemini Carbon: 1M input ($4) + 1M output ($20) = $24 (within 32/110)
      JSON.stringify({
        created_at: t2hAgo,
        model: "gemini-4-carbon",
        input_tokens: 1_000_000,
        cache_read_tokens: 0,
        output_tokens: 1_000_000,
      }),
      // Claude Sonnet 5.5: 1M input ($2) + 1.5M output ($15) = $17 (over 5h $15 budget!)
      JSON.stringify({
        created_at: t10mAgo,
        model: "claude-sonnet-5.5",
        input_tokens: 1_000_000,
        cache_read_tokens: 0,
        output_tokens: 1_500_000,
      }),
    ];
    fs.writeFileSync(path.join(logsDir, "transcript_full.jsonl"), lines.join("\n"), "utf8");

    const store = new PluginDataStore(tmpPluginDir);
    const collector = new QuotaCollector();
    await collector.collect({
      store,
      settings: store.readSettings(),
      spend5hUsd: 0,
      spend7dUsd: 0,
      nowMs,
      runner: missingAgyRunner,
    });

    const p5h = await buildDashboard({
      store,
      quotaCollector: collector,
      window: "5h",
      dataDir: tmpDataDir,
      nowMs,
    });

    expect(p5h.quota.burnRateSeries).toHaveLength(10);
    expect(p5h.quota.burnRateSeries.some((pt) => pt.burnRateUsdPerHour > 0)).toBe(true);

    const gemini = p5h.quota.pools.find((p) => p.id === "gemini");
    const claude = p5h.quota.pools.find((p) => p.id === "claude_gpt");
    expect(gemini?.window5h.spentUsd).toBeCloseTo(24, 2);
    expect(gemini?.window5h.overBudget).toBe(false);
    expect(claude?.window5h.spentUsd).toBeCloseTo(17, 2);
    expect(claude?.window5h.overBudget).toBe(true);
    expect(p5h.advisor.activeModel).toBe("Claude Sonnet 5.5");
    expect(p5h.advisor.recommendedModel).toBeNull();

    const p7d = await buildDashboard({
      store,
      quotaCollector: collector,
      window: "7d",
      dataDir: tmpDataDir,
      nowMs,
    });
    expect(p7d.quota.burnRateSeries).toHaveLength(7);
  });
});
