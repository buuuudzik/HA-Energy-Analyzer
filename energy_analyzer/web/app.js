import { languages, resolveLanguage, t as translate, list, number, money, day } from "./locale.js";
import { chartSvg, esc, rangeLabel, splitBar, zoneName } from "./chart.js";
import { TEMPLATES, tariffTemplate } from "./templates.js";
import { zoneAt, billingStart, splitKey, dateKey, HOLIDAY } from "./tariff.mjs";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const clone = (value) => structuredClone(value);
const paths = {
  analysis: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  meters: "M12 13l4-4M3.5 17a9 9 0 1 1 17 0M12 13h.01",
  tariffs: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  invoices: "M6 2h12v20l-3-2-3 2-3-2-3 2V2ZM9 7h6M9 11h6M9 15h4",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z",
  plus: "M12 5v14M5 12h14",
  edit: "M4 20h4L19 9l-4-4L4 16v4ZM14 6l4 4",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  left: "M15 18l-6-6 6-6",
  right: "M9 18l6-6-6-6",
  sum: "M18 5H6l6 7-6 7h12",
  download: "M12 4v11M7 10l5 5 5-5M5 20h14",
  upload: "M12 20V9M7 14l5-5 5 5M5 4h14",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  bolt: "M13 2 4 14h7l-1 8 9-12h-7l1-8Z",
  alert: "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z",
  check: "M5 13l4 4L19 7",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z",
  calendar: "M4 5h16v16H4zM4 10h16M9 3v4M15 3v4",
  close: "M6 6l12 12M18 6 6 18",
};
const icon = (name) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;

let data, lang = "en-US";
const t = (key, ...args) => translate(lang, key, ...args);
const state = { tab: location.hash.slice(1) || "analysis", target: "", view: "billing", offset: 0, from: "", to: "", analysis: null, request: 0, invoices: null, invoiceFilter: "", widgets: null };

function haLanguage() {
  try {
    const hass = parent.document.querySelector("home-assistant")?.hass;
    return hass?.locale?.language || hass?.language;
  } catch {
    return undefined;
  }
}

async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: options.body ? { "Content-Type": "application/json" } : undefined });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || response.statusText);
  return result;
}

function toast(message, error = false) {
  const node = $("#toast");
  node.textContent = message;
  node.className = error ? "show error" : "show";
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (node.className = ""), error ? 6000 : 2200);
}

function applyData(next) {
  data = next;
  lang = resolveLanguage(data.config.language === "auto" ? haLanguage() ?? navigator.language : data.config.language);
  document.documentElement.lang = lang;
  const targets = targetList();
  if (!targets.some((x) => x.id === state.target)) state.target = targets[0]?.id ?? "";
}

async function saveConfig(next, message = t("saved")) {
  applyData(await api("api/config", { method: "PUT", body: JSON.stringify(next) }));
  state.analysis = null;
  state.invoices = null;
  toast(message);
  render();
}

const targetList = () => [
  ...data.config.meters.map((m) => ({ ...m, kind: "meter" })),
  ...data.config.sums.map((s) => ({ ...s, kind: "sum" })),
];
const targetName = (id) => targetList().find((x) => x.id === id)?.name ?? id;
const cur = () => data.config.currency;

function slug(name, taken) {
  const base = String(name).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l")
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32) || "item";
  let id = base, i = 2;
  while (taken.has(id)) id = base + "_" + i++;
  return id;
}
const allIds = () => new Set([...data.config.meters, ...data.config.sums, ...data.config.tariffs, ...data.config.invoices].map((x) => x.id));

// ---------- layout ----------
function render() {
  const tabs = ["analysis", "meters", "tariffs", "invoices", "settings"];
  if (!tabs.includes(state.tab)) state.tab = "analysis";
  $("header").innerHTML = `<div class="brand"><img src="icon.svg" alt=""><strong>Energy Analyzer</strong>
    ${data.connected || data.config.meters.every((m) => m.entity.startsWith("demo.")) ? "" : `<span class="pill warn">${icon("alert")}${t("disconnected")}</span>`}</div>
    <nav>${tabs.map((tab) => `<button data-tab="${tab}" ${tab === state.tab ? 'aria-current="page"' : ""}>${icon(tab)}<span>${t(tab)}</span></button>`).join("")}</nav>`;
  $$("header [data-tab]").forEach((b) => (b.onclick = () => { state.tab = b.dataset.tab; location.hash = state.tab; render(); }));
  const main = $("main");
  ({ analysis: renderAnalysis, meters: renderMeters, tariffs: renderTariffs, invoices: renderInvoices, settings: renderSettings })[state.tab](main);
}

const chartWidth = () => Math.min(1100, ($("main").clientWidth || 720) - 34);

// ---------- analysis ----------
function emptyState(main) {
  main.innerHTML = `<section class="card empty">${icon("bolt")}<h2>${t("noMeters")}</h2><p>${t("noMetersHint")}</p>
    <div class="row center"><button class="primary" data-go="meters">${icon("plus")}${t("addMeter")}</button>
    <button data-demo>${icon("analysis")}${t("loadDemo")}</button></div><p class="hint">${t("demoHint")}</p></section>`;
  $("[data-go]", main).onclick = () => { state.tab = "tariffs"; location.hash = "tariffs"; render(); if (!data.config.tariffs.length) tariffDialog(); };
  $("[data-demo]", main).onclick = loadDemo;
}

async function loadDemo() {
  try {
    applyData(await api("api/demo", { method: "POST", body: JSON.stringify({ language: lang }) }));
    state.analysis = null;
    state.invoices = null;
    state.target = "house_total";
    state.tab = "analysis";
    location.hash = "analysis";
    toast(t("saved"));
    render();
  } catch (error) {
    toast(error.message, true);
  }
}

async function fetchAnalysis() {
  const id = ++state.request;
  try {
    const result = await api("api/analysis", {
      method: "POST",
      body: JSON.stringify({ target: state.target, view: state.view, offset: state.offset, from: state.from, to: state.to }),
    });
    if (id === state.request) { state.analysis = result; render(); }
  } catch (error) {
    if (id === state.request) { state.analysis = { error: error.message }; render(); }
  }
}

