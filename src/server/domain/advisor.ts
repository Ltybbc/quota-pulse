import { normalizeLocale } from "../../shared/i18n.js";
import type {
  AdvisorReport,
  AnomalyWarning,
  Locale,
  ModelPoolId,
  ModelUsage,
  PoolQuotaStatus,
  QuotaStatus,
} from "../../shared/types.js";
import {
  classifyModelPool,
  formatModelDisplayName,
  isLightModel,
  normalizeModelKey,
} from "./pricing.js";

export interface AdvisorInput {
  inputTokens: number;
  cacheReadTokens: number;
  spend5hUsd: number;
  spend7dUsd: number;
  quota: QuotaStatus;
  models: ModelUsage[];
  logWarnings: AnomalyWarning[];
  activeModel?: string | null;
  locale?: Locale;
}

interface AdvisorMessages {
  claudeSonnetPressure: string;
  claudeSonnetRoutine: string;
  geminiFlashOrHydrogen: string;
  geminiHydrogenRoutine: string;
  lowCacheHit: (pct: string) => string;
  poolOverBudget: (names: string) => string;
  highBurnWithEta: (rate: string, hours: string) => string;
  highBurnLowPool: string;
  elevatedBurnLight: (rate: string) => string;
  elevatedBurnHeavy: (rate: string) => string;
  siblingTip: (activePool: string, siblingPool: string) => string;
  healthyHeadline: string;
  lightSiblingHeadline: (model: string, tip: string) => string;
  lightLowCacheHeadline: (model: string) => string;
  lightDangerHeadline: (model: string) => string;
  lightHealthyHeadline: (model: string) => string;
  heavyDangerHeadline: string;
  recommendHeadline: (model: string) => string;
}

