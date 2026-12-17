import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import {
  getStrings,
  LOCALE_LABELS,
  normalizeLocale,
  SUPPORTED_LOCALES,
} from "../shared/i18n.js";
import type {
  DashboardPayload,
  Locale,
  ModelPoolId,
  TaskItem,
  TimeWindow,
} from "../shared/types.js";
import { renderQuotaView } from "./components/quota-view.js";
import { renderTasksView } from "./components/tasks-view.js";
import "./styles.css";

type ActiveTab = "quota" | "tasks";

const rootEl = document.getElementById("app") as HTMLElement;

const uiState = {
  connected: false,
  busy: false,
  locale: "ru" as Locale,
  activeTab: "quota" as ActiveTab,
  window: "24h" as TimeWindow,
  selectedTaskProject: "",
  settingsOpen: false,
  calibrationPool: "gemini" as ModelPoolId,
  calibrationWindow: "7d" as "5h" | "7d",
  calibrationPctText: "",
  calibrationError: "",
  statusMessage: "",
  payload: null as DashboardPayload | null,
};

let statusClearTimer: ReturnType<typeof setTimeout> | null = null;

function clearTimers(): void {
  if (statusClearTimer !== null) {
    clearTimeout(statusClearTimer);
    statusClearTimer = null;
  }
}

function setStatus(msg: string): void {
  uiState.statusMessage = msg;
  clearTimers();
  if (msg) {
    statusClearTimer = setTimeout(() => {
      uiState.statusMessage = "";
      render();
    }, 3500);
  }
  render();
}

function applyHostContext(ctx: McpUiHostContext | undefined): void {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
  if (ctx.styles?.css?.fonts) {
    applyHostFonts(ctx.styles.css.fonts);
  }
}

const app = new App({ name: "Quota Pulse", version: "0.1.0" }, {});

async function callToolAndApply(
  name: string,
  args: Record<string, unknown>,
  onDone?: (structured: Record<string, unknown>) => void,
  onToolError?: (message: string) => void,
): Promise<void> {
  if (!uiState.connected) return;
  uiState.busy = true;
  render();
  try {
    const res = await app.callServerTool({ name, arguments: args });
    const structured = (res.structuredContent ?? {}) as Record<string, unknown>;
    if (res.isError) {
      const firstText = res.content?.find((c) => c.type === "text")?.text;
      const errMsg =
        (typeof structured.error === "string" && structured.error) ||
        (typeof firstText === "string" && firstText) ||
        getStrings(uiState.locale).status.toolError;
      if (onToolError) {
        onToolError(errMsg);
      } else {
        setStatus(errMsg);
      }
      return;
    }
    onDone?.(structured);
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : getStrings(uiState.locale).status.requestError;
    if (onToolError) {
      onToolError(msg);
    } else {
      setStatus(msg);
    }
  } finally {
    uiState.busy = false;
    render();
  }
}

function syncLocaleFromPayload(payload: DashboardPayload | null): void {
  if (payload?.settings?.locale) {
    uiState.locale = normalizeLocale(payload.settings.locale);
  }
  document.documentElement.lang = uiState.locale;
}

function handleChangeLocale(nextLocale: Locale): void {
  if (uiState.locale === nextLocale || !uiState.connected || uiState.busy) return;
  uiState.locale = nextLocale;
  document.documentElement.lang = nextLocale;
  render();
  void callToolAndApply(
    "qp_save_settings",
    { window: uiState.window, locale: nextLocale },
    (sc) => {
      if (sc.dashboard) {
        uiState.payload = sc.dashboard as DashboardPayload;
        syncLocaleFromPayload(uiState.payload);
      }
      setStatus(getStrings(nextLocale).status.localeSaved);
    },
  );
}

