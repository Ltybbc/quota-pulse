export type TimeWindow = "5h" | "24h" | "7d";

export type Locale = "ru" | "en" | "es";

export type QuotaMode = "local_budget" | "live_agy";

export type ModelPoolId = "gemini" | "claude_gpt";

export type PlanPresetId = "free_plus" | "pro" | "ultra" | "custom";

export interface PoolBudget {
  budget5hUsd: number;
  budget7dUsd: number;
}

export interface PoolBudgets {
  gemini: PoolBudget;
  claude_gpt: PoolBudget;
}

export const PLAN_PRESETS: Record<
  Exclude<PlanPresetId, "custom">,
  { label: string; pools: PoolBudgets }
> = {
  free_plus: {
    label: "Free / Plus",
    pools: {
      gemini: { budget5hUsd: 8, budget7dUsd: 30 },
      claude_gpt: { budget5hUsd: 4, budget7dUsd: 12 },
    },
  },
  pro: {
    label: "Pro",
    pools: {
      gemini: { budget5hUsd: 32, budget7dUsd: 110 },
      claude_gpt: { budget5hUsd: 15, budget7dUsd: 40 },
    },
  },
  ultra: {
    label: "Ultra",
    pools: {
      gemini: { budget5hUsd: 90, budget7dUsd: 320 },
      claude_gpt: { budget5hUsd: 45, budget7dUsd: 140 },
    },
  },
};

export interface ModelPrice {
  inputPerM: number;
  outputPerM: number;
  cacheReadPerM: number;
}

export interface ManualCalibration {
  remaining5h?: number;
  remaining7d?: number;
  updatedAt: string;
}

export interface PluginSettings {
  locale?: Locale;
  planPreset?: PlanPresetId;
  pools?: PoolBudgets;
  budget5hUsd: number;
  budget7dUsd: number;
  manualCalibration?: ManualCalibration | null;
  pricingOverrides?: Record<string, ModelPrice>;
}

export interface QuotaWindowStatus {
  label: string;
  remainingFraction: number;
  usedFraction: number;
  rawUsedFraction?: number;
  overBudget?: boolean;
  spentUsd: number;
  budgetUsd: number | null;
  resetsAt: string | null;
}

export interface PoolQuotaStatus {
  id: ModelPoolId;
  label: string;
  window5h: QuotaWindowStatus;
  window7d: QuotaWindowStatus;
}

export interface BurnRatePoint {
  bucketStart: string;
  bucketEnd: string;
  label: string;
  costUsd: number;
  burnRateUsdPerHour: number;
}

export interface QuotaSnapshot {
  timestamp: string;
  source: QuotaMode;
  remaining5h: number;
  remaining7d: number;
  spend5hUsd: number;
  spend7dUsd: number;
  burnRateUsdPerHour: number;
}

export interface QuotaStatus {
  mode: QuotaMode;
  modeLabel: string;
  updatedAt: string;
  window5h: QuotaWindowStatus;
  window7d: QuotaWindowStatus;
  pools: PoolQuotaStatus[];
  burnRateSeries: BurnRatePoint[];
  sparkline: QuotaSnapshot[];
  agyNote?: string;
}

export interface ProjectUsage {
  project: string;
  workspacePath: string | null;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheHitRate: number;
  costUsd: number;
  conversations: number;
}

export interface ModelUsage {
  model: string;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  cacheHitRate: number;
  costUsd: number;
}

export interface AnomalyWarning {
  code: string;
  severity: "info" | "warning" | "danger";
  message: string;
}

export interface AdvisorReport {
  cacheHitRate: number;
  burnRateUsdPerHour: number;
  hoursTo5hLimit: number | null;
  hoursTo7dLimit: number | null;
  activeModel: string | null;
  recommendedModel: string | null;
  headline: string;
  warnings: AnomalyWarning[];
}

export interface TaskItem {
  id: string;
  project: string;
  title: string;
  done: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardPayload {
  generatedAt: string;
  window: TimeWindow;
  selectedProject: string | null;
  quota: QuotaStatus;
  totals: {
    inputTokens: number;
    cacheReadTokens: number;
    outputTokens: number;
    totalTokens: number;
    cacheHitRate: number;
    costUsd: number;
  };
  topProjects: ProjectUsage[];
  availableProjects: string[];
  models: ModelUsage[];
  advisor: AdvisorReport;
  settings: PluginSettings;
  tasks: TaskItem[];
}