const ADVISOR_MESSAGES: Record<Locale, AdvisorMessages> = {
  ru: {
    claudeSonnetPressure: "Claude Sonnet 5.5 (в 2x дешевле)",
    claudeSonnetRoutine: "Claude Sonnet 5.5 для рутинных шагов",
    geminiFlashOrHydrogen: "Gemini 3.8 Flash или Gemini 4 Hydrogen",
    geminiHydrogenRoutine: "Gemini 4 Hydrogen для обычного кода",
    lowCacheHit: (pct) =>
      `Cache hit rate ${pct}% (< 60%). Переиспользуйте стабильный контекст и короткие сессии, чтобы экономить до 90% входных токенов.`,
    poolOverBudget: (names) =>
      `Превышен локальный потолок в пуле ${names}. Откалибруйте лимит по % из Usage или перенесите рутину в свободный пул.`,
    highBurnWithEta: (rate, hours) =>
      `Высокий темп расхода ($${rate}/ч): ~${hours}ч до лимита.`,
    highBurnLowPool: "Остаток в одном из пулов ниже 15%.",
    elevatedBurnLight: (rate) =>
      `Повышенный темп расхода ($${rate}/ч). Держите сессии короткими для высокого cache hit %.`,
    elevatedBurnHeavy: (rate) =>
      `Повышенный темп расхода ($${rate}/ч). Для рутины лучше использовать лёгкую модель.`,
    siblingTip: (activePool, siblingPool) =>
      `Пул ${activePool} близок к лимиту — рутинные задачи можно перенести в свободный пул ${siblingPool}.`,
    healthyHeadline: "Расход в пределах здорового бюджета.",
    lightSiblingHeadline: (model, tip) => `Оптимальная модель (${model}) активна. ${tip}`,
    lightLowCacheHeadline: (model) =>
      `Оптимальная модель (${model}) активна — повысьте cache hit % и сократите длину сессий.`,
    lightDangerHeadline: (model) =>
      `Оптимальная модель (${model}) уже выбрана — контролируйте длину сессий и темп запросов.`,
    lightHealthyHeadline: (model) =>
      `Оптимальная модель (${model}) уже активна — следите за длиной сессий и cache hit %.`,
    heavyDangerHeadline:
      "Высокая нагрузка на бюджет — переключитесь на лёгкую модель или снизьте темп.",
    recommendHeadline: (model) =>
      `Совет: попробуйте ${model}, чтобы растянуть квоту.`,
  },
  en: {
    claudeSonnetPressure: "Claude Sonnet 5.5 (2x cheaper)",
    claudeSonnetRoutine: "Claude Sonnet 5.5 for routine steps",
    geminiFlashOrHydrogen: "Gemini 3.8 Flash or Gemini 4 Hydrogen",
    geminiHydrogenRoutine: "Gemini 4 Hydrogen for standard coding",
    lowCacheHit: (pct) =>
      `Cache hit rate ${pct}% (< 60%). Reuse stable context and keep sessions short to save up to 90% of input tokens.`,
    poolOverBudget: (names) =>
      `Local budget exceeded in pool ${names}. Calibrate from Usage % or shift routine work to the free pool.`,
    highBurnWithEta: (rate, hours) =>
      `High burn rate ($${rate}/h): ~${hours}h until limit.`,
    highBurnLowPool: "Remaining quota in one of the pools is below 15%.",
    elevatedBurnLight: (rate) =>
      `Elevated burn rate ($${rate}/h). Keep sessions short for a high cache hit %.`,
    elevatedBurnHeavy: (rate) =>
      `Elevated burn rate ($${rate}/h). Consider switching to a lighter model for routine tasks.`,
    siblingTip: (activePool, siblingPool) =>
      `${activePool} pool is near its limit — you can shift routine tasks to ${siblingPool}.`,
    healthyHeadline: "Spending is within a healthy budget.",
    lightSiblingHeadline: (model, tip) => `Optimal model (${model}) is active. ${tip}`,
    lightLowCacheHeadline: (model) =>
      `Optimal model (${model}) is active — improve cache hit % and shorten sessions.`,
    lightDangerHeadline: (model) =>
      `Optimal model (${model}) is already selected — control session length and request pace.`,
    lightHealthyHeadline: (model) =>
      `Optimal model (${model}) is already active — keep sessions short and cache hit % high.`,
    heavyDangerHeadline:
      "High budget pressure — switch to a lighter model or slow down request pace.",
    recommendHeadline: (model) => `Tip: try ${model} to stretch your quota.`,
  },
  es: {
    claudeSonnetPressure: "Claude Sonnet 5.5 (2x más barato)",
    claudeSonnetRoutine: "Claude Sonnet 5.5 para tareas rutinarias",
    geminiFlashOrHydrogen: "Gemini 3.8 Flash o Gemini 4 Hydrogen",
    geminiHydrogenRoutine: "Gemini 4 Hydrogen para código estándar",
    lowCacheHit: (pct) =>
      `Cache hit rate ${pct}% (< 60%). Reutiliza contexto estable y mantén sesiones cortas para ahorrar hasta 90% de tokens de entrada.`,
    poolOverBudget: (names) =>
      `Límite local superado en el grupo ${names}. Calibra desde el % de Usage o mueve la rutina al grupo libre.`,
    highBurnWithEta: (rate, hours) =>
      `Ritmo de gasto alto ($${rate}/h): ~${hours}h hasta el límite.`,
    highBurnLowPool: "El saldo restante en uno de los grupos está por debajo del 15%.",
    elevatedBurnLight: (rate) =>
      `Ritmo de gasto elevado ($${rate}/h). Mantén sesiones cortas para un cache hit % alto.`,
    elevatedBurnHeavy: (rate) =>
      `Ritmo de gasto elevado ($${rate}/h). Usa un modelo más ligero para tareas rutinarias.`,
    siblingTip: (activePool, siblingPool) =>
      `El grupo ${activePool} está cerca del límite — puedes mover tareas rutinarias a ${siblingPool}.`,
    healthyHeadline: "El gasto está dentro de un presupuesto saludable.",
    lightSiblingHeadline: (model, tip) => `Modelo óptimo (${model}) activo. ${tip}`,
    lightLowCacheHeadline: (model) =>
      `Modelo óptimo (${model}) activo — mejora el cache hit % y acorta las sesiones.`,
    lightDangerHeadline: (model) =>
      `El modelo óptimo (${model}) ya está seleccionado — controla la duración de las sesiones y el ritmo.`,
    lightHealthyHeadline: (model) =>
      `El modelo óptimo (${model}) ya está activo — mantén sesiones cortas y buen cache hit %.`,
    heavyDangerHeadline:
      "Alta presión en el presupuesto — cambia a un modelo más ligero o reduce el ritmo.",
    recommendHeadline: (model) => `Consejo: prueba ${model} para estirar tu cuota.`,
  },
};