function renderAnalysis(main) {
  const targets = targetList();
  if (!targets.length) return emptyState(main);
  const views = ["today", "24h", "week", "month", "billing", "year", "custom"];
  const a = state.analysis;
  if (state.view === "custom" && !state.from) {
    state.to = data.today;
    const [y, m, d] = splitKey(data.today);
    state.from = dateKey(y, m, d - 13);
  }
  main.innerHTML = `<section class="toolbar card">
    <label class="target">${icon("meters")}<select id="target">${targets.map((x) => `<option value="${esc(x.id)}" ${x.id === state.target ? "selected" : ""}>${x.kind === "sum" ? "Σ " : ""}${esc(x.name)}</option>`).join("")}</select></label>
    <div class="segmented" role="tablist">${views.map((v) => `<button data-view="${v}" ${v === state.view ? 'aria-pressed="true"' : ""}>${t(v)}</button>`).join("")}</div>
    ${state.view === "custom"
      ? `<div class="row"><label>${t("from")} <input type="date" id="from" value="${state.from}"></label><label>${t("to")} <input type="date" id="to" value="${state.to}"></label></div>`
      : `<div class="stepper"><button data-step="-1" title="${t("previous")}" aria-label="${t("previous")}">${icon("left")}</button>
         <strong>${a && !a.error ? esc(rangeLabel(lang, a)) : "…"}</strong>
         <button data-step="1" title="${t("next")}" aria-label="${t("next")}">${icon("right")}</button>
         ${state.offset ? `<button data-step="0" class="ghost">${t("current")}</button>` : ""}</div>`}
  </section><div id="result">${!a ? `<p class="card muted">${t("loading")}</p>` : a.error ? `<p class="card error">${esc(a.error)}</p>` : analysisBody(a)}</div>`;
  $("#target", main).onchange = (e) => { state.target = e.target.value; state.analysis = null; render(); };
  $$("[data-view]", main).forEach((b) => (b.onclick = () => { state.view = b.dataset.view; state.offset = 0; state.analysis = null; render(); }));
  $$("[data-step]", main).forEach((b) => (b.onclick = () => {
    const step = Number(b.dataset.step);
    state.offset = step ? state.offset + step : 0;
    state.analysis = null;
    render();
  }));
  for (const id of ["from", "to"]) {
    const input = $("#" + id, main);
    if (input) input.onchange = () => {
      state[id] = input.value;
      if (state.from && state.to && state.from <= state.to) { state.analysis = null; render(); }
    };
  }
  if (!a) fetchAnalysis();
}

function analysisBody(a) {
  const total = a.totals.kwh;
  const zones = a.zones.filter((z) => z.kwh > 0 || a.zones.length <= 4);
  const measured = a.measuredUntil && a.measuredUntil < a.end
    ? new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short", timeZone: a.timeZone }).format(new Date(a.measuredUntil)) : "";
  return `${a.missing?.length ? `<p class="card warn">${icon("alert")}${esc(t("missingData", a.missing.join(", ")))}</p>` : ""}
  <section class="grid summary">
    <article class="card stat"><small>${t("energy")}</small><strong>${number(lang, total, total < 100 ? 2 : 1)} <span>kWh</span></strong>${splitBar(zones, total)}
      ${measured ? `<small class="muted">${t("measuredUntil", measured)}</small>` : ""}</article>
    <article class="card stat"><small>${t("totalCost")}</small><strong>${money(lang, a.totals.total, a.currency)}</strong>
      <small class="muted">${t("energyCost")} ${money(lang, a.totals.energyCost, a.currency)} · ${t("fees")} ${money(lang, a.totals.fees, a.currency)}</small></article>
    ${a.forecast ? `<article class="card stat forecast" title="${esc(t("forecastHint"))}"><small>${t("forecast")}</small><strong>${money(lang, a.forecast.total, a.currency)}</strong><small class="muted">≈ ${number(lang, a.forecast.kwh, 0)} kWh</small></article>` : ""}
  </section>
  <section class="card chart">${chartSvg(a, lang, { width: chartWidth(), height: chartWidth() < 500 ? 200 : 240 })}
    <div class="legend">${zones.map((z) => `<span><i style="background:${esc(z.color)}"></i>${esc(zoneName(lang, z.name))}</span>`).join("")}</div></section>
  <section class="card"><table class="zones"><thead><tr><th>${t("zone")}</th><th>kWh</th><th>${t("share")}</th><th>${t("energyCost")}</th></tr></thead><tbody>
    ${zones.map((z) => `<tr><td><i class="dot" style="background:${esc(z.color)}"></i>${esc(zoneName(lang, z.name))}</td><td>${number(lang, z.kwh, 2)}</td><td>${total ? number(lang, (z.kwh / total) * 100, 1) + " %" : "—"}</td><td>${money(lang, z.cost, a.currency)}</td></tr>`).join("")}
    ${a.totals.feeItems.filter((f) => f.amount).map((f) => `<tr class="fee"><td colspan="3">${esc(f.name)}</td><td>${money(lang, f.amount, a.currency)}</td></tr>`).join("")}
    <tr class="sum"><td>${t("total")}</td><td>${number(lang, total, 2)}</td><td></td><td>${money(lang, a.totals.total, a.currency)}</td></tr>
  </tbody></table>${a.target.kind === "sum" ? `<p class="hint">${icon("sum")}${esc(a.target.meters.join(" + "))}</p>` : ""}</section>
  ${a.invoices.length ? `<section class="card"><h3>${icon("invoices")}${t("periodInvoices")}</h3>${a.invoices.map((v) => `<p class="row between"><span>${esc(v.number || t("invoice"))} · ${day(lang, v.from)} – ${day(lang, v.to)}</span><span>${number(lang, v.kwh, 0)} kWh${v.amount != null ? " · " + money(lang, v.amount, a.currency) : ""}</span></p>`).join("")}</section>` : ""}`;
}

// ---------- dialogs ----------
function dialog(title, body, submit, { wide = false } = {}) {
  const node = $("dialog");
  node.className = wide ? "wide" : "";
  node.innerHTML = `<form method="dialog"><header><h2>${title}</h2><button type="button" class="ghost icon-only" data-close aria-label="${t("close")}">${icon("close")}</button></header>
    <div class="body">${body}</div><p class="error" role="alert" hidden></p>
    <footer><button type="button" data-close>${t("cancel")}</button><button class="primary" value="save">${icon("check")}${t("save")}</button></footer></form>`;
  const form = $("form", node);
  $$("[data-close]", node).forEach((b) => (b.onclick = () => node.close()));
  form.onsubmit = async (event) => {
    event.preventDefault();
    const alert = $("[role=alert]", form);
    try {
      await submit(form);
      node.close();
    } catch (error) {
      alert.hidden = false;
      alert.textContent = error.message;
    }
  };
  node.showModal();
  return form;
}

