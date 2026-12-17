import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeLocale } from "../../shared/i18n.js";
import {
  PLAN_PRESETS,
  type Locale,
  type PlanPresetId,
  type PluginSettings,
  type PoolBudgets,
  type QuotaSnapshot,
  type TaskItem,
} from "../../shared/types.js";

const DEFAULT_POOLS: PoolBudgets = {
  gemini: { ...PLAN_PRESETS.pro.pools.gemini },
  claude_gpt: { ...PLAN_PRESETS.pro.pools.claude_gpt },
};

const DEFAULT_SETTINGS: PluginSettings = {
  locale: "ru",
  planPreset: "pro",
  pools: {
    gemini: { ...DEFAULT_POOLS.gemini },
    claude_gpt: { ...DEFAULT_POOLS.claude_gpt },
  },
  budget5hUsd: DEFAULT_POOLS.gemini.budget5hUsd + DEFAULT_POOLS.claude_gpt.budget5hUsd,
  budget7dUsd: DEFAULT_POOLS.gemini.budget7dUsd + DEFAULT_POOLS.claude_gpt.budget7dUsd,
  manualCalibration: null,
};

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const SNAPSHOT_MIN_INTERVAL_MS = 60 * 1000;
const MAX_SNAPSHOTS = 2000;

export interface TaskUpsertInput {
  id?: string;
  project: string;
  title: string;
  done?: boolean;
}

export interface SettingsPatch {
  locale?: Locale;
  planPreset?: PlanPresetId;
  pools?: {
    gemini?: { budget5hUsd?: number; budget7dUsd?: number };
    claude_gpt?: { budget5hUsd?: number; budget7dUsd?: number };
  };
  budget5hUsd?: number;
  budget7dUsd?: number;
  manualCalibration?: {
    remaining5h?: number;
    remaining7d?: number;
  } | null;
}

/**
 * Atomic, path-traversal-safe JSON storage scoped strictly inside PLUGIN_DATA.
 */
export class PluginDataStore {
  public readonly dataDir: string;

