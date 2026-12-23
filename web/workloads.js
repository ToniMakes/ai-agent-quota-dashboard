import { createI18n, escapeHtml, resolveInitialLanguage } from "./shared.js";

const documentLanguage = () =>
  document.documentElement.lang
    ? document.documentElement.lang.startsWith("zh") ? "zh" : "en"
    : resolveInitialLanguage();

const agentNames = { codex: "Codex", "claude-code": "Claude Code", "claude-desktop": "Claude Desktop" };

export function createWorkloadView(getLanguage) {
  const { tx, locale, compactNumber } = createI18n(getLanguage);
  const time = (value) =>
    new Date(value).toLocaleString(locale(), {
      month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
    });
  const button = (action, label, attributes = "") =>
    `<button class="button" type="button" data-action="${action}" ${attributes}>${escapeHtml(label)}</button>`;

  function tokenSummary(tokens) {
    return tx(
      "{total} tokens: {cacheRead} cache reads, {cacheWrite} cache writes, {input} input, {output} output",
      "{total} token：缓存读取 {cacheRead}，缓存写入 {cacheWrite}，输入 {input}，输出 {output}",
      {
        total: compactNumber(tokens.totalTokens),
        cacheRead: compactNumber(tokens.cacheReadTokens),
        cacheWrite: compactNumber(tokens.cacheWriteTokens),
        input: compactNumber(tokens.inputTokens),
        output: compactNumber(tokens.outputTokens)
      }
    );
  }

  function estimate(value) {
    if (!value) {
      return `<p class="workload-note">${escapeHtml(tx("No recorded runs yet.", "还没有完成的记录。"))}</p>`;
    }

    const range = ({ min, max }) =>
      min === max ? "" : tx(" (range {min} to {max})", "（范围 {min} 至 {max}）", {
        min: compactNumber(min), max: compactNumber(max)
      });
    const values = { count: value.runCount, range: range(value.totalTokens) };
    const basis = value.preliminary
      ? tx("Preliminary, based on {count} run(s){range}. Record at least 3 for a steadier estimate.",
          "初步估计，目前只有 {count} 次记录{range}。记满 3 次会更可靠。", values)
      : tx("Median of {count} runs{range}.", "{count} 次记录的中位数{range}。", values);

    return `
      <p class="workload-estimate">${escapeHtml(tx("About {count} tokens", "约 {count} token", {
        count: compactNumber(value.totalTokens.median)
      }))}</p>
      <p class="workload-note">${escapeHtml(basis)}</p>
      <p class="workload-note">${escapeHtml(
        tx("Without cache reads: about {count}", "不含缓存读取：约 {count}", {
          count: compactNumber(value.tokensWithoutCacheReads.median)
        }) + range(value.tokensWithoutCacheReads)
      )}</p>`;
  }

  // Reported readings only. A reset in between is not always reported, so the
  // two are shown side by side and no difference is calculated.
  function quota(run) {
    const windows = {
      session_5h: tx("5-hour window", "5 小时窗口"),
      weekly: tx("weekly window", "周窗口")
    };
    const readings = new Map();

    for (const [side, items] of [["start", run.quotaAtStart], ["end", run.quotaAtEnd]]) {
      for (const item of items) {
        if (windows[item.windowType]) {
          const key = `${item.agent}:${item.windowType}`;
          readings.set(key, { ...readings.get(key), item, [side]: `${Math.round(item.remainingPercent)}%` });
        }
      }
    }

    const unknown = tx("unknown", "未知");
    return [...readings.values()].map(({ item, start, end }) =>
      tx("{tool} {window} remaining: {start} at start", "{tool} {window}剩余额度：开始时 {start}", {
        tool: agentNames[item.agent] ?? item.agent,
        window: windows[item.windowType],
        start: start ?? unknown
      }) + (run.endedAt ? tx(", {end} at end", "，结束时 {end}", { end: end ?? unknown }) : "")
    );
  }

  function run(item, busy) {
    const disabled = busy ? "disabled" : "";
    const id = `data-run-id="${item.id}"`;
    const heading = {
      running: () => tx("In progress since {start}", "进行中，开始于 {start}", { start: time(item.startedAt) }),
      stopped: () => tx("Finished: {start} to {end}. Select the sessions you used.",
        "已结束：{start} 至 {end}。请选择这次用到的会话。",
        { start: time(item.startedAt), end: time(item.endedAt) }),
      recorded: () => item.startedAt
        ? tx("{start} to {end}", "{start} 至 {end}", { start: time(item.startedAt), end: time(item.endedAt) })
        : tx("Whole sessions, recorded {time}", "按整个会话统计，记录于 {time}", { time: time(item.recordedAt) })
    }[item.status]();
    const lines = [
      ...(item.tokens
        ? [tokenSummary(item.tokens), tx("{count} session(s)", "{count} 个会话", { count: item.sessions.length })]
        : []),
      ...quota(item)
    ];

    return `
      <div class="workload-run">
        <div>
          <strong>${escapeHtml(heading)}</strong>
          ${lines.map((line) => `<p class="workload-note">${escapeHtml(line)}</p>`).join("")}
        </div>
        <div class="form-actions">
          ${item.status === "running" ? button("stop", tx("Finish", "结束工作"), `${id} ${disabled}`) : ""}
          ${item.status === "stopped" ? button("pick-run", tx("Select sessions", "选择会话"), `${id} ${disabled}`) : ""}
          ${button("delete-run", item.status === "recorded" ? tx("Delete", "删除") : tx("Discard", "放弃"), `${id} ${disabled}`)}
        </div>
      </div>`;
  }

  function workload(item, busy) {
    const open = item.runs.filter((entry) => entry.status !== "recorded");
    const recorded = item.runs.filter((entry) => entry.status === "recorded");
    const attributes = `data-workload-id="${item.id}" ${busy ? "disabled" : ""}`;

    return `
      <article class="panel workload-card">
        <div class="panel-header">
          <h2>${escapeHtml(item.name)}</h2>
          <div class="form-actions">
            ${open.length === 0 ? button("start-again", tx("Start", "开始工作"), attributes) : ""}
            ${button("delete-workload", tx("Delete workload", "删除此工作"), attributes)}
          </div>
        </div>
        ${estimate(item.estimate)}
        ${open.map((entry) => run(entry, busy)).join("")}
        ${recorded.length > 0 ? `
          <details class="workload-history" data-history-id="${item.id}">
            <summary>${escapeHtml(tx("Past runs ({count})", "历史记录（{count}）", { count: recorded.length }))}</summary>
            ${recorded.map((entry) => run(entry, busy)).join("")}
          </details>` : ""}
      </article>`;
  }

  function list(workloads, busy) {
    return workloads.length > 0
      ? workloads.map((item) => workload(item, busy)).join("")
      : `<p class="empty">${escapeHtml(tx(
          "No workloads yet. Enter a name above, then start work or select past sessions.",
          "还没有工作记录。在上方输入名称，然后开始工作，或选择已有会话。"
        ))}</p>`;
  }

  function picker({ sessions, selected, title, timed }) {
    const rows = sessions.map((session) => {
      const key = sessionKey(session);
      const detail = [agentNames[session.agent], session.project,
        tx("updated {time}", "更新于 {time}", { time: time(session.updatedAt) })];
      return `
        <label class="workload-session">
          <input type="checkbox" data-session="${escapeHtml(key)}" ${selected.has(key) ? "checked" : ""} />
          <span>
            <strong>${escapeHtml(session.title ?? tx("Untitled session", "未命名会话"))}</strong>
            <small class="workload-note">${escapeHtml(detail.filter(Boolean).join(" · "))}</small>
          </span>
        </label>`;
    }).join("");

    return `
      <div class="panel-header">
        <div>
          <h2>${escapeHtml(tx("Select sessions: {title}", "选择会话：{title}", { title }))}</h2>
          <p class="panel-note">${escapeHtml(timed
            ? tx("Only token use between the start and finish times is counted.", "只统计开始到结束之间的 token。")
            : tx("All token use in each selected session is counted.", "统计所选会话的全部 token。"))}</p>
        </div>
      </div>
      <div class="workload-sessions">${rows || `<p class="empty">${escapeHtml(tx(
        "No Codex or Claude Code sessions found for this period.",
        "这段时间没有找到 Codex 或 Claude Code 会话。"
      ))}</p>`}</div>
      <p id="workload-total" class="form-status" role="status"></p>
      <div class="form-actions">
        <button class="button" type="button" data-action="record" disabled>${escapeHtml(tx("Record this run", "记录这次工作"))}</button>
        ${button("cancel-pick", tx("Cancel", "取消"))}
      </div>`;
  }

  function errorMessage(code) {
    return {
      already_running: tx("This workload already has an unfinished run.", "这项工作还有一次未完成的记录。"),
      already_recorded: tx("A selected session is already recorded for this workload.", "所选会话中有已经记录过的，请取消选择。"),
      session_missing: tx("A selected session is no longer on this device.", "所选会话已不在此设备上。"),
      no_usage: tx("No token use found in this selection for this period.", "所选会话在这段时间内没有 token 记录。"),
      not_found: tx("This record no longer exists.", "这条记录已不存在。"),
      invalid_request: tx("Check the name and selected sessions.", "请检查名称和所选会话。")
    }[code] ?? tx("Something went wrong. Try again.", "操作失败，请重试。");
  }

  return { tx, tokenSummary, list, picker, errorMessage };
}

