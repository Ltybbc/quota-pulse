import type { Locale, TimeWindow } from "./types.js";

export const SUPPORTED_LOCALES: readonly Locale[] = ["ru", "en", "es"];

export const LOCALE_LABELS: Record<Locale, string> = {
  ru: "RU",
  en: "EN",
  es: "ES",
};

export function normalizeLocale(raw: unknown): Locale {
  if (raw === "en" || raw === "es" || raw === "ru") {
    return raw;
  }
  return "ru";
}

export interface UiStrings {
  langAriaLabel: string;
  tabs: {
    quota: string;
    tasks: string;
  };
  loading: {
    metrics: string;
    connecting: string;
  };
  status: {
    refreshed: string;
    presetApplied: string;
    budgetsSaved: string;
    calibrated: string;
    sentToChat: string;
    sendRejected: string;
    sendFailed: string;
    addedToContext: string;
    contextFailed: string;
    cancelled: string;
    connectError: string;
    toolError: string;
    requestError: string;
    localeSaved: string;
  };
  quota: {
    hideSettings: string;
    budgetSettings: string;
    refresh: string;
    overBudget: string;
    remainingPrefix: string;
    overBudgetWarn: string;
    calibrateBtn: string;
    planPreset: string;
    calibrateTitle: string;
    calibratePoolAria: string;
    calibrateWindowAria: string;
    windowOption: (w: "5h" | "7d") => string;
    pctPlaceholder: string;
    calibrateSubmit: string;
    errPctEmpty: string;
    errPctRange: string;
    poolBudgetsHint: string;
    saveBtn: string;
    sparklineLabel: (w: TimeWindow) => string;
    perHourUnit: string;
    cacheHitLabel: (pct: number) => string;
    hoursTo5hLimit: (hours: number) => string;
    windowCost: (w: TimeWindow, usd: string) => string;
    activeModel: (name: string) => string;
    recommendedModel: (name: string) => string;
    topProjects: string;
    noDataForWindow: (w: TimeWindow) => string;
    colProject: string;
    colTokens: string;
    colCache: string;
    colCost: string;
  };
  tasks: {
    projectLabel: string;
    allProjects: string;
    customProjectOption: string;
    customProjectPlaceholder: string;
    newTaskPlaceholder: string;
    addBtn: string;
    emptyList: string;
    deleteTitle: string;
    toChat: string;
    toContext: string;
  };
}

const RU_STRINGS: UiStrings = {
  langAriaLabel: "Язык интерфейса",
  tabs: {
    quota: "Квоты",
    tasks: "Задачи",
  },
  loading: {
    metrics: "Загрузка метрик…",
    connecting: "Подключение к хосту…",
  },
  status: {
    refreshed: "Обновлено",
    presetApplied: "Пресет применён",
    budgetsSaved: "Лимиты сохранены",
    calibrated: "Откалибровано",
    sentToChat: "Отправлено в чат",
    sendRejected: "Отправка отклонена хостом",
    sendFailed: "Не удалось отправить в чат",
    addedToContext: "Добавлено в контекст",
    contextFailed: "Не удалось обновить контекст",
    cancelled: "Запрос отменён",
    connectError: "Ошибка подключения",
    toolError: "Ошибка выполнения инструмента.",
    requestError: "Ошибка запроса к серверу",
    localeSaved: "Язык: RU",
  },
  quota: {
    hideSettings: "Скрыть",
    budgetSettings: "Бюджет",
    refresh: "Обновить",
    overBudget: "Over budget",
    remainingPrefix: "ост.",
    overBudgetWarn: "Лимит превышен — откалибруйте по Usage",
    calibrateBtn: "Калибровать",
    planPreset: "Пресет тарифа",
    calibrateTitle: "Быстрая калибровка по % из Usage",
    calibratePoolAria: "Пул для калибровки",
    calibrateWindowAria: "Окно для калибровки",
    windowOption: (w) => `Окно ${w}`,
    pctPlaceholder: "Остаток % (напр. 86)",
    calibrateSubmit: "Откалибровать",
    errPctEmpty: "Укажите остаток % из Usage.",
    errPctRange: "Введите число от 0 до 100.",
    poolBudgetsHint: "Лимиты пулов ($)",
    saveBtn: "Сохранить",
    sparklineLabel: (w) =>
      w === "5h"
        ? "Burn rate (5h · 30м)"
        : w === "7d"
          ? "Burn rate (7d · 1д)"
          : "Burn rate (24h · 1ч)",
    perHourUnit: "/ч",
    cacheHitLabel: (pct) => `Cache hit: ${pct}%`,
    hoursTo5hLimit: (h) => `До 5h лимита: ~${h.toFixed(1)}ч`,
    windowCost: (w, usd) => `Окно ${w}: ${usd}`,
    activeModel: (name) => `Активна: ${name}`,
    recommendedModel: (name) => `Совет: ${name}`,
    topProjects: "Топ-5 проектов",
    noDataForWindow: (w) => `Нет локальных данных по токенам за окно ${w}.`,
    colProject: "Проект",
    colTokens: "Токены",
    colCache: "Cache",
    colCost: "API-$",
  },
  tasks: {
    projectLabel: "Проект",
    allProjects: "Все проекты",
    customProjectOption: "+ Ввести проект вручную…",
    customProjectPlaceholder: "Название проекта (например, quota-pulse)",
    newTaskPlaceholder: "Новая задача (0 токенов модели)…",
    addBtn: "Добавить",
    emptyList: "Список задач пуст. Добавьте задачу без расхода токенов.",
    deleteTitle: "Удалить",
    toChat: "В чат",
    toContext: "В контекст",
  },
};

