import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  PLAN_PRESETS,
  type BurnRatePoint,
  type ModelPoolId,
  type PluginSettings,
  type PoolBudgets,
  type PoolQuotaStatus,
  type QuotaSnapshot,
  type QuotaStatus,
  type QuotaWindowStatus,
} from "../../shared/types.js";
import type { PluginDataStore } from "../storage/plugin-data.js";

const execFileAsync = promisify(execFile);

const AGY_CACHE_TTL_MS = 90_000;
const AGY_TIMEOUT_MS = 10_000;
const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_VALID_RESET_MS = Date.parse("2000-01-01T00:00:00Z");

export interface CommandRunnerResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export type CommandRunner = (
  command: string,
  args: string[],
  timeoutMs: number,
) => Promise<CommandRunnerResult>;

interface AgyUsageGroup {
  name?: string;
  label?: string;
  window?: string;
  remaining_fraction?: number;
  remainingFraction?: number;
  reset_at?: string;
  resets_at?: string;
  resetsAt?: string;
}

interface AgyLiveQuota {
  remaining5h: number | null;
  remaining7d: number | null;
  resets5hAt: string | null;
  resets7dAt: string | null;
  version: string;
}

export interface PoolSpendInput {
  gemini: { spend5hUsd: number; spend7dUsd: number };
  claude_gpt: { spend5hUsd: number; spend7dUsd: number };
}

export interface QuotaCollectorOptions {
  store: PluginDataStore;
  settings: PluginSettings;
  spend5hUsd: number;
  spend7dUsd: number;
  spendByPool?: PoolSpendInput;
  burnRateSeries?: BurnRatePoint[];
  nowMs?: number;
  forceRefresh?: boolean;
  runner?: CommandRunner;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function sanitizeResetAt(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed) || parsed <= MIN_VALID_RESET_MS) {
    return null;
  }
  return new Date(parsed).toISOString();
}

function makeWindowStatus(
  label: string,
  spentUsd: number,
  budgetUsd: number | null,
  remainingFractionOverride?: number | null,
  resetsAt: string | null = null,
): QuotaWindowStatus {
  const safeBudget = budgetUsd !== null && Number.isFinite(budgetUsd) && budgetUsd > 0 ? budgetUsd : null;
  const rawUsedFraction = safeBudget !== null ? spentUsd / safeBudget : 0;
  const overBudget = safeBudget !== null && spentUsd > safeBudget;
  const remainingFraction =
    remainingFractionOverride !== undefined && remainingFractionOverride !== null
      ? clamp01(remainingFractionOverride)
      : clamp01(1 - rawUsedFraction);
  const usedFraction = clamp01(1 - remainingFraction);

  return {
    label,
    remainingFraction,
    usedFraction,
    rawUsedFraction,
    overBudget,
    spentUsd,
    budgetUsd: safeBudget,
    resetsAt,
  };
}

function resolvePoolBudgets(settings: PluginSettings): PoolBudgets {
  if (settings.pools) {
    return settings.pools;
  }
  // Backward-compatible fallback if settings lack explicit pools
  const pro = PLAN_PRESETS.pro.pools;
  return {
    gemini: {
      budget5hUsd: settings.budget5hUsd > 0 ? settings.budget5hUsd : pro.gemini.budget5hUsd,
      budget7dUsd: settings.budget7dUsd > 0 ? settings.budget7dUsd : pro.gemini.budget7dUsd,
    },
    claude_gpt: {
      budget5hUsd: pro.claude_gpt.budget5hUsd,
      budget7dUsd: pro.claude_gpt.budget7dUsd,
    },
  };
}