export function sessionKey({ agent, id }) {
  return `${agent}:${id}`;
}

export function parseSessionKey(key) {
  const split = key.indexOf(":");
  return { agent: key.slice(0, split), id: key.slice(split + 1) };
}

function mount(root) {
  const view = createWorkloadView(documentLanguage);
  const { tx } = view;
  const form = root.querySelector("#workload-form");
  const nameInput = root.querySelector("#workload-name");
  const names = root.querySelector("#workload-names");
  const status = root.querySelector("#workload-status");
  const pickerPanel = root.querySelector("#workload-picker");
  const list = root.querySelector("#workload-list");
  let workloads;
  let picker;
  let busy = false;
  let measureVersion = 0;

  async function request(path = "", method = "GET", body) {
    const response = await fetch(`/api/workloads${path}`, {
      method,
      ...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {})
    });
    const result = await response.json();

    if (!response.ok) {
      throw Object.assign(new Error(result.error), { code: result.code });
    }

    return result;
  }

  function showStatus(message = "", kind = "") {
    status.textContent = message;
    status.className = `form-status ${kind}`;
  }

  function render() {
    const open = new Set(
      [...list.querySelectorAll("details[open]")].map((item) => item.dataset.historyId)
    );
    list.innerHTML = workloads ? view.list(workloads, busy) : "";

    for (const item of list.querySelectorAll("details")) {
      item.open = open.has(item.dataset.historyId);
    }

    names.replaceChildren(...(workloads ?? []).map(({ name }) => new Option(name, name)));

    for (const item of form.querySelectorAll("button")) {
      item.disabled = busy;
    }
  }

  function renderPicker() {
    pickerPanel.hidden = !picker;
    pickerPanel.innerHTML = picker ? view.picker(picker) : "";

    if (picker) {
      void measure();
    }
  }

  // Runs one change at a time and always ends with a visible result.
  async function perform(task, pending, done) {
    if (busy) return;
    busy = true;
    showStatus(pending);
    render();

    try {
      const result = await task();
      workloads = result?.workloads ?? workloads;
      showStatus(done, "success");
    } catch (error) {
      showStatus(view.errorMessage(error.code), "error");
    } finally {
      busy = false;
      render();
    }
  }

  async function load() {
    try {
      ({ workloads } = await request());
      render();
    } catch (error) {
      showStatus(view.errorMessage(error.code), "error");
    }
  }

  async function openPicker(target) {
    await perform(async () => {
      const query = target.since ? `?since=${encodeURIComponent(target.since)}` : "";
      const { sessions } = await request(`/sessions${query}`);
      picker = { ...target, sessions, selected: new Set(), timed: target.runId !== undefined };
      renderPicker();
      pickerPanel.scrollIntoView({ block: "nearest" });
    }, tx("Looking for sessions…", "正在查找会话…"), "");
  }

  async function measure() {
    const version = ++measureVersion;
    const total = pickerPanel.querySelector("#workload-total");
    const record = pickerPanel.querySelector('[data-action="record"]');
    record.disabled = true;

    if (picker.selected.size === 0) {
      total.textContent = tx("Select at least one session.", "请至少选择一个会话。");
      return;
    }

    total.textContent = tx("Counting tokens…", "正在统计 token…");

    try {
      const { tokens } = await request("/measure", "POST", {
        sessions: [...picker.selected].map(parseSessionKey),
        runId: picker.runId
      });
      if (version !== measureVersion) return;
      total.textContent = tokens.totalTokens > 0
        ? view.tokenSummary(tokens)
        : view.errorMessage("no_usage");
      record.disabled = tokens.totalTokens === 0;
    } catch (error) {
      if (version === measureVersion) total.textContent = view.errorMessage(error.code);
    }
  }

  function closePicker() {
    measureVersion += 1;
    picker = undefined;
    renderPicker();
  }

  const start = (name) => perform(
    () => request("/start", "POST", { name }),
    tx("Recording the current quota…", "正在记录当前额度…"),
    tx("Started. Select Finish when you are done.", "已开始。做完后点“结束工作”。")
  );

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void start(nameInput.value);
  });

  root.querySelector("#workload-pick").addEventListener("click", () => {
    if (form.reportValidity()) {
      const name = nameInput.value.trim();
      void openPicker({ title: name, name });
    }
  });

  pickerPanel.addEventListener("change", (event) => {
    const key = event.target.dataset.session;
    if (!key) return;
    event.target.checked ? picker.selected.add(key) : picker.selected.delete(key);
    void measure();
  });

  root.addEventListener("click", async (event) => {
    const target = event.target.closest("button[data-action]");
    if (!target || busy) return;
    const { action, runId, workloadId } = target.dataset;

    if (action === "cancel-pick") {
      closePicker();
      return;
    }

    if (action === "record") {
      const { name, runId: pickedRun } = picker;
      const sessions = [...picker.selected].map(parseSessionKey);
      await perform(async () => {
        const result = pickedRun === undefined
          ? await request("/record", "POST", { name, sessions })
          : await request(`/runs/${pickedRun}/record`, "POST", { sessions });
        closePicker();
        return result;
      }, tx("Recording…", "正在记录…"), tx("Recorded. The estimate is updated.", "已记录，估计已更新。"));
      return;
    }

    if (action.startsWith("delete-") && !target.dataset.confirming) {
      target.dataset.confirming = "true";
      target.textContent = tx("Select again to delete", "再点一次确认删除");
      return;
    }

    const workload = workloads.find(
      (item) => String(item.id) === workloadId || item.runs.some((run) => String(run.id) === runId)
    );

    if (action === "start-again") {
      await start(workload.name);
    } else if (action === "stop") {
      await perform(() => request(`/runs/${runId}/stop`, "POST"),
        tx("Recording the current quota…", "正在记录当前额度…"),
        tx("Finished. Select the sessions you used.", "已结束，请选择用到的会话。"));
    } else if (action === "pick-run") {
      const run = workload.runs.find((item) => String(item.id) === runId);
      await openPicker({ title: workload.name, runId: run.id, since: run.startedAt });
    } else if (action === "delete-run" || action === "delete-workload") {
      closePicker();
      await perform(
        () => request(action === "delete-run" ? `/runs/${runId}` : `/items/${workloadId}`, "DELETE"),
        tx("Deleting…", "正在删除…"), tx("Deleted.", "已删除。"));
    }
  });

  // app.js owns view switching and the language setting; follow both.
  new MutationObserver(() => {
    if (root.classList.contains("is-active") && !workloads) void load();
  }).observe(root, { attributeFilter: ["class"] });
  new MutationObserver(() => {
    showStatus();
    render();
    renderPicker();
  }).observe(document.documentElement, { attributeFilter: ["lang"] });

  if (root.classList.contains("is-active")) void load();
}

const root = globalThis.document?.querySelector("#workloads-view");
if (root) mount(root);