function render(): void {
  const s = getStrings(uiState.locale);
  document.documentElement.lang = uiState.locale;
  rootEl.setAttribute("data-ready", String(uiState.connected));
  rootEl.replaceChildren();

  const header = document.createElement("header");
  header.className = "qp-header";

  const titleRow = document.createElement("div");
  titleRow.className = "qp-title-row";
  const h1 = document.createElement("h1");
  h1.className = "qp-title";
  h1.textContent = "Quota Pulse";
  titleRow.appendChild(h1);
  header.appendChild(titleRow);

  const headerRight = document.createElement("div");
  headerRight.className = "qp-header-right";

  const statusSpan = document.createElement("span");
  statusSpan.className = "qp-status";
  statusSpan.textContent = uiState.statusMessage;
  headerRight.appendChild(statusSpan);

  const langGroup = document.createElement("div");
  langGroup.className = "qp-lang-switch";
  langGroup.setAttribute("role", "group");
  langGroup.setAttribute("aria-label", s.langAriaLabel);
  for (const loc of SUPPORTED_LOCALES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "qp-lang-btn";
    btn.textContent = LOCALE_LABELS[loc];
    btn.setAttribute("aria-pressed", String(uiState.locale === loc));
    btn.disabled = !uiState.connected || uiState.busy;
    btn.addEventListener("click", () => handleChangeLocale(loc));
    langGroup.appendChild(btn);
  }
  headerRight.appendChild(langGroup);

  header.appendChild(headerRight);
  rootEl.appendChild(header);

  const tabs = document.createElement("nav");
  tabs.className = "qp-tabs";
  tabs.setAttribute("role", "tablist");

  const makeTab = (tabId: ActiveTab, label: string) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "qp-tab";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(uiState.activeTab === tabId));
    btn.textContent = label;
    btn.disabled = !uiState.connected;
    btn.addEventListener("click", () => {
      uiState.activeTab = tabId;
      render();
    });
    return btn;
  };

  tabs.append(makeTab("quota", s.tabs.quota), makeTab("tasks", s.tabs.tasks));
  rootEl.appendChild(tabs);

  const body = document.createElement("main");
  rootEl.appendChild(body);

  if (!uiState.payload) {
    const loading = document.createElement("div");
    loading.className = "qp-loading";
    loading.textContent = uiState.connected ? s.loading.metrics : s.loading.connecting;
    body.appendChild(loading);
    return;
  }

  if (uiState.activeTab === "quota") {
    renderQuotaView(
      body,
      uiState.payload,
      {
        locale: uiState.locale,
        settingsOpen: uiState.settingsOpen,
        busy: uiState.busy || !uiState.connected,
        calibrationPool: uiState.calibrationPool,
        calibrationWindow: uiState.calibrationWindow,
        calibrationPctText: uiState.calibrationPctText,
        calibrationError: uiState.calibrationError,
      },
      {
        onRefresh: () => {
          void callToolAndApply(
            "qp_refresh_quota",
            { window: uiState.window },
            (sc) => {
              uiState.payload = sc as unknown as DashboardPayload;
              syncLocaleFromPayload(uiState.payload);
              setStatus(getStrings(uiState.locale).status.refreshed);
            },
          );
        },
        onChangeWindow: (win) => {
          uiState.window = win;
          void callToolAndApply(
            "qp_get_dashboard",
            { window: win },
            (sc) => {
              uiState.payload = sc as unknown as DashboardPayload;
            },
          );
        },
        onToggleSettings: (open) => {
          uiState.settingsOpen = open;
          uiState.calibrationError = "";
          render();
        },
        onOpenCalibrate: (pool, window) => {
          uiState.settingsOpen = true;
          uiState.calibrationPool = pool;
          uiState.calibrationWindow = window;
          uiState.calibrationError = "";
          render();
        },
        onUpdateCalibrationDraft: (patch) => {
          if (patch.pool !== undefined) uiState.calibrationPool = patch.pool;
          if (patch.window !== undefined) uiState.calibrationWindow = patch.window;
          if (patch.pctText !== undefined) uiState.calibrationPctText = patch.pctText;
          if (patch.error !== undefined) uiState.calibrationError = patch.error;
          if (patch.error !== undefined && !patch.pctText) {
            render();
          }
        },
        onApplyPreset: (preset) => {
          uiState.calibrationError = "";
          void callToolAndApply(
            "qp_save_settings",
            { window: uiState.window, planPreset: preset },
            (sc) => {
              if (sc.dashboard) {
                uiState.payload = sc.dashboard as DashboardPayload;
                syncLocaleFromPayload(uiState.payload);
              }
              setStatus(getStrings(uiState.locale).status.presetApplied);
            },
          );
        },
        onSavePoolBudgets: (pools) => {
          uiState.calibrationError = "";
          void callToolAndApply(
            "qp_save_settings",
            { window: uiState.window, planPreset: "custom", pools },
            (sc) => {
              if (sc.dashboard) {
                uiState.payload = sc.dashboard as DashboardPayload;
                syncLocaleFromPayload(uiState.payload);
              }
              uiState.settingsOpen = false;
              setStatus(getStrings(uiState.locale).status.budgetsSaved);
            },
          );
        },
        onCalibrateByPct: (input) => {
          uiState.calibrationError = "";
          void callToolAndApply(
            "qp_save_settings",
            {
              window: uiState.window,
              calibration: {
                pool: input.pool,
                window: input.window,
                remainingPct: input.remainingPct,
              },
            },
            (sc) => {
              if (sc.dashboard) {
                uiState.payload = sc.dashboard as DashboardPayload;
                syncLocaleFromPayload(uiState.payload);
              }
              uiState.calibrationPctText = "";
              uiState.settingsOpen = false;
              const est =
                typeof sc.calibratedBudgetUsd === "number"
                  ? ` ($${sc.calibratedBudgetUsd.toFixed(2)})`
                  : "";
              setStatus(`${getStrings(uiState.locale).status.calibrated}${est}`);
            },
            (errMsg) => {
              uiState.calibrationError = errMsg;
            },
          );
        },
      },
    );
  } else {
    const caps = uiState.connected ? app.getHostCapabilities() : undefined;
    renderTasksView(
      body,
      {
        locale: uiState.locale,
        tasks: uiState.payload.tasks,
        availableProjects: uiState.payload.availableProjects,
        selectedProject: uiState.selectedTaskProject,
        busy: uiState.busy || !uiState.connected,
        capabilities: {
          canSendMessage: Boolean(caps?.message),
          canUpdateContext: Boolean(caps?.updateModelContext),
        },
      },
      {
        onSelectProject: (project) => {
          uiState.selectedTaskProject = project;
          render();
        },
        onAddTask: (project, title) => {
          void callToolAndApply(
            "qp_tasks_upsert",
            { project, title, done: false },
            (sc) => {
              if (Array.isArray(sc.tasks) && uiState.payload) {
                uiState.payload = {
                  ...uiState.payload,
                  tasks: sc.tasks as TaskItem[],
                  availableProjects: uiState.payload.availableProjects.includes(project)
                    ? uiState.payload.availableProjects
                    : [...uiState.payload.availableProjects, project].sort(),
                };
              }
            },
          );
        },
        onToggleTask: (task, done) => {
          void callToolAndApply(
            "qp_tasks_upsert",
            { id: task.id, project: task.project, title: task.title, done },
            (sc) => {
              if (Array.isArray(sc.tasks) && uiState.payload) {
                uiState.payload = {
                  ...uiState.payload,
                  tasks: sc.tasks as TaskItem[],
                };
              }
            },
          );
        },
        onDeleteTask: (id) => {
          void callToolAndApply("qp_tasks_delete", { id }, (sc) => {
            if (Array.isArray(sc.tasks) && uiState.payload) {
              uiState.payload = {
                ...uiState.payload,
                tasks: sc.tasks as TaskItem[],
              };
            }
          });
        },
        onSendToChat: (task) => {
          void (async () => {
            try {
              const result = await app.sendMessage({
                role: "user",
                content: [
                  {
                    type: "text",
                    text: `[${task.project}] ${task.title}`,
                  },
                ],
              });
              setStatus(
                result.isError
                  ? getStrings(uiState.locale).status.sendRejected
                  : getStrings(uiState.locale).status.sentToChat,
              );
            } catch {
              setStatus(getStrings(uiState.locale).status.sendFailed);
            }
          })();
        },
        onSendToContext: (task) => {
          void (async () => {
            try {
              await app.updateModelContext({
                content: [
                  {
                    type: "text",
                    text: `Project: ${task.project}\nTask: ${task.title}`,
                    _meta: {
                      "com.google.antigravity/ui": {
                        label: `Task: ${task.title.slice(0, 32)}`,
                      },
                    },
                  },
                ],
              });
              setStatus(getStrings(uiState.locale).status.addedToContext);
            } catch {
              setStatus(getStrings(uiState.locale).status.contextFailed);
            }
          })();
        },
      },
    );
  }
}

// Register all MCP App handlers BEFORE app.connect()
app.ontoolinput = () => {
  render();
};

app.ontoolresult = (result) => {
  if (result.structuredContent) {
    uiState.payload = result.structuredContent as unknown as DashboardPayload;
    uiState.window = uiState.payload.window;
    syncLocaleFromPayload(uiState.payload);
  }
  render();
};

app.ontoolcancelled = () => {
  uiState.busy = false;
  setStatus(getStrings(uiState.locale).status.cancelled);
};

app.onhostcontextchanged = (ctx) => {
  applyHostContext(ctx);
};

app.onteardown = async () => {
  clearTimers();
  return {};
};

async function init(): Promise<void> {
  render();
  await app.connect();
  uiState.connected = true;
  applyHostContext(app.getHostContext());
  render();

  if (!uiState.payload) {
    await callToolAndApply("qp_get_dashboard", { window: uiState.window }, (sc) => {
      uiState.payload = sc as unknown as DashboardPayload;
      syncLocaleFromPayload(uiState.payload);
    });
  }
}

void init().catch((err) => {
  setStatus(
    err instanceof Error ? err.message : getStrings(uiState.locale).status.connectError,
  );
});