const confirmDelete = (name) => confirm(t("confirmDelete", name));

// ---------- meters and sums ----------
function tariffValidity(x) {
  return x.validFrom || x.validTo ? `${x.validFrom ? day(lang, x.validFrom) : "…"} – ${x.validTo ? day(lang, x.validTo) : "…"}` : t("always");
}

function renderMeters(main) {
  const c = data.config;
  const period = (d) => d === 1 ? t("month") : `${d}. → ${d - 1}.`;
  main.innerHTML = `<section class="section-head"><h2>${icon("meters")}${t("meters")}</h2><button class="primary" data-add-meter>${icon("plus")}${t("addMeter")}</button></section>
  <div class="grid cards">${c.meters.map((m) => {
    const entity = data.entities.find((e) => e.id === m.entity);
    return `<article class="card item"><header><h3>${esc(m.name)}</h3><div>
      <button class="ghost icon-only" data-edit-meter="${esc(m.id)}" aria-label="${t("edit")}">${icon("edit")}</button>
      <button class="ghost icon-only" data-del-meter="${esc(m.id)}" aria-label="${t("delete")}">${icon("trash")}</button></div></header>
      <p class="mono">${esc(m.entity)}${entity && entity.statistics === false ? ` <span class="pill warn">${t("noStatistics")}</span>` : ""}</p>
      <p>${icon("calendar")}${t("billing")}: ${period(m.billingDay)}</p>
      <p class="chips">${(m.tariffs.length ? m.tariffs.map((id) => c.tariffs.find((x) => x.id === id)?.name ?? id) : [t("tariffs") + ": *"]).map((n) => `<span class="pill">${esc(n)}</span>`).join("")}</p></article>`;
  }).join("") || `<p class="muted">${t("noMeters")}</p>`}</div>
  <section class="section-head"><h2>${icon("sum")}${t("sums")}</h2><button data-add-sum ${c.meters.length ? "" : "disabled"}>${icon("plus")}${t("addSum")}</button></section>
  <p class="hint">${t("sumsHint")}</p>
  <div class="grid cards">${c.sums.map((s) => `<article class="card item"><header><h3>Σ ${esc(s.name)}</h3><div>
      <button class="ghost icon-only" data-edit-sum="${esc(s.id)}" aria-label="${t("edit")}">${icon("edit")}</button>
      <button class="ghost icon-only" data-del-sum="${esc(s.id)}" aria-label="${t("delete")}">${icon("trash")}</button></div></header>
      <p class="chips">${s.meters.map((id) => `<span class="pill">${esc(targetName(id))}</span>`).join("")}</p>
      <p>${icon("calendar")}${t("billing")}: ${period(s.billingDay)}</p></article>`).join("")}</div>`;
  $("[data-add-meter]", main).onclick = () => meterDialog();
  $("[data-add-sum]", main).onclick = () => sumDialog();
  $$("[data-edit-meter]", main).forEach((b) => (b.onclick = () => meterDialog(c.meters.find((m) => m.id === b.dataset.editMeter))));
  $$("[data-edit-sum]", main).forEach((b) => (b.onclick = () => sumDialog(c.sums.find((m) => m.id === b.dataset.editSum))));
  $$("[data-del-meter]", main).forEach((b) => (b.onclick = () => {
    const id = b.dataset.delMeter;
    if (!confirmDelete(targetName(id))) return;
    const next = clone(c);
    next.meters = next.meters.filter((m) => m.id !== id);
    next.sums = next.sums.map((s) => ({ ...s, meters: s.meters.filter((m) => m !== id) })).filter((s) => s.meters.length);
    const remaining = new Set([...next.meters, ...next.sums].map((x) => x.id));
    next.invoices = next.invoices.filter((v) => remaining.has(v.target));
    saveConfig(next).catch((e) => toast(e.message, true));
  }));
  $$("[data-del-sum]", main).forEach((b) => (b.onclick = () => {
    const id = b.dataset.delSum;
    if (!confirmDelete(targetName(id))) return;
    const next = clone(c);
    next.sums = next.sums.filter((s) => s.id !== id);
    next.invoices = next.invoices.filter((v) => v.target !== id);
    saveConfig(next).catch((e) => toast(e.message, true));
  }));
}

function tariffChecks(selected) {
  return data.config.tariffs.map((x) => `<label class="check"><input type="checkbox" name="tariff" value="${esc(x.id)}" ${selected.includes(x.id) ? "checked" : ""}>${esc(x.name)} <small class="muted">${tariffValidity(x)}</small></label>`).join("") || `<p class="muted">—</p>`;
}

function meterDialog(meter) {
  const m = meter ?? { name: "", entity: "", billingDay: 1, tariffs: [] };
  dialog(meter ? esc(m.name) : t("addMeter"), `
    <label>${t("name")}<input name="name" required maxlength="60" value="${esc(m.name)}"></label>
    <label>${t("entity")}<input name="entity" required list="entities" value="${esc(m.entity)}" placeholder="sensor.energy_total" autocomplete="off"></label>
    <datalist id="entities">${data.entities.map((e) => `<option value="${esc(e.id)}">${esc(e.name)} · ${esc(e.unit)}${e.statistics === false ? " · " + t("noStatistics") : ""}</option>`).join("")}</datalist>
    <label>${t("billingDay")}<input name="billingDay" type="number" min="1" max="28" step="1" required value="${m.billingDay}"></label>
    <p class="hint">${t("billingDayHint")}</p>
    <fieldset><legend>${t("meterTariffs")}</legend>${tariffChecks(m.tariffs)}<p class="hint">${t("meterTariffsHint")}</p></fieldset>`,
    async (form) => {
      const next = clone(data.config);
      const item = {
        id: meter?.id ?? slug(form.name.value, allIds()),
        name: form.name.value,
        entity: form.entity.value.trim(),
        billingDay: Number(form.billingDay.value),
        tariffs: $$("[name=tariff]:checked", form).map((x) => x.value),
      };
      next.meters = meter ? next.meters.map((x) => (x.id === meter.id ? item : x)) : [...next.meters, item];
      await saveConfig(next);
      if (!meter) state.target = item.id;
    });
}

