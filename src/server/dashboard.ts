import type {
  BurnRatePoint,
  DashboardPayload,
  ModelUsage,
  ProjectUsage,
  TimeWindow,
} from "../shared/types.js";
import { collectLogAnomalies } from "./collectors/logs.js";
import { QuotaCollector, type PoolSpendInput } from "./collectors/quota.js";
import { collectConversationProjects } from "./collectors/summaries.js";
import { collectTranscriptEvents } from "./collectors/transcripts.js";
import { buildAdvisorReport } from "./domain/advisor.js";
import { calculateTokenCost, classifyModelPool } from "./domain/pricing.js";
import type { PluginDataStore } from "./storage/plugin-data.js";

const WINDOW_MS: Record<TimeWindow, number> = {
  "5h": 5 * 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
};

const BUCKET_SPEC: Record<TimeWindow, { count: number; bucketMs: number }> = {
  "5h": { count: 10, bucketMs: 30 * 60 * 1000 },
  "24h": { count: 24, bucketMs: 60 * 60 * 1000 },
  "7d": { count: 7, bucketMs: 24 * 60 * 60 * 1000 },
};

function formatBucketLabel(ms: number, window: TimeWindow): string {
  const d = new Date(ms);
  if (window === "7d") {
    return d.toISOString().slice(5, 10);
  }
  return d.toISOString().slice(11, 16);
}

export interface BuildDashboardOptions {
  store: PluginDataStore;
  quotaCollector: QuotaCollector;
  window?: TimeWindow;
  selectedProject?: string | null;
  forceRefresh?: boolean;
  dataDir?: string;
  nowMs?: number;
}

