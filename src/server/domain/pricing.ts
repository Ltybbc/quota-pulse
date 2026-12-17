import type { ModelPoolId, ModelPrice } from "../../shared/types.js";

const FLASH_38_CUTOFF_MS = Date.parse("2027-01-01T00:00:00.000Z");

const BASE_PRICES: Record<string, ModelPrice> = {
  "gemini-4-carbon": { inputPerM: 4.0, outputPerM: 20.0, cacheReadPerM: 0.4 },
  "gemini-4-neon": { inputPerM: 3.0, outputPerM: 15.0, cacheReadPerM: 0.3 },
  "gemini-4-hydrogen": { inputPerM: 1.5, outputPerM: 7.5, cacheReadPerM: 0.15 },
  "gemini-3.1-pro": { inputPerM: 2.0, outputPerM: 12.0, cacheReadPerM: 0.2 },
  "claude-opus-5.5": { inputPerM: 4.0, outputPerM: 20.0, cacheReadPerM: 0.2 },
  "claude-sonnet-5.5": { inputPerM: 2.0, outputPerM: 10.0, cacheReadPerM: 0.1 },
};

const FLASH_38_BEFORE_2027: ModelPrice = {
  inputPerM: 0.75,
  outputPerM: 3.75,
  cacheReadPerM: 0.075,
};

const FLASH_38_FROM_2027: ModelPrice = {
  inputPerM: 1.5,
  outputPerM: 7.5,
  cacheReadPerM: 0.15,
};

const DEFAULT_FALLBACK_PRICE: ModelPrice = BASE_PRICES["gemini-4-hydrogen"];