function sumDialog(sum) {
  const s = sum ?? { name: "", meters: [], billingDay: data.config.meters[0]?.billingDay ?? 1 };
  dialog(sum ? "Σ " + esc(s.name) : t("addSum"), `
    <label>${t("name")}<input name="name" required maxlength="60" value="${esc(s.name)}"></label>
    <fieldset><legend>${t("meters")}</legend>${data.config.meters.map((m) => `<label class="check"><input type="checkbox" name="meter" value="${esc(m.id)}" ${s.meters.includes(m.id) ? "checked" : ""}>${esc(m.name)}</label>`).join("")}</fieldset>
    <label>${t("billingDay")}<input name="billingDay" type="number" min="1" max="28" step="1" required value="${s.billingDay}"></label>
    <p class="hint">${t("billingDayHint")}</p>`,
    async (form) => {
      const next = clone(data.config);
      const item = { id: sum?.id ?? slug(form.name.value, allIds()), name: form.name.value, meters: $$("[name=meter]:checked", form).map((x) => x.value), billingDay: Number(form.billingDay.value) };
      next.sums = sum ? next.sums.map((x) => (x.id === sum.id ? item : x)) : [...next.sums, item];
      await saveConfig(next);
      if (!sum) state.target = item.id;
    });
}

// ---------- tariffs ----------
function scheduleGrid(tariff, month = Number(data.today.slice(5, 7))) {
  if (!tariff.zones.length) return "";
  const names = list(lang, "weekdays");
  const rows = [1, 2, 3, 4, 5, 6, 7, HOLIDAY].map((d) => {
    const cells = Array.from({ length: 24 }, (_, hour) => {
      const p = { weekday: d === HOLIDAY ? 3 : d, hour, month };
      const z = zoneAt(tariff, p, d === HOLIDAY);
      return `<i style="background:${esc(z?.color ?? "#ccc")}" title="${names[d - 1]} ${String(hour).padStart(2, "0")}:00 · ${esc(z?.name ?? "")}"></i>`;
    }).join("");
    return `<span>${names[d - 1]}</span>${cells}`;
  }).join("");
  return `<div class="schedule" aria-label="${t("schedule")}">${rows}<span></span>${Array.from({ length: 24 }, (_, h) => `<b>${h % 3 ? "" : h}</b>`).join("")}</div>`;
}

function renderTariffs(main) {
  const c = data.config;
  const unit = (fee) => t(fee.per === "day" ? "perDay" : fee.per === "year" ? "perYear" : "perMonth");
  main.innerHTML = `<section class="section-head"><h2>${icon("tariffs")}${t("tariffs")}</h2><button class="primary" data-add>${icon("plus")}${t("addTariff")}</button></section>
  <div class="grid cards wide">${c.tariffs.map((x) => `<article class="card item"><header><h3>${esc(x.name)}</h3><div>
      <button class="ghost icon-only" data-copy="${esc(x.id)}" title="${t("copyNextYear")}" aria-label="${t("copyNextYear")}">${icon("copy")}</button>
      <button class="ghost icon-only" data-edit="${esc(x.id)}" aria-label="${t("edit")}">${icon("edit")}</button>
      <button class="ghost icon-only" data-del="${esc(x.id)}" aria-label="${t("delete")}">${icon("trash")}</button></div></header>
      <p>${icon("calendar")}${tariffValidity(x)}</p>
      <p class="chips">${x.zones.map((z) => `<span class="pill"><i class="dot" style="background:${esc(z.color)}"></i>${esc(z.name)} · ${money(lang, z.price, c.currency)}/kWh</span>`).join("")}</p>
      ${scheduleGrid(x)}
      ${x.fees.length ? `<p class="muted small">${x.fees.map((f) => `${esc(f.name)}: ${money(lang, f.amount, c.currency)} ${unit(f)}`).join(" · ")}</p>` : ""}</article>`).join("") || `<p class="muted">—</p>`}</div>`;
  $("[data-add]", main).onclick = () => tariffDialog();
  $$("[data-edit]", main).forEach((b) => (b.onclick = () => tariffDialog(c.tariffs.find((x) => x.id === b.dataset.edit))));
  $$("[data-copy]", main).forEach((b) => (b.onclick = () => {
    const source = clone(c.tariffs.find((x) => x.id === b.dataset.copy));
    const shift = (d) => (d ? Number(d.slice(0, 4)) + 1 + d.slice(4) : "");
    const year = (source.validFrom || data.today).slice(0, 4);
    source.validFrom = shift(source.validFrom) || data.today.slice(0, 4) - -1 + "-01-01";
    source.validTo = shift(source.validTo);
    source.name = source.name.includes(year) ? source.name.replace(year, String(Number(year) + 1)) : source.name + " " + source.validFrom.slice(0, 4);
    delete source.id;
    tariffDialog(source, true);
  }));
  $$("[data-del]", main).forEach((b) => (b.onclick = () => {
    const tariff = c.tariffs.find((x) => x.id === b.dataset.del);
    if (!confirmDelete(tariff.name)) return;
    const next = clone(c);
    next.tariffs = next.tariffs.filter((x) => x.id !== tariff.id);
    next.meters = next.meters.map((m) => ({ ...m, tariffs: m.tariffs.filter((id) => id !== tariff.id) }));
    saveConfig(next).catch((e) => toast(e.message, true));
  }));
}

