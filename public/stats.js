// AIWeb Stats page: Claude plan limits, API credit budget, open sessions' context, usage totals.
// Wrapped in its own scope: the page's scripts share one global namespace.

(() => {
  const statsSheet = $("statsSheet");
  const statsBody = $("statsBody");
  const WINDOW_LABEL = { "5h": "5-hour window", "7d": "Weekly", "7d_opus": "Weekly (Opus)", "7d_sonnet": "Weekly (Sonnet)" };
  const STATUS_LABEL = { allowed_warning: "close to the limit", rejected: "limit reached" };
  const BILLING_LABEL = { plan: "Claude plan", api: "API credits", unknown: "Unknown billing" };

  const usd = (n) => (n == null ? "–" : `$${n >= 100 ? n.toFixed(0) : n >= 0.01 || n === 0 ? n.toFixed(2) : n.toFixed(4)}`);
  function tok(n) {
    if (n == null) return "–";
    if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k`;
    return String(Math.round(n));
  }
  function span(ms) {
    const min = Math.max(0, Math.round(ms / 60000));
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60);
    return h < 48 ? `${h} h ${min % 60} min` : `${Math.round(h / 24)} days`;
  }
  const when = (t) => new Date(t).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
  const sumTokens = (t) => (t ? t.in + t.out + t.cr + t.cw : 0);

  function bar(fraction, warn) {
    const outer = el("div", "stat-bar");
    const inner = el("div", fraction >= warn ? "fill warn" : "fill");
    inner.style.width = `${Math.min(100, Math.max(0, fraction * 100))}%`;
    outer.append(inner);
    return outer;
  }

  function section(title, note) {
    const box = el("section", "stat-section");
    box.append(el("h3", "", title));
    if (note) box.append(el("p", "muted-note", note));
    statsBody.append(box);
    return box;
  }

  function table(box, head, rows) {
    const t = el("table", "stat-table");
    const tr = el("tr");
    for (const h of head) tr.append(el("th", "", h));
    t.append(tr);
    for (const row of rows) {
      const r = el("tr");
      for (const cell of row) {
        const td = el("td");
        td.append(cell instanceof Node ? cell : document.createTextNode(cell));
        r.append(td);
      }
      t.append(r);
    }
    box.append(t);
  }

  function renderLimits(limits, now) {
    const windows = Object.entries(limits?.windows || {});
    const box = section("Claude plan limits", windows.length ? "Updated by each plan reply, not live: see the time on each line." : "No plan reply logged yet. The figures appear after the next Claude plan reply.");
    for (const [name, w] of windows) {
      const row = el("div", "stat-limit");
      const pct = w.used != null ? `${Math.round(w.used * 100)}% used` : w.status || "?";
      row.append(el("div", "stat-line", `${WINDOW_LABEL[name] || name}: ${pct}`));
      if (w.used != null) row.append(bar(w.used, 0.8));
      const resets = w.resets ? (w.resets > now ? `resets in ${span(w.resets - now)} (${when(w.resets)})` : "has reset since") : "";
      row.append(el("div", "muted-note", [resets, `as of ${span(now - w.at)} ago`, w.status && w.status !== "allowed" ? STATUS_LABEL[w.status] || w.status : ""].filter(Boolean).join(" · ")));
      box.append(row);
    }
  }

  function renderBudget(u) {
    const box = section("API credits budget", "Costs are pi's and Claude Code's estimates from list prices; the Anthropic Console balance is the final word.");
    const b = u.budget;
    if (b) {
      const spent = u.totals.budget?.api?.cost || 0;
      const left = b.amount - spent;
      const days = Math.max(1, Math.min(7, (u.now - b.since) / 86_400_000));
      const perDay = (u.totals.week?.api?.cost || 0) / days;
      box.append(el("div", "stat-line", `${usd(left)} left of ${usd(b.amount)} (loaded ${new Date(b.since).toLocaleDateString()})`));
      box.append(bar(b.amount ? spent / b.amount : 1, 0.8));
      const lasts = perDay > 0 ? ` · lasts about ${Math.floor(left / perDay)} more days at that rate` : "";
      box.append(el("div", "muted-note", `Spent ${usd(spent)} in ${u.totals.budget?.api?.replies || 0} replies · ${usd(perDay)} per day lately${lasts}`));
    }
    const form = el("form", "stat-form");
    const amount = el("input");
    Object.assign(amount, { type: "number", min: "0", step: "0.01", placeholder: "Credits loaded, $", value: b ? b.amount : "" });
    const since = el("input");
    since.type = "date";
    since.value = new Date((b?.since || Date.now()) - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const save = el("button", "send small", b ? "Update" : "Set budget");
    form.append(amount, since, save);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const [y, m, d] = since.value.split("-").map(Number);
      try {
        await command({ type: "aiweb_set_budget", amount: amount.value, since: new Date(y, m - 1, d).getTime() });
        loadStats();
      } catch (err) {
        window.alert(err.message);
      }
    });
    box.append(form);
  }

  function renderMachines(machines) {
    if (machines.length < 2) return;
    const parts = machines.map((m) => (m.error ? `${m.name} (not reached: ${m.error})` : m.name));
    section("Machines", `Combined from ${parts.join(" · ")}. Each figure counts once, whichever machine logged it.`);
  }

  function renderSessionStats(list, multi) {
    const box = section("Open sessions", list.length ? "Context = how full the model's memory of this chat is." : "No running sessions.");
    table(box, ["Session", "Context", "Tokens", "Cost"], list.map((s) => {
      const who = el("div");
      who.append(el("div", "", s.name || s.cwd.split("/").pop() || s.cwd));
      const billing = s.engine === "claude" ? "Claude Code" : s.auth === "subscription" ? "plan" : "API";
      who.append(el("div", "muted-note", [multi ? s.machine : "", billing, s.model].filter(Boolean).join(" · ")));
      const ctx = el("div");
      if (s.context?.percent != null) {
        ctx.append(el("div", "", `${Math.round(s.context.percent)}% of ${tok(s.context.contextWindow)}`), bar(s.context.percent / 100, 0.8));
      } else ctx.textContent = s.context?.tokens ? tok(s.context.tokens) : "–";
      return [who, ctx, tok(s.tokens?.total), usd(s.cost)];
    }));
  }

  function renderTotals(u) {
    const kinds = ["plan", "api", "unknown"].filter((k) => Object.values(u.totals).some((p) => p[k]));
    const box = section("Totals", kinds.length ? "Plan cost is what the same use would cost on API credits." : "Nothing logged yet. Logging started with this version of AIWeb.");
    if (!kinds.length) return;
    const names = { today: "Today", week: "Last 7 days", month: "This month", budget: "Since credits loaded" };
    const rows = Object.keys(names).filter((p) => u.totals[p]).map((p) => [names[p], ...kinds.map((k) => {
      const t = u.totals[p][k];
      return t ? `${usd(t.cost)} · ${tok(sumTokens(t))}` : "–";
    })]);
    table(box, ["", ...kinds.map((k) => BILLING_LABEL[k])], rows);

    const days = Object.entries(u.days).sort((a, b) => b[0].localeCompare(a[0]));
    if (days.length) {
      const daysBox = section("Last 14 days");
      table(daysBox, ["Day", ...kinds.map((k) => BILLING_LABEL[k])], days.map(([day, d]) => [day.slice(5), ...kinds.map((k) => (d[k] ? `${usd(d[k].cost)} · ${d[k].replies}×` : "–"))]));
    }
    const machines = Object.entries(u.byMachine || {});
    if (machines.length > 1) {
      const machineBox = section("By machine, this month");
      table(machineBox, ["Machine", ...kinds.map((k) => BILLING_LABEL[k])], machines.map(([name, m]) => [name, ...kinds.map((k) => (m[k] ? `${usd(m[k].cost)} · ${m[k].replies}×` : "–"))]));
    }
    const models = Object.entries(u.models).sort((a, b) => b[1].cost - a[1].cost);
    if (models.length) {
      const modelBox = section("By model, this month");
      table(modelBox, ["Model", "Replies", "Tokens", "Cost"], models.map(([key, t]) => {
        const [kind, model] = key.split("|");
        return [`${model} (${BILLING_LABEL[kind] || kind})`, String(t.replies), tok(sumTokens(t)), usd(t.cost)];
      }));
    }
  }

  async function loadStats() {
    $("statsRefresh").disabled = true;
    $("statsUpdated").textContent = "Loading… (machines that don't answer can add a few seconds)";
    try {
      const { usage, sessions: list, machines = [] } = await command({ type: "aiweb_stats" });
      statsBody.replaceChildren();
      renderMachines(machines);
      renderLimits(usage.limits, usage.now);
      renderBudget(usage);
      renderSessionStats(list, machines.length > 1);
      renderTotals(usage);
      $("statsUpdated").textContent = `Refreshed ${new Date(usage.now).toLocaleTimeString()}`;
    } catch (err) {
      $("statsUpdated").textContent = `Could not load: ${err.message}`;
    } finally {
      $("statsRefresh").disabled = false;
    }
  }

  $("statsBtn").addEventListener("click", () => {
    closeDrawer();
    statsSheet.hidden = false;
    loadStats();
  });
  $("statsRefresh").addEventListener("click", loadStats);
  $("statsClose").addEventListener("click", () => (statsSheet.hidden = true));
  statsSheet.addEventListener("click", (e) => {
    if (e.target === statsSheet) statsSheet.hidden = true;
  });
})();