export function normalizeModelKey(rawModel: string): string {
  const cleaned = rawModel
    .trim()
    .toLowerCase()
    .replace(/^models\//, "")
    .replace(/[\s_]+/g, "-")
    .replace(/-(low|medium|high|minimal|thinking|preview|latest)$/g, "");

  if (cleaned.includes("gemini-4-carbon") || cleaned.includes("carbon")) {
    return "gemini-4-carbon";
  }
  if (cleaned.includes("gemini-4-neon") || cleaned.includes("neon")) {
    return "gemini-4-neon";
  }
  if (cleaned.includes("gemini-4-hydrogen") || cleaned.includes("hydrogen")) {
    return "gemini-4-hydrogen";
  }
  if (
    cleaned.includes("gemini-3.8-flash") ||
    cleaned.includes("gemini-3-8-flash") ||
    cleaned.includes("3.8-flash") ||
    cleaned.includes("3-8-flash")
  ) {
    return "gemini-3.8-flash";
  }
  if (
    cleaned.includes("gemini-3.1-pro") ||
    cleaned.includes("gemini-3-1-pro") ||
    cleaned.includes("3.1-pro") ||
    cleaned.includes("3-1-pro")
  ) {
    return "gemini-3.1-pro";
  }
  if (
    cleaned.includes("claude-opus-5.5") ||
    cleaned.includes("claude-opus-5-5") ||
    cleaned.includes("opus-5.5") ||
    cleaned.includes("opus-5-5")
  ) {
    return "claude-opus-5.5";
  }
  if (
    cleaned.includes("claude-sonnet-5.5") ||
    cleaned.includes("claude-sonnet-5-5") ||
    cleaned.includes("sonnet-5.5") ||
    cleaned.includes("sonnet-5-5")
  ) {
    return "claude-sonnet-5.5";
  }
  return cleaned || "unknown";
}

export function resolveModelPrice(
  model: string,
  timestampMs = Date.now(),
  overrides?: Record<string, ModelPrice>,
): ModelPrice {
  const normalized = normalizeModelKey(model);

  if (overrides) {
    const exactOverride = overrides[model] ?? overrides[normalized];
    if (exactOverride) {
      return exactOverride;
    }
  }

  if (normalized === "gemini-3.8-flash") {
    return timestampMs >= FLASH_38_CUTOFF_MS ? FLASH_38_FROM_2027 : FLASH_38_BEFORE_2027;
  }

  return BASE_PRICES[normalized] ?? DEFAULT_FALLBACK_PRICE;
}

export function calculateTokenCost(
  inputTokens: number,
  cacheReadTokens: number,
  outputTokens: number,
  model: string,
  timestampMs = Date.now(),
  overrides?: Record<string, ModelPrice>,
): number {
  const price = resolveModelPrice(model, timestampMs, overrides);
  const inputCost = (Math.max(0, inputTokens) / 1_000_000) * price.inputPerM;
  const cacheCost = (Math.max(0, cacheReadTokens) / 1_000_000) * price.cacheReadPerM;
  const outputCost = (Math.max(0, outputTokens) / 1_000_000) * price.outputPerM;
  return inputCost + cacheCost + outputCost;
}

export function classifyModelPool(rawModel: string): ModelPoolId {
  const key = normalizeModelKey(rawModel);
  if (
    key.includes("claude") ||
    key.includes("opus") ||
    key.includes("sonnet") ||
    key.includes("haiku") ||
    key.includes("gpt") ||
    key.includes("openai") ||
    /^o[134](?:-|$)/.test(key)
  ) {
    return "claude_gpt";
  }
  return "gemini";
}

export function isLightModel(rawModel: string): boolean {
  const key = normalizeModelKey(rawModel);
  return (
    key === "gemini-4-hydrogen" ||
    key === "gemini-3.8-flash" ||
    key === "claude-sonnet-5.5"
  );
}

const MODEL_DISPLAY_NAMES: Record<string, string> = {
  "gemini-4-carbon": "Gemini 4 Carbon",
  "gemini-4-neon": "Gemini 4 Neon",
  "gemini-4-hydrogen": "Gemini 4 Hydrogen",
  "gemini-3.8-flash": "Gemini 3.8 Flash",
  "gemini-3.1-pro": "Gemini 3.1 Pro",
  "claude-opus-5.5": "Claude Opus 5.5",
  "claude-sonnet-5.5": "Claude Sonnet 5.5",
};

export function formatModelDisplayName(rawModel: string): string {
  const key = normalizeModelKey(rawModel);
  if (MODEL_DISPLAY_NAMES[key]) {
    return MODEL_DISPLAY_NAMES[key];
  }
  return rawModel.trim() || "Unknown";
}

export type CalibrationResult =
  | { ok: true; estimatedBudgetUsd: number }
  | {
      ok: false;
      code: "ZERO_SPEND" | "REMAINING_0" | "REMAINING_100" | "INVALID_INPUT";
      reason: string;
    };

export function calibrateBudgetFromRemainingPct(
  spentUsd: number,
  remainingPct: number,
): CalibrationResult {
  if (
    !Number.isFinite(spentUsd) ||
    !Number.isFinite(remainingPct) ||
    spentUsd < 0 ||
    remainingPct < 0 ||
    remainingPct > 100
  ) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Введите корректный процент от 0 до 100.",
    };
  }
  if (spentUsd <= 0) {
    return {
      ok: false,
      code: "ZERO_SPEND",
      reason: "Невозможно откалибровать: локальный расход в этом окне равен $0.00.",
    };
  }
  if (remainingPct <= 0) {
    return {
      ok: false,
      code: "REMAINING_0",
      reason: "При остатке 0% лимит уже исчерпан — задайте бюджет вручную или выберите пресет.",
    };
  }
  if (remainingPct >= 100) {
    return {
      ok: false,
      code: "REMAINING_100",
      reason: "При остатке 100% невозможно вычислить размер пула (деление на 0).",
    };
  }

  const remainingFraction = remainingPct / 100;
  const rawBudget = spentUsd / (1 - remainingFraction);
  if (!Number.isFinite(rawBudget) || rawBudget <= 0) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      reason: "Некорректный результат калибровки.",
    };
  }

  const estimatedBudgetUsd = Math.min(
    100_000,
    Math.max(0.5, Math.round(rawBudget * 100) / 100),
  );
  return { ok: true, estimatedBudgetUsd };
}