function tariffDialog(existing, copy = false) {
  const year = data.today.slice(0, 4);
  let draft = existing ? clone(existing) : tariffTemplate("G12", lang, { validFrom: year + "-01-01", validTo: year + "-12-31" });
  if (!existing) draft.name = "G12 " + year;
  const isNew = !existing || copy;
  const days = list(lang, "weekdays"), months = list(lang, "monthNames");
  const hours = (selected, from, to) => Array.from({ length: to - from + 1 }, (_, i) => i + from)
    .map((h) => `<option value="${h}" ${h === selected ? "selected" : ""}>${String(h).padStart(2, "0")}:00</option>`).join("");
  const zoneOptions = (selected) => draft.zones.map((z) => `<option value="${esc(z.id)}" ${z.id === selected ? "selected" : ""}>${esc(z.name)}</option>`).join("");

  function body() {
    return `${isNew && !copy ? `<label>${t("template")}<select name="template"><option value="">${t("emptyTariff")}</option>${TEMPLATES.map((x) => `<option ${draft.name.startsWith(x + " ") ? "selected" : ""}>${x}</option>`).join("")}</select></label>` : ""}
    <div class="row"><label class="grow">${t("name")}<input name="name" required maxlength="60" value="${esc(draft.name)}"></label></div>
    <div class="row"><label class="grow">${t("validFrom")}<input type="date" name="validFrom" value="${draft.validFrom}"></label><label class="grow">${t("validTo")}<input type="date" name="validTo" value="${draft.validTo}"></label></div>
    <h3>${t("zones")}</h3>
    <div class="rows">${draft.zones.map((z) => `<div class="zone-row row" data-id="${esc(z.id)}">
      <input type="color" name="color" value="${esc(z.color)}" aria-label="${t("color")}">
      <input name="zoneName" required maxlength="40" value="${esc(z.name)}" aria-label="${t("name")}" class="grow">
      <label class="inline">${t("price")}<input name="price" type="number" min="0" step="0.0001" value="${z.price}" class="num"> ${esc(cur())}</label>
      <button type="button" class="ghost icon-only" data-remove-zone="${esc(z.id)}" ${draft.zones.length < 2 ? "disabled" : ""} aria-label="${t("delete")}">${icon("trash")}</button></div>`).join("")}</div>
    <button type="button" data-add-zone ${draft.zones.length >= 8 ? "disabled" : ""}>${icon("plus")}${t("addZone")}</button>
    <label>${t("defaultZone")}<select name="defaultZone">${zoneOptions(draft.defaultZone)}</select></label>
    <h3>${t("rules")}</h3><p class="hint">${t("rulesHint")}</p>
    <div class="rows">${draft.rules.map((r, i) => `<div class="rule-row" data-index="${i}">
      <div class="row"><select name="zone">${zoneOptions(r.zone)}</select>
      <select name="from">${hours(r.from, 0, 23)}</select>→<select name="to">${hours(r.to, 1, 24)}</select>
      <button type="button" class="ghost icon-only" data-remove-rule="${i}" aria-label="${t("delete")}">${icon("trash")}</button></div>
      <div class="days">${[1, 2, 3, 4, 5, 6, 7, HOLIDAY].map((d) => `<label class="toggle"><input type="checkbox" name="day" value="${d}" ${r.days.includes(d) ? "checked" : ""}><span>${days[d - 1]}</span></label>`).join("")}</div>
      <details ${r.months.length ? "open" : ""}><summary>${t("months")}: ${r.months.length ? r.months.map((m) => months[m - 1]).join(", ") : t("allYear")}</summary>
      <div class="days">${months.map((m, k) => `<label class="toggle"><input type="checkbox" name="month" value="${k + 1}" ${r.months.includes(k + 1) ? "checked" : ""}><span>${m}</span></label>`).join("")}</div></details></div>`).join("")}</div>
    <button type="button" data-add-rule>${icon("plus")}${t("addRule")}</button>
    <h3>${t("schedule")}</h3><div class="preview">${scheduleGrid(draft)}</div>
    <h3>${t("fees")}</h3>
    <div class="rows">${draft.fees.map((f, i) => `<div class="fee-row row" data-index="${i}">
      <input name="feeName" required maxlength="60" value="${esc(f.name)}" class="grow" aria-label="${t("name")}">
      <input name="amount" type="number" min="0" step="0.01" value="${f.amount}" class="num" aria-label="${t("amount")}"> ${esc(cur())}
      <select name="per">${["month", "day", "year"].map((p) => `<option value="${p}" ${p === f.per ? "selected" : ""}>${t(p === "day" ? "perDay" : p === "year" ? "perYear" : "perMonth")}</option>`).join("")}</select>
      <button type="button" class="ghost icon-only" data-remove-fee="${i}" aria-label="${t("delete")}">${icon("trash")}</button></div>`).join("")}</div>
    <button type="button" data-add-fee>${icon("plus")}${t("addFee")}</button>`;
  }

  function read(form) {
    draft.name = form.name.value;
    draft.validFrom = form.validFrom.value;
    draft.validTo = form.validTo.value;
    draft.zones = $$(".zone-row", form).map((row) => ({ id: row.dataset.id, name: row.querySelector("[name=zoneName]").value, color: row.querySelector("[name=color]").value, price: Number(row.querySelector("[name=price]").value || 0) }));
    draft.defaultZone = form.defaultZone.value;
    draft.rules = $$(".rule-row", form).map((row) => ({
      zone: row.querySelector("[name=zone]").value,
      from: Number(row.querySelector("[name=from]").value),
      to: Number(row.querySelector("[name=to]").value),
      days: $$("[name=day]:checked", row).map((x) => Number(x.value)),
      months: $$("[name=month]:checked", row).map((x) => Number(x.value)),
    }));
    draft.fees = $$(".fee-row", form).map((row) => ({ name: row.querySelector("[name=feeName]").value, amount: Number(row.querySelector("[name=amount]").value || 0), per: row.querySelector("[name=per]").value }));
  }

  const form = dialog(isNew ? t("addTariff") : esc(draft.name), body(), async (f) => {
    read(f);
    const next = clone(data.config);
    if (!draft.id || copy) draft.id = slug(draft.name, allIds());
    next.tariffs = isNew ? [...next.tariffs, draft] : next.tariffs.map((x) => (x.id === draft.id ? draft : x));
    await saveConfig(next);
  }, { wide: true });

  function redraw() {
    $(".body", form).innerHTML = body();
    bind();
  }
  function bind() {
    const template = form.template;
    if (template) template.onchange = () => {
      read(form);
      const keep = { name: draft.name, validFrom: draft.validFrom, validTo: draft.validTo };
      draft = template.value ? tariffTemplate(template.value, lang, keep) : { ...keep, zones: [{ id: "all", name: translate(lang, "zone") + " 1", color: "#f2a516", price: 0 }], rules: [], fees: [], defaultZone: "all" };
      draft.name = template.value ? template.value + " " + (keep.validFrom.slice(0, 4) || year) : keep.name;
      delete draft.id;
      redraw();
    };
    $("[data-add-zone]", form).onclick = () => {
      read(form);
      const palette = ["#f2a516", "#3f51d8", "#20a37a", "#d94f70", "#8b5cf6", "#0ea5e9", "#a16207", "#64748b"];
      const id = "z" + Math.random().toString(36).slice(2, 8);
      draft.zones.push({ id, name: t("zone") + " " + (draft.zones.length + 1), color: palette[draft.zones.length % palette.length], price: 0 });
      redraw();
    };
    $("[data-add-rule]", form).onclick = () => {
      read(form);
      draft.rules.push({ zone: draft.zones.at(-1).id, days: [1, 2, 3, 4, 5], from: 22, to: 6, months: [] });
      redraw();
    };
    $("[data-add-fee]", form).onclick = () => {
      read(form);
      draft.fees.push({ name: t("fees"), amount: 0, per: "month" });
      redraw();
    };
    $$("[data-remove-zone]", form).forEach((b) => (b.onclick = () => {
      read(form);
      draft.zones = draft.zones.filter((z) => z.id !== b.dataset.removeZone);
      draft.rules = draft.rules.filter((r) => r.zone !== b.dataset.removeZone);
      if (draft.defaultZone === b.dataset.removeZone) draft.defaultZone = draft.zones[0].id;
      redraw();
    }));
    $$("[data-remove-rule]", form).forEach((b) => (b.onclick = () => { read(form); draft.rules.splice(Number(b.dataset.removeRule), 1); redraw(); }));
    $$("[data-remove-fee]", form).forEach((b) => (b.onclick = () => { read(form); draft.fees.splice(Number(b.dataset.removeFee), 1); redraw(); }));
    $(".body", form).oninput = $(".body", form).onchange = (event) => {
      if (event.target.name === "template") return;
      read(form);
      $(".preview", form).innerHTML = scheduleGrid(draft);
    };
  }
  bind();
}

