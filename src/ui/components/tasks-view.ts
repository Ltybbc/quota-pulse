import { getStrings } from "../../shared/i18n.js";
import type { Locale, TaskItem } from "../../shared/types.js";

export interface TasksViewCapabilities {
  canSendMessage: boolean;
  canUpdateContext: boolean;
}

export interface TasksViewCallbacks {
  onSelectProject: (project: string) => void;
  onAddTask: (project: string, title: string) => void;
  onToggleTask: (task: TaskItem, done: boolean) => void;
  onDeleteTask: (taskId: string) => void;
  onSendToChat: (task: TaskItem) => void;
  onSendToContext: (task: TaskItem) => void;
}

const CUSTOM_PROJECT_OPTION = "__custom__";

export function renderTasksView(
  container: HTMLElement,
  options: {
    locale: Locale;
    tasks: TaskItem[];
    availableProjects: string[];
    selectedProject: string;
    busy: boolean;
    capabilities: TasksViewCapabilities;
  },
  callbacks: TasksViewCallbacks,
): void {
  const t = getStrings(options.locale).tasks;
  container.replaceChildren();

  const controlsCard = document.createElement("section");
  controlsCard.className = "qp-card";

  // Project selector + manual fallback
  const projectSet = new Set<string>(options.availableProjects);
  for (const t of options.tasks) {
    if (t.project) projectSet.add(t.project);
  }
  const projectList = [...projectSet].sort((a, b) => a.localeCompare(b));

  const projField = document.createElement("label");
  projField.className = "qp-field";
  const projLbl = document.createElement("span");
  projLbl.textContent = t.projectLabel;

  const select = document.createElement("select");
  select.className = "qp-select";
  select.disabled = options.busy;

  const allOpt = document.createElement("option");
  allOpt.value = "";
  allOpt.textContent = t.allProjects;
  select.appendChild(allOpt);

  for (const p of projectList) {
    const opt = document.createElement("option");
    opt.value = p;
    opt.textContent = p;
    select.appendChild(opt);
  }

  const customOpt = document.createElement("option");
  customOpt.value = CUSTOM_PROJECT_OPTION;
  customOpt.textContent = t.customProjectOption;
  select.appendChild(customOpt);

  const isKnownOrEmpty =
    options.selectedProject === "" || projectSet.has(options.selectedProject);
  select.value = isKnownOrEmpty ? options.selectedProject : CUSTOM_PROJECT_OPTION;

  const manualInput = document.createElement("input");
  manualInput.className = "qp-input";
  manualInput.type = "text";
  manualInput.placeholder = t.customProjectPlaceholder;
  manualInput.value = isKnownOrEmpty ? "" : options.selectedProject;
  manualInput.style.display = isKnownOrEmpty ? "none" : "block";
  manualInput.disabled = options.busy;

  select.addEventListener("change", () => {
    if (select.value === CUSTOM_PROJECT_OPTION) {
      manualInput.style.display = "block";
      manualInput.focus();
    } else {
      manualInput.style.display = "none";
      callbacks.onSelectProject(select.value);
    }
  });

  manualInput.addEventListener("change", () => {
    callbacks.onSelectProject(manualInput.value.trim());
  });

  projField.append(projLbl, select, manualInput);
  controlsCard.appendChild(projField);

  // Add task form (0 model tokens)
  const form = document.createElement("form");
  form.className = "qp-row";

  const titleInput = document.createElement("input");
  titleInput.className = "qp-input";
  titleInput.type = "text";
  titleInput.placeholder = t.newTaskPlaceholder;
  titleInput.maxLength = 500;
  titleInput.disabled = options.busy;

  const addBtn = document.createElement("button");
  addBtn.type = "submit";
  addBtn.className = "qp-btn qp-btn--primary";
  addBtn.textContent = t.addBtn;
  addBtn.disabled = options.busy;

  form.append(titleInput, addBtn);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const title = titleInput.value.trim();
    if (!title) return;
    const activeProject =
      select.value === CUSTOM_PROJECT_OPTION
        ? manualInput.value.trim() || "Unassigned"
        : select.value || projectList[0] || "Unassigned";
    callbacks.onAddTask(activeProject, title);
    titleInput.value = "";
  });

  controlsCard.appendChild(form);
  container.appendChild(controlsCard);

  // Filter tasks for active project when selected
  const activeFilter =
    select.value === CUSTOM_PROJECT_OPTION
      ? manualInput.value.trim()
      : options.selectedProject;

  const visibleTasks = activeFilter
    ? options.tasks.filter(
        (t) => t.project.toLowerCase() === activeFilter.toLowerCase(),
      )
    : options.tasks;

  const list = document.createElement("div");
  list.className = "qp-task-list";

  if (visibleTasks.length === 0) {
    const empty = document.createElement("div");
    empty.className = "qp-empty";
    empty.textContent = t.emptyList;
    list.appendChild(empty);
  } else {
    for (const task of visibleTasks) {
      const item = document.createElement("div");
      item.className = "qp-task-item";

      const top = document.createElement("div");
      top.className = "qp-task-top";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = task.done;
      checkbox.disabled = options.busy;
      checkbox.addEventListener("change", () =>
        callbacks.onToggleTask(task, checkbox.checked),
      );

      const titleSpan = document.createElement("span");
      titleSpan.className = task.done
        ? "qp-task-title qp-task-title--done"
        : "qp-task-title";
      titleSpan.textContent = task.title;

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "qp-btn qp-btn--xs qp-btn--danger";
      delBtn.textContent = "✕";
      delBtn.title = t.deleteTitle;
      delBtn.disabled = options.busy;
      delBtn.addEventListener("click", () => callbacks.onDeleteTask(task.id));

      top.append(checkbox, titleSpan, delBtn);

      const bottom = document.createElement("div");
      bottom.className = "qp-task-actions";

      const projSpan = document.createElement("span");
      projSpan.className = "qp-task-proj";
      projSpan.textContent = task.project;

      const btns = document.createElement("div");
      btns.className = "qp-task-btns";

      if (options.capabilities.canSendMessage) {
        const chatBtn = document.createElement("button");
        chatBtn.type = "button";
        chatBtn.className = "qp-btn qp-btn--xs";
        chatBtn.textContent = t.toChat;
        chatBtn.disabled = options.busy;
        chatBtn.addEventListener("click", () => callbacks.onSendToChat(task));
        btns.appendChild(chatBtn);
      }

      if (options.capabilities.canUpdateContext) {
        const ctxBtn = document.createElement("button");
        ctxBtn.type = "button";
        ctxBtn.className = "qp-btn qp-btn--xs";
        ctxBtn.textContent = t.toContext;
        ctxBtn.disabled = options.busy;
        ctxBtn.addEventListener("click", () => callbacks.onSendToContext(task));
        btns.appendChild(ctxBtn);
      }

      bottom.append(projSpan, btns);
      item.append(top, bottom);
      list.appendChild(item);
    }
  }

  container.appendChild(list);
}