function pickRecommendedModel(
  models: ModelUsage[],
  quota: QuotaStatus,
  burnRateUsdPerHour: number,
  activeModel: string | null,
  msg: AdvisorMessages,
): string | null {
  // Never recommend switching away if user is already on an optimal light model
  if (activeModel && isLightModel(activeModel)) {
    return null;
  }

  const candidateRaw = activeModel ?? [...models].sort((a, b) => b.costUsd - a.costUsd)[0]?.model;
  if (!candidateRaw) {
    return null;
  }

  const key = normalizeModelKey(candidateRaw);
  const poolUnderPressure = (quota.pools ?? []).some(
    (p) =>
      p.window5h.remainingFraction < 0.35 ||
      p.window7d.remainingFraction < 0.35 ||
      p.window5h.overBudget ||
      p.window7d.overBudget,
  );
  const highPressure =
    poolUnderPressure ||
    quota.window5h.remainingFraction < 0.35 ||
    quota.window7d.remainingFraction < 0.35 ||
    burnRateUsdPerHour >= 0.8;

  if (key === "claude-opus-5.5") {
    return highPressure ? msg.claudeSonnetPressure : msg.claudeSonnetRoutine;
  }
  if (key === "gemini-4-carbon" || key === "gemini-4-neon") {
    return highPressure ? msg.geminiFlashOrHydrogen : msg.geminiHydrogenRoutine;
  }
  if (key === "gemini-3.1-pro" && highPressure) {
    return "Gemini 3.8 Flash";
  }
  return null;
}

function isPoolTight(pool: PoolQuotaStatus): boolean {
  return (
    Boolean(pool.window5h.overBudget) ||
    Boolean(pool.window7d.overBudget) ||
    pool.window5h.remainingFraction <= 0.3 ||
    pool.window7d.remainingFraction <= 0.3
  );
}

function isPoolHeadroom(pool: PoolQuotaStatus): boolean {
  return (
    !pool.window5h.overBudget &&
    !pool.window7d.overBudget &&
    pool.window5h.remainingFraction >= 0.5 &&
    pool.window7d.remainingFraction >= 0.5
  );
}