export function compareSemver(a: string, b: string): number {
  const parse = (v: string): [number, number, number] => {
    const match = /(\d+)\.(\d+)\.(\d+)/.exec(v);
    if (!match) return [0, 0, 0];
    return [Number(match[1]), Number(match[2]), Number(match[3])];
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

const defaultRunner: CommandRunner = async (command, args, timeoutMs) => {
  try {
    const res = await execFileAsync(command, args, {
      timeout: timeoutMs,
      windowsHide: true,
      env: {
        ...process.env,
        AGY_CLI_DISABLE_AUTO_UPDATE: "1",
      },
    });
    return {
      stdout: String(res.stdout ?? ""),
      stderr: String(res.stderr ?? ""),
      exitCode: 0,
    };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number | string };
    return {
      stdout: String(e.stdout ?? ""),
      stderr: String(e.stderr ?? ""),
      exitCode: typeof e.code === "number" ? e.code : 1,
    };
  }
};

function parseAgyGroups(rawJson: string): AgyUsageGroup[] | null {
  try {
    const parsed = JSON.parse(rawJson) as {
      groups?: unknown;
      command?: { data?: { groups?: unknown } };
    };
    const groups = parsed.groups ?? parsed.command?.data?.groups;
    if (!Array.isArray(groups) || groups.length === 0) {
      return null;
    }
    return groups.filter((g): g is AgyUsageGroup => Boolean(g && typeof g === "object"));
  } catch {
    return null;
  }
}

export class QuotaCollector {
  private agyCache: { fetchedAtMs: number; data: AgyLiveQuota | null } | null = null;

  public resetCache(): void {
    this.agyCache = null;
  }

  private async probeLiveAgy(
    nowMs: number,
    forceRefresh: boolean,
    runner: CommandRunner,
  ): Promise<AgyLiveQuota | null> {
    if (!forceRefresh && this.agyCache && nowMs - this.agyCache.fetchedAtMs < AGY_CACHE_TTL_MS) {
      return this.agyCache.data;
    }

    const verRes = await runner("agy", ["--version"], 4000);
    if (verRes.exitCode !== 0) {
      this.agyCache = { fetchedAtMs: nowMs, data: null };
      return null;
    }

    const verMatch = /(\d+\.\d+\.\d+)/.exec(verRes.stdout);
    const version = verMatch ? verMatch[1] : "0.0.0";
    if (compareSemver(version, "1.1.11") < 0) {
      this.agyCache = { fetchedAtMs: nowMs, data: null };
      return null;
    }

    const usageArgs =
      compareSemver(version, "1.5.22") >= 0
        ? ["usage", "--json"]
        : ["-p", "/usage", "--output-format", "json"];

    const usageRes = await runner("agy", usageArgs, AGY_TIMEOUT_MS);
    if (usageRes.exitCode !== 0) {
      this.agyCache = { fetchedAtMs: nowMs, data: null };
      return null;
    }

    const groups = parseAgyGroups(usageRes.stdout);
    if (!groups) {
      this.agyCache = { fetchedAtMs: nowMs, data: null };
      return null;
    }

    const pickRemaining = (
      matcher: RegExp,
    ): { rem: number | null; resetsAt: string | null } => {
      const matched = groups.find((g) =>
        matcher.test(`${g.name ?? ""} ${g.label ?? ""} ${g.window ?? ""}`),
      );
      if (!matched) {
        return { rem: null, resetsAt: null };
      }
      const rawRem = matched.remaining_fraction ?? matched.remainingFraction;
      const rem =
        typeof rawRem === "number" && Number.isFinite(rawRem) ? clamp01(rawRem) : null;
      const resetsAt = sanitizeResetAt(
        matched.resets_at ?? matched.reset_at ?? matched.resetsAt,
      );
      return { rem, resetsAt };
    };

    const g5h = pickRemaining(/5\s*h|session|short/i);
    const g7d = pickRemaining(/7\s*d|week/i);

    if (g5h.rem === null && g7d.rem === null) {
      this.agyCache = { fetchedAtMs: nowMs, data: null };
      return null;
    }

    const live: AgyLiveQuota = {
      remaining5h: g5h.rem,
      remaining7d: g7d.rem,
      resets5hAt: g5h.resetsAt,
      resets7dAt: g7d.resetsAt,
      version,
    };
    this.agyCache = { fetchedAtMs: nowMs, data: live };
    return live;
  }

  public async collect(options: QuotaCollectorOptions): Promise<QuotaStatus> {
    const nowMs = options.nowMs ?? Date.now();
    const runner = options.runner ?? defaultRunner;
    const live = await this.probeLiveAgy(nowMs, Boolean(options.forceRefresh), runner);

    const { manualCalibration } = options.settings;
    const calMs = manualCalibration ? Date.parse(manualCalibration.updatedAt) : NaN;
    const calValid5h =
      manualCalibration?.remaining5h !== undefined &&
      Number.isFinite(calMs) &&
      nowMs - calMs < FIVE_HOURS_MS;
    const calValid7d =
      manualCalibration?.remaining7d !== undefined &&
      Number.isFinite(calMs) &&
      nowMs - calMs < SEVEN_DAYS_MS;

    const poolBudgets = resolvePoolBudgets(options.settings);
    const spendByPool: PoolSpendInput = options.spendByPool ?? {
      gemini: { spend5hUsd: options.spend5hUsd, spend7dUsd: options.spend7dUsd },
      claude_gpt: { spend5hUsd: 0, spend7dUsd: 0 },
    };

    const poolMeta: Array<{ id: ModelPoolId; label: string }> = [
      { id: "gemini", label: "Gemini Models" },
      { id: "claude_gpt", label: "Claude & GPT" },
    ];

    const pools: PoolQuotaStatus[] = poolMeta.map(({ id, label }) => {
      const budget = poolBudgets[id];
      const spend = spendByPool[id];
      return {
        id,
        label,
        window5h: makeWindowStatus("5h", spend.spend5hUsd, budget.budget5hUsd),
        window7d: makeWindowStatus("7d", spend.spend7dUsd, budget.budget7dUsd),
      };
    });

    let mode: QuotaStatus["mode"] = "local_budget";
    let modeLabel = "Local budget";
    let resets5hAt: string | null = null;
    let resets7dAt: string | null = null;
    let agyNote: string | undefined;

    let override5h: number | null = calValid5h ? clamp01(manualCalibration!.remaining5h!) : null;
    let override7d: number | null = calValid7d ? clamp01(manualCalibration!.remaining7d!) : null;

    if (live) {
      mode = "live_agy";
      modeLabel = "Live agy";
      if (live.remaining5h !== null) {
        override5h = live.remaining5h;
        resets5hAt = live.resets5hAt;
      }
      if (live.remaining7d !== null) {
        override7d = live.remaining7d;
        resets7dAt = live.resets7dAt;
      }
      agyNote =
        live.remaining5h === null
          ? `agy v${live.version} (5h local)`
          : `agy v${live.version}`;
    }

    const totalBudget5h = options.spendByPool
      ? poolBudgets.gemini.budget5hUsd + poolBudgets.claude_gpt.budget5hUsd
      : options.settings.budget5hUsd;
    const totalBudget7d = options.spendByPool
      ? poolBudgets.gemini.budget7dUsd + poolBudgets.claude_gpt.budget7dUsd
      : options.settings.budget7dUsd;

    const window5h = makeWindowStatus(
      "5h window",
      options.spend5hUsd,
      totalBudget5h,
      override5h,
      resets5hAt,
    );
    const window7d = makeWindowStatus(
      "7d window",
      options.spend7dUsd,
      totalBudget7d,
      override7d,
      resets7dAt,
    );

    const burnRateUsdPerHour = options.spend5hUsd > 0 ? options.spend5hUsd / 5 : 0;
    const snapshot: QuotaSnapshot = {
      timestamp: new Date(nowMs).toISOString(),
      source: mode,
      remaining5h: window5h.remainingFraction,
      remaining7d: window7d.remainingFraction,
      spend5hUsd: options.spend5hUsd,
      spend7dUsd: options.spend7dUsd,
      burnRateUsdPerHour,
    };

    const sparkline = options.store.appendSnapshot(snapshot, {
      nowMs,
      force: options.forceRefresh,
    });

    return {
      mode,
      modeLabel,
      updatedAt: snapshot.timestamp,
      window5h,
      window7d,
      pools,
      burnRateSeries: options.burnRateSeries ?? [],
      sparkline,
      agyNote,
    };
  }
}
