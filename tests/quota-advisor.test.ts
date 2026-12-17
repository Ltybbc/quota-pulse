import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { QuotaCollector, type CommandRunner } from "../src/server/collectors/quota.js";
import { buildAdvisorReport } from "../src/server/domain/advisor.js";
import { PluginDataStore } from "../src/server/storage/plugin-data.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("quota collector & advisor", () => {
  it("falls back cleanly to Local budget when agy is missing", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "qp-quota-local-"));
    tempDirs.push(tmpDir);

    const store = new PluginDataStore(tmpDir);
    const collector = new QuotaCollector();
    const missingRunner: CommandRunner = async () => ({
      stdout: "",
      stderr: "ENOENT",
      exitCode: 127,
    });

    const quota = await collector.collect({
      store,
      settings: { budget5hUsd: 10, budget7dUsd: 50 },
      spend5hUsd: 2.5,
      spend7dUsd: 10,
      nowMs: Date.parse("2026-12-17T12:00:00Z"),
      runner: missingRunner,
    });

    expect(quota.mode).toBe("local_budget");
    expect(quota.modeLabel).toBe("Local budget");
    expect(quota.window5h.remainingFraction).toBeCloseTo(0.75, 4);
    expect(quota.window7d.remainingFraction).toBeCloseTo(0.8, 4);
    expect(quota.sparkline).toHaveLength(1);
  });

  it("falls back to Local budget when agy exits with exit code 2", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "qp-quota-exit2-"));
    tempDirs.push(tmpDir);

    const store = new PluginDataStore(tmpDir);
    const collector = new QuotaCollector();
    const exit2Runner: CommandRunner = async (_cmd, args) => {
      if (args[0] === "--version") {
        return { stdout: "agy 1.5.22\n", stderr: "", exitCode: 0 };
      }
      return { stdout: "", stderr: "unknown command", exitCode: 2 };
    };

    const quota = await collector.collect({
      store,
      settings: {
        budget5hUsd: 47,
        budget7dUsd: 150,
        pools: {
          gemini: { budget5hUsd: 32, budget7dUsd: 110 },
          claude_gpt: { budget5hUsd: 15, budget7dUsd: 40 },
        },
      },
      spend5hUsd: 10,
      spend7dUsd: 140,
      spendByPool: {
        gemini: { spend5hUsd: 8, spend7dUsd: 135.65 },
        claude_gpt: { spend5hUsd: 2, spend7dUsd: 4.35 },
      },
      nowMs: Date.parse("2026-12-17T12:00:00Z"),
      runner: exit2Runner,
    });

    expect(quota.mode).toBe("local_budget");
    const geminiPool = quota.pools.find((p) => p.id === "gemini");
    const claudePool = quota.pools.find((p) => p.id === "claude_gpt");
    expect(geminiPool?.window7d.overBudget).toBe(true);
    expect(geminiPool?.window7d.remainingFraction).toBe(0);
    expect(geminiPool?.window7d.spentUsd).toBeCloseTo(135.65, 2);
    expect(claudePool?.window7d.overBudget).toBe(false);
    expect(claudePool?.window7d.remainingFraction).toBeCloseTo(1 - 4.35 / 40, 3);
  });

  it("handles agy response without 5h bucket, remaining_fraction > 1, and 1970 reset_at", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "qp-quota-edge-"));
    tempDirs.push(tmpDir);

    const store = new PluginDataStore(tmpDir);
    const collector = new QuotaCollector();
    const edgeRunner: CommandRunner = async (_cmd, args) => {
      if (args[0] === "--version") {
        return { stdout: "agy 1.5.22\n", stderr: "", exitCode: 0 };
      }
      return {
        stdout: JSON.stringify({
          groups: [
            {
              name: "7d weekly",
              remaining_fraction: 1.35,
              reset_at: "1970-01-01T00:00:00Z",
            },
          ],
        }),
        stderr: "",
        exitCode: 0,
      };
    };

    const quota = await collector.collect({
      store,
      settings: { budget5hUsd: 20, budget7dUsd: 100 },
      spend5hUsd: 5,
      spend7dUsd: 10,
      nowMs: Date.parse("2026-12-17T12:00:00Z"),
      runner: edgeRunner,
    });

    expect(quota.mode).toBe("live_agy");
    expect(quota.agyNote).toContain("5h local");
    // Missing 5h bucket falls back to local budget (1 - 5/20 = 0.75) instead of copying 7d
    expect(quota.window5h.remainingFraction).toBeCloseTo(0.75, 4);
    expect(quota.window7d.remainingFraction).toBe(1);
    expect(quota.window7d.resetsAt).toBeNull();
  });

  it("uses Live agy mode when agy >= 1.5.22 returns valid JSON and caches for 90s", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "qp-quota-agy-"));
    tempDirs.push(tmpDir);

    const store = new PluginDataStore(tmpDir);
    const collector = new QuotaCollector();
    let calls = 0;

    const agyRunner: CommandRunner = async (_cmd, args) => {
      calls++;
      if (args[0] === "--version") {
        return { stdout: "agy 1.5.22\n", stderr: "", exitCode: 0 };
      }
      if (args[0] === "usage") {
        return {
          stdout: JSON.stringify({
            groups: [
              { name: "5h", remaining_fraction: 1.2 },
              { name: "7d", remaining_fraction: 0.64 },
            ],
          }),
          stderr: "",
          exitCode: 0,
        };
      }
      return { stdout: "", stderr: "", exitCode: 1 };
    };

    const t0 = Date.parse("2026-12-17T12:00:00Z");
    const q1 = await collector.collect({
      store,
      settings: { budget5hUsd: 5, budget7dUsd: 40 },
      spend5hUsd: 1,
      spend7dUsd: 5,
      nowMs: t0,
      runner: agyRunner,
    });

    expect(q1.mode).toBe("live_agy");
    expect(q1.window5h.remainingFraction).toBe(1);
    expect(q1.window7d.remainingFraction).toBeCloseTo(0.64, 4);
    expect(calls).toBe(2);

    // Within 90s cache TTL: should not invoke runner again
    await collector.collect({
      store,
      settings: { budget5hUsd: 5, budget7dUsd: 40 },
      spend5hUsd: 1,
      spend7dUsd: 5,
      nowMs: t0 + 30_000,
      runner: agyRunner,
    });
    expect(calls).toBe(2);
  });

  it("emits low cache hit warning and lighter model recommendation", () => {
    const report = buildAdvisorReport({
      inputTokens: 9000,
      cacheReadTokens: 1000,
      spend5hUsd: 4.5,
      spend7dUsd: 12,
      quota: {
        mode: "local_budget",
        modeLabel: "Local budget",
        updatedAt: "2026-12-17T12:00:00Z",
        window5h: {
          label: "5h window",
          remainingFraction: 0.1,
          usedFraction: 0.9,
          spentUsd: 4.5,
          budgetUsd: 5,
          resetsAt: null,
        },
        window7d: {
          label: "7d window",
          remainingFraction: 0.7,
          usedFraction: 0.3,
          spentUsd: 12,
          budgetUsd: 40,
          resetsAt: null,
        },
        sparkline: [],
        pools: [],
        burnRateSeries: [],
      },
      models: [
        {
          model: "gemini-4-carbon",
          inputTokens: 9000,
          cacheReadTokens: 1000,
          outputTokens: 500,
          cacheHitRate: 0.1,
          costUsd: 4.5,
        },
      ],
      logWarnings: [],
    });

    expect(report.cacheHitRate).toBeCloseTo(0.1, 4);
    expect(report.warnings.some((w) => w.code === "LOW_CACHE_HIT")).toBe(true);
    expect(report.warnings.some((w) => w.code === "HIGH_BURN_RATE")).toBe(true);
    expect(report.recommendedModel).toContain("Gemini");
  });

  it("confirms optimal light model and suggests sibling pool instead of switching to Hydrogen/Flash", () => {
    const report = buildAdvisorReport({
      inputTokens: 2000,
      cacheReadTokens: 8000,
      spend5hUsd: 2.0,
      spend7dUsd: 95.0,
      activeModel: "gemini-4-hydrogen-medium",
      quota: {
        mode: "local_budget",
        modeLabel: "Local budget",
        updatedAt: "2026-12-17T12:00:00Z",
        window5h: {
          label: "5h window",
          remainingFraction: 0.7,
          usedFraction: 0.3,
          spentUsd: 2,
          budgetUsd: 47,
          resetsAt: null,
        },
        window7d: {
          label: "7d window",
          remainingFraction: 0.35,
          usedFraction: 0.65,
          spentUsd: 95,
          budgetUsd: 150,
          resetsAt: null,
        },
        pools: [
          {
            id: "gemini",
            label: "Gemini Models",
            window5h: {
              label: "5h",
              remainingFraction: 0.9,
              usedFraction: 0.1,
              spentUsd: 3,
              budgetUsd: 32,
              resetsAt: null,
            },
            window7d: {
              label: "7d",
              remainingFraction: 0.18,
              usedFraction: 0.82,
              spentUsd: 90,
              budgetUsd: 110,
              resetsAt: null,
            },
          },
          {
            id: "claude_gpt",
            label: "Claude & GPT",
            window5h: {
              label: "5h",
              remainingFraction: 0.95,
              usedFraction: 0.05,
              spentUsd: 0.75,
              budgetUsd: 15,
              resetsAt: null,
            },
            window7d: {
              label: "7d",
              remainingFraction: 0.88,
              usedFraction: 0.12,
              spentUsd: 5,
              budgetUsd: 40,
              resetsAt: null,
            },
          },
        ],
        burnRateSeries: [],
        sparkline: [],
      },
      models: [
        {
          model: "gemini-4-hydrogen-medium",
          inputTokens: 2000,
          cacheReadTokens: 8000,
          outputTokens: 1000,
          cacheHitRate: 0.8,
          costUsd: 2.0,
        },
      ],
      logWarnings: [],
    });

    expect(report.recommendedModel).toBeNull();
    expect(report.activeModel).toBe("Gemini 4 Hydrogen");
    expect(report.headline).toContain("Gemini 4 Hydrogen");
    expect(report.headline).toContain("Claude & GPT");
    expect(report.warnings.some((w) => w.code === "SIBLING_POOL_HEADROOM")).toBe(true);
  });

  it("localizes advisor headline and warnings for en and es", () => {
    const baseQuota = {
      mode: "local_budget" as const,
      modeLabel: "Local budget",
      updatedAt: "2026-12-17T12:00:00Z",
      window5h: {
        label: "5h window",
        remainingFraction: 0.9,
        usedFraction: 0.1,
        spentUsd: 1,
        budgetUsd: 32,
        resetsAt: null,
      },
      window7d: {
        label: "7d window",
        remainingFraction: 0.9,
        usedFraction: 0.1,
        spentUsd: 5,
        budgetUsd: 110,
        resetsAt: null,
      },
      sparkline: [],
      pools: [],
      burnRateSeries: [],
    };

    const enReport = buildAdvisorReport({
      inputTokens: 9000,
      cacheReadTokens: 1000,
      spend5hUsd: 1,
      spend7dUsd: 5,
      quota: baseQuota,
      models: [],
      logWarnings: [],
      locale: "en",
    });
    expect(enReport.warnings[0]?.message).toContain("Reuse stable context");

    const esReport = buildAdvisorReport({
      inputTokens: 9000,
      cacheReadTokens: 1000,
      spend5hUsd: 1,
      spend7dUsd: 5,
      quota: baseQuota,
      models: [],
      logWarnings: [],
      locale: "es",
    });
    expect(esReport.warnings[0]?.message).toContain("Reutiliza contexto estable");
  });
});