const EN_STRINGS: UiStrings = {
  langAriaLabel: "Interface language",
  tabs: {
    quota: "Quotas",
    tasks: "Tasks",
  },
  loading: {
    metrics: "Loading metrics…",
    connecting: "Connecting to host…",
  },
  status: {
    refreshed: "Refreshed",
    presetApplied: "Preset applied",
    budgetsSaved: "Budgets saved",
    calibrated: "Calibrated",
    sentToChat: "Sent to chat",
    sendRejected: "Rejected by host",
    sendFailed: "Failed to send to chat",
    addedToContext: "Added to context",
    contextFailed: "Failed to update context",
    cancelled: "Request cancelled",
    connectError: "Connection error",
    toolError: "Tool execution error.",
    requestError: "Server request error",
    localeSaved: "Language: EN",
  },
  quota: {
    hideSettings: "Hide",
    budgetSettings: "Budget",
    refresh: "Refresh",
    overBudget: "Over budget",
    remainingPrefix: "rem.",
    overBudgetWarn: "Budget exceeded — calibrate from Usage",
    calibrateBtn: "Calibrate",
    planPreset: "Plan preset",
    calibrateTitle: "Quick calibration by % from Usage",
    calibratePoolAria: "Pool to calibrate",
    calibrateWindowAria: "Window to calibrate",
    windowOption: (w) => `${w} window`,
    pctPlaceholder: "Remaining % (e.g. 86)",
    calibrateSubmit: "Calibrate",
    errPctEmpty: "Enter remaining % from Usage.",
    errPctRange: "Enter a number from 0 to 100.",
    poolBudgetsHint: "Pool budgets ($)",
    saveBtn: "Save",
    sparklineLabel: (w) =>
      w === "5h"
        ? "Burn rate (5h · 30m)"
        : w === "7d"
          ? "Burn rate (7d · 1d)"
          : "Burn rate (24h · 1h)",
    perHourUnit: "/h",
    cacheHitLabel: (pct) => `Cache hit: ${pct}%`,
    hoursTo5hLimit: (h) => `To 5h limit: ~${h.toFixed(1)}h`,
    windowCost: (w, usd) => `${w} window: ${usd}`,
    activeModel: (name) => `Active: ${name}`,
    recommendedModel: (name) => `Tip: ${name}`,
    topProjects: "Top 5 projects",
    noDataForWindow: (w) => `No local token data for the ${w} window.`,
    colProject: "Project",
    colTokens: "Tokens",
    colCache: "Cache",
    colCost: "API-$",
  },
  tasks: {
    projectLabel: "Project",
    allProjects: "All projects",
    customProjectOption: "+ Enter project manually…",
    customProjectPlaceholder: "Project name (e.g. quota-pulse)",
    newTaskPlaceholder: "New task (0 model tokens)…",
    addBtn: "Add",
    emptyList: "Task list is empty. Add a task using 0 model tokens.",
    deleteTitle: "Delete",
    toChat: "To chat",
    toContext: "To context",
  },
};

