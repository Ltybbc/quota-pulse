import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { QuotaCollector } from "./collectors/quota.js";
import { buildDashboard, formatDashboardSummary } from "./dashboard.js";
import { calibrateBudgetFromRemainingPct } from "./domain/pricing.js";
import { PluginDataStore } from "./storage/plugin-data.js";

const APP_URI = "ui://quota-pulse/app.html";
const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));

function resolveUiHtmlPath(): string {
  const override = process.env.QUOTA_PULSE_UI_HTML;
  if (override && override.trim().length > 0) {
    return path.resolve(override.trim());
  }
  return path.join(SERVER_DIR, "ui", "index.html");
}

const WindowSchema = z.enum(["5h", "24h", "7d"]);

export function createQuotaPulseServer(): McpServer {
  const server = new McpServer({
    name: "quota-pulse",
    version: "0.1.0",
  });

  const store = new PluginDataStore();
  const quotaCollector = new QuotaCollector();

  registerAppResource(
    server,
    "Quota Pulse UI",
    APP_URI,
    {
      description: "Local-only Quota Pulse side-pane UI",
      mimeType: RESOURCE_MIME_TYPE,
    },
    async () => {
      const htmlPath = resolveUiHtmlPath();
      const html = await fs.readFile(htmlPath, "utf8");
      return {
        contents: [
          {
            uri: APP_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: {
              ui: {
                prefersBorder: false,
              },
            },
          },
        ],
      };
    },
  );

  registerAppTool(
    server,
    "open_quota_pulse",
    {
      title: "Quota Pulse",
      description:
        "Open the Quota Pulse side-pane dashboard to inspect local 5h/7d token budgets, project spend, cache hit rate, and workspace task checklist.",
      inputSchema: z.object({}),
      _meta: {
        ui: {
          resourceUri: APP_URI,
        },
        "com.google.antigravity/ui": {
          entrypoints: [{ type: "aux_pane", title: "Quota Pulse" }],
        },
      },
    },
    async () => {
      const payload = await buildDashboard({
        store,
        quotaCollector,
        window: "24h",
      });
      return {
        content: [{ type: "text", text: formatDashboardSummary(payload) }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    },
  );

  registerAppTool(
    server,
    "qp_get_dashboard",
    {
      title: "Get Quota Pulse Dashboard",
      description: "Read filtered Quota Pulse dashboard metrics for the UI.",
      inputSchema: z.object({
        window: WindowSchema.optional(),
        range: WindowSchema.optional(),
        project: z.string().max(200).optional(),
      }),
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ["app"],
        },
      },
    },
    async (args) => {
      const payload = await buildDashboard({
        store,
        quotaCollector,
        window: args.window ?? args.range ?? "24h",
        selectedProject: args.project ?? null,
      });
      return {
        content: [{ type: "text", text: "Dashboard updated." }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    },
  );

  registerAppTool(
    server,
    "qp_refresh_quota",
    {
      title: "Refresh Quota Pulse",
      description: "Force-refresh quota probe and rebuild dashboard metrics.",
      inputSchema: z.object({
        window: WindowSchema.optional(),
        range: WindowSchema.optional(),
        project: z.string().max(200).optional(),
      }),
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ["app"],
        },
      },
    },
    async (args) => {
      const payload = await buildDashboard({
        store,
        quotaCollector,
        window: args.window ?? args.range ?? "24h",
        selectedProject: args.project ?? null,
        forceRefresh: true,
      });
      return {
        content: [{ type: "text", text: "Quota refreshed." }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    },
  );

  registerAppTool(
    server,
    "qp_tasks_list",
    {
      title: "List Tasks",
      description: "List saved tasks for the UI checklist.",
      inputSchema: z.object({
        project: z.string().max(200).optional(),
      }),
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ["app"],
        },
      },
    },
    async (args) => {
      const tasks = store.listTasks(args.project);
      return {
        content: [{ type: "text", text: `${tasks.length} task(s)` }],
        structuredContent: { tasks },
      };
    },
  );

  registerAppTool(
    server,
    "qp_tasks_upsert",
    {
      title: "Upsert Task",
      description: "Create or update a task in the local PLUGIN_DATA checklist.",
      inputSchema: z.object({
        id: z.string().min(1).max(120).optional(),
        project: z.string().min(1).max(200),
        title: z.string().min(1).max(500),
        done: z.boolean().optional(),
      }),
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ["app"],
        },
      },
    },
    async (args) => {
      const tasks = store.upsertTask({
        id: args.id,
        project: args.project,
        title: args.title,
        done: args.done,
      });
      return {
        content: [{ type: "text", text: "Task saved." }],
        structuredContent: { tasks },
      };
    },
  );

  registerAppTool(
    server,
    "qp_tasks_delete",
    {
      title: "Delete Task",
      description: "Delete a task by id from the local PLUGIN_DATA checklist.",
      inputSchema: z.object({
        id: z.string().min(1).max(120),
      }),
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ["app"],
        },
      },
    },
    async (args) => {
      const tasks = store.deleteTask(args.id);
      return {
        content: [{ type: "text", text: "Task deleted." }],
        structuredContent: { tasks },
      };
    },
  );

  registerAppTool(
    server,
    "qp_save_settings",
    {
      title: "Save Quota Pulse Settings",
      description:
        "Save plan preset, per-pool 5h/7d budget thresholds, or calibrate a pool budget from remaining %.",
      inputSchema: z.object({
        window: WindowSchema.optional(),
        locale: z.enum(["ru", "en", "es"]).optional(),
        planPreset: z.enum(["free_plus", "pro", "ultra", "custom"]).optional(),
        pools: z
          .object({
            gemini: z
              .object({
                budget5hUsd: z.number().positive().max(10_000).optional(),
                budget7dUsd: z.number().positive().max(100_000).optional(),
              })
              .optional(),
            claude_gpt: z
              .object({
                budget5hUsd: z.number().positive().max(10_000).optional(),
                budget7dUsd: z.number().positive().max(100_000).optional(),
              })
              .optional(),
          })
          .optional(),
        calibration: z
          .object({
            pool: z.enum(["gemini", "claude_gpt"]),
            window: z.enum(["5h", "7d"]),
            remainingPct: z.number().min(0).max(100),
          })
          .optional(),
        budget5hUsd: z.number().positive().max(10_000).optional(),
        budget7dUsd: z.number().positive().max(100_000).optional(),
        manualCalibration: z
          .object({
            remaining5h: z.number().min(0).max(1).optional(),
            remaining7d: z.number().min(0).max(1).optional(),
          })
          .nullable()
          .optional(),
      }),
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ["app"],
        },
      },
    },
    async (args) => {
      const activeWindow = args.window ?? "24h";

      if (args.calibration) {
        const pre = await buildDashboard({
          store,
          quotaCollector,
          window: activeWindow,
        });
        const targetPool = pre.quota.pools.find((p) => p.id === args.calibration!.pool);
        const spentUsd =
          args.calibration.window === "5h"
            ? (targetPool?.window5h.spentUsd ?? 0)
            : (targetPool?.window7d.spentUsd ?? 0);

        const cal = calibrateBudgetFromRemainingPct(spentUsd, args.calibration.remainingPct);
        if (!cal.ok) {
          return {
            isError: true,
            content: [{ type: "text", text: cal.reason }],
            structuredContent: { error: cal.reason, code: cal.code },
          };
        }

        const poolPatch =
          args.calibration.window === "5h"
            ? { budget5hUsd: cal.estimatedBudgetUsd }
            : { budget7dUsd: cal.estimatedBudgetUsd };
        const settings = store.saveSettings({
          planPreset: "custom",
          pools: {
            [args.calibration.pool]: poolPatch,
          },
        });
        const payload = await buildDashboard({
          store,
          quotaCollector,
          window: activeWindow,
        });
        return {
          content: [
            {
              type: "text",
              text: `Калибровка сохранена: ${cal.estimatedBudgetUsd.toFixed(2)} USD`,
            },
          ],
          structuredContent: {
            settings,
            dashboard: payload,
            calibratedBudgetUsd: cal.estimatedBudgetUsd,
          },
        };
      }

      const settings = store.saveSettings({
        locale: args.locale,
        planPreset: args.planPreset,
        pools: args.pools,
        budget5hUsd: args.budget5hUsd,
        budget7dUsd: args.budget7dUsd,
        manualCalibration: args.manualCalibration,
      });
      const payload = await buildDashboard({
        store,
        quotaCollector,
        window: activeWindow,
      });
      return {
        content: [{ type: "text", text: "Settings saved." }],
        structuredContent: { settings, dashboard: payload },
      };
    },
  );

  return server;
}

async function main(): Promise<void> {
  const server = createQuotaPulseServer();
  const transport = new StdioServerTransport();

  let shuttingDown = false;
  const shutdown = (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    void server.close().finally(() => {
      process.exit(0);
    });
  };

  process.stdin.on("end", shutdown);
  process.stdin.on("close", shutdown);
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await server.connect(transport);
  console.error("[quota-pulse] MCP stdio server ready");
}

process.on("uncaughtException", (err) => {
  console.error("[quota-pulse] Uncaught exception:", err);
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  console.error("[quota-pulse] Unhandled rejection:", reason);
});

main().catch((err) => {
  console.error("[quota-pulse] Fatal server error:", err);
  process.exit(1);
});