export async function buildDashboard(
  options: BuildDashboardOptions,
): Promise<DashboardPayload> {
  const nowMs = options.nowMs ?? Date.now();
  const window: TimeWindow = options.window ?? "24h";
  const selectedProject = options.selectedProject?.trim() || null;

  const settings = options.store.readSettings();
  const since7dMs = nowMs - WINDOW_MS["7d"];
  const since5hMs = nowMs - WINDOW_MS["5h"];
  const sinceSelectedMs = nowMs - WINDOW_MS[window];

  const [events, summaries, logWarnings] = await Promise.all([
    collectTranscriptEvents({ dataDir: options.dataDir, sinceMs: since7dMs, nowMs }),
    Promise.resolve(collectConversationProjects(options.dataDir)),
    collectLogAnomalies(options.dataDir, settings.locale),
  ]);

  let spend5hUsd = 0;
  let spend7dUsd = 0;

  const spendByPool: PoolSpendInput = {
    gemini: { spend5hUsd: 0, spend7dUsd: 0 },
    claude_gpt: { spend5hUsd: 0, spend7dUsd: 0 },
  };

  let activeModel: string | null = null;
  for (let i = events.length - 1; i >= 0; i--) {
    const m = events[i]?.model;
    if (m && m !== "unknown") {
      activeModel = m;
      break;
    }
  }

  const bucketCfg = BUCKET_SPEC[window];
  const bucketCosts = new Array<number>(bucketCfg.count).fill(0);
  const bucketHours = bucketCfg.bucketMs / (60 * 60 * 1000);

  let totalInput = 0;
  let totalCacheRead = 0;
  let totalOutput = 0;
  let totalCostUsd = 0;

  const projectMap = new Map<
    string,
    {
      project: string;
      workspacePath: string | null;
      inputTokens: number;
      cacheReadTokens: number;
      outputTokens: number;
      costUsd: number;
      conversations: Set<string>;
    }
  >();

  const modelMap = new Map<
    string,
    {
      model: string;
      inputTokens: number;
      cacheReadTokens: number;
      outputTokens: number;
      costUsd: number;
    }
  >();

  const discoveredProjects = new Set<string>(summaries.knownProjects);

  for (const ev of events) {
    const cost = calculateTokenCost(
      ev.inputTokens,
      ev.cacheReadTokens,
      ev.outputTokens,
      ev.model,
      ev.timestampMs,
      settings.pricingOverrides,
    );

    spend7dUsd += cost;
    const poolId = classifyModelPool(ev.model);
    spendByPool[poolId].spend7dUsd += cost;
    if (ev.timestampMs >= since5hMs) {
      spend5hUsd += cost;
      spendByPool[poolId].spend5hUsd += cost;
    }

    if (ev.timestampMs < sinceSelectedMs) {
      continue;
    }

    const projInfo = summaries.byConversationId.get(ev.conversationId);
    const project = projInfo?.project ?? "Unassigned";
    const workspacePath = projInfo?.workspacePath ?? null;
    if (project !== "Unassigned") {
      discoveredProjects.add(project);
    }

    if (selectedProject && project.toLowerCase() !== selectedProject.toLowerCase()) {
      continue;
    }

    if (ev.timestampMs <= nowMs) {
      const idx = Math.min(
        bucketCfg.count - 1,
        Math.max(0, Math.floor((ev.timestampMs - sinceSelectedMs) / bucketCfg.bucketMs)),
      );
      bucketCosts[idx] += cost;
    }

    totalInput += ev.inputTokens;
    totalCacheRead += ev.cacheReadTokens;
    totalOutput += ev.outputTokens;
    totalCostUsd += cost;

    let pBucket = projectMap.get(project);
    if (!pBucket) {
      pBucket = {
        project,
        workspacePath,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        conversations: new Set<string>(),
      };
      projectMap.set(project, pBucket);
    }
    pBucket.inputTokens += ev.inputTokens;
    pBucket.cacheReadTokens += ev.cacheReadTokens;
    pBucket.outputTokens += ev.outputTokens;
    pBucket.costUsd += cost;
    pBucket.conversations.add(ev.conversationId);

    let mBucket = modelMap.get(ev.model);
    if (!mBucket) {
      mBucket = {
        model: ev.model,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        costUsd: 0,
      };
      modelMap.set(ev.model, mBucket);
    }
    mBucket.inputTokens += ev.inputTokens;
    mBucket.cacheReadTokens += ev.cacheReadTokens;
    mBucket.outputTokens += ev.outputTokens;
    mBucket.costUsd += cost;
  }

  const burnRateSeries: BurnRatePoint[] = bucketCosts.map((costUsd, idx) => {
    const startMs = sinceSelectedMs + idx * bucketCfg.bucketMs;
    const endMs = startMs + bucketCfg.bucketMs;
    return {
      bucketStart: new Date(startMs).toISOString(),
      bucketEnd: new Date(endMs).toISOString(),
      label: formatBucketLabel(startMs, window),
      costUsd,
      burnRateUsdPerHour: costUsd / bucketHours,
    };
  });

  const quota = await options.quotaCollector.collect({
    store: options.store,
    settings,
    spend5hUsd,
    spend7dUsd,
    spendByPool,
    burnRateSeries,
    nowMs,
    forceRefresh: options.forceRefresh,
  });

  const topProjects: ProjectUsage[] = [...projectMap.values()]
    .map((p) => {
      const promptTotal = p.inputTokens + p.cacheReadTokens;
      return {
        project: p.project,
        workspacePath: p.workspacePath,
        inputTokens: p.inputTokens,
        cacheReadTokens: p.cacheReadTokens,
        outputTokens: p.outputTokens,
        totalTokens: p.inputTokens + p.cacheReadTokens + p.outputTokens,
        cacheHitRate: promptTotal > 0 ? p.cacheReadTokens / promptTotal : 0,
        costUsd: p.costUsd,
        conversations: p.conversations.size,
      };
    })
    .sort((a, b) => b.costUsd - a.costUsd || b.totalTokens - a.totalTokens)
    .slice(0, 5);

  const models: ModelUsage[] = [...modelMap.values()]
    .map((m) => {
      const promptTotal = m.inputTokens + m.cacheReadTokens;
      return {
        model: m.model,
        inputTokens: m.inputTokens,
        cacheReadTokens: m.cacheReadTokens,
        outputTokens: m.outputTokens,
        cacheHitRate: promptTotal > 0 ? m.cacheReadTokens / promptTotal : 0,
        costUsd: m.costUsd,
      };
    })
    .sort((a, b) => b.costUsd - a.costUsd);

  const totalPromptInput = totalInput + totalCacheRead;
  const totalCacheHitRate = totalPromptInput > 0 ? totalCacheRead / totalPromptInput : 0;

  const advisor = buildAdvisorReport({
    inputTokens: totalInput,
    cacheReadTokens: totalCacheRead,
    spend5hUsd,
    spend7dUsd,
    quota,
    models,
    logWarnings,
    activeModel,
    locale: settings.locale,
  });

  const tasks = options.store.listTasks();
  for (const t of tasks) {
    if (t.project && t.project !== "Unassigned") {
      discoveredProjects.add(t.project);
    }
  }

  return {
    generatedAt: new Date(nowMs).toISOString(),
    window,
    selectedProject,
    quota,
    totals: {
      inputTokens: totalInput,
      cacheReadTokens: totalCacheRead,
      outputTokens: totalOutput,
      totalTokens: totalInput + totalCacheRead + totalOutput,
      cacheHitRate: totalCacheHitRate,
      costUsd: totalCostUsd,
    },
    topProjects,
    availableProjects: [...discoveredProjects].sort((a, b) => a.localeCompare(b)),
    models,
    advisor,
    settings,
    tasks,
  };
}

export function formatDashboardSummary(payload: DashboardPayload): string {
  const poolLines = (payload.quota.pools ?? []).map((p) => {
    const r5 = Math.round(p.window5h.remainingFraction * 100);
    const r7 = Math.round(p.window7d.remainingFraction * 100);
    return `${p.label}: 5h ${r5}% ($${p.window5h.spentUsd.toFixed(2)}/${p.window5h.budgetUsd ?? "?"}), 7d ${r7}% ($${p.window7d.spentUsd.toFixed(2)}/${p.window7d.budgetUsd ?? "?"})`;
  });
  const hitPct = Math.round(payload.totals.cacheHitRate * 100);
  const topProj = payload.topProjects[0];
  const topLine = topProj
    ? `Top project (${payload.window}): ${topProj.project} — $${topProj.costUsd.toFixed(2)}`
    : `No recorded token usage in the ${payload.window} window yet.`;

  return [
    `Quota Pulse (${payload.quota.modeLabel}): ${poolLines.join(" | ") || `5h ${Math.round(payload.quota.window5h.remainingFraction * 100)}%`}.`,
    `Window ${payload.window}: $${payload.totals.costUsd.toFixed(2)} API-eq, cache hit ${hitPct}%, burn $${payload.advisor.burnRateUsdPerHour.toFixed(2)}/h.`,
    topLine,
    `Advisor: ${payload.advisor.headline}`,
  ].join("\n");
}