const ES_STRINGS: UiStrings = {
  langAriaLabel: "Idioma de la interfaz",
  tabs: {
    quota: "Cuotas",
    tasks: "Tareas",
  },
  loading: {
    metrics: "Cargando métricas…",
    connecting: "Conectando al host…",
  },
  status: {
    refreshed: "Actualizado",
    presetApplied: "Plan aplicado",
    budgetsSaved: "Límites guardados",
    calibrated: "Calibrado",
    sentToChat: "Enviado al chat",
    sendRejected: "Envío rechazado por el host",
    sendFailed: "No se pudo enviar al chat",
    addedToContext: "Añadido al contexto",
    contextFailed: "No se pudo actualizar el contexto",
    cancelled: "Solicitud cancelada",
    connectError: "Error de conexión",
    toolError: "Error al ejecutar la herramienta.",
    requestError: "Error de solicitud al servidor",
    localeSaved: "Idioma: ES",
  },
  quota: {
    hideSettings: "Ocultar",
    budgetSettings: "Presupuesto",
    refresh: "Actualizar",
    overBudget: "Sobre límite",
    remainingPrefix: "rest.",
    overBudgetWarn: "Límite superado — calibra desde Usage",
    calibrateBtn: "Calibrar",
    planPreset: "Plan predefinido",
    calibrateTitle: "Calibración rápida por % desde Usage",
    calibratePoolAria: "Grupo a calibrar",
    calibrateWindowAria: "Ventana a calibrar",
    windowOption: (w) => `Ventana ${w}`,
    pctPlaceholder: "Restante % (ej. 86)",
    calibrateSubmit: "Calibrar",
    errPctEmpty: "Indica el % restante desde Usage.",
    errPctRange: "Introduce un número entre 0 y 100.",
    poolBudgetsHint: "Límites de grupos ($)",
    saveBtn: "Guardar",
    sparklineLabel: (w) =>
      w === "5h"
        ? "Burn rate (5h · 30m)"
        : w === "7d"
          ? "Burn rate (7d · 1d)"
          : "Burn rate (24h · 1h)",
    perHourUnit: "/h",
    cacheHitLabel: (pct) => `Cache hit: ${pct}%`,
    hoursTo5hLimit: (h) => `Hasta límite 5h: ~${h.toFixed(1)}h`,
    windowCost: (w, usd) => `Ventana ${w}: ${usd}`,
    activeModel: (name) => `Activa: ${name}`,
    recommendedModel: (name) => `Consejo: ${name}`,
    topProjects: "Top 5 proyectos",
    noDataForWindow: (w) => `No hay datos locales de tokens para la ventana ${w}.`,
    colProject: "Proyecto",
    colTokens: "Tokens",
    colCache: "Cache",
    colCost: "API-$",
  },
  tasks: {
    projectLabel: "Proyecto",
    allProjects: "Todos los proyectos",
    customProjectOption: "+ Escribir proyecto manualmente…",
    customProjectPlaceholder: "Nombre del proyecto (ej. quota-pulse)",
    newTaskPlaceholder: "Nueva tarea (0 tokens del modelo)…",
    addBtn: "Añadir",
    emptyList: "La lista está vacía. Añade una tarea sin gastar tokens.",
    deleteTitle: "Eliminar",
    toChat: "Al chat",
    toContext: "Al contexto",
  },
};

export const UI_STRINGS: Record<Locale, UiStrings> = {
  ru: RU_STRINGS,
  en: EN_STRINGS,
  es: ES_STRINGS,
};

export function getStrings(locale?: Locale): UiStrings {
  return UI_STRINGS[normalizeLocale(locale)];
}