export function buildAdvisorReport(input: AdvisorInput): AdvisorReport {
  const msg = ADVISOR_MESSAGES[normalizeLocale(input.locale)];
  const promptInputTotal = input.inputTokens + input.cacheReadTokens;
  const cacheHitRate =
    promptInputTotal > 0 ? input.cacheReadTokens / promptInputTotal : 0;

  const burnRateUsdPerHour =
    input.spend5hUsd > 0 ? input.spend5hUsd / 5 : 0;

  const remaining5hBudgetUsd =
    input.quota.window5h.budgetUsd !== null
      ? input.quota.window5h.remainingFraction * input.quota.window5h.budgetUsd
      : null;
  const remaining7dBudgetUsd =
    input.quota.window7d.budgetUsd !== null
      ? input.quota.window7d.remainingFraction * input.quota.window7d.budgetUsd
      : null;

  const hoursTo5hLimit =
    burnRateUsdPerHour > 0.001 && remaining5hBudgetUsd !== null
      ? remaining5hBudgetUsd / burnRateUsdPerHour
      : null;

  const burn7dPerHour = input.spend7dUsd > 0 ? input.spend7dUsd / (7 * 24) : 0;
  const effectiveBurnFor7d = Math.max(burn7dPerHour, burnRateUsdPerHour * 0.5);
  const hoursTo7dLimit =
    effectiveBurnFor7d > 0.001 && remaining7dBudgetUsd !== null
      ? remaining7dBudgetUsd / effectiveBurnFor7d
      : null;

  const warnings: AnomalyWarning[] = [...input.logWarnings];

  if (promptInputTotal >= 1000 && cacheHitRate < 0.6) {
    warnings.push({
      code: "LOW_CACHE_HIT",
      severity: "warning",
      message: msg.lowCacheHit((cacheHitRate * 100).toFixed(0)),
    });
  }

  const pools = input.quota.pools ?? [];
  const overBudgetPools = pools.filter(
    (p) => p.window5h.overBudget || p.window7d.overBudget,
  );
  const dangerPools = pools.filter(
    (p) =>
      p.window5h.remainingFraction <= 0.15 || p.window7d.remainingFraction <= 0.15,
  );
  const warnPools = pools.filter(
    (p) =>
      !dangerPools.includes(p) &&
      (p.window5h.remainingFraction <= 0.3 || p.window7d.remainingFraction <= 0.3),
  );

  const activeModel =
    input.activeModel && input.activeModel !== "unknown"
      ? input.activeModel
      : [...input.models].sort((a, b) => b.costUsd - a.costUsd)[0]?.model ?? null;
  const activeIsLight = activeModel !== null && isLightModel(activeModel);
  const activeModelDisplay = activeModel ? formatModelDisplayName(activeModel) : null;

  if (overBudgetPools.length > 0) {
    const names = overBudgetPools.map((p) => p.label).join(", ");
    warnings.push({
      code: "POOL_OVER_BUDGET",
      severity: "danger",
      message: msg.poolOverBudget(names),
    });
  } else if (
    dangerPools.length > 0 ||
    input.quota.window5h.remainingFraction <= 0.15 ||
    (hoursTo5hLimit !== null && hoursTo5hLimit < 1.0)
  ) {
    warnings.push({
      code: "HIGH_BURN_RATE",
      severity: "danger",
      message:
        hoursTo5hLimit !== null
          ? msg.highBurnWithEta(burnRateUsdPerHour.toFixed(2), hoursTo5hLimit.toFixed(1))
          : msg.highBurnLowPool,
    });
  } else if (
    warnPools.length > 0 ||
    input.quota.window5h.remainingFraction <= 0.3 ||
    (hoursTo5hLimit !== null && hoursTo5hLimit < 2.5)
  ) {
    warnings.push({
      code: "ELEVATED_BURN_RATE",
      severity: "warning",
      message: activeIsLight
        ? msg.elevatedBurnLight(burnRateUsdPerHour.toFixed(2))
        : msg.elevatedBurnHeavy(burnRateUsdPerHour.toFixed(2)),
    });
  }

  const recommendedModel = pickRecommendedModel(
    input.models,
    input.quota,
    burnRateUsdPerHour,
    activeModel,
    msg,
  );

  // Check if active pool is tight while sibling pool has headroom
  let siblingTip: string | null = null;
  if (activeModel && pools.length === 2) {
    const activePoolId: ModelPoolId = classifyModelPool(activeModel);
    const activePool = pools.find((p) => p.id === activePoolId);
    const siblingPool = pools.find((p) => p.id !== activePoolId);
    if (activePool && siblingPool && isPoolTight(activePool) && isPoolHeadroom(siblingPool)) {
      siblingTip = msg.siblingTip(activePool.label, siblingPool.label);
      if (!warnings.some((w) => w.code === "SIBLING_POOL_HEADROOM")) {
        warnings.push({
          code: "SIBLING_POOL_HEADROOM",
          severity: "info",
          message: siblingTip,
        });
      }
    }
  }

  let headline = msg.healthyHeadline;
  if (activeIsLight && activeModelDisplay) {
    if (siblingTip) {
      headline = msg.lightSiblingHeadline(activeModelDisplay, siblingTip);
    } else if (warnings.some((w) => w.code === "LOW_CACHE_HIT")) {
      headline = msg.lightLowCacheHeadline(activeModelDisplay);
    } else if (warnings.some((w) => w.severity === "danger")) {
      headline = msg.lightDangerHeadline(activeModelDisplay);
    } else {
      headline = msg.lightHealthyHeadline(activeModelDisplay);
    }
  } else if (warnings.some((w) => w.severity === "danger")) {
    headline = msg.heavyDangerHeadline;
  } else if (warnings.length > 0) {
    headline = warnings[0].message;
  } else if (recommendedModel) {
    headline = msg.recommendHeadline(recommendedModel);
  }

  return {
    cacheHitRate,
    burnRateUsdPerHour,
    hoursTo5hLimit,
    hoursTo7dLimit,
    activeModel: activeModelDisplay,
    recommendedModel,
    headline,
    warnings,
  };
}