  constructor(dataDir?: string) {
    const candidate = dataDir ?? process.env.PLUGIN_DATA;
    const rawDir =
      candidate && candidate.trim().length > 0
        ? candidate.trim()
        : path.join(os.tmpdir(), "quota-pulse-data");
    this.dataDir = path.resolve(rawDir);
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  public resolveSafeFile(filename: string): string {
    if (
      !filename ||
      filename.includes("/") ||
      filename.includes("\\") ||
      filename.includes("..") ||
      path.isAbsolute(filename)
    ) {
      throw new Error(`Unsafe storage filename: "${filename}"`);
    }
    const resolved = path.resolve(this.dataDir, filename);
    const expectedPrefix = this.dataDir.endsWith(path.sep)
      ? this.dataDir
      : this.dataDir + path.sep;
    if (!resolved.startsWith(expectedPrefix) || path.basename(resolved) !== filename) {
      throw new Error(`Path escapes PLUGIN_DATA boundary: "${filename}"`);
    }
    return resolved;
  }

  private readJsonSafe<T>(filename: string, fallback: T): T {
    const target = this.resolveSafeFile(filename);
    try {
      if (!fs.existsSync(target)) {
        return fallback;
      }
      const raw = fs.readFileSync(target, "utf8");
      if (!raw.trim()) {
        return fallback;
      }
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private writeJsonAtomic(filename: string, data: unknown): void {
    const target = this.resolveSafeFile(filename);
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmpName = `.${filename}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    const tmpPath = path.join(this.dataDir, tmpName);
    const payload = JSON.stringify(data, null, 2) + "\n";

    try {
      fs.writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
      fs.renameSync(tmpPath, target);
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) {
          fs.unlinkSync(tmpPath);
        }
      } catch {
        // Ignore cleanup failures
      }
      throw err;
    }
  }

  public readSettings(): PluginSettings {
    const raw = this.readJsonSafe<Partial<PluginSettings>>("settings.json", {});
    const rawPools = raw.pools;
    const validPos = (v: unknown, fallback: number): number =>
      typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;

    const pools: PoolBudgets = {
      gemini: {
        budget5hUsd: validPos(rawPools?.gemini?.budget5hUsd, DEFAULT_POOLS.gemini.budget5hUsd),
        budget7dUsd: validPos(rawPools?.gemini?.budget7dUsd, DEFAULT_POOLS.gemini.budget7dUsd),
      },
      claude_gpt: {
        budget5hUsd: validPos(
          rawPools?.claude_gpt?.budget5hUsd,
          DEFAULT_POOLS.claude_gpt.budget5hUsd,
        ),
        budget7dUsd: validPos(
          rawPools?.claude_gpt?.budget7dUsd,
          DEFAULT_POOLS.claude_gpt.budget7dUsd,
        ),
      },
    };

    const planPreset: PlanPresetId =
      raw.planPreset === "free_plus" ||
      raw.planPreset === "pro" ||
      raw.planPreset === "ultra" ||
      raw.planPreset === "custom"
        ? raw.planPreset
        : "pro";

    const sum5h = pools.gemini.budget5hUsd + pools.claude_gpt.budget5hUsd;
    const sum7d = pools.gemini.budget7dUsd + pools.claude_gpt.budget7dUsd;

    const budget5hUsd =
      typeof raw.budget5hUsd === "number" && Number.isFinite(raw.budget5hUsd) && raw.budget5hUsd > 0
        ? raw.budget5hUsd
        : sum5h;
    const budget7dUsd =
      typeof raw.budget7dUsd === "number" && Number.isFinite(raw.budget7dUsd) && raw.budget7dUsd > 0
        ? raw.budget7dUsd
        : sum7d;

    return {
      locale: normalizeLocale(raw.locale),
      planPreset,
      pools,
      budget5hUsd,
      budget7dUsd,
      manualCalibration: raw.manualCalibration ?? null,
      pricingOverrides: raw.pricingOverrides,
    };
  }

  public saveSettings(patch: SettingsPatch, nowMs = Date.now()): PluginSettings {
    const current = this.readSettings();
    const curPools = current.pools ?? {
      gemini: { ...DEFAULT_POOLS.gemini },
      claude_gpt: { ...DEFAULT_POOLS.claude_gpt },
    };

    const validPos = (v: unknown, fallback: number): number =>
      typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;

    let nextPools: PoolBudgets = {
      gemini: { ...curPools.gemini },
      claude_gpt: { ...curPools.claude_gpt },
    };
    let nextPreset: PlanPresetId = current.planPreset ?? "pro";
    let poolsModified = false;

    if (patch.planPreset && patch.planPreset !== "custom" && PLAN_PRESETS[patch.planPreset]) {
      const presetPools = PLAN_PRESETS[patch.planPreset].pools;
      nextPools = {
        gemini: { ...presetPools.gemini },
        claude_gpt: { ...presetPools.claude_gpt },
      };
      nextPreset = patch.planPreset;
      poolsModified = true;
    }

    if (patch.pools) {
      nextPools = {
        gemini: {
          budget5hUsd: validPos(patch.pools.gemini?.budget5hUsd, nextPools.gemini.budget5hUsd),
          budget7dUsd: validPos(patch.pools.gemini?.budget7dUsd, nextPools.gemini.budget7dUsd),
        },
        claude_gpt: {
          budget5hUsd: validPos(
            patch.pools.claude_gpt?.budget5hUsd,
            nextPools.claude_gpt.budget5hUsd,
          ),
          budget7dUsd: validPos(
            patch.pools.claude_gpt?.budget7dUsd,
            nextPools.claude_gpt.budget7dUsd,
          ),
        },
      };
      if (!patch.planPreset || patch.planPreset === "custom") {
        nextPreset = "custom";
      }
      poolsModified = true;
    } else if (patch.planPreset === "custom") {
      nextPreset = "custom";
    }

    const poolSum5h = nextPools.gemini.budget5hUsd + nextPools.claude_gpt.budget5hUsd;
    const poolSum7d = nextPools.gemini.budget7dUsd + nextPools.claude_gpt.budget7dUsd;

    const next: PluginSettings = {
      ...current,
      locale: patch.locale !== undefined ? normalizeLocale(patch.locale) : normalizeLocale(current.locale),
      planPreset: nextPreset,
      pools: nextPools,
      budget5hUsd: poolsModified
        ? poolSum5h
        : patch.budget5hUsd !== undefined && Number.isFinite(patch.budget5hUsd) && patch.budget5hUsd > 0
          ? patch.budget5hUsd
          : current.budget5hUsd,
      budget7dUsd: poolsModified
        ? poolSum7d
        : patch.budget7dUsd !== undefined && Number.isFinite(patch.budget7dUsd) && patch.budget7dUsd > 0
          ? patch.budget7dUsd
          : current.budget7dUsd,
    };

    if (patch.manualCalibration === null) {
      next.manualCalibration = null;
    } else if (patch.manualCalibration !== undefined) {
      next.manualCalibration = {
        remaining5h:
          patch.manualCalibration.remaining5h !== undefined
            ? Math.min(1, Math.max(0, patch.manualCalibration.remaining5h))
            : undefined,
        remaining7d:
          patch.manualCalibration.remaining7d !== undefined
            ? Math.min(1, Math.max(0, patch.manualCalibration.remaining7d))
            : undefined,
        updatedAt: new Date(nowMs).toISOString(),
      };
    }

    this.writeJsonAtomic("settings.json", next);
    return next;
  }

  public readSnapshots(nowMs = Date.now()): QuotaSnapshot[] {
    const raw = this.readJsonSafe<unknown>("quota-snapshots.json", []);
    if (!Array.isArray(raw)) {
      return [];
    }
    const cutoff = nowMs - SEVEN_DAYS_MS;
    return raw.filter((item): item is QuotaSnapshot => {
      if (!item || typeof item !== "object") return false;
      const snap = item as QuotaSnapshot;
      const ts = Date.parse(snap.timestamp);
      return Number.isFinite(ts) && ts >= cutoff;
    });
  }

  public appendSnapshot(
    snapshot: QuotaSnapshot,
    options: { nowMs?: number; force?: boolean } = {},
  ): QuotaSnapshot[] {
    const nowMs = options.nowMs ?? Date.now();
    const existing = this.readSnapshots(nowMs);
    const last = existing[existing.length - 1];
    if (!options.force && last) {
      const lastMs = Date.parse(last.timestamp);
      const currMs = Date.parse(snapshot.timestamp);
      if (Number.isFinite(lastMs) && Number.isFinite(currMs) && currMs - lastMs < SNAPSHOT_MIN_INTERVAL_MS) {
        return existing;
      }
    }

    const updated = [...existing, snapshot].slice(-MAX_SNAPSHOTS);
    this.writeJsonAtomic("quota-snapshots.json", updated);
    return updated;
  }

  public listTasks(project?: string): TaskItem[] {
    const raw = this.readJsonSafe<unknown>("tasks.json", []);
    if (!Array.isArray(raw)) {
      return [];
    }
    const tasks = raw.filter((item): item is TaskItem => {
      if (!item || typeof item !== "object") return false;
      const t = item as TaskItem;
      return typeof t.id === "string" && typeof t.project === "string" && typeof t.title === "string";
    });
    if (!project) {
      return tasks;
    }
    const norm = project.trim().toLowerCase();
    return tasks.filter((t) => t.project.trim().toLowerCase() === norm);
  }

  public upsertTask(input: TaskUpsertInput, nowMs = Date.now()): TaskItem[] {
    const tasks = this.listTasks();
    const nowIso = new Date(nowMs).toISOString();
    const cleanProject = input.project.trim() || "Unassigned";
    const cleanTitle = input.title.trim();
    if (!cleanTitle) {
      throw new Error("Task title cannot be empty");
    }

    if (input.id) {
      const idx = tasks.findIndex((t) => t.id === input.id);
      if (idx >= 0) {
        tasks[idx] = {
          ...tasks[idx],
          project: cleanProject,
          title: cleanTitle,
          done: input.done ?? tasks[idx].done,
          updatedAt: nowIso,
        };
        this.writeJsonAtomic("tasks.json", tasks);
        return tasks;
      }
    }

    const created: TaskItem = {
      id: input.id ?? randomUUID(),
      project: cleanProject,
      title: cleanTitle,
      done: input.done ?? false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const next = [...tasks, created];
    this.writeJsonAtomic("tasks.json", next);
    return next;
  }

  public deleteTask(id: string): TaskItem[] {
    const tasks = this.listTasks();
    const next = tasks.filter((t) => t.id !== id);
    if (next.length !== tasks.length) {
      this.writeJsonAtomic("tasks.json", next);
    }
    return next;
  }
}