// ---------- invoices ----------
function zonesFor(targetId, key) {
  const target = targetList().find((x) => x.id === targetId);
  if (!target) return [];
  const meters = target.kind === "sum" ? data.config.meters.filter((m) => target.meters.includes(m.id)) : [target];
  const names = new Map();
  for (const meter of meters) {
    const candidates = data.config.tariffs.filter((x) => (!meter.tariffs.length || meter.tariffs.includes(x.id)) && (!x.validFrom || x.validFrom <= key) && (!x.validTo || x.validTo >= key));
    const tariff = candidates.sort((a, b) => (a.validFrom || "").localeCompare(b.validFrom || "")).at(-1);
    for (const z of tariff?.zones ?? []) if (!names.has(z.name)) names.set(z.name, z.color);
  }
  return [...names].map(([name, color]) => ({ name, color }));
}

function renderInvoices(main) {
  const c = data.config;
  const filter = state.invoiceFilter;
  const rows = c.invoices.filter((v) => !filter || v.target === filter);
  const comparisons = new Map((state.invoices ?? []).map((x) => [x.id, x]));
  const diff = (value, unit) => value == null ? "—" : `<span class="${Math.abs(value) < 0.005 ? "" : value > 0 ? "up" : "down"}">${value > 0 ? "+" : ""}${unit === "kWh" ? number(lang, value, 1) + " kWh" : money(lang, value, c.currency)}</span>`;
  let chart = "";
  if (filter && rows.length) {
    const sorted = [...rows].sort((a, b) => a.from.localeCompare(b.from));
    const colors = new Map();
    for (const v of sorted) for (const z of zonesFor(v.target, v.from)) colors.set(z.name, z.color);
    const zones = [...new Set(sorted.flatMap((v) => Object.keys(v.zones)))].map((name, i) => ({ name, color: colors.get(name) ?? ["#f2a516", "#3f51d8", "#20a37a", "#d94f70"][i % 4] }));
    chart = `<section class="card chart"><h3>${t("invoiceChart")}</h3>${chartSvg({
      bucket: "month",
      zones,
      buckets: sorted.map((v) => ({ label: v.from.slice(5, 7) + "." + v.from.slice(0, 4), kwh: v.zones, total: Object.values(v.zones).reduce((a, b) => a + b, 0) })),
    }, lang, { height: 200, width: chartWidth() })}<div class="legend">${zones.map((z) => `<span><i style="background:${esc(z.color)}"></i>${esc(z.name)}</span>`).join("")}</div></section>`;
  }
  main.innerHTML = `<section class="section-head"><h2>${icon("invoices")}${t("invoices")}</h2>
    <div class="row"><select id="filter"><option value="">${t("meters")}: *</option>${targetList().map((x) => `<option value="${esc(x.id)}" ${x.id === filter ? "selected" : ""}>${x.kind === "sum" ? "Σ " : ""}${esc(x.name)}</option>`).join("")}</select>
    <button class="primary" data-add ${targetList().length ? "" : "disabled"}>${icon("plus")}${t("addInvoice")}</button></div></section>
  ${chart}
  ${rows.length ? rows.map((v) => {
    const cmp = comparisons.get(v.id);
    return `<article class="card invoice"><header><h3>${esc(v.number || t("invoice"))} <small class="muted">${esc(targetName(v.target))} · ${day(lang, v.from)} – ${day(lang, v.to)}</small></h3><div>
      <button class="ghost icon-only" data-edit="${esc(v.id)}" aria-label="${t("edit")}">${icon("edit")}</button>
      <button class="ghost icon-only" data-del="${esc(v.id)}" aria-label="${t("delete")}">${icon("trash")}</button></div></header>
      ${!cmp ? `<p class="muted">${t("loading")}</p>` : cmp.error ? `<p class="error">${esc(cmp.error)}</p>` : `<table class="zones"><thead><tr><th>${t("zone")}</th><th>${t("invoiced")}</th><th>${t("measured")}</th><th>${t("difference")}</th></tr></thead><tbody>
        ${cmp.zones.map((z) => `<tr><td>${esc(zoneName(lang, z.name))}</td><td>${z.invoiced == null ? "—" : number(lang, z.invoiced, 1)}</td><td>${number(lang, z.measured, 1)}</td><td>${diff(z.difference, "kWh")}</td></tr>`).join("")}
        <tr class="sum"><td>kWh</td><td>${number(lang, cmp.invoicedKwh, 1)}</td><td>${number(lang, cmp.measuredKwh, 1)}</td><td>${diff(cmp.kwhDifference, "kWh")}</td></tr>
        <tr class="sum"><td>${t("totalCost")}</td><td>${cmp.amount == null ? "—" : money(lang, cmp.amount, c.currency)}</td><td>${money(lang, cmp.estimated, c.currency)} <small class="muted">(${t("estimated")})</small></td><td>${diff(cmp.amountDifference)}</td></tr></tbody></table>
        ${cmp.coverage < 0.98 ? `<p class="warn small">${icon("alert")}${t("coverage", number(lang, cmp.coverage * 100, 0) + " %")}</p>` : ""}`}
      ${v.note ? `<p class="muted small">${esc(v.note)}</p>` : ""}</article>`;
  }).join("") : `<p class="card muted">${t("noInvoices")}</p>`}`;
  $("#filter", main).onchange = (e) => { state.invoiceFilter = e.target.value; render(); };
  $("[data-add]", main).onclick = () => invoiceDialog();
  $$("[data-edit]", main).forEach((b) => (b.onclick = () => invoiceDialog(c.invoices.find((v) => v.id === b.dataset.edit))));
  $$("[data-del]", main).forEach((b) => (b.onclick = () => {
    const invoice = c.invoices.find((v) => v.id === b.dataset.del);
    if (!confirmDelete(invoice.number || day(lang, invoice.from))) return;
    const next = clone(c);
    next.invoices = next.invoices.filter((v) => v.id !== invoice.id);
    saveConfig(next).catch((e) => toast(e.message, true));
  }));
  if (!state.invoices && c.invoices.length)
    api("api/invoices").then((result) => { state.invoices = result; if (state.tab === "invoices") render(); }).catch((e) => toast(e.message, true));
}

