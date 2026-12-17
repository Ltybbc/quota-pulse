import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PluginDataStore } from "../src/server/storage/plugin-data.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("PluginDataStore", () => {
  it("blocks path traversal outside PLUGIN_DATA", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "qp-store-"));
    tempDirs.push(tmpDir);
    const store = new PluginDataStore(tmpDir);

    expect(() => store.resolveSafeFile("../escape.json")).toThrow();
    expect(() => store.resolveSafeFile("sub/file.json")).toThrow();
    expect(() => store.resolveSafeFile("C:\\evil.json")).toThrow();
  });

  it("uses Google AI Pro pool defaults and persists calibrated pool budgets", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "qp-store-defaults-"));
    tempDirs.push(tmpDir);
    const store = new PluginDataStore(tmpDir);

    const defaults = store.readSettings();
    expect(defaults.planPreset).toBe("pro");
    expect(defaults.pools).toEqual({
      gemini: { budget5hUsd: 32, budget7dUsd: 110 },
      claude_gpt: { budget5hUsd: 15, budget7dUsd: 40 },
    });

    const updated = store.saveSettings({
      planPreset: "custom",
      pools: { gemini: { budget7dUsd: 145 } },
    });
    expect(updated.pools?.gemini).toEqual({ budget5hUsd: 32, budget7dUsd: 145 });
    expect(updated.pools?.claude_gpt).toEqual({ budget5hUsd: 15, budget7dUsd: 40 });
    expect(store.readSettings().pools?.gemini.budget7dUsd).toBe(145);
  });

  it("persists settings, tasks, and prunes snapshots older than 7 days", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "qp-store-crud-"));
    tempDirs.push(tmpDir);
    const store = new PluginDataStore(tmpDir);

    const t0 = Date.parse("2026-12-10T00:00:00Z");
    const tNow = Date.parse("2026-12-18T00:00:00Z");

    store.saveSettings({ budget5hUsd: 8, budget7dUsd: 60 }, tNow);
    expect(store.readSettings()).toMatchObject({ budget5hUsd: 8, budget7dUsd: 60 });

    const created = store.upsertTask({ project: "demo", title: "Write tests" }, tNow);
    expect(created).toHaveLength(1);
    const taskId = created[0].id;

    const toggled = store.upsertTask(
      { id: taskId, project: "demo", title: "Write tests", done: true },
      tNow + 1000,
    );
    expect(toggled[0].done).toBe(true);

    expect(store.deleteTask(taskId)).toHaveLength(0);

    store.appendSnapshot(
      {
        timestamp: new Date(t0).toISOString(),
        source: "local_budget",
        remaining5h: 0.9,
        remaining7d: 0.95,
        spend5hUsd: 0.5,
        spend7dUsd: 2,
        burnRateUsdPerHour: 0.1,
      },
      { nowMs: t0, force: true },
    );

    const current = store.appendSnapshot(
      {
        timestamp: new Date(tNow).toISOString(),
        source: "local_budget",
        remaining5h: 0.8,
        remaining7d: 0.85,
        spend5hUsd: 1.0,
        spend7dUsd: 6,
        burnRateUsdPerHour: 0.2,
      },
      { nowMs: tNow, force: true },
    );

    expect(current).toHaveLength(1);
    expect(current[0].spend5hUsd).toBe(1.0);
  });

  it("persists and normalizes locale setting (ru, en, es)", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "qp-test-locale-"));
    tempDirs.push(tmpDir);

    const store = new PluginDataStore(tmpDir);
    expect(store.readSettings().locale).toBe("ru");

    store.saveSettings({ locale: "en" });
    expect(store.readSettings().locale).toBe("en");

    store.saveSettings({ locale: "es" });
    expect(store.readSettings().locale).toBe("es");

    // Unrelated patch preserves existing locale
    store.saveSettings({ budget5hUsd: 12 });
    expect(store.readSettings().locale).toBe("es");
  });
});
