import { getStrings, type UiStrings } from "../../shared/i18n.js";
import {
  PLAN_PRESETS,
  type BurnRatePoint,
  type DashboardPayload,
  type Locale,
  type ModelPoolId,
  type PlanPresetId,
  type PoolBudgets,
  type PoolQuotaStatus,
  type QuotaSnapshot,
  type QuotaWindowStatus,
  type TimeWindow,
} from "../../shared/types.js";

export interface QuotaViewState {
  locale: Locale;
  settingsOpen: boolean;
  busy: boolean;
  calibrationPool: ModelPoolId;
  calibrationWindow: "5h" | "7d";
  calibrationPctText: string;
  calibrationError: string;
}

export interface QuotaViewCallbacks {
  onRefresh: () => void;
  onChangeWindow: (window: TimeWindow) => void;
  onToggleSettings: (open: boolean) => void;
  onOpenCalibrate: (pool: ModelPoolId, window: "5h" | "7d") => void;
  onApplyPreset: (preset: Exclude<PlanPresetId, "custom">) => void;
  onSavePoolBudgets: (pools: PoolBudgets) => void;
  onCalibrateByPct: (input: {
    pool: ModelPoolId;
    window: "5h" | "7d";
    remainingPct: number;
  }) => void;
  onUpdateCalibrationDraft: (patch: {
    pool?: ModelPoolId;
    window?: "5h" | "7d";
    pctText?: string;
    error?: string;
  }) => void;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatUsd(n: number): string {
  return `$${n.toFixed(2)}`;
}

function formatCompactBudget(n: number): string {
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

function buildSparklineSvg(
  series: BurnRatePoint[],
  fallbackSnapshots: QuotaSnapshot[],
): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 280 40");
  svg.setAttribute("class", "qp-sparkline");
  svg.setAttribute("aria-label", "Burn rate sparkline");

  // Subtle dashed baseline
  const baseLine = document.createElementNS(ns, "line");
  baseLine.setAttribute("x1", "2");
  baseLine.setAttribute("y1", "34");
  baseLine.setAttribute("x2", "278");
  baseLine.setAttribute("y2", "34");
  baseLine.setAttribute("stroke", "currentColor");
  baseLine.setAttribute("stroke-opacity", "0.22");
  baseLine.setAttribute("stroke-dasharray", "3 3");
  svg.appendChild(baseLine);

  const values =
    series.length > 0
      ? series.map((p) => p.burnRateUsdPerHour)
      : fallbackSnapshots.slice(-24).map((s) => s.burnRateUsdPerHour);

  if (values.length === 0) {
    return svg;
  }

  const maxVal = Math.max(0.05, ...values);
  const hasActivity = values.some((v) => v > 0);
  const points: Array<{ x: number; y: number; v: number }> = values.map((v, idx) => {
    const x = values.length === 1 ? 140 : (idx / (values.length - 1)) * 272 + 4;
    const y = 34 - (v / maxVal) * 26;
    return { x, y, v };
  });

  if (points.length === 1) {
    const circle = document.createElementNS(ns, "circle");
    circle.setAttribute("cx", points[0].x.toFixed(1));
    circle.setAttribute("cy", points[0].y.toFixed(1));
    circle.setAttribute("r", "3");
    circle.setAttribute("fill", "var(--qp-accent)");
    svg.appendChild(circle);
    return svg;
  }

  if (hasActivity) {
    const areaCoords = [
      `${points[0].x.toFixed(1)},34`,
      ...points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`),
      `${points[points.length - 1].x.toFixed(1)},34`,
    ];
    const polygon = document.createElementNS(ns, "polygon");
    polygon.setAttribute("points", areaCoords.join(" "));
    polygon.setAttribute("fill", "var(--qp-accent)");
    polygon.setAttribute("fill-opacity", "0.14");
    svg.appendChild(polygon);
  }

  const polyline = document.createElementNS(ns, "polyline");
  polyline.setAttribute("fill", "none");
  polyline.setAttribute("stroke", "var(--qp-accent)");
  polyline.setAttribute("stroke-width", "1.8");
  polyline.setAttribute("stroke-linecap", "round");
  polyline.setAttribute("stroke-linejoin", "round");
  polyline.setAttribute(
    "points",
    points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" "),
  );
  svg.appendChild(polyline);

  if (hasActivity) {
    let peak = points[0];
    for (const p of points) {
      if (p.v > peak.v) peak = p;
    }
    const dot = document.createElementNS(ns, "circle");
    dot.setAttribute("cx", peak.x.toFixed(1));
    dot.setAttribute("cy", peak.y.toFixed(1));
    dot.setAttribute("r", "2.6");
    dot.setAttribute("fill", "var(--qp-accent)");
    svg.appendChild(dot);
  }

  return svg;
}

function renderProgressItem(
  poolId: ModelPoolId,
  windowKey: "5h" | "7d",
  win: QuotaWindowStatus,
  busy: boolean,
  q: UiStrings["quota"],
  onOpenCalibrate: (pool: ModelPoolId, window: "5h" | "7d") => void,
): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "qp-progress-item";

  const meta = document.createElement("div");
  meta.className = "qp-progress-meta";

  const left = document.createElement("span");
  left.className = "qp-progress-label";
  left.textContent = win.label;

  const isOver = Boolean(win.overBudget) || (win.budgetUsd !== null && win.spentUsd > win.budgetUsd);
  const remPct = Math.round(win.remainingFraction * 100);
  const right = document.createElement("span");
  right.className = isOver ? "qp-progress-val qp-progress-val--over" : "qp-progress-val";
  const budgetText = win.budgetUsd !== null ? ` / ${formatCompactBudget(win.budgetUsd)}` : "";
  right.textContent = isOver
    ? `${q.overBudget} · ${formatUsd(win.spentUsd)}${budgetText}`
    : `${q.remainingPrefix} ${remPct}% · ${formatUsd(win.spentUsd)}${budgetText}`;

  meta.append(left, right);

  const track = document.createElement("div");
  track.className = "qp-progress-track";

  const fill = document.createElement("div");
  fill.className = "qp-progress-fill";
  if (isOver || win.remainingFraction <= 0.15) {
    fill.classList.add("qp-progress-fill--danger");
  } else if (win.remainingFraction <= 0.3) {
    fill.classList.add("qp-progress-fill--warn");
  }
  fill.style.width = isOver ? "100%" : `${Math.round(win.usedFraction * 100)}%`;

  track.appendChild(fill);
  wrap.append(meta, track);

  if (isOver) {
    const overRow = document.createElement("div");
    overRow.className = "qp-overbudget-row";

    const tag = document.createElement("span");
    tag.className = "qp-overbudget-tag";
    tag.textContent = q.overBudgetWarn;

    const calBtn = document.createElement("button");
    calBtn.type = "button";
    calBtn.className = "qp-btn qp-btn--xs qp-btn--danger";
    calBtn.textContent = q.calibrateBtn;
    calBtn.disabled = busy;
    calBtn.addEventListener("click", () => onOpenCalibrate(poolId, windowKey));

    overRow.append(tag, calBtn);
    wrap.appendChild(overRow);
  }

  return wrap;
}

function renderPoolCard(
  pool: PoolQuotaStatus,
  busy: boolean,
  q: UiStrings["quota"],
  onOpenCalibrate: (pool: ModelPoolId, window: "5h" | "7d") => void,
): HTMLElement {
  const section = document.createElement("div");
  section.className = "qp-pool-section";

  const header = document.createElement("div");
  header.className = "qp-pool-header";
  const title = document.createElement("span");
  title.className = "qp-pool-title";
  title.textContent = pool.label;

  const total7d = document.createElement("span");
  total7d.className = "qp-pool-sub";
  total7d.textContent = `${formatUsd(pool.window7d.spentUsd)} / 7d`;

  header.append(title, total7d);
  section.appendChild(header);

  section.appendChild(
    renderProgressItem(pool.id, "5h", pool.window5h, busy, q, onOpenCalibrate),
  );
  section.appendChild(
    renderProgressItem(pool.id, "7d", pool.window7d, busy, q, onOpenCalibrate),
  );

  return section;
}

export function renderQuotaView(
  container: HTMLElement,
  payload: DashboardPayload,
  state: QuotaViewState,
  callbacks: QuotaViewCallbacks,
): void {
  const q = getStrings(state.locale).quota;
  container.replaceChildren();

  // 1. Quota & Budget card
  const quotaCard = document.createElement("section");
  quotaCard.className = "qp-card";

  const topRow = document.createElement("div");
  topRow.className = "qp-row";

  const badgeWrap = document.createElement("div");
  badgeWrap.className = "qp-title-row";

  const badge = document.createElement("span");
  badge.className =
    payload.quota.mode === "live_agy" ? "qp-badge qp-badge--live" : "qp-badge";
  badge.textContent = payload.quota.agyNote
    ? `${payload.quota.modeLabel} (${payload.quota.agyNote})`
    : payload.quota.modeLabel;
  badgeWrap.appendChild(badge);

  const actionsWrap = document.createElement("div");
  actionsWrap.className = "qp-task-btns";

  const settingsBtn = document.createElement("button");
  settingsBtn.type = "button";
  settingsBtn.className = "qp-btn qp-btn--xs";
  settingsBtn.textContent = state.settingsOpen ? q.hideSettings : q.budgetSettings;
  settingsBtn.disabled = state.busy;
  settingsBtn.addEventListener("click", () => {
    callbacks.onToggleSettings(!state.settingsOpen);
  });

  const refreshBtn = document.createElement("button");
  refreshBtn.type = "button";
  refreshBtn.className = "qp-btn qp-btn--xs";
  refreshBtn.textContent = q.refresh;
  refreshBtn.disabled = state.busy;
  refreshBtn.addEventListener("click", () => callbacks.onRefresh());

  actionsWrap.append(settingsBtn, refreshBtn);
  topRow.append(badgeWrap, actionsWrap);
  quotaCard.appendChild(topRow);

  const pools =
    payload.quota.pools && payload.quota.pools.length > 0
      ? payload.quota.pools
      : [
          {
            id: "gemini" as const,
            label: "Gemini Models",
            window5h: payload.quota.window5h,
            window7d: payload.quota.window7d,
          },
        ];

  for (const pool of pools) {
    quotaCard.appendChild(renderPoolCard(pool, state.busy, q, callbacks.onOpenCalibrate));
  }

  // Sparkline row
  const sparkMeta = document.createElement("div");
  sparkMeta.className = "qp-progress-meta";
  const sparkLabel = document.createElement("span");
  sparkLabel.textContent = q.sparklineLabel(payload.window);
  const sparkVal = document.createElement("span");
  sparkVal.textContent = `${formatUsd(payload.advisor.burnRateUsdPerHour)}${q.perHourUnit}`;
  sparkMeta.append(sparkLabel, sparkVal);
  quotaCard.appendChild(sparkMeta);
  quotaCard.appendChild(
    buildSparklineSvg(payload.quota.burnRateSeries ?? [], payload.quota.sparkline),
  );

  // Collapsible budget presets, pool thresholds & quick % calibration
  if (state.settingsOpen) {
    const settingsBox = document.createElement("div");
    settingsBox.className = "qp-settings-box";

    // Plan presets
    const presetRow = document.createElement("div");
    presetRow.className = "qp-row";
    const presetLbl = document.createElement("span");
    presetLbl.className = "qp-field-title";
    presetLbl.textContent = q.planPreset;

    const presetPills = document.createElement("div");
    presetPills.className = "qp-pills qp-presets";
    const currentPreset = payload.settings.planPreset ?? "pro";
    for (const presetId of ["free_plus", "pro", "ultra"] as const) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "qp-pill";
      btn.textContent = PLAN_PRESETS[presetId].label;
      btn.setAttribute("aria-pressed", String(currentPreset === presetId));
      btn.disabled = state.busy;
      btn.addEventListener("click", () => callbacks.onApplyPreset(presetId));
      presetPills.appendChild(btn);
    }
    presetRow.append(presetLbl, presetPills);
    settingsBox.appendChild(presetRow);

    // Quick % calibration form
    const calForm = document.createElement("form");
    calForm.className = "qp-calibrate-box";

    const calTitle = document.createElement("div");
    calTitle.className = "qp-field-title";
    calTitle.textContent = q.calibrateTitle;
    calForm.appendChild(calTitle);

    const calGrid = document.createElement("div");
    calGrid.className = "qp-form-grid";

    const poolSelect = document.createElement("select");
    poolSelect.className = "qp-select";
    poolSelect.setAttribute("aria-label", q.calibratePoolAria);
    poolSelect.disabled = state.busy;
    for (const [id, label] of [
      ["gemini", "Gemini Models"],
      ["claude_gpt", "Claude & GPT"],
    ] as const) {
      const opt = document.createElement("option");
      opt.value = id;
      opt.textContent = label;
      poolSelect.appendChild(opt);
    }
    poolSelect.value = state.calibrationPool;
    poolSelect.addEventListener("change", () => {
      callbacks.onUpdateCalibrationDraft({
        pool: poolSelect.value as ModelPoolId,
        error: "",
      });
    });

    const winSelect = document.createElement("select");
    winSelect.className = "qp-select";
    winSelect.setAttribute("aria-label", q.calibrateWindowAria);
    winSelect.disabled = state.busy;
    for (const val of ["5h", "7d"] as const) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = q.windowOption(val);
      winSelect.appendChild(opt);
    }
    winSelect.value = state.calibrationWindow;
    winSelect.addEventListener("change", () => {
      callbacks.onUpdateCalibrationDraft({
        window: winSelect.value as "5h" | "7d",
        error: "",
      });
    });

    calGrid.append(poolSelect, winSelect);

    const calActionRow = document.createElement("div");
    calActionRow.className = "qp-row";

    const pctInput = document.createElement("input");
    pctInput.className = "qp-input";
    pctInput.type = "number";
    pctInput.step = "1";
    pctInput.min = "0";
    pctInput.max = "100";
    pctInput.placeholder = q.pctPlaceholder;
    pctInput.value = state.calibrationPctText;
    pctInput.disabled = state.busy;
    pctInput.addEventListener("input", () => {
      callbacks.onUpdateCalibrationDraft({ pctText: pctInput.value, error: "" });
    });

    const calSubmit = document.createElement("button");
    calSubmit.type = "submit";
    calSubmit.className = "qp-btn qp-btn--primary qp-btn--xs";
    calSubmit.textContent = q.calibrateSubmit;
    calSubmit.disabled = state.busy;

    calActionRow.append(pctInput, calSubmit);
    calForm.append(calGrid, calActionRow);

    if (state.calibrationError) {
      const errEl = document.createElement("div");
      errEl.className = "qp-inline-error";
      errEl.textContent = state.calibrationError;
      calForm.appendChild(errEl);
    }

    calForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const raw = pctInput.value.trim();
      if (!raw) {
        callbacks.onUpdateCalibrationDraft({ error: q.errPctEmpty });
        return;
      }
      const pct = Number(raw);
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
        callbacks.onUpdateCalibrationDraft({ error: q.errPctRange });
        return;
      }
      callbacks.onCalibrateByPct({
        pool: poolSelect.value as ModelPoolId,
        window: winSelect.value as "5h" | "7d",
        remainingPct: pct,
      });
    });

    settingsBox.appendChild(calForm);

    // Manual pool budget inputs
    const poolBudgets = payload.settings.pools ?? PLAN_PRESETS.pro.pools;
    const budgetForm = document.createElement("form");
    budgetForm.className = "qp-budget-form";

    const grid = document.createElement("div");
    grid.className = "qp-form-grid";

    const makeNumberField = (labelText: string, value: number, step: string) => {
      const lbl = document.createElement("label");
      lbl.className = "qp-field";
      const sp = document.createElement("span");
      sp.textContent = labelText;
      const inp = document.createElement("input");
      inp.className = "qp-input";
      inp.type = "number";
      inp.step = step;
      inp.min = "0.5";
      inp.value = String(value);
      lbl.append(sp, inp);
      return { lbl, inp };
    };

    const g5 = makeNumberField("Gemini 5h ($)", poolBudgets.gemini.budget5hUsd, "1");
    const g7 = makeNumberField("Gemini 7d ($)", poolBudgets.gemini.budget7dUsd, "1");
    const c5 = makeNumberField("Claude/GPT 5h ($)", poolBudgets.claude_gpt.budget5hUsd, "1");
    const c7 = makeNumberField("Claude/GPT 7d ($)", poolBudgets.claude_gpt.budget7dUsd, "1");

    grid.append(g5.lbl, g7.lbl, c5.lbl, c7.lbl);

    const saveRow = document.createElement("div");
    saveRow.className = "qp-row";
    const hint = document.createElement("span");
    hint.className = "qp-pool-sub";
    hint.textContent = q.poolBudgetsHint;

    const submitBtn = document.createElement("button");
    submitBtn.type = "submit";
    submitBtn.className = "qp-btn qp-btn--xs";
    submitBtn.textContent = q.saveBtn;
    submitBtn.disabled = state.busy;

    saveRow.append(hint, submitBtn);
    budgetForm.append(grid, saveRow);
    budgetForm.addEventListener("submit", (e) => {
      e.preventDefault();
      callbacks.onSavePoolBudgets({
        gemini: {
          budget5hUsd: Math.max(0.5, Number(g5.inp.value) || poolBudgets.gemini.budget5hUsd),
          budget7dUsd: Math.max(1, Number(g7.inp.value) || poolBudgets.gemini.budget7dUsd),
        },
        claude_gpt: {
          budget5hUsd: Math.max(0.5, Number(c5.inp.value) || poolBudgets.claude_gpt.budget5hUsd),
          budget7dUsd: Math.max(1, Number(c7.inp.value) || poolBudgets.claude_gpt.budget7dUsd),
        },
      });
    });

    settingsBox.appendChild(budgetForm);
    quotaCard.appendChild(settingsBox);
  }

  container.appendChild(quotaCard);

  // 2. Advisor banner
  const adv = document.createElement("section");
  adv.className = "qp-advisor";
  if (payload.advisor.warnings.some((w) => w.severity === "danger")) {
    adv.classList.add("qp-advisor--danger");
  } else if (payload.advisor.warnings.some((w) => w.severity === "warning")) {
    adv.classList.add("qp-advisor--warn");
  }

  const advHead = document.createElement("div");
  advHead.style.fontWeight = "600";
  advHead.textContent = payload.advisor.headline;
  adv.appendChild(advHead);

  const advStats = document.createElement("div");
  advStats.className = "qp-advisor-stats";
  const cachePct = Math.round(payload.advisor.cacheHitRate * 100);
  const s1 = document.createElement("span");
  s1.textContent = q.cacheHitLabel(cachePct);
  const s2 = document.createElement("span");
  s2.textContent =
    payload.advisor.hoursTo5hLimit !== null
      ? q.hoursTo5hLimit(payload.advisor.hoursTo5hLimit)
      : q.windowCost(payload.window, formatUsd(payload.totals.costUsd));
  advStats.append(s1, s2);
  if (payload.advisor.activeModel) {
    const sActive = document.createElement("span");
    sActive.textContent = q.activeModel(payload.advisor.activeModel);
    advStats.appendChild(sActive);
  }
  if (payload.advisor.recommendedModel) {
    const s3 = document.createElement("span");
    s3.textContent = q.recommendedModel(payload.advisor.recommendedModel);
    advStats.appendChild(s3);
  }
  adv.appendChild(advStats);

  if (payload.advisor.warnings.length > 0) {
    const ul = document.createElement("ul");
    ul.className = "qp-warning-list";
    for (const w of payload.advisor.warnings.slice(0, 3)) {
      const li = document.createElement("li");
      li.textContent = w.message;
      ul.appendChild(li);
    }
    adv.appendChild(ul);
  }

  container.appendChild(adv);

  // 3. Top-5 Projects table
  const projCard = document.createElement("section");
  projCard.className = "qp-card";

  const projHeader = document.createElement("div");
  projHeader.className = "qp-row";

  const projTitle = document.createElement("strong");
  projTitle.textContent = q.topProjects;

  const pills = document.createElement("div");
  pills.className = "qp-pills";
  for (const w of ["5h", "24h", "7d"] as const) {
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "qp-pill";
    pill.textContent = w;
    pill.setAttribute("aria-pressed", String(payload.window === w));
    pill.disabled = state.busy;
    pill.addEventListener("click", () => callbacks.onChangeWindow(w));
    pills.appendChild(pill);
  }

  projHeader.append(projTitle, pills);
  projCard.appendChild(projHeader);

  if (payload.topProjects.length === 0) {
    const empty = document.createElement("div");
    empty.className = "qp-empty";
    empty.textContent = q.noDataForWindow(payload.window);
    projCard.appendChild(empty);
  } else {
    const table = document.createElement("table");
    table.className = "qp-table";

    const thead = document.createElement("thead");
    const hRow = document.createElement("tr");
    for (const [label, isNum, cls] of [
      [q.colProject, false, "col-proj"],
      [q.colTokens, true, "col-tok"],
      [q.colCache, true, "col-cache"],
      [q.colCost, true, "col-cost"],
    ] as const) {
      const th = document.createElement("th");
      th.textContent = label;
      th.className = isNum ? `num ${cls}` : cls;
      hRow.appendChild(th);
    }
    thead.appendChild(hRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    for (const p of payload.topProjects) {
      const tr = document.createElement("tr");

      const tdName = document.createElement("td");
      tdName.className = "qp-proj-name";
      tdName.title = p.workspacePath ?? p.project;
      tdName.textContent = p.project;

      const tdTok = document.createElement("td");
      tdTok.className = "num";
      tdTok.textContent = formatTokens(p.totalTokens);

      const tdCache = document.createElement("td");
      tdCache.className = "num";
      tdCache.textContent = `${Math.round(p.cacheHitRate * 100)}%`;

      const tdCost = document.createElement("td");
      tdCost.className = "num";
      tdCost.textContent = formatUsd(p.costUsd);

      tr.append(tdName, tdTok, tdCache, tdCost);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    projCard.appendChild(table);
  }

  container.appendChild(projCard);
}