function invoiceDialog(invoice) {
  const first = state.invoiceFilter || state.target || targetList()[0].id;
  const billingDayOf = (id) => targetList().find((x) => x.id === id)?.billingDay ?? 1;
  const periodOf = (id, month) => {
    const [y, m] = month.split("-").map(Number);
    const d = billingDayOf(id);
    return { from: dateKey(y, m, d), to: dateKey(y, m + 1, d - 1) };
  };
  const lastMonth = billingStart(data.today, billingDayOf(first), -1).slice(0, 7);
  const v = invoice ?? { target: first, number: "", ...periodOf(first, lastMonth), zones: {}, amount: null, note: "" };
  const zoneFields = (target, from, values) => {
    const zones = zonesFor(target, from);
    const names = [...new Set([...zones.map((z) => z.name), ...Object.keys(values)])];
    if (!names.length) names.push("kWh");
    return names.map((name) => `<label class="inline zone-kwh"><span><i class="dot" style="background:${esc(zones.find((z) => z.name === name)?.color ?? "#9aa7b1")}"></i>${esc(name)}</span>
      <input name="kwh" data-zone="${esc(name)}" type="number" min="0" step="0.001" value="${values[name] ?? ""}" class="num"> kWh</label>`).join("");
  };
  const form = dialog(invoice ? t("invoice") : t("addInvoice"), `
    <p class="hint">${t("invoiceHint")}</p>
    <label>${t("meter")}<select name="target">${targetList().map((x) => `<option value="${esc(x.id)}" ${x.id === v.target ? "selected" : ""}>${x.kind === "sum" ? "Σ " : ""}${esc(x.name)}</option>`).join("")}</select></label>
    <div class="row"><label class="grow">${t("invoiceMonth")}<input type="month" name="month" value="${v.from.slice(0, 7)}"></label>
    <label class="grow">${t("invoiceNumber")}<input name="number" maxlength="60" value="${esc(v.number)}"></label></div>
    <div class="row"><label class="grow">${t("from")}<input type="date" name="from" required value="${v.from}"></label><label class="grow">${t("to")}<input type="date" name="to" required value="${v.to}"></label></div>
    <fieldset><legend>kWh</legend><div class="zone-fields">${zoneFields(v.target, v.from, v.zones)}</div><p class="hint measured"></p></fieldset>
    <label>${t("grossAmount")}<span class="inline"><input name="amount" type="number" min="0" step="0.01" value="${v.amount ?? ""}" class="num"> ${esc(cur())}</span></label>
    <label>${t("note")}<input name="note" maxlength="300" value="${esc(v.note)}"></label>`,
    async (f) => {
      const zones = {};
      for (const input of $$("[name=kwh]", f)) if (input.value !== "") zones[input.dataset.zone] = Number(input.value);
      const item = {
        id: invoice?.id ?? slug("invoice_" + f.from.value, allIds()),
        target: f.target.value, number: f.number.value.trim(), from: f.from.value, to: f.to.value, zones,
        amount: f.amount.value === "" ? null : Number(f.amount.value), note: f.note.value.trim(),
      };
      const next = clone(data.config);
      next.invoices = invoice ? next.invoices.map((x) => (x.id === invoice.id ? item : x)) : [item, ...next.invoices];
      await saveConfig(next);
    });
  let request = 0;
  async function measured() {
    const id = ++request, hint = $(".measured", form);
    if (!form.from.value || !form.to.value || form.to.value < form.from.value) return (hint.textContent = "");
    try {
      const a = await api("api/analysis", { method: "POST", body: JSON.stringify({ target: form.target.value, view: "custom", from: form.from.value, to: form.to.value }) });
      if (id !== request) return;
      for (const input of $$("[name=kwh]", form)) {
        const z = a.zones.find((x) => x.name === input.dataset.zone);
        input.placeholder = z ? number(lang, z.kwh, 1) : "";
      }
      hint.textContent = `${t("measured")}: ${a.zones.filter((z) => z.kwh).map((z) => zoneName(lang, z.name) + " " + number(lang, z.kwh, 1) + " kWh").join(" · ") || "0 kWh"} · ${t("estimated")} ${money(lang, a.totals.total, a.currency)}`;
    } catch (error) {
      if (id === request) hint.textContent = error.message;
    }
  }
  const refreshZones = () => {
    const values = {};
    for (const input of $$("[name=kwh]", form)) if (input.value !== "") values[input.dataset.zone] = input.value;
    $(".zone-fields", form).innerHTML = zoneFields(form.target.value, form.from.value, values);
    measured();
  };
  form.month.onchange = () => {
    if (!form.month.value) return;
    const p = periodOf(form.target.value, form.month.value);
    form.from.value = p.from;
    form.to.value = p.to;
    refreshZones();
  };
  form.target.onchange = () => form.month.onchange();
  form.from.onchange = form.to.onchange = refreshZones;
  measured();
}

// ---------- settings ----------
function languageName(code) {
  try {
    const name = new Intl.DisplayNames([code], { type: "language" }).of(code.slice(0, 2));
    return name[0].toUpperCase() + name.slice(1);
  } catch {
    return code;
  }
}

