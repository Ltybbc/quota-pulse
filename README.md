<p align="center">
  <img src="assets/logo.svg" alt="Quota Pulse logo" width="64" height="64" />
</p>

<h1 align="center">Quota Pulse</h1>

<p align="center">
  <strong>Local-only Antigravity token budget monitor, per-project usage analytics, and zero-token task checklist.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/MCP_App-Side_Pane-0EA5E9?style=flat-square" alt="MCP App" />
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js >= 22.13" />
  <img src="https://img.shields.io/badge/Zero_runtime_deps-100%25_bundled-10B981?style=flat-square" alt="Zero runtime deps" />
  <img src="https://img.shields.io/badge/100%25_Local-No_telemetry-0F172A?style=flat-square" alt="100% Local" />
  <img src="https://img.shields.io/badge/License-MIT-blue?style=flat-square" alt="License: MIT" />
</p>

> **RU:** Локальный плагин (MCP App) для Antigravity: отслеживает квоты двух пулов моделей (`Gemini Models` и `Claude & GPT`), показывает расход по проектам в эквиваленте `API-$` и `cache hit %`, подсказывает оптимальную модель и хранит чек-лист задач за 0 токенов модели.

![Quota Pulse demo](assets/demo.gif)
<!-- Replace assets/demo.gif with a recording of the Quota Pulse side pane -->

## Key Features (v0.1.0)

- **Two Independent Quota Pools** — Tracks `Gemini Models` and `Claude & GPT` separately across `5h` and `7d` rolling windows, with built-in plan presets (`Free / Plus`, `Pro`, `Ultra`, `Custom`).
- **Built-in Usage `%` Calibration + Optional `agy` Live Pickup** — Calibrate any pool/window directly from the remaining percentage shown in Antigravity's Usage view, or let Quota Pulse automatically pick up live quota data when the `agy` CLI (`>= 1.1.11` / `>= 1.5.22`) is available.
- **Per-Project Analytics** — Breaks down local sessions by project with API-equivalent USD cost (`API-$`), prompt `cache hit %`, `5h` / `24h` / `7d` window filters, and a live SVG burn-rate sparkline.
- **Smart Model Advisor** — Estimates burn rate (`$/h`) and time-to-limit, detects active model usage and pool headroom, surfaces local CLI/ACP log anomalies (`429`, `agentScript=true`), and suggests lighter models when budget tightens.
- **Zero-Token Task Checklist** — Manage workspace tasks via app-only MCP tools (`qp_tasks_list`, `qp_tasks_upsert`, `qp_tasks_delete`) without spending LLM tokens, and dispatch any task into chat with one click (**«В чат»** / *Send to chat*).

## Installation

### Option 1: Install in one command via `agy` CLI

```bash
agy plugin install https://github.com/Ltybbc/quota-pulse
```

### Option 2: Local install without `agy`

Clone the repository and copy the self-contained plugin bundle (`plugin.json`, `mcp_config.json`, `assets/`, `dist/`) into `~/.gemini/config/plugins/quota-pulse`:

```bash
git clone https://github.com/Ltybbc/quota-pulse.git
cd quota-pulse
npm run install:local
```

> If you modify the source code and want to rebuild the bundles before installing, run `npm install && npm run build && npm run install:local`.

## Privacy & Architecture

- **Strict CSP & Offline UI** — The side-pane interface is compiled into a single self-contained HTML bundle (`dist/ui/index.html`) and adheres to a strict `default-src 'none'` Content Security Policy with zero external scripts, fonts, or network calls.
- **Strictly Read-Only `~/.gemini` Access** — Reads local Antigravity transcripts (`transcript*.jsonl`), opens `conversation_summaries.db` via Node's built-in `node:sqlite` in `{ readOnly: true }` mode, and scans recent CLI/ACP log tails without ever mutating Antigravity's data files.
- **Zero Telemetry & Zero Cloud Calls** — All aggregation and cost estimation run locally on your machine.
- **Scoped State in `${PLUGIN_DATA}`** — Settings (`settings.json`), rolling sparkline snapshots (`quota-snapshots.json`), and checklist tasks (`tasks.json`) are written atomically with path-traversal protection strictly inside `${PLUGIN_DATA}`.
- **Zero Runtime Dependencies** — `dist/server.mjs` is pre-bundled for Node.js `>= 22.13` using only `node:*` built-ins; end-user installations do not require `node_modules`.

## Notes & Limitations

- **Active Model Detection** — Antigravity does not expose the chat model dropdown via a local API, so Quota Pulse infers the active model from the latest recorded step in `transcript*.jsonl`. Switching models in the UI updates the indicator only after a new message is sent. In **Orchestrator** mode, final or auxiliary sub-steps are often delegated to a lighter worker model (such as `Gemini 4 Hydrogen`), so the indicator may reflect that worker model rather than the Orchestrator label.
- **Local Budget vs. Built-in Usage** — When `agy` live pickup is not available, remaining percentages are calculated over rolling `5h` and `7d` windows against your configured USD ceilings (whereas Antigravity's built-in Usage resets on fixed timers). Use the **Calibrate** button with the remaining `%` from Antigravity's Usage view to align local ceilings with your actual plan.
- **Side Effects from Other MCP Servers** — Quota Pulse does not open browser tabs or run a local web UI, but other MCP servers configured in your environment might launch background processes or browser dashboards when MCP state refreshes or tools are invoked. If an unexpected `127.0.0.1` / `localhost` page opens during use, check your active or disabled MCP servers (for example, disabling auto-open in that server's own config) and restart Antigravity if stale processes remain.

## Development

```bash
npm install
npm run typecheck
npm run build
npm test
npm run validate
```

## License

[MIT](LICENSE)