async function loadWidgets() {
  try {
    state.widgets = await api("api/widgets");
  } catch (error) {
    state.widgets = { error: error.message };
  }
  if (state.tab === "settings") render();
}

function renderSettings(main) {
  const c = data.config, w = state.widgets;
  const years = Object.keys(data.holidays);
  const status = (ok, good, bad) => `<p class="${ok ? "ok" : "warn"}">${icon(ok ? "check" : "alert")}${t(ok ? good : bad)}</p>`;
  main.innerHTML = `<div class="grid settings">
  <section class="card"><h2>${icon("settings")}${t("settings")}</h2>
    <label>${t("language")}<select id="language"><option value="auto">${t("auto")}</option>${languages.map((l) => `<option value="${l}" ${l === c.language ? "selected" : ""}>${esc(languageName(l))}</option>`).join("")}</select></label>
    <label>${t("currency")}<input id="currency" maxlength="3" value="${esc(c.currency)}" class="num"></label>
    <p class="muted small">${t("timeZone")}: ${esc(data.timeZone)} · ${t("version")} ${esc(data.version)}${data.haVersion ? " · Home Assistant " + esc(data.haVersion) : ""}</p></section>
  <section class="card"><h2>${icon("calendar")}${t("holidays")}</h2>
    <label>${t("holidayCountry")}<select id="country"><option value="PL" ${c.holidays.country === "PL" ? "selected" : ""}>${t("poland")}</option><option value="none" ${c.holidays.country === "none" ? "selected" : ""}>${t("noCountry")}</option></select></label>
    <label>${t("customHolidays")}<span class="row"><input type="date" id="holiday"><button id="addHoliday">${icon("plus")}${t("add")}</button></span></label>
    <p class="chips">${c.holidays.custom.map((d) => `<span class="pill">${day(lang, d)}<button class="ghost icon-only" data-remove-holiday="${d}" aria-label="${t("delete")}">${icon("close")}</button></span>`).join("")}</p>
    ${years.map((y) => `<details><summary>${y}: ${data.holidays[y].length}</summary><p class="chips">${data.holidays[y].map((d) => `<span class="pill">${day(lang, d, { weekday: "short", day: "numeric", month: "short" })}</span>`).join("")}</p></details>`).join("")}</section>
  <section class="card"><h2>${icon("analysis")}${t("widgets")}</h2>
    <label class="switch"><input type="checkbox" id="adminOnly" ${c.widgetsAdminOnly ? "checked" : ""}><span>${t("widgetsAdminOnly")}</span></label>
    <p class="hint">${t("widgetsAdminOnlyHint")}</p>
    ${!w ? `<p class="muted">${t("loading")}</p>` : w.error ? `<p class="error">${esc(w.error)}</p>` : `
      ${status(w.integrationCurrent, "integrationCurrent", "integrationOutdated")}
      ${status(w.cardsCurrent, "cardsCurrent", "cardsOutdated")}
      ${status(w.loaded, "coreLoaded", "coreNotLoaded")}
      ${w.editable ? `<button class="primary" id="install">${icon("download")}${t("installIntegration")}</button>` : `<p class="muted">${t("devMode")}</p>`}
      <p class="hint">${t("resourceHint")}</p><code>${esc(w.resource)}</code>
      <details><summary>${t("cardExamples")}</summary><pre>type: custom:energy-analyzer</pre><pre>type: custom:energy-analyzer-meter\nmeter: ${esc(targetList()[0]?.id ?? "house")}\nview: billing</pre></details>`}
  </section>
  <section class="card"><h2>${icon("download")}${t("backup")}</h2>
    <a class="button" href="api/backup" download>${icon("download")}${t("exportBackup")}</a>
    <label class="drop" id="drop">${icon("upload")}<span>${t("dropBackup")}</span><input type="file" accept="application/json,.json" id="file"></label>
    <h3>${t("demo")}</h3><p class="hint">${t("demoHint")}</p><button id="demo">${icon("analysis")}${t("loadDemo")}</button></section></div>`;
  const update = (change) => { const next = clone(c); change(next); saveConfig(next).catch((e) => toast(e.message, true)); };
  $("#language", main).onchange = (e) => update((n) => (n.language = e.target.value));
  $("#currency", main).onchange = (e) => update((n) => (n.currency = e.target.value.toUpperCase()));
  $("#country", main).onchange = (e) => update((n) => (n.holidays.country = e.target.value));
  $("#addHoliday", main).onclick = () => { const v = $("#holiday", main).value; if (v) update((n) => n.holidays.custom.push(v)); };
  $$("[data-remove-holiday]", main).forEach((b) => (b.onclick = () => update((n) => (n.holidays.custom = n.holidays.custom.filter((d) => d !== b.dataset.removeHoliday)))));
  $("#adminOnly", main).onchange = (e) => update((n) => (n.widgetsAdminOnly = e.target.checked));
  $("#demo", main).onclick = loadDemo;
  const install = $("#install", main);
  if (install) install.onclick = async () => {
    install.disabled = true;
    try {
      state.widgets = await api("api/widgets", { method: "POST", body: "{}" });
      toast(t("saved"));
      render();
    } catch (error) {
      toast(error.message, true);
      install.disabled = false;
    }
  };
  const drop = $("#drop", main);
  const restore = async (file) => {
    if (!file) return;
    try {
      const backup = JSON.parse(await file.text());
      if (!confirm(t("restoreConfirm"))) return;
      applyData(await api("api/restore", { method: "POST", body: JSON.stringify(backup) }));
      state.analysis = null;
      state.invoices = null;
      toast(t("restored"));
      render();
    } catch (error) {
      toast(error.message, true);
    }
  };
  $("#file", main).onchange = (e) => restore(e.target.files[0]);
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); restore(e.dataTransfer.files[0]); };
  if (!w) loadWidgets();
}

window.addEventListener("hashchange", () => {
  const tab = location.hash.slice(1);
  if (tab && tab !== state.tab) { state.tab = tab; render(); }
});

api("api/status").then((result) => { applyData(result); render(); }).catch((error) => {
  $("main").innerHTML = `<p class="card error">${esc(error.message)}</p>`;
});

let resizeTimer, lastWidth = innerWidth;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (data && Math.abs(innerWidth - lastWidth) > 40 && !$("dialog").open) { lastWidth = innerWidth; render(); }
  }, 250);
});
