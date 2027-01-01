import { powerFields, bindPower, readPower, powerView } from "./power.js";
import { languages, resolveLanguage, t as translate, list, number, money, day } from "./locale.js";
import { chartSvg, esc, rangeLabel, splitBar, zoneName } from "./chart.js";
import { TEMPLATES, tariffTemplate } from "./templates.js";
import { zoneAt, billingStart, resolveRange, splitKey, dateKey, HOLIDAY, chargePrice, lineValues, tariffFor, invoiceAmount, vatFactor } from "./tariff.mjs";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const clone = (value) => structuredClone(value);
const paths = {
  power: "M2 12h5l3-9 4 18 3-9h5",
  reactive: "M2 12h20M2 12C6-6 10 30 14 12S20 10 22 12",
  filters: "M3 4h18l-7 9v6l-4 2v-8z",
  analysis: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  meters: "M12 13l4-4M3.5 17a9 9 0 1 1 17 0M12 13h.01",
  tariffs: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  invoices: "M6 2h12v20l-3-2-3 2-3-2-3 2V2ZM9 7h6M9 11h6M9 15h4",
  settlements: "M9 3h6v4H9zM7 5H4v16h16V5h-3M8 14l3 3 5-6",
  open: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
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
const state = { tab: location.hash.slice(1) || "analysis", target: "", view: "billing", offset: 0, from: "", to: "", analysis: null, includeFixedFees: true, showMeterBreakdown: false, request: 0, invoices: null, invoiceFilter: "", widgets: null, settlements: null, reports: null, openSettlements: new Set() };
const settlementPdfs = new Map();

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

const rate5 = (value) => new Intl.NumberFormat(resolveLanguage(lang), { minimumFractionDigits: 2, maximumFractionDigits: 5 }).format(value ?? 0);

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
  state.settlements = null;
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
const allIds = () => new Set([...data.config.meters, ...data.config.sums, ...data.config.tariffs, ...data.config.invoices, ...data.config.settlements].map((x) => x.id));

// ---------- layout ----------
function render() {
  state.powerController?.abort();
  const tabs = ["analysis", "power", "reactive", "meters", "filters", "tariffs", "invoices", "settlements", "settings"];
  if (!tabs.includes(state.tab)) state.tab = "analysis";
  $("header").innerHTML = `<div class="brand"><img src="icon.svg" alt=""><strong>Energy Analyzer</strong>
    ${data.connected || data.config.meters.every((m) => m.entity.startsWith("demo.")) ? "" : `<span class="pill warn">${icon("alert")}${t("disconnected")}</span>`}</div>
    <nav>${tabs.map((tab) => `<button data-tab="${tab}" aria-label="${t(tab)}" title="${t(tab)}" ${tab === state.tab ? 'aria-current="page"' : ""}>${icon(tab)}<span>${t(tab)}</span></button>`).join("")}</nav>`;
  $$("header [data-tab]").forEach((b) => (b.onclick = () => { state.tab = b.dataset.tab; location.hash = state.tab; render(); }));
  const main = $("main");
  const showPower = () => powerView(main, {data, lang, t, api, state, icon, navigate: () => $("header [data-tab=meters]").click()});
  ({ power: showPower, reactive: showPower, analysis: renderAnalysis, meters: renderMeters, filters: renderFilters, tariffs: renderTariffs, invoices: renderInvoices, settlements: renderSettlements, settings: renderSettings })[state.tab](main);
  adjustmentsPanel(main);
  for (const chart of $$(".chart",main)) {
    const bars = $$("[data-energy-bar]",chart);
    if (!bars.length) continue;
    const hint = document.createElement("div");
    hint.className = "bar-readout";
    hint.setAttribute("aria-live","polite");
    hint.textContent = t("selectBar");
    chart.append(hint);
    const select = bar => {
      for (const other of bars) other.classList.toggle("selected",other===bar);
      hint.textContent = $("title",bar).textContent.split("\n").join("  ·  ");
    };
    const svg = $("svg",chart);
    svg.setAttribute("tabindex","0");
    svg.addEventListener("click",event=>{
      const bar=event.target.closest("[data-energy-bar]");
      if (bar) select(bar);
    });
    svg.addEventListener("keydown",event=>{
      if(!["ArrowRight","ArrowLeft"].includes(event.key)) return;
      event.preventDefault();
      const index=bars.findIndex(bar=>bar.classList.contains("selected"));
      select(bars[Math.max(0,Math.min(bars.length-1,index+(event.key==="ArrowRight"?1:-1)))]);
    });
  }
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
    state.settlements = null;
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
      body: JSON.stringify({ target: state.target, view: state.view, offset: state.offset, from: state.from, to: state.to, includeFixedFees: state.includeFixedFees }),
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
    <label class="inline"><input id="include-fixed-fees" type="checkbox" ${state.includeFixedFees ? "checked" : ""}>${t("includeFixedFees")}</label>
  </section><div id="result">${!a ? `<p class="card muted">${t("loading")}</p>` : a.error ? `<p class="card error">${esc(a.error)}</p>` : analysisBody(a)}</div>`;
  $("#include-fixed-fees", main).onchange = (e) => {
    state.includeFixedFees = e.target.checked;
    state.analysis = null;
    render();
  };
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
  const breakdown = $("#meter-breakdown", main);
  if (breakdown) breakdown.ontoggle = () => { if (breakdown.isConnected) state.showMeterBreakdown = breakdown.open; };
  if (!a) fetchAnalysis();
}

function meterCostBreakdown(a) {
  const price = (amount) => money(lang, amount, a.currency);
  const amounts = ({ net, gross }) => `<td>${price(net)}</td><td>${price(gross)}</td>`;
  const unavailable = "<td>—</td><td>—</td>";
  return `<details class="meter-breakdown" id="meter-breakdown" ${state.showMeterBreakdown ? "open" : ""}>
    <summary>${t("meterCostBreakdown")}</summary>
    ${a.meterBreakdown.map((meter) => `<div class="scroll"><table class="zones analysis-costs">
      <caption>${esc(meter.name)}${meter.hasReadings ? "" : ` <small class="muted">· ${t("noReadings")}</small>`}</caption>
      <thead><tr><th scope="col">${t("zone")}</th><th scope="col">kWh</th><th scope="col">${t("net")}</th><th scope="col">${t("gross")}</th></tr></thead>
      <tbody>${meter.zones.map((z) => `<tr><th scope="row"><i class="dot" style="background:${esc(z.color)}"></i>${esc(zoneName(lang, z.name))}</th>
        <td>${meter.hasReadings ? number(lang, z.kwh, 2) : "—"}</td>${meter.hasReadings ? amounts(z) : unavailable}</tr>`).join("")}</tbody>
      <tfoot>
        <tr class="sum"><td>${t("costWithoutFees")}</td><td>${meter.hasReadings ? number(lang, meter.kwh, 2) : "—"}</td>${meter.hasReadings ? amounts(meter.variableCost) : unavailable}</tr>
        ${meter.fixedFees.net || meter.fixedFees.gross ? `<tr class="fee"><td colspan="2">${t("fees")}</td>${amounts(meter.fixedFees)}</tr>` : ""}
      </tfoot>
    </table></div>`).join("")}
  </details>`;
}

function dailyUsageCard({ days, possibleDays, zones }) {
  const count = t("dailyUsageCoverage", number(lang, days, 0), number(lang, possibleDays, 0));
  return `<section class="card daily-usage">
    <h3>${icon("bolt")}${t("dailyUsage")}</h3>
    ${days ? `<div class="scroll"><table class="zones" aria-describedby="daily-usage-coverage">
      <thead><tr><th scope="col">${t("zone")}</th><th scope="col">${t("minimum")}</th><th scope="col">${t("average")}</th><th scope="col">${t("maximum")}</th></tr></thead>
      <tbody>${zones.map((z) => `<tr><th scope="row"><i class="dot" style="background:${esc(z.color)}"></i>${esc(zoneName(lang, z.name))}</th>
        <td>${number(lang, z.min, 2)}</td><td><strong>${number(lang, z.average, 2)}</strong></td><td>${number(lang, z.max, 2)}</td></tr>`).join("")}</tbody>
    </table></div>` : `<p class="muted">${t("dailyUsageEmpty")}</p>`}
    ${possibleDays ? `<p class="hint" id="daily-usage-coverage">${esc(count)}</p>` : ""}
  </section>`;
}

function analysisBody(a) {
  const total = a.totals.kwh;
  const fixedFees = state.includeFixedFees;
  const fixedFeeLabel = `${t("fixedFeeTotal")}${fixedFees ? "" : ` (${t("excludedFromTotal")})`}`;
  const zones = a.zones.filter((z) => z.kwh !== 0 || a.zones.length <= 4);
  const measured = a.measuredUntil && a.measuredUntil < a.end
    ? new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short", timeZone: a.timeZone }).format(new Date(a.measuredUntil)) : "";
  return `${a.filterIncomplete ? `<p class="card warn">${t("filterGap")}</p>` : ""}${a.missing?.length ? `<p class="card warn">${icon("alert")}${esc(t("missingData", a.missing.join(", ")))}</p>` : ""}
  <section class="grid summary">
    <article class="card stat"><small>${t("energy")}</small><strong>${number(lang, total, total < 100 ? 2 : 1)} <span>kWh</span></strong>${splitBar(zones, total)}
      ${measured ? `<small class="muted">${t("measuredUntil", measured)}</small>` : ""}</article>
    <article class="card stat"><small>${t(fixedFees ? "totalCost" : "costWithoutFees")}</small><strong>${money(lang, a.totals.total, a.currency)}</strong>
      ${fixedFees ? `<div class="usage-cost"><span>${t("costWithoutFees")}</span> <b>${money(lang, a.totals.variableCost, a.currency)}</b></div>` : ""}
      <small class="muted">${t("energyCost")} ${money(lang, a.totals.energyCost, a.currency)}${a.totals.charges ? ` · ${t("charges")} ${money(lang, a.totals.charges, a.currency)}` : ""}</small>
      ${a.totals.seller && a.totals.operator ? `<small class="muted">${t("seller")} ${money(lang, a.totals.seller, a.currency)} · ${t("operator")} ${money(lang, a.totals.operator, a.currency)}</small>` : ""}</article>
    ${a.forecast ? `<article class="card stat forecast" title="${esc(t(fixedFees ? "forecastHint" : "costWithoutFees"))}"><small>${t("forecast")}${fixedFees ? "" : ` · ${t("costWithoutFees")}`}</small><strong>${money(lang, a.forecast.total, a.currency)}</strong><small class="muted">≈ ${number(lang, a.forecast.kwh, 0)} kWh</small></article>` : ""}
  </section>
  <section class="card chart">${chartSvg(a, lang, { width: chartWidth(), height: chartWidth() < 500 ? 200 : 240 })}
    <div class="legend">${zones.map((z) => `<span><i style="background:${esc(z.color)}"></i>${esc(zoneName(lang, z.name))}</span>`).join("")}</div></section>
  ${audit(a)}
  ${a.dailyUsage ? dailyUsageCard(a.dailyUsage) : ""}
  <section class="card"><div class="scroll"><table class="zones analysis-costs" aria-describedby="average-rate-hint"><thead><tr>
    <th scope="col">${t("zone")}</th><th scope="col">kWh</th><th scope="col">${t("share")}</th>
    <th scope="col">${t("averageRate")} <span class="rate-line">(${esc(a.currency)}/kWh)</span></th><th scope="col">${t("cost")}</th>
  </tr></thead><tbody>
    ${zones.map((z) => `<tr><td><i class="dot" style="background:${esc(z.color)}"></i>${esc(zoneName(lang, z.name))}</td><td>${number(lang, z.kwh, 2)}</td><td>${total ? number(lang, (z.kwh / total) * 100, 1) + " %" : "—"}</td>
      <td>${z.averageRate ? `<span class="rate-line"><strong>${rate5(z.averageRate.gross)}</strong> ${t("gross")}</span><small class="muted rate-line">${rate5(z.averageRate.net)} ${t("net")}</small>` : "—"}</td>
      <td>${money(lang, z.cost, a.currency)}</td></tr>`).join("")}
    ${a.totals.chargeItems.filter((f) => f.amount).map((f) => `<tr class="fee"><td>${esc(f.name)} <small class="muted">${t(f.by)}</small></td><td>${number(lang, f.kwh, 2)}</td><td colspan="2"></td><td>${money(lang, f.amount, a.currency)}</td></tr>`).join("")}
    ${a.totals.feeItems.filter((f) => f.amount).map((f) => `<tr class="fee"><td colspan="4">${esc(f.name)} <small class="muted">${t(f.by)}</small></td><td>${money(lang, f.amount, a.currency)}</td></tr>`).join("")}
    <tr class="fee fixed-fee-total"><th scope="row" colspan="4"><strong>${fixedFeeLabel}</strong></th><td><strong>${money(lang, a.totals.fees, a.currency)}</strong></td></tr>
    <tr class="sum"><td>${t(fixedFees ? "total" : "costWithoutFees")}</td><td>${number(lang, total, 2)}</td><td colspan="2"></td><td>${money(lang, a.totals.total, a.currency)}</td></tr>
    ${a.totals.vat ? `<tr class="fee"><td colspan="4">${t("vatIncluded")}</td><td>${money(lang, a.totals.vat, a.currency)}</td></tr>` : ""}
  </tbody></table></div><p class="hint" id="average-rate-hint">${t("averageRateHint")}</p>
    ${a.meterBreakdown?.length ? meterCostBreakdown(a) : ""}</section>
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

function filterField(item) {
  return `<label>${t("filter")}<select name="filterId"><option value="">—</option>${data.config.filters.map(f =>
    `<option value="${f.id}" ${item.filterId === f.id ? "selected" : ""}>${esc(f.name)}</option>`).join("")}</select></label>`;
}
function filterTag(item) {
  const f = data.config.filters.find(f => f.id === item.filterId);
  return f ? `<span class="pill">${icon("filters")}${esc(f.name)}</span>` : "";
}

function filterDialog(filter) {
  const leaf = () => ({entity:"",field:"state",op:"=",value:""});
  const group = () => ({mode:"all",rules:[leaf()]});
  const rule = clone(filter?.rule ?? group());
  const form = dialog(t("filter"), `
    <label>${t("name")}<input name="name" required maxlength="60" value="${esc(filter?.name ?? "")}"></label>
    <p class="hint">${t("liveHint")}</p><div data-tree></div>
    <div class="row"><button type="button" data-test-filter>${icon("check")}${t("liveTest")}</button>
    <strong role="status" data-live-status></strong></div>`, async form => {
      const next = clone(data.config);
      const name = form.elements.namedItem("name").value;
      const item = {id:filter?.id ?? slug(name,new Set(next.filters.map(f => f.id))),name,rule};
      if (filter) next.filters = next.filters.map(f => f.id === item.id ? item : f);
      else next.filters.push(item);
      await saveConfig(next);
    }, {wide:true});
  const status = $("[data-live-status]",form);
  let generation = 0, timer;
  const verdict = value => t(value == null ? "liveUnknown" : value ? "livePass" : "liveFail");
  function invalidate() {
    generation++;
    clearTimeout(timer);
    status.textContent = "";
    delete status.dataset.pass;
    $$("[data-verdict]",form).forEach(el => el.textContent = "");
  }
  function refresh(test = false) {
    invalidate();
    const version = generation;
    const rows = $$(".filter-rule",form);
    const fields = rows.map(row => ({
      entity:$("[data-key=entity]",row).value,
      field:$("[data-key=field]",row).value,
      other:$("[data-key=other]",row)?.value,
      attribute:$("[data-key=attribute]",row)?.value.trim()
    }));
    if (!test && !fields.some(f => f.entity.includes("."))) return;
    if (test) status.textContent = "…";
    timer = setTimeout(async () => {
      try {
        const response = await api("api/filter-live",{method:"POST",body:JSON.stringify(test ? {rule} : {fields,draft:rule})});
        if (version !== generation || !form.isConnected) return;
        response.rows.forEach(({current,options,attributes,result,pair},i) => {
          const row = rows[i], value = $("[data-key=value]",row);
          const attrs = $("datalist",row);
          if (attrs) attrs.innerHTML = attributes.map(a => `<option value="${esc(a)}"></option>`).join("");
          const info = $("[data-current]",row);
          info.replaceChildren();
          if (result === undefined) delete info.dataset.pass;
          else info.dataset.pass = String(result);
          if (!fields[i].entity) return;
          if (pair) {
            const fmt = (v,u) => v == null ? "—" : v.toLocaleString(lang,{maximumFractionDigits:6}) + (u ? " " + u : "");
            const {a,b,unit,otherUnit,delta,percent} = pair;
            const readings = ["A " + fmt(a,unit),"B " + fmt(b,otherUnit),"Δ " + fmt(delta,unit),fmt(percent,"%")];
            info.innerHTML = `<span>${t("liveNow")} <b>${esc(readings.join(" · "))}</b></span><strong data-verdict>${result === undefined ? "" : verdict(result)}</strong>`;
            const suffix = $("[data-unit]",row);
            if (suffix) suffix.textContent = unit;
            return;
          }
          const age = fields[i].field === "age";
          const display = current == null ? "—" : age ? number(lang,current,2)+" min" : String(current);
          info.innerHTML = `<span>${t("liveNow")} <b>${esc(display)}</b></span><strong data-verdict>${result === undefined ? "" : verdict(result)}</strong>`;
          const pick = v => {
            value.value = v;
            value.dispatchEvent(new Event("input"));
          };
          const values = options.length ? options : current != null && !age ? [String(current)] : [];
          if (values.length > 8) {
            const select = document.createElement("select");
            select.add(new Option(t("liveChoices"),""));
            for (const v of values) select.add(new Option(v,v));
            select.onchange = () => { if (select.selectedIndex) pick(select.value); select.selectedIndex = 0; };
            info.append(select);
          } else {
            for (const v of values) {
              const button = document.createElement("button");
              button.type = "button";
              button.textContent = v;
              button.onclick = () => pick(v);
              info.append(button);
            }
          }
        });
        if (response.result !== undefined) {
          status.dataset.pass = String(response.result);
          status.textContent = verdict(response.result)+" · "+new Date(response.time).toLocaleTimeString(lang,{timeZone:data.timeZone});
        }
      } catch (e) {
        if (version === generation) status.textContent = e.message;
      }
    }, test ? 0 : 300);
  }
  $("[data-test-filter]",form).onclick = () => {
    for (const el of $$("[data-tree] input",form)) if (!el.reportValidity()) return;
    refresh(true);
  };
  form.closest("dialog").addEventListener("close",invalidate,{once:true});

  function entityPicker(input) {
    const list = document.getElementById(input.getAttribute("aria-controls"));
    let items = [], cursor = -1, poll, request = 0;
    const hide = () => {
      request++;
      cursor = -1;
      clearTimeout(poll);
      list.hidden = true;
      input.setAttribute("aria-expanded","false");
    };
    const choose = id => {
      input.value = id;
      input.dispatchEvent(new Event("input"));
      input.blur();
    };
    const show = () => {
      const term = input.value.toLowerCase().trim();
      const matches = items.filter(item => item.id.includes(term));
      cursor = -1;
      list.innerHTML = matches.map(({id,state,unit}) =>
        `<div role="option" data-entity="${esc(id)}"><span>${esc(id)}</span><b>${esc(state)} ${esc(unit)}</b></div>`).join("");
      list.hidden = !matches.length;
      input.setAttribute("aria-expanded",String(!list.hidden));
    };
    async function load() {
      try {
        const id = ++request;
        const fresh = await api("api/filter-entities");
        if (id !== request || document.activeElement !== input) return;
        items = fresh;
        if (cursor < 0) show();
        poll = setTimeout(load,15000);
      } catch (e) { if (document.activeElement === input) status.textContent = e.message; }
    }
    input.onfocus = () => { items = []; load(); };
    input.onblur = hide;
    input.addEventListener("input",show);
    list.onmousedown = e => e.preventDefault();
    list.onclick = e => {
      const option = e.target.closest("[data-entity]");
      if (option) choose(option.dataset.entity);
    };
    input.onkeydown = e => {
      if (list.hidden) return;
      if (e.key === "Escape") { e.preventDefault(); hide(); return; }
      if (e.key === "Enter" && cursor >= 0) {
        e.preventDefault();
        choose(list.children[cursor].dataset.entity);
      }
      if (["ArrowDown","ArrowUp"].includes(e.key)) {
        e.preventDefault();
        list.children[cursor]?.removeAttribute("aria-selected");
        cursor = Math.max(0,Math.min(list.children.length-1,cursor+(e.key === "ArrowDown" ? 1 : -1)));
        list.children[cursor].setAttribute("aria-selected","true");
        list.children[cursor].scrollIntoView({block:"nearest"});
      }
    };
  }
  function draw() {
    const nodes = [];
    function renderNode(r, parent, index) {
      const i = nodes.push({r,parent,index})-1;
      const remove = parent ? `<button type="button" class="ghost" data-remove="${i}" aria-label="${t("delete")}">${icon("trash")}</button>` : "";
      const select = (key,choices) => `<select data-i="${i}" data-key="${key}">${choices.map(v =>
        `<option value="${esc(v)}" ${r[key] === v ? "selected" : ""}>${esc(key === "op" ? v : t("f_"+v))}</option>`).join("")}</select>`;
      const input = (key,hint,attrs="") => `<input required data-i="${i}" data-key="${key}" value="${esc(r[key] ?? "")}" placeholder="${hint}" ${attrs}>`;
      if (r.rules) return `<fieldset><div class="row">${select("mode",["all","any","none"])}${remove}</div>
        ${r.rules.map((child,j) => renderNode(child,r,j)).join("")}
        <div class="row"><button type="button" data-leaf="${i}">${icon("plus")}${t("condition")}</button>
        <button type="button" data-group="${i}">${icon("plus")}${t("group")}</button></div></fieldset>`;
      const fields = select("field",["state","attribute","age","compare","difference","percent"]);
      if (["compare","difference","percent"].includes(r.field)) {
        const operand = (key,label) => {
          const id = "picker-"+i+"-"+key;
          return `<div class="row operand"><b>${label}</b>
            ${input(key,"sensor."+label.toLowerCase(),`aria-label="${label}" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="${id}"`)}
            <div data-picker id="${id}" role="listbox" hidden></div></div>`;
        };
        return `<div class="row filter-rule paired">
          ${fields}${select("op",["=","!=","<",">","<=",">="])}
          ${r.field === "compare" ? "<b>B</b>" : input("value",r.field === "percent" ? "5" : "0.5",'inputmode="decimal" aria-label="Δ"')}
          ${r.field === "percent" ? "<b>%</b>" : r.field === "difference" ? "<b data-unit></b>" : ""}${remove}
          ${operand("entity","A")}${operand("other","B")}
          <label class="check"><input type="checkbox" data-i="${i}" data-key="positive" ${r.positive ? "checked" : ""}>${t("positiveA")}</label>
          <div class="row" data-current></div></div>`;
      }
      const age = r.field === "age";
      return `<div class="row filter-rule">${input("entity","binary_sensor.charging",'autocomplete="off" role="combobox" aria-expanded="false" aria-controls="picker-'+i+'"')}
        ${fields}
        ${r.field === "attribute" ? input("attribute","hvac_action",'list="attributes-'+i+'"') + `<datalist id="attributes-${i}"></datalist>` : ""}
        ${select("op",age ? ["<",">","<=",">="] : ["=","!=","<",">","<=",">="])}
        ${input("value",age ? "min" : "on / home / 20",age ? 'type="number" step="any" min="0" max="525600"' : "")}${remove}
        <div data-picker id="picker-${i}" role="listbox" hidden></div>
        <div class="row" data-current></div></div>`;
    }
    const tree = $("[data-tree]",form);
    tree.innerHTML = renderNode(rule);
    $$("[data-key=entity],[data-key=other]",tree).forEach(entityPicker);
    refresh();
    $$("[data-key]",tree).forEach(el => el.oninput = () => {
      const {r} = nodes[el.dataset.i], key = el.dataset.key;
      r[key] = key === "positive" ? el.checked : el.value;
      if (key === "entity" || key === "other" || key === "attribute") {
        $("[data-current]",el.closest(".filter-rule")).replaceChildren();
        refresh();
      } else if (key !== "field") refresh();
      if (key === "field") {
        r.op = r.field === "age" ? "<" : ["compare","difference","percent"].includes(r.field) ? ">" : "=";
        r.value = "";
        draw();
      }
    });
    $$("button",tree).forEach(b => b.onclick = () => {
      const [action,i] = Object.entries(b.dataset)[0];
      const {r,parent,index} = nodes[i];
      if (action === "remove") {
        parent.rules.splice(index,1);
        if (!parent.rules.length) parent.rules.push(leaf());
      } else r.rules.push(action === "leaf" ? leaf() : group());
      draw();
    });
  }
  draw();
}

function renderFilters(main) {
  const {filters,meters,sums} = data.config;
  main.innerHTML = `<section class="section-head"><h2>${icon("filters")}${t("filters")}</h2>
    <button class="primary" data-new>${icon("plus")}${t("filter")}</button></section>
    <p class="hint">${t("filterHelp")}</p><div class="rows">${filters.map(f => {
      const used = [...meters,...sums].filter(m => m.filterId === f.id);
      return `<article class="card" data-id="${f.id}"><div class="row between"><h3>${esc(f.name)}</h3>
        <div class="row"><button data-edit>${icon("edit")}${t("edit")}</button><button data-delete ${used.length ? "disabled" : ""} aria-label="${t("delete")}">${icon("trash")}</button></div></div>
        <p class="chips">${used.map(m => `<span class="pill">${esc(m.name)}</span>`).join("")}</p>
        <form class="row"><label>${t("from")}<input required type="date" name="from" value="${data.today}" max="${data.today}"></label>
        <label>${t("to")}<input required type="date" name="to" value="${data.today}" max="${data.today}"></label>
        <button>${icon("analysis")}${t("preview")}</button></form><div data-chart></div></article>`;
    }).join("")}</div>`;
  $("[data-new]",main).onclick = () => filterDialog();
  $$("[data-id]",main).forEach(card => {
    const f = filters.find(f => f.id === card.dataset.id);
    $("[data-edit]",card).onclick = () => filterDialog(f);
    $("[data-delete]",card).onclick = async () => {
      if (!confirmDelete(f.name)) return;
      try { await saveConfig({...data.config,filters:filters.filter(x => x !== f)}); }
      catch (e) { toast(e.message,true); }
    };
    const form = $("form",card), chart = $("[data-chart]",card);
    form.onsubmit = async event => {
      event.preventDefault();
      chart.textContent = "…";
      $("button",form).disabled = true;
      try {
        const spans = await api("api/filter",{method:"POST",body:JSON.stringify({id:f.id,...Object.fromEntries(new FormData(form))})});
        const duration = spans.at(-1)?.end - spans[0]?.t;
        const stamp = time => new Date(time).toLocaleString(lang,{timeZone:data.timeZone});
        const label = v => v === null ? t("noHistory") : String(v);
        const title = s => stamp(s.t)+" – "+stamp(s.end)+" · "+label(s.value);
        chart.innerHTML = !duration ? t("noHistory") : `<div class="filter-strip">${spans.map(s =>
          `<span class="flag-${s.value}" title="${esc(title(s))}" style="width:${100*(s.end-s.t)/duration}%"></span>`).join("")}</div>
          <div class="row between"><small>${stamp(spans[0].t)}</small><small>${stamp(spans.at(-1).end)}</small></div>
          <div class="row">${[true,false,null].map(v => `<span class="pill"><i class="flag-${v}"></i>${label(v)} · ${number(lang,spans.reduce((n,s) => n+(s.value===v ? s.end-s.t : 0),0)/60000)} min</span>`).join("")}</div>
          <details><summary>${t("preview")} (${spans.length})</summary>${spans.map(s => `<div>${esc(title(s))}</div>`).join("")}</details>`;
      } catch (e) { chart.textContent = e.message; }
      finally { $("button",form).disabled = false; }
    };
  });
}


function renderMeters(main) {
  const c = data.config;
  const period = (d) => d === 1 ? t("month") : `${d}. → ${d - 1}.`;
  main.innerHTML = `<section class="section-head"><h2>${icon("meters")}${t("meters")}</h2><div class="row"><button data-add-virtual>${icon("plus")}${t("virtualMeter")}</button><button class="primary" data-add-meter>${icon("plus")}${t("addMeter")}</button></div></section>
  <div class="grid cards">${c.meters.map((m) => {
    const entity = data.entities.find((e) => e.id === m.entity);
    return `<article class="card item meter-card"><header><h3>${esc(m.name)}</h3><div>
      <button class="ghost icon-only" data-edit-meter="${esc(m.id)}" aria-label="${t("edit")}">${icon("edit")}</button>
      <button class="ghost icon-only" data-del-meter="${esc(m.id)}" aria-label="${t("delete")}">${icon("trash")}</button></div></header>
      ${m.virtual ? `<p><span class="pill">${t("virtualMeter")}</span> ${esc(m.virtual.source)} · ${m.virtual.watts} W</p>
        <p class="mono">${esc(m.entity.replace(/_energy$/, "_power"))}</p>` : ""}
      <p class="mono">${esc(m.entity)}${entity && entity.statistics === false ? ` <span class="pill warn">${t("noStatistics")}</span>` : ""}</p>
      <p>${icon("calendar")}${t("billing")}: ${period(m.billingDay)}</p>${filterTag(m)}
      <p class="chips">${(m.tariffs.length ? m.tariffs.map((id) => c.tariffs.find((x) => x.id === id)?.name ?? id) : [t("tariffs") + ": *"]).map((n) => `<span class="pill">${esc(n)}</span>`).join("")}</p></article>`;
  }).join("") || `<p class="muted">${t("noMeters")}</p>`}</div>
  <section class="section-head"><h2>${icon("sum")}${t("sums")}</h2><button data-add-sum ${c.meters.length ? "" : "disabled"}>${icon("plus")}${t("addSum")}</button></section>
  <p class="hint">${t("sumsHint")}</p>
  <div class="grid cards">${c.sums.map((s) => `<article class="card item"><header><h3>Σ ${esc(s.name)}</h3><div>
      <button class="ghost icon-only" data-edit-sum="${esc(s.id)}" aria-label="${t("edit")}">${icon("edit")}</button>
      <button class="ghost icon-only" data-del-sum="${esc(s.id)}" aria-label="${t("delete")}">${icon("trash")}</button></div></header>
      <p class="chips">${s.meters.map((id) => `<span class="pill">${esc(targetName(id))}</span>`).join("")}</p>
      <p>${icon("calendar")}${t("billing")}: ${period(s.billingDay)}</p>${filterTag(s)}</article>`).join("")}</div>`;
  $("[data-add-virtual]", main).onclick = () => meterDialog(null, true);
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

function billingDayField(value) {
  return `<label>${t("billingDay")}<input name="billingDay" type="number" min="1" max="28" step="1" required value="${value}" aria-describedby="billing-day-preview"></label>
    <p class="hint" id="billing-day-preview" role="status"></p>`;
}

function watchBillingDay(form) {
  const field = form.elements.billingDay;
  const preview = $("#billing-day-preview", form);
  const timeZone = data.timeZone;
  const format = new Intl.DateTimeFormat(lang, {
    day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone,
  });
  const update = () => {
    if (!field.validity.valid) {
      preview.textContent = t("billingDayInvalid");
      return;
    }
    const { start, end } = resolveRange({ view: "billing", billingDay: field.valueAsNumber }, Date.now(), timeZone);
    preview.textContent = t("billingDayPreview", format.format(start), format.format(end - 60_000));
  };
  field.addEventListener("input", update);
  update();
}

function meterDialog(meter, virtual = !!meter?.virtual) {
  const m = meter ?? { name: "", entity: "", billingDay: 1, tariffs: [] };
  const form = dialog(meter ? esc(m.name) : t(virtual ? "virtualMeter" : "addMeter"), `
    <label>${t("name")}<input name="name" required maxlength="60" value="${esc(m.name)}"></label>
    ${virtual ? `
    <label>${t("switchSource")}<input name="source" required list="outputs" value="${esc(m.virtual?.source ?? "")}" placeholder="switch.pump" autocomplete="off"></label>
    <datalist id="outputs"></datalist>
    <label>${t("fixedPower")}<input type="number" name="watts" min="0.001" max="1000000000" step="any" required value="${m.virtual?.watts ?? ""}"></label>
    <p class="hint">${t("virtualHint")}</p>` : `
    <label>${t("entity")}<input name="entity" required list="entities" value="${esc(m.entity)}" placeholder="sensor.energy_total" autocomplete="off"></label>
    <datalist id="entities">${data.entities.map((e) => `<option value="${esc(e.id)}">${esc(e.name)} · ${esc(e.unit)}${e.statistics === false ? " · " + t("noStatistics") : ""}</option>`).join("")}</datalist>
    `}
    ${powerFields(m,data,t)}${filterField(m)}
    <label class="check" data-power-filter hidden><input type="checkbox" name="filterPower" ${m.filterPower===false?"":"checked"}>${t("pFilter")}</label>
    ${billingDayField(m.billingDay)}
    <fieldset><legend>${t("meterTariffs")}</legend>${tariffChecks(m.tariffs)}<p class="hint">${t("meterTariffsHint")}</p></fieldset>`,
    async (form) => {
      const next = clone(data.config);
      const item = {
        filterId: form.filterId.value,
        ...readPower(form),
        adjustments: meter?.adjustments ?? [],
        id: meter?.id ?? slug(form.name.value, allIds()),
        name: form.name.value,
        ...(virtual ? {virtual: {
          key: m.virtual?.key ?? slug(form.name.value, allIds()).replace(/_+$/, "") + "_" + crypto.getRandomValues(new Uint32Array(1))[0].toString(16),
          source: form.source.value.trim(), watts: form.watts.valueAsNumber,
        }} : {entity: form.entity.value.trim()}),
        billingDay: Number(form.billingDay.value),
        tariffs: $$("[name=tariff]:checked", form).map((x) => x.value),
      };
      next.meters = meter ? next.meters.map((x) => (x.id === meter.id ? item : x)) : [...next.meters, item];
      await saveConfig(next);
      if (!meter) state.target = item.id;
    });
  bindPower(form);
  if (virtual) {
    const list = $("#outputs", form);
    api("api/filter-entities").then(rows => {
      list.innerHTML = rows.filter(e => !e.id.startsWith("sensor.energy_analyzer_") &&
        (/^(switch|light|input_boolean|binary_sensor|fan|automation|siren)\./.test(e.id) || /^(on|off|true|false)$/i.test(e.state)))
        .map(e => `<option value="${esc(e.id)}">${esc(e.state)}</option>`).join("");
    }).catch(error => toast(error.message, true));
  }
  watchBillingDay(form);
}

function sumDialog(sum) {
  const s = sum ?? { name: "", meters: [], billingDay: data.config.meters[0]?.billingDay ?? 1 };
  const form = dialog(sum ? "Σ " + esc(s.name) : t("addSum"), `
    <label>${t("name")}<input name="name" required maxlength="60" value="${esc(s.name)}"></label>
    <fieldset><legend>${t("meters")}</legend>${data.config.meters.map((m) => `<label class="check"><input type="checkbox" name="meter" value="${esc(m.id)}" ${s.meters.includes(m.id) ? "checked" : ""}>${esc(m.name)}</label>`).join("")}</fieldset>
    ${filterField(s)}${billingDayField(s.billingDay)}`,
    async (form) => {
      const next = clone(data.config);
      const item = { filterId: form.filterId.value, id: sum?.id ?? slug(form.name.value, allIds()), name: form.name.value, meters: $$("[name=meter]:checked", form).map((x) => x.value), billingDay: Number(form.billingDay.value) };
      next.sums = sum ? next.sums.map((x) => (x.id === sum.id ? item : x)) : [...next.sums, item];
      await saveConfig(next);
      if (!sum) state.target = item.id;
    });
  watchBillingDay(form);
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

function tariffPrices(title, unit, rows, factor, format = rate5) {
  const pricedRows = rows.filter(({ price }) => price > 0);
  if (!pricedRows.length) return "";
  return `<div class="scroll"><table class="zones tariff-prices">
    <caption>${t(title)} <span class="muted">(${esc(unit)})</span></caption>
    <thead><tr><th scope="col">${t("name")}</th><th scope="col">${t("netPrice")}</th><th scope="col">${t("gross")}</th></tr></thead>
    <tbody>${pricedRows.map(({ name, price, color, detail }) => `<tr><th scope="row">
      ${color ? `<i class="dot" style="background:${esc(color)}"></i>` : ""}${esc(name)}${detail ? `<small class="muted">${esc(detail)}</small>` : ""}
      </th><td>${format(price)}</td><td><strong>${format(price * factor)}</strong></td></tr>`).join("")}</tbody>
  </table></div>`;
}

function renderTariffs(main) {
  const c = data.config;
  const kwhUnit = `${c.currency}/kWh`;
  const percent = new Intl.NumberFormat(resolveLanguage(lang), { style: "percent", maximumFractionDigits: 2 });
  main.innerHTML = `<section class="section-head"><h2>${icon("tariffs")}${t("tariffs")}</h2><button class="primary" data-add>${icon("plus")}${t("addTariff")}</button></section>
  <div class="grid cards wide">${c.tariffs.map((x) => {
    const factor = vatFactor(x);
    const charges = (x.charges ?? []).flatMap((ch) => Object.keys(ch.zones).length
      ? x.zones.map((z) => ({ name: ch.name, detail: z.name, color: z.color, price: chargePrice(ch, z.id) }))
      : [{ name: ch.name, detail: t("allZones"), price: ch.price }]);
    const fees = x.fees.map((f) => ({
      name: f.name, price: f.amount, detail: t(f.per === "day" ? "perDay" : f.per === "year" ? "perYear" : "perMonth"),
    }));
    return `<article class="card item tariff-card"><header><h3>${esc(x.name)}</h3><div>
      <button class="ghost icon-only" data-copy="${esc(x.id)}" title="${t("copyNextYear")}" aria-label="${t("copyNextYear")}">${icon("copy")}</button>
      <button class="ghost icon-only" data-edit="${esc(x.id)}" aria-label="${t("edit")}">${icon("edit")}</button>
      <button class="ghost icon-only" data-del="${esc(x.id)}" aria-label="${t("delete")}">${icon("trash")}</button></div></header>
      <p class="row">${icon("calendar")}${tariffValidity(x)} <span class="pill">${t("vatLabel")} ${percent.format((x.vat ?? 0) / 100)}</span></p>
      ${tariffPrices("energyPrice", kwhUnit, x.zones, factor)}
      ${scheduleGrid(x)}
      ${tariffPrices("charges", kwhUnit, charges, factor)}
      ${tariffPrices("fees", c.currency, fees, factor, (value) => number(lang, value, 2))}
    </article>`;
  }).join("") || `<p class="muted">—</p>`}</div>`;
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

const supplierSelect = (by) => `<select name="by" aria-label="${t("seller")} / ${t("operator")}">${["seller", "operator"].map((x) => `<option value="${x}" ${x === (by ?? "operator") ? "selected" : ""}>${t(x)}</option>`).join("")}</select>`;

function tariffDialog(existing, copy = false) {
  const year = data.today.slice(0, 4);
  let draft = existing ? clone(existing) : tariffTemplate("G12", lang, { validFrom: year + "-01-01", validTo: year + "-12-31" });
  draft.charges ??= [];
  draft.vat ??= 0;
  if (!existing) draft.name = "G12 " + year;
  const isNew = !existing || copy;
  const days = list(lang, "weekdays"), months = list(lang, "monthNames");
  const hours = (selected, from, to) => Array.from({ length: to - from + 1 }, (_, i) => i + from)
    .map((h) => `<option value="${h}" ${h === selected ? "selected" : ""}>${String(h).padStart(2, "0")}:00</option>`).join("");
  const zoneOptions = (selected) => draft.zones.map((z) => `<option value="${esc(z.id)}" ${z.id === selected ? "selected" : ""}>${esc(z.name)}</option>`).join("");

  function body() {
    return `${isNew && !copy ? `<label>${t("template")}<select name="template"><option value="">${t("emptyTariff")}</option>${TEMPLATES.map((x) => `<option ${draft.name.startsWith(x + " ") ? "selected" : ""}>${x}</option>`).join("")}</select></label>` : ""}
    <div class="row"><label class="grow">${t("name")}<input name="name" required maxlength="60" value="${esc(draft.name)}"></label></div>
    <div class="row"><label class="grow">${t("validFrom")}<input type="date" name="validFrom" value="${draft.validFrom}"></label><label class="grow">${t("validTo")}<input type="date" name="validTo" value="${draft.validTo}"></label>
      <label>${t("vatRate")}<input name="vat" type="number" min="0" max="100" step="0.1" value="${draft.vat ?? 0}" class="num"></label></div>
    <p class="hint">${t("netPricesHint")}</p>
    <h3>${t("zones")}</h3>
    <div class="rows">${draft.zones.map((z) => `<div class="zone-row row" data-id="${esc(z.id)}">
      <input type="color" name="color" value="${esc(z.color)}" aria-label="${t("color")}">
      <input name="zoneName" required maxlength="40" value="${esc(z.name)}" aria-label="${t("name")}" class="grow">
      <label class="inline">${t("energyPrice")}<input name="price" type="number" min="0" step="0.0001" value="${z.price}" class="num"> ${esc(cur())}</label>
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
    <h3>${t("charges")}</h3><p class="hint">${t("chargesHint")}</p>
    <div class="rows">${(draft.charges ?? []).map((c, i) => {
      const zoned = Object.keys(c.zones ?? {}).length > 0 && draft.zones.length > 1;
      const priceInput = (value, zone) => `<input type="number" min="0" step="0.00001" value="${value ?? 0}" class="num" ${zone ? `data-zone="${esc(zone.id)}" aria-label="${esc(zone.name)}"` : `name="chargePrice" aria-label="${t("price")}"`}>`;
      return `<div class="charge-row" data-index="${i}"><div class="row">
      <input name="chargeName" required maxlength="60" value="${esc(c.name)}" class="grow" aria-label="${t("name")}">
      ${supplierSelect(c.by)}
      <select name="mode" ${draft.zones.length < 2 ? "disabled" : ""}><option value="all">${t("allZones")}</option><option value="zone" ${zoned ? "selected" : ""}>${t("perZone")}</option></select>
      <button type="button" class="ghost icon-only" data-remove-charge="${i}" aria-label="${t("delete")}">${icon("trash")}</button></div>
      <div class="row prices">${zoned
        ? draft.zones.map((z) => `<label class="inline"><i class="dot" style="background:${esc(z.color)}"></i>${esc(z.name)} ${priceInput(c.zones[z.id] ?? c.price, z)}</label>`).join("")
        : `<label class="inline">${t("price")} ${priceInput(c.price)}</label>`} <span class="muted">${esc(cur())}/kWh</span></div></div>`;
    }).join("")}</div>
    <button type="button" data-add-charge ${(draft.charges ?? []).length >= 30 ? "disabled" : ""}>${icon("plus")}${t("addCharge")}</button>
    <h3>${t("fees")}</h3>
    <div class="rows">${draft.fees.map((f, i) => `<div class="fee-row row" data-index="${i}">
      <input name="feeName" required maxlength="60" value="${esc(f.name)}" class="grow" aria-label="${t("name")}">
      ${supplierSelect(f.by)}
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
    draft.vat = Number(form.vat.value || 0);
    draft.charges = $$(".charge-row", form).map((row) => {
      const zoneInputs = $$("[data-zone]", row), flat = row.querySelector("[name=chargePrice]");
      const price = Number((flat ?? zoneInputs[0])?.value || 0);
      const perZone = row.querySelector("[name=mode]").value === "zone";
      const zones = !perZone ? {} : zoneInputs.length
        ? Object.fromEntries(zoneInputs.map((x) => [x.dataset.zone, Number(x.value || 0)]))
        : Object.fromEntries(draft.zones.map((z) => [z.id, price]));
      return { name: row.querySelector("[name=chargeName]").value, by: row.querySelector("[name=by]").value, price, zones };
    });
    draft.fees = $$(".fee-row", form).map((row) => ({ name: row.querySelector("[name=feeName]").value, by: row.querySelector("[name=by]").value, amount: Number(row.querySelector("[name=amount]").value || 0), per: row.querySelector("[name=per]").value }));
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
      draft = template.value ? tariffTemplate(template.value, lang, keep) : { ...keep, vat: 0, zones: [{ id: "all", name: translate(lang, "zone") + " 1", color: "#f2a516", price: 0 }], rules: [], charges: [], fees: [], defaultZone: "all" };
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
      draft.fees.push({ name: t("fees"), by: "operator", amount: 0, per: "month" });
      redraw();
    };
    $("[data-add-charge]", form).onclick = () => {
      read(form);
      draft.charges.push({ name: t("charges"), by: "operator", price: 0, zones: {} });
      redraw();
    };
    $$("[data-remove-charge]", form).forEach((b) => (b.onclick = () => { read(form); draft.charges.splice(Number(b.dataset.removeCharge), 1); redraw(); }));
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
      if (event.target.name === "mode" && event.type === "change") return redraw();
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

// Corrections follow the physical meter, including when it belongs to a sum.
const scopes = ["analysis", "invoices", "settlements"];
function scopeLabel(scope) {
  const [type,id] = scope.split(":");
  if (!id) return t(type);
  const doc = data.config[type].find(d=>d.id===id);
  return t(type)+" · "+esc(doc?.number || id);
}
function adjustmentsPanel(main) {
  if (!scopes.includes(state.tab) || !data.config.meters.length) return;
  const target = state.tab === "analysis" ? state.target : state.tab === "invoices" ? state.invoiceFilter : "";
  const sum = data.config.sums.find(s => s.id === target);
  const meters = data.config.meters.filter(m => !target || (sum ? sum.meters.includes(m.id) : m.id === target));
  if (!meters.length) return;
  const list = meters.flatMap(m => (m.adjustments ?? []).map((a,i) => ({ m, a, i })))
    .sort((a,b) => b.a.from.localeCompare(a.a.from));
  const when = v => day(lang, v.slice(0,10)) + " " + v.slice(11);
  const node = document.createElement("section");
  node.className = "card adjustments";
  node.innerHTML = `<div class="row between"><strong>${t("corrections")}</strong>
    <div class="row"><button data-exclude>${icon("plus")}${t("excludeRange")}</button>
    <button data-kwh>${icon("plus")}${t("adjustEnergy")}</button></div></div>
    ${list.length ? `<details ${state.showAdjustments ? "open" : ""}><summary>${t("corrections")} · ${list.length}</summary>
      ${list.map(({m,a},i) => `<div class="row between adjustment">
        <div><b>${esc(a.name)}</b> · ${esc(m.name)}
        <div>${when(a.from)} ${a.to ? " – " + when(a.to) : " · " + esc(a.zone) + " · " + signed(a.kwh) + " kWh"}</div>
        <small class="muted">${a.scopes.map(scopeLabel).join(" · ")}</small></div>
        <div class="row"><button data-change="${i}" aria-label="${t("edit")}">${icon("edit")}</button>
        <button data-remove="${i}" aria-label="${t("delete")}">${icon("trash")}</button></div></div>`).join("")}</details>` : ""}`;
  main.firstElementChild.after(node);
  const details = $("details",node);
  if (details) details.ontoggle = () => { if (details.isConnected) state.showAdjustments = details.open; };
  $("[data-exclude]",node).onclick = () => adjustmentDialog(meters,true);
  $("[data-kwh]",node).onclick = () => adjustmentDialog(meters,false);
  $$("[data-change]",node).forEach(b=>b.onclick=()=>{
    const item=list[b.dataset.change];
    adjustmentDialog(meters,!!item.a.to,item);
  });
  $$("[data-remove]",node).forEach(b=>b.onclick=async()=>{
    const {m,a,i}=list[b.dataset.remove];
    if (!confirmDelete(a.name)) return;
    const next=clone(data.config);
    next.meters.find(x=>x.id===m.id).adjustments.splice(i,1);
    try { await saveConfig(next); } catch(error) { toast(error.message,true); }
  });
}

function adjustmentDialog(meters,exclude,item) {
  const a=item?.a;
  const date=state.tab==="analysis" && state.analysis?.to && state.analysis.to<data.today ? state.analysis.to : data.today;
  const start=a?.from ?? date+"T00:00";
  const [year,month,d]=splitKey(date);
  const end=a?.to ?? dateKey(year,month,d+1)+"T00:00";
  const form=dialog(t(exclude?"excludeRange":"adjustEnergy"),`
    <label>${t("name")}<input name="reason" required maxlength="100" value="${esc(a?.name)}"></label>
    <label>${t("meter")}<select name="source">${meters.map(m=>`<option value="${esc(m.id)}" ${item?.m.id===m.id?"selected":""}>${esc(m.name)}</option>`).join("")}</select></label>
    <div class="adjustment-fields"><label>${t(exclude?"from":"adjustAt")}<input required type="datetime-local" name="startAt" value="${start}"></label>
    ${exclude?`<label>${t("to")}<input required type="datetime-local" name="endAt" value="${end}"></label>`:
      `<label>${t("zone")}<select required name="zone"></select></label>`}</div>
    ${exclude?"":`<label>${t("adjustEnergy")} (± kWh)<input required type="number" step="any" min="-10000000" max="10000000" name="delta" value="${a?.kwh??""}" placeholder="−2,5 / 5"></label>`}
    <p class="hint">${esc(data.timeZone)} · ${t(exclude?"excludeHelp":"deltaHelp")}</p>
    <fieldset><legend>${t("applyIn")}</legend>${scopes.map(s=>`
      <div class="scope-row"><label class="inline"><input name="scope" type="checkbox" value="${s}"
        ${!a || a.scopes.some(k=>k.split(":")[0]===s)?"checked":""}>${t(s)}</label>
        ${s==="analysis"?"":`<select aria-label="${t(s)}" data-scope="${s}"></select>`}</div>`).join("")}</fieldset>
    <p class="hint">${t("correctionHelp")}</p>`, async f=>{
    const checked=$$("[name=scope]:checked",f).map(el=>$('[data-scope="'+el.value+'"]',f)?.value || el.value);
    if(!checked.length) throw new Error(t("applyIn"));
    if(exclude && f.endAt.value<=f.startAt.value) throw new Error(t("invalidInterval"));
    if(!exclude && !f.delta.valueAsNumber) throw new Error(t("nonzero"));
    const next=clone(data.config);
    if(item) next.meters.find(m=>m.id===item.m.id).adjustments.splice(item.i,1);
    const meter=next.meters.find(m=>m.id===f.source.value);
    (meter.adjustments??=[]).push({name:f.reason.value,from:f.startAt.value,scopes:checked,
      ...(exclude?{to:f.endAt.value}:{zone:f.zone.value,kwh:f.delta.valueAsNumber})});
    state.showAdjustments=true;
    await saveConfig(next);
  });
  const updateDocuments=()=>{
    const source=form.source.value;
    for(const select of $$("[data-scope]",form)){
      const type=select.dataset.scope;
      const selected=select.value || a?.scopes.find(k=>k.startsWith(type+":"));
      const docs=data.config[type].filter(doc=>type==="settlements" ? doc.meters.includes(source) :
        doc.target===source || data.config.sums.some(s=>s.id===doc.target && s.meters.includes(source)));
      const unavailable=selected?.includes(":") && !docs.some(doc=>selected===type+":"+doc.id);
      if(unavailable) $('input[value="'+type+'"]',form).checked=false;
      select.hidden=!docs.length;
      select.disabled=!$('input[value="'+type+'"]',form).checked;
      select.innerHTML=`<option value="${type}">${t("allDocuments")}</option>`+
        docs.map(doc=>`<option value="${type}:${doc.id}" ${selected===type+":"+doc.id?"selected":""}>${esc(doc.number || doc.id)} · ${day(lang,doc.from)} – ${day(lang,doc.to)}</option>`).join("");
    }
  };
  form.source.addEventListener("change",updateDocuments);
  $$("[name=scope]",form).forEach(box=>box.onchange=updateDocuments);
  updateDocuments();
  if(!exclude){
    const refresh=()=>{
      const selected=form.zone.value || a?.zone;
      const zones=zonesFor(form.source.value,form.startAt.value.slice(0,10));
      form.zone.innerHTML=zones.map(z=>`<option ${selected===z.name?"selected":""}>${esc(z.name)}</option>`).join("") ||
        `<option value="">${t("noTariff")}</option>`;
    };
    form.startAt.onchange=form.source.onchange=refresh;
    refresh();
  }
}

const signed = n => (n>0?"+":"")+number(lang,n,3);
function audit(a, showChart=false) {
  if(!a?.corrections?.length) return "";
  const stamp = new Intl.DateTimeFormat(lang,{timeZone:a.timeZone,dateStyle:"short",timeStyle:"short"});
  const effect = c => a.kind==="seller" ? c.seller : a.kind==="operator" ? c.operator : c.seller+c.operator;
  const total = a.corrections.reduce((sum,c)=>sum+c.kwh,0);
  const cost = a.corrections.reduce((sum,c)=>sum+effect(c),0);
  const after = a.totals?.kwh ?? a.zones.reduce((sum,z)=>sum+z.kwh,0);
  const changes=a.buckets.flatMap(b=>(b.changes??[]).map(c=>({...c,label:b.detailLabel??b.label,after:b.kwh[c.zone]??0})));
  const sum=k=>changes.reduce((n,c)=>n+c[k],0);
  return `<section class="applied ${showChart?"":"card"}">
    <h3>${icon("meters")}${t("appliedCorrections")} · ${a.corrections.length}</h3>
    ${a.corrections.map(c=>`<div class="adjustment row between">
      <div><b>${esc(c.name)}</b> · ${esc(c.meter)}
        <div class="muted small">${stamp.format(c.start)}${c.to?" – "+stamp.format(c.end):""}</div>
        <div class="row small">${c.zones.map(z=>`<span>${esc(zoneName(lang,z.name))} ${signed(z.kwh)} kWh</span>`).join("")}
          ${c.overlap?`<span class="muted">${t("alreadyExcluded")}</span>`:!c.zones.length?t("noReadings"):""}</div></div>
      <div class="impact"><b>${c.estimated?"≈ ":""}${signed(c.kwh)} kWh</b><div>${money(lang,effect(c),cur())}</div></div>
    </div>`).join("")}
    <div class="row between correction-totals"><span>${t("rawEnergy")} <b>${number(lang,after-total,3)} kWh</b></span>
      <span>${t("adjustEnergy")} <b>${signed(total)} kWh</b></span><span>${t("includedKwh")} <b>${number(lang,after,3)} kWh</b></span>
      <span>${t("correctionImpact")} <b>${money(lang,cost,cur())}</b></span></div>
    <details class="audit"><summary>◆ ${t("excludedKwh")} ${number(lang,sum("excluded"),3)} kWh · ${t("adjustEnergy")} ${signed(sum("adjustment"))} kWh</summary>
    ${showChart?`<div class="chart">${chartSvg(a,lang,{width:chartWidth()})}<div class="legend">${a.zones.map(z=>`<span><i style="background:${esc(z.color)}"></i>${esc(zoneName(lang,z.name))}</span>`).join("")}</div></div>`:""}
    <div class="scroll"><table class="zones"><thead><tr><th>kWh</th><th>${t("zone")}</th><th>${t("rawEnergy")}</th><th>${t("excludedKwh")}</th><th>± kWh</th><th>${t("includedKwh")}</th></tr></thead><tbody>
    ${changes.map(c=>`<tr><td>${esc(c.label)}</td><td>${esc(zoneName(lang,c.zone))}</td><td>${number(lang,c.after+c.excluded-c.adjustment,3)}</td><td>${c.estimated?"≈ ":""}${number(lang,c.excluded,3)}</td><td>${signed(c.adjustment)}</td><td><b>${number(lang,c.after,3)}</b></td></tr>`).join("")}
    </tbody></table></div></details>${changes.some(c=>c.estimated)?`<p class="hint">≈ ${t("prorated")}</p>`:""}</section>`;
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
    const tariff = tariffOfTarget(v.target, v.from);
    const differ = v.lines.filter((l) => rateDiffers(l, tariff)).length;
    const lineRows = v.lines.map((l) => {
      const rate = tariffRate(l, tariff), bad = rateDiffers(l, tariff);
      return `<tr><td>${esc(l.name)} <small class="muted">${t(l.by)}</small></td><td>${esc(l.zone || t("allZones"))}</td><td>${number(lang, l.quantity, 3).replace(/[,.]?0+$/, "")} ${esc(l.unit)}</td>
        <td>${rate5(l.price)}</td><td class="${bad ? "down" : ""}">${rate == null ? "—" : rate5(rate)}</td><td>${money(lang, lineValues(l).gross, c.currency)}</td></tr>`;
    }).join("");
    return `<article class="card invoice"><header><h3>${esc(v.number || t("invoice"))} <small class="muted">${esc(targetName(v.target))} · ${day(lang, v.from)} – ${day(lang, v.to)} · ${kindLabel(v.kind)}</small></h3><div>
      <button class="ghost icon-only" data-edit="${esc(v.id)}" aria-label="${t("edit")}">${icon("edit")}</button>
      <button class="ghost icon-only" data-del="${esc(v.id)}" aria-label="${t("delete")}">${icon("trash")}</button></div></header>
      ${cmp?.filterIncomplete ? `<p class="warn">${t("filterGap")}</p>` : ""}
      ${!cmp ? `<p class="muted">${t("loading")}</p>` : cmp.error ? `<p class="error">${esc(cmp.error)}</p>` : `<table class="zones"><thead><tr><th>${t("zone")}</th><th>${t("invoiced")}</th><th>${t("measured")}</th><th>${t("difference")}</th></tr></thead><tbody>
        ${cmp.zones.map((z) => `<tr><td>${esc(zoneName(lang, z.name))}</td><td>${z.invoiced == null ? "—" : number(lang, z.invoiced, 1)}</td><td>${number(lang, z.measured, 1)}</td><td>${diff(z.difference, "kWh")}</td></tr>`).join("")}
        <tr class="sum"><td>kWh</td><td>${number(lang, cmp.invoicedKwh, 1)}</td><td>${number(lang, cmp.measuredKwh, 1)}</td><td>${diff(cmp.kwhDifference, "kWh")}</td></tr>
        <tr class="sum"><td>${t("totalCost")}</td><td>${cmp.amount == null ? "—" : money(lang, cmp.amount, c.currency)}</td><td>${money(lang, cmp.estimated, c.currency)} <small class="muted">(${t("estimated")})</small></td><td>${diff(cmp.amountDifference)}</td></tr></tbody></table>
        ${cmp.coverage < 0.98 ? `<p class="warn small">${icon("alert")}${t("coverage", number(lang, cmp.coverage * 100, 0) + " %")}</p>` : ""}`}
      ${audit(cmp?.adjusted,true)}
      ${v.lines.length ? `<details class="invoice-lines"><summary>${t("lines")} (${v.lines.length}) · <span class="${differ ? "down" : "up"}">${differ ? t("ratesDiffer", differ) : t("ratesMatch")}</span></summary>
        <div class="scroll"><table class="zones"><thead><tr><th>${t("name")}</th><th>${t("zone")}</th><th>${t("quantity")}</th><th>${t("netPrice")}</th><th>${t("tariffRate")}${tariff ? ` <small class="muted">${esc(tariff.name)}</small>` : ""}</th><th>${t("gross")}</th></tr></thead><tbody>${lineRows}</tbody></table></div>
        ${tariff && differ ? `<button type="button" data-apply="${esc(v.id)}">${icon("tariffs")}${t("applyRates")}</button>` : ""}</details>` : ""}
      ${v.note ? `<p class="muted small">${esc(v.note)}</p>` : ""}</article>`;
  }).join("") : `<p class="card muted">${t("noInvoices")}</p>`}`;
  $("#filter", main).onchange = (e) => { state.invoiceFilter = e.target.value; render(); };
  $("[data-add]", main).onclick = () => invoiceDialog();
  $$("[data-edit]", main).forEach((b) => (b.onclick = () => invoiceDialog(c.invoices.find((v) => v.id === b.dataset.edit))));
  $$("[data-apply]", main).forEach((b) => (b.onclick = () => {
    const invoice = c.invoices.find((v) => v.id === b.dataset.apply);
    tariffDialog(applyRates(invoice, tariffOfTarget(invoice.target, invoice.from)));
  }));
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

const norm = (value) => String(value ?? "").toLowerCase().replace(/\s+/g, " ").trim();
const kindLabel = (kind) => t(kind === "seller" ? "kindSeller" : kind === "operator" ? "kindOperator" : "kindFull");

function tariffOfTarget(targetId, key) {
  const target = targetList().find((x) => x.id === targetId);
  const meter = target?.kind === "sum" ? data.config.meters.find((m) => target.meters.includes(m.id)) : target;
  return meter ? tariffFor(data.config.tariffs, meter.tariffs, key) : undefined;
}

// Maps a zone read from an invoice ("szczytowa", peak/off-peak hint) to a tariff zone name.
function zoneFor(tariff, hint, label) {
  const zones = tariff?.zones ?? [];
  const exact = zones.find((z) => norm(z.name) === norm(label));
  if (exact) return exact.name;
  if (hint === "offpeak") return (zones.find((z) => z.id === "night") ?? zones[1] ?? zones[0])?.name ?? label;
  if (hint === "peak") return (zones.find((z) => z.id === "day") ?? zones[0])?.name ?? label;
  if (hint === "all") return zones.length === 1 ? zones[0].name : "";
  return label ?? "";
}

const same = (values) => values.length && values.every((x) => Math.abs(x - values[0]) < 1e-9) ? values[0] : null;

function tariffRate(line, tariff) {
  if (!tariff) return null;
  const zone = tariff.zones.find((z) => norm(z.name) === norm(line.zone));
  if (line.type === "energy") return zone ? zone.price : line.zone ? null : same(tariff.zones.map((z) => z.price));
  if (line.type === "charge") {
    const charge = tariff.charges?.find((c) => norm(c.name) === norm(line.name));
    if (!charge) return null;
    return zone ? chargePrice(charge, zone.id) : line.zone ? null : same(tariff.zones.map((z) => chargePrice(charge, z.id)));
  }
  const fee = tariff.fees.find((f) => norm(f.name) === norm(line.name));
  return fee && fee.per === (/^(d|dni|dzie|day)/i.test(line.unit) ? "day" : "month") ? fee.amount : null;
}

const rateDiffers = (line, tariff) => {
  const rate = tariffRate(line, tariff);
  return rate == null || Math.abs(rate - line.price) > 1e-6;
};

// Returns a copy of the tariff with the invoice rates applied; unknown charges and fees are added.
function applyRates(invoice, source) {
  const tariff = clone(source);
  tariff.charges ??= [];
  const zoneOf = (line) => tariff.zones.find((z) => norm(z.name) === norm(line.zone));
  const vats = invoice.lines.map((l) => l.vat);
  const vat = vats.sort((a, b) => vats.filter((x) => x === b).length - vats.filter((x) => x === a).length)[0];
  if (vat != null) tariff.vat = vat;
  for (const line of invoice.lines) {
    const zone = zoneOf(line);
    if (line.zone && !zone) continue;
    if (line.type === "energy") for (const z of zone ? [zone] : tariff.zones) z.price = line.price;
    else if (line.type === "charge") {
      let charge = tariff.charges.find((c) => norm(c.name) === norm(line.name));
      if (!charge) tariff.charges.push((charge = { name: line.name, by: line.by, price: line.price, zones: {} }));
      if (zone) charge.zones = { ...Object.fromEntries(tariff.zones.map((z) => [z.id, chargePrice(charge, z.id)])), [zone.id]: line.price };
      else { charge.price = line.price; charge.zones = {}; }
    } else {
      const per = /^(d|dni|dzie|day)/i.test(line.unit) ? "day" : "month";
      const fee = tariff.fees.find((f) => norm(f.name) === norm(line.name));
      if (fee) Object.assign(fee, { amount: line.price, per });
      else tariff.fees.push({ name: line.name, by: line.by, amount: line.price, per });
    }
  }
  for (const charge of tariff.charges) {
    const flat = same(Object.values(charge.zones));
    if (Object.keys(charge.zones).length && flat != null) { charge.price = flat; charge.zones = {}; }
    else if (Object.keys(charge.zones).length) charge.price = Object.values(charge.zones)[0];
  }
  return tariff;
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
  const v = invoice ? clone(invoice) : { target: first, number: "", kind: "full", ...periodOf(first, lastMonth), zones: {}, lines: [], amount: null, note: "" };
  let lines = v.lines ?? [];
  const zoneFields = (target, from, values) => {
    const zones = zonesFor(target, from);
    const names = [...new Set([...zones.map((z) => z.name), ...Object.keys(values)])];
    if (!names.length) names.push("kWh");
    return names.map((name) => `<label class="inline zone-kwh"><span><i class="dot" style="background:${esc(zones.find((z) => z.name === name)?.color ?? "#9aa7b1")}"></i>${esc(name)}</span>
      <input name="kwh" data-zone="${esc(name)}" type="number" min="0" step="0.001" value="${values[name] ?? ""}" class="num"> kWh</label>`).join("");
  };
  const option = (value, label, selected) => `<option value="${esc(value)}" ${value === selected ? "selected" : ""}>${esc(label)}</option>`;
  const linesHtml = () => {
    const zones = zonesFor(form?.target.value ?? v.target, form?.from.value ?? v.from).map((z) => z.name);
    return lines.map((l, i) => {
      const names = [...new Set([...zones, ...(l.zone ? [l.zone] : [])])];
      return `<div class="line-row" data-index="${i}">
        <input name="lineName" required maxlength="80" value="${esc(l.name)}" aria-label="${t("name")}" class="line-name">
        ${supplierSelect(l.by)}
        <select name="type" aria-label="${t("invoiceKind")}">${option("energy", t("typeEnergy"), l.type)}${option("charge", t("typeCharge"), l.type)}${option("fee", t("typeFee"), l.type)}</select>
        <select name="zone" aria-label="${t("zone")}">${option("", t("allZones"), l.zone)}${names.map((z) => option(z, z, l.zone)).join("")}</select>
        <label class="inline">${t("quantity")}<input name="quantity" type="number" step="any" value="${l.quantity}" class="num"></label>
        <input name="unit" maxlength="12" value="${esc(l.unit)}" aria-label="${t("unit")}" class="unit">
        <label class="inline">${t("netPrice")}<input name="price" type="number" step="any" value="${l.price}" class="num"></label>
        <label class="inline">VAT<input name="vat" type="number" min="0" max="100" step="any" value="${l.vat}" class="num short"> %</label>
        <output class="gross">${money(lang, lineValues(l).gross, cur())}</output>
        <button type="button" class="ghost icon-only" data-remove-line="${i}" aria-label="${t("delete")}">${icon("trash")}</button></div>`;
    }).join("");
  };
  const readLines = () => (lines = $$(".line-row", form).map((row) => ({
    name: $("[name=lineName]", row).value.trim(),
    by: $("[name=by]", row).value,
    type: $("[name=type]", row).value,
    zone: $("[name=zone]", row).value,
    quantity: Number($("[name=quantity]", row).value || 0),
    unit: $("[name=unit]", row).value.trim(),
    price: Number($("[name=price]", row).value || 0),
    vat: Number($("[name=vat]", row).value || 0),
  })));
  const form = dialog(invoice ? t("invoice") : t("addInvoice"), `
    <label class="drop" data-pdf>${icon("upload")}<span>${t("dropPdf")}</span><input type="file" accept="application/pdf,.pdf" name="pdf"></label>
    <p class="hint pdf-status" role="status"></p>
    <p class="hint">${t("invoiceHint")}</p>
    <div class="row"><label class="grow">${t("meter")}<select name="target">${targetList().map((x) => `<option value="${esc(x.id)}" ${x.id === v.target ? "selected" : ""}>${x.kind === "sum" ? "Σ " : ""}${esc(x.name)}</option>`).join("")}</select></label>
    <label class="grow">${t("invoiceKind")}<select name="kind">${["full", "seller", "operator"].map((k) => option(k, kindLabel(k), v.kind ?? "full")).join("")}</select></label></div>
    <div class="row"><label class="grow">${t("invoiceMonth")}<input type="month" name="month" value="${v.from.slice(0, 7)}"></label>
    <label class="grow">${t("invoiceNumber")}<input name="number" maxlength="60" value="${esc(v.number)}"></label></div>
    <div class="row"><label class="grow">${t("from")}<input type="date" name="from" required value="${v.from}"></label><label class="grow">${t("to")}<input type="date" name="to" required value="${v.to}"></label></div>
    <fieldset><legend>kWh</legend><div class="zone-fields">${zoneFields(v.target, v.from, v.zones)}</div><p class="hint measured"></p></fieldset>
    <h3>${icon("invoices")}${t("lines")}</h3><p class="hint">${t("linesHint")}</p>
    <div class="rows lines"></div>
    <button type="button" data-add-line>${icon("plus")}${t("addLine")}</button>
    <div class="row"><label class="grow">${t("grossAmount")}<span class="inline"><input name="amount" type="number" min="0" step="0.01" value="${v.amount ?? ""}" class="num"> ${esc(cur())}</span></label>
    <label class="grow">${t("note")}<input name="note" maxlength="300" value="${esc(v.note)}"></label></div>`,
    async (f) => {
      readLines();
      const zones = {};
      for (const input of $$("[name=kwh]", f)) if (input.value !== "") zones[input.dataset.zone] = Number(input.value);
      const item = {
        id: invoice?.id ?? slug("invoice_" + f.from.value, allIds()),
        target: f.target.value, kind: f.kind.value, number: f.number.value.trim(), from: f.from.value, to: f.to.value, zones,
        lines: lines.filter((l) => l.name),
        amount: f.amount.value === "" ? null : Number(f.amount.value), note: f.note.value.trim(),
      };
      const next = clone(data.config);
      next.invoices = invoice ? next.invoices.map((x) => (x.id === invoice.id ? item : x)) : [item, ...next.invoices];
      state.invoices = null;
      await saveConfig(next);
    }, { wide: true });
  const updateTotal = () => {
    const total = invoiceAmount({ amount: null, lines });
    form.amount.placeholder = total == null ? "" : number(lang, total, 2) + " · " + t("sumOfLines");
  };
  const drawLines = () => {
    $(".lines", form).innerHTML = linesHtml();
    $$("[data-remove-line]", form).forEach((b) => (b.onclick = () => { readLines(); lines.splice(Number(b.dataset.removeLine), 1); drawLines(); }));
    updateTotal();
  };
  $(".lines", form).oninput = (event) => {
    readLines();
    const row = event.target.closest(".line-row");
    if (row) $(".gross", row).textContent = money(lang, lineValues(lines[Number(row.dataset.index)]).gross, cur());
    updateTotal();
  };
  $("[data-add-line]", form).onclick = () => {
    readLines();
    lines.push({ name: "", by: form.kind.value === "seller" ? "seller" : "operator", type: "charge", zone: "", quantity: 0, unit: "kWh", price: 0, vat: tariffOfTarget(form.target.value, form.from.value)?.vat ?? 0 });
    drawLines();
    $$("[name=lineName]", form).at(-1).focus();
  };
  drawLines();

  let request = 0;
  async function measured() {
    const id = ++request, hint = $(".measured", form);
    if (!form.from.value || !form.to.value || form.to.value < form.from.value) return (hint.textContent = "");
    try {
      const a = await api("api/analysis", { method: "POST", body: JSON.stringify({ scope:"invoices", documentId:invoice?.id, target: form.target.value, view: "custom", from: form.from.value, to: form.to.value }) });
      if (id !== request) return;
      for (const input of $$("[name=kwh]", form)) {
        const z = a.zones.find((x) => x.name === input.dataset.zone);
        input.placeholder = z ? number(lang, z.kwh, 1) : "";
      }
      const part = form.kind.value === "seller" ? a.totals.seller : form.kind.value === "operator" ? a.totals.operator : a.totals.total;
      hint.textContent = `${t("measured")}: ${a.zones.filter((z) => z.kwh).map((z) => zoneName(lang, z.name) + " " + number(lang, z.kwh, 1) + " kWh").join(" · ") || "0 kWh"} · ${t("estimated")} ${money(lang, part, a.currency)}`;
    } catch (error) {
      if (id === request) hint.textContent = error.message;
    }
  }
  const refreshZones = (values, keepLines = false) => {
    if (!values) {
      values = {};
      for (const input of $$("[name=kwh]", form)) if (input.value !== "") values[input.dataset.zone] = input.value;
    }
    $(".zone-fields", form).innerHTML = zoneFields(form.target.value, form.from.value, values);
    if (!keepLines) readLines();
    drawLines();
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
  form.from.onchange = form.to.onchange = () => refreshZones();
  form.kind.onchange = measured;

  const status = $(".pdf-status", form), drop = $("[data-pdf]", form);
  async function loadPdf(file) {
    if (!file) return;
    status.classList.remove("error");
    status.textContent = t("readingPdf");
    try {
      const response = await fetch("api/invoice-pdf", { method: "POST", headers: { "Content-Type": "application/pdf" }, body: file });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || response.statusText);
      if (result.from && result.to) {
        form.from.value = result.from;
        form.to.value = result.to;
        form.month.value = result.from.slice(0, 7);
      }
      if (result.number) form.number.value = result.number;
      form.kind.value = result.kind ?? "full";
      const tariff = tariffOfTarget(form.target.value, form.from.value);
      lines = result.lines.map((l) => ({ name: l.name, by: l.by, type: l.type, zone: zoneFor(tariff, l.zoneHint, l.zoneLabel), quantity: l.quantity, unit: l.unit, price: l.price, vat: l.vat }));
      const values = {};
      for (const z of result.zones) {
        const name = zoneFor(tariff, z.hint, z.label) || z.label;
        values[name] = (Number(values[name]) || 0) + z.kwh;
      }
      form.amount.value = result.lines.length || result.amount == null ? "" : result.amount;
      refreshZones(values, true);
      status.textContent = t("pdfRead", result.lines.length);
    } catch (error) {
      status.classList.add("error");
      status.textContent = error.message;
    }
  }
  $("[name=pdf]", form).onchange = (e) => loadPdf(e.target.files[0]);
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); loadPdf(e.dataTransfer.files[0]); };
  measured();
}

// ---------- settlements ----------
const METER_COLORS = ["#2f7fd8", "#20a37a", "#e2742b", "#8e5bd8", "#d94f70", "#00a5c8", "#b59a00", "#6b8e23"];
const pct = (value) => (value == null ? "—" : number(lang, value * 100, 1) + " %");
const meterName = (id) => data.config.meters.find((m) => m.id === id)?.name ?? id;

function settlementPie(r, currency) {
    const entries = r.meters.flatMap((meter, meterIndex) => Object.entries(meter.zoneCosts ?? {}).map(([zone, value], zoneIndex) => ({
      label: `${meter.name} · ${zoneName(lang, zone)}`, value, kwh: meter.zones[zone] ?? 0,
      color: METER_COLORS[(meterIndex * 3 + zoneIndex) % METER_COLORS.length],
    })));
    const fixed = r.totals.fixedFees, amount = r.totals.amount;
    const remaining = amount == null || fixed == null ? null : amount - fixed - entries.reduce((sum, entry) => sum + entry.value, 0);
    if (remaining == null || remaining < -0.01 || entries.some((entry) => entry.value < 0)) return `<p class="hint">${t("pieUnavailable")}</p>`;
    entries.push({ label: t("fixedFeeTotal"), value: fixed, color: "#67747d" }, { label: t("remainingCost"), value: Math.max(0, remaining), color: "#c4a342" });
    const positive = entries.filter((entry) => entry.value > 0);
    const total = positive.reduce((sum, entry) => sum + entry.value, 0);
    if (!total) return `<p class="hint">${t("pieUnavailable")}</p>`;
    let position = 0;
    const stops = positive.map((entry) => { const start = position; position += entry.value / total * 100; return `${entry.color} ${start}% ${position}%`; }).join(",");
    return `<section class="settlement-pie"><h3>${t("costBreakdown")}</h3><div class="pie-layout"><div class="pie" role="img" aria-label="${esc(t("costBreakdown"))}" style="background:conic-gradient(${stops})"></div><ul>${positive.map((entry) => `<li><i class="dot" style="background:${entry.color}"></i><span>${esc(entry.label)}${entry.kwh == null ? "" : ` · ${number(lang, entry.kwh, 1)} kWh`}</span><strong>${money(lang, entry.value, currency)}</strong></li>`).join("")}</ul></div></section>`;
}

function explainBars(r) {
  const scale = Math.max(1, ...r.zones.map((z) => Math.max(z.invoiced, z.measured)));
  return `<div class="explain">${r.zones.map((z) => `<div class="explain-row"><span><i class="dot" style="background:${esc(z.color)}"></i>${esc(zoneName(lang, z.name))}</span>
    <div class="explain-bar"><b class="bill" style="width:${(z.invoiced / scale) * 100}%"></b>${r.meters.map((m, i) => `<i style="width:${((m.zones[z.name] ?? 0) / scale) * 100}%;background:${METER_COLORS[i % METER_COLORS.length]}" title="${esc(m.name)} · ${number(lang, m.zones[z.name] ?? 0, 1)} kWh"></i>`).join("")}</div>
    <small>${number(lang, z.measured, 0)} / ${number(lang, z.invoiced, 0)} kWh · <strong>${pct(z.share)}</strong></small></div>`).join("")}
    <div class="legend">${r.meters.map((m, i) => `<span><i style="background:${METER_COLORS[i % METER_COLORS.length]}"></i>${esc(m.name)}</span>`).join("")}<span><i class="rest"></i>${t("unexplained")}</span></div></div>`;
}

function reportRows(list) {
  return list.map((e) => `<li><span>${icon("invoices")}${new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(new Date(e.created))}
      <small class="muted">${esc(e.report.number || "")} ${day(lang, e.report.from)} – ${day(lang, e.report.to)} · ${t("explained")} ${pct(e.report.totals.share)}</small></span>
    <span class="row"><a class="button ghost" href="api/reports/${e.id}.pdf" target="_blank" rel="noopener">${icon("open")}${t("open")}</a>
    <a class="button ghost" href="api/reports/${e.id}.pdf?download" download>${icon("download")}${t("download")}</a>
    <button class="ghost icon-only" data-del-report="${e.id}" aria-label="${t("delete")}">${icon("trash")}</button></span></li>`).join("");
}

function settlementDailyTable(daily) {
  const value = (v) => v == null ? "—" : number(lang, v, 2);
  const stats = (s) => `<td>${value(s?.min)}</td><td><strong>${value(s?.average)}</strong></td><td>${value(s?.max)}</td>`;
  const rows = [...daily.zones.map((z) => ({ ...z, label: zoneName(lang, z.name) })), { ...daily.total, label: t("total") }];
  return `<section class="settlement-daily">
    <h3>${t("settlementDailyTitle")} (kWh)</h3>
    <div class="scroll"><table class="zones"><thead><tr>
      <th scope="col">${t("zone")}</th><th scope="col">${t("dailyUsageSource")}</th>
      <th scope="col">${t("minimum")}</th><th scope="col">${t("average")}</th><th scope="col">${t("maximum")}</th>
      <th scope="col">${t("dailyRemainder")}</th>
    </tr></thead>
    ${rows.map((r) => `<tbody><tr>
      <th scope="rowgroup" rowspan="2">${esc(r.label)}</th><td>${t("subMeters")}</td>${stats(r.measured)}<td>—</td>
    </tr><tr><td>${t("settlementDailyEstimate")}</td>${stats(r.estimated)}<td>${value(r.remainderAverage)}</td></tr></tbody>`).join("")}
    </table></div>
    <p class="hint">${t("settlementDailyHint", number(lang, daily.measuredDays, 0), number(lang, daily.days, 0))}</p>
  </section>`;
}

function renderSettlements(main) {
  const c = data.config;
  const results = new Map((state.settlements ?? []).map((x) => [x.id, x]));
  const reports = state.reports ?? [];
  const known = new Set(c.settlements.map((s) => s.id));
  const orphans = reports.filter((r) => !known.has(r.settlement));
  main.innerHTML = `<section class="section-head"><h2>${icon("settlements")}${t("settlements")}</h2>
    <button class="primary" data-add ${c.meters.length ? "" : "disabled"}>${icon("plus")}${t("addSettlement")}</button></section>
  <p class="hint">${t("settlementHint")}</p>
  ${c.settlements.length ? c.settlements.map((s) => {
    const r = results.get(s.id), tot = r?.totals, saved = reports.filter((x) => x.settlement === s.id);
    return `<article class="card invoice settlement"><details data-settlement="${esc(s.id)}" ${state.openSettlements.has(s.id) ? "open" : ""}><summary><h3>${esc(s.number || t("settlement"))} <small class="muted">${day(lang, s.from)} – ${day(lang, s.to)} · ${kindLabel(s.kind)}</small></h3></summary><div class="settlement-layout ${settlementPdfs.has(s.id) ? "with-pdf" : ""}"><div class="settlement-content"><header><div>
      <button class="ghost icon-only" data-edit="${esc(s.id)}" aria-label="${t("edit")}">${icon("edit")}</button>
      <button class="ghost icon-only" data-del="${esc(s.id)}" aria-label="${t("delete")}">${icon("trash")}</button></div></header>
      <p class="muted small">${icon("meters")}${t("subMeters")}: ${s.meters.map((m) => esc(meterName(m))).join(", ")}</p>
      ${audit(r?.adjusted,true)}
      ${r?.filterIncomplete ? `<p class="warn">${t("filterGap")}</p>` : ""}
      ${!r ? `<p class="muted">${t("loading")}</p>` : r.error ? `<p class="error">${esc(r.error)}</p>` : `
      <div class="grid summary">
        <div class="stat"><small>${t("invoiced")}</small><strong>${number(lang, tot.invoiced, 0)} <span>kWh</span></strong>${tot.production ? `<small class="muted">${t("billedNet")} ${number(lang, tot.billed, 0)} kWh</small>` : ""}</div>
        <div class="stat"><small>${t("measured")}</small><strong>${number(lang, tot.measured, 0)} <span>kWh</span></strong><small class="muted">${t("unexplained")} ${number(lang, tot.unexplained, 0)} kWh</small></div>
        <div class="stat forecast"><small>${t("explained")}</small><strong>${pct(tot.share)}</strong>${tot.amount != null ? `<small class="muted">${t("costShare")} ${pct(tot.costShare)}</small>` : ""}</div>
        <div class="stat"><small>${t("estimatedCost")}</small><strong>${money(lang, tot.cost, c.currency)}</strong>${tot.amount != null ? `<small class="muted">${t("grossAmount")} ${money(lang, tot.amount, c.currency)}</small>` : ""}</div>
      </div>
      ${explainBars(r)}
      ${settlementPie(r, c.currency)}
      <div class="scroll"><table class="zones"><thead><tr><th>${t("zone")}</th><th>${t("invoiced")}</th><th>${t("production")}</th><th>${t("measured")}</th><th>${t("remainingUsage")}</th><th>${t("explained")}</th></tr></thead><tbody>
        ${r.zones.map((z) => `<tr><td>${esc(zoneName(lang, z.name))}</td><td>${number(lang, z.invoiced, 1)}</td><td>${z.production ? number(lang, z.production, 1) : "—"}</td><td>${number(lang, z.measured, 1)}</td><td>${number(lang, z.unexplained, 1)}</td><td>${pct(z.share)}</td></tr>`).join("")}
        <tr class="sum"><td>${t("total")}</td><td>${number(lang, tot.invoiced, 1)}</td><td>${tot.production ? number(lang, tot.production, 1) : "—"}</td><td>${number(lang, tot.measured, 1)}</td><td>${number(lang, tot.unexplained, 1)}</td><td>${pct(tot.share)}</td></tr>
      </tbody></table>
      <table class="zones"><thead><tr><th>${t("meter")}</th><th>kWh</th><th>${t("share")}</th><th>${t("cost")} (${t("gross")})</th></tr></thead><tbody>
        ${r.meters.map((m, i) => `<tr><td><i class="dot" style="background:${METER_COLORS[i % METER_COLORS.length]}"></i> ${esc(m.name)}</td><td>${number(lang, m.kwh, 1)}</td><td>${pct(m.share)}</td><td>${money(lang, m.cost, c.currency)}</td></tr>`).join("")}
        <tr class="sum"><td>${t("estimatedCost")}</td><td>${number(lang, tot.measured, 1)}</td><td>${pct(tot.share)}</td><td>${money(lang, tot.cost, c.currency)}</td></tr>
        <tr><td>${t("fixedFeeTotal")}</td><td colspan="2"></td><td>${tot.fixedFees == null ? "—" : money(lang, tot.fixedFees, c.currency)}</td></tr>
        <tr class="sum"><td>${t("remainingCost")}</td><td>${number(lang, tot.unexplained, 1)}</td><td></td><td>${tot.unexplainedCost == null ? "—" : money(lang, tot.unexplainedCost, c.currency)}</td></tr>
      </tbody></table></div>
      ${tot.unexplainedCost == null ? `<p class="hint">${t("remainingCostHint")}</p>` : ""}
      ${r.daily ? settlementDailyTable(r.daily) : ""}
      ${r.coverage < 0.98 ? `<p class="warn small">${icon("alert")}${t("coverage", number(lang, r.coverage * 100, 0) + " %")}</p>` : ""}`}
      ${s.note ? `<p class="muted small">${esc(s.note)}</p>` : ""}
      <section class="simulation"><h3>${t("tariffSimulation")}</h3><p class="hint">${t("simulationHint")}</p><div class="row"><label>${t("tariff")}<select data-simulation-tariff="${esc(s.id)}">${c.tariffs.map((tariff) => `<option value="${esc(tariff.id)}">${esc(tariff.name)}</option>`).join("")}</select></label><button data-simulate="${esc(s.id)}" ${c.tariffs.length ? "" : "disabled"}>${icon("analysis")}${t("simulate")}</button></div><div data-simulation-result="${esc(s.id)}" role="status"></div></section>
      <div class="row between"><button data-report="${esc(s.id)}" ${r && !r.error ? "" : "disabled"}>${icon("download")}${t("generateReport")}</button></div>
      ${saved.length ? `<details class="reports" open><summary>${t("savedReports")} (${saved.length})</summary><ul class="report-list">${reportRows(saved)}</ul></details>` : ""}
      </div><section class="pdf-comparison"><h3>${t("operatorPdf")}</h3><label class="button">${icon("upload")}${t("choosePdf")}<input type="file" accept="application/pdf,.pdf" data-settlement-pdf="${esc(s.id)}" hidden></label><p class="hint">${t("pdfLocalHint")}</p>${settlementPdfs.has(s.id) ? `<div class="pdf-preview"><a href="${esc(settlementPdfs.get(s.id).url)}" target="_blank" rel="noopener">${icon("open")}${esc(settlementPdfs.get(s.id).name)}</a><iframe src="${esc(settlementPdfs.get(s.id).url)}" title="${esc(t("operatorPdf"))}"></iframe></div>` : ""}</section></div></details></article>`;
  }).join("") : `<p class="card muted">${t("noSettlements")}</p>`}
  ${orphans.length ? `<section class="card"><h3>${icon("invoices")}${t("savedReports")}</h3><ul class="report-list">${reportRows(orphans)}</ul></section>` : ""}
  <p class="hint">${t("noReports")}</p>`;
  $("[data-add]", main).onclick = () => settlementDialog();
  $$("details[data-settlement]", main).forEach((details) => (details.ontoggle = () => {
    if (details.open) state.openSettlements.add(details.dataset.settlement);
    else state.openSettlements.delete(details.dataset.settlement);
  }));
  $$("[data-settlement-pdf]", main).forEach((input) => (input.onchange = () => {
    const file = input.files[0];
    if (!file) return;
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) return toast(t("invalidPdf"), true);
    const id = input.dataset.settlementPdf;
    if (settlementPdfs.has(id)) URL.revokeObjectURL(settlementPdfs.get(id).url);
    settlementPdfs.set(id, { url: URL.createObjectURL(file), name: file.name });
    state.openSettlements.add(id);
    render();
  }));
  $$("[data-simulate]", main).forEach((button) => (button.onclick = async () => {
    const details = button.closest("details[data-settlement]");
    const result = $("[data-simulation-result]", details);
    button.disabled = true;
    result.textContent = t("loading");
    try {
      const simulation = await api("api/settlement-simulation", { method: "POST", body: JSON.stringify({ settlement: button.dataset.simulate, tariff: $("[data-simulation-tariff]", details).value }) });
      result.innerHTML = `<p><strong>${t("currentEstimate")}: ${money(lang, simulation.current, c.currency)}</strong> · <strong>${t("simulationEstimate")}: ${money(lang, simulation.alternative, c.currency)}</strong> · ${t("difference")}: ${money(lang, simulation.alternative - simulation.current, c.currency)}</p><p>${t("measured")}: ${number(lang, simulation.kwh, 1)} kWh · ${simulation.zones.filter((zone) => zone.kwh).map((zone) => `${esc(zoneName(lang, zone.name))}: ${number(lang, zone.kwh, 1)} kWh`).join(" · ")}</p>`;
    } catch (error) {
      result.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }));
  $$("[data-edit]", main).forEach((b) => (b.onclick = () => settlementDialog(c.settlements.find((s) => s.id === b.dataset.edit))));
  $$("[data-del]", main).forEach((b) => (b.onclick = () => {
    const item = c.settlements.find((s) => s.id === b.dataset.del);
    if (!confirmDelete(item.number || day(lang, item.from))) return;
    const next = clone(c);
    next.settlements = next.settlements.filter((s) => s.id !== item.id);
    saveConfig(next).catch((e) => toast(e.message, true));
  }));
  $$("[data-report]", main).forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    try {
      const entry = await api("api/reports", { method: "POST", body: JSON.stringify({ settlement: b.dataset.report, language: lang }) });
      state.reports = [entry, ...(state.reports ?? [])];
      toast(t("reportSaved"));
      render();
      const link = document.createElement("a");
      link.href = `api/reports/${entry.id}.pdf?download`;
      link.download = "";
      document.body.append(link);
      link.click();
      link.remove();
    } catch (error) {
      b.disabled = false;
      toast(error.message, true);
    }
  }));
  $$("[data-del-report]", main).forEach((b) => (b.onclick = async () => {
    if (!confirmDelete(t("settlementReport"))) return;
    try {
      state.reports = await api("api/reports/" + b.dataset.delReport, { method: "DELETE" });
      render();
    } catch (error) {
      toast(error.message, true);
    }
  }));
  if (!state.settlements && c.settlements.length)
    api("api/settlements").then((result) => { state.settlements = result; if (state.tab === "settlements") render(); }).catch((e) => toast(e.message, true));
  if (!state.reports)
    api("api/reports").then((result) => { state.reports = result; if (state.tab === "settlements") render(); }).catch((e) => toast(e.message, true));
}

function settlementDialog(settlement) {
  const c = data.config;
  const first = c.meters[0];
  const lastMonth = billingStart(data.today, first.billingDay, -1);
  const [y, m, d] = splitKey(lastMonth);
  const s = settlement ? clone(settlement) : { number: "", issued: "", from: lastMonth, to: dateKey(y, m + 1, d - 1), kind: "operator", zones: [], meters: [first.id], amount: null, note: "" };
  const zoneNames = (meters, from) => {
    const names = new Map();
    for (const id of meters) for (const z of zonesFor(id, from)) if (!names.has(z.name)) names.set(z.name, z.color);
    return names;
  };
  const zoneRows = (meters, from, values) => {
    const names = zoneNames(meters, from);
    for (const z of values) if (!names.has(z.name)) names.set(z.name, "#9aa7b1");
    if (!names.size) names.set("kWh", "#9aa7b1");
    return [...names].map(([name, color]) => {
      const v = values.find((z) => z.name === name);
      return `<div class="row zone-kwh" data-zone="${esc(name)}"><span class="grow"><i class="dot" style="background:${esc(color)}"></i>${esc(zoneName(lang, name))}</span>
        <label class="inline">${t("invoiced")}<input name="kwh" type="number" min="0" step="0.001" value="${v?.kwh ?? ""}" class="num"> kWh</label>
        <label class="inline">${t("production")}<input name="production" type="number" min="0" step="0.001" value="${v?.production || ""}" class="num"> kWh</label></div>`;
    }).join("");
  };
  const option = (value, label, selected) => `<option value="${esc(value)}" ${value === selected ? "selected" : ""}>${esc(label)}</option>`;
  let importedPdf = null;
  const form = dialog(settlement ? t("settlement") : t("addSettlement"), `
    <label class="drop" data-pdf>${icon("upload")}<span>${t("dropPdf")}</span><input type="file" accept="application/pdf,.pdf" name="pdf"></label>
    <p class="hint pdf-status" role="status"></p>
    <p class="hint">${t("settlementHint")}</p>
    <div class="row"><label class="grow">${t("invoiceNumber")}<input name="number" maxlength="60" value="${esc(s.number)}"></label>
    <label class="grow">${t("issued")}<input type="date" name="issued" value="${s.issued}"></label>
    <label class="grow">${t("invoiceKind")}<select name="kind">${["full", "seller", "operator"].map((k) => option(k, kindLabel(k), s.kind)).join("")}</select></label></div>
    <div class="row"><label class="grow">${t("from")}<input type="date" name="from" required value="${s.from}"></label><label class="grow">${t("to")}<input type="date" name="to" required value="${s.to}"></label></div>
    <fieldset><legend>${t("subMeters")}</legend>${c.meters.map((x) => `<label class="check"><input type="checkbox" name="meter" value="${esc(x.id)}" ${s.meters.includes(x.id) ? "checked" : ""}>${esc(x.name)}</label>`).join("")}
      ${c.sums.length ? `<p class="row">${c.sums.map((x) => `<button type="button" class="ghost" data-sum="${esc(x.id)}">${icon("sum")}${esc(x.name)}</button>`).join("")}</p>` : ""}</fieldset>
    <fieldset><legend>kWh</legend><div class="rows zone-rows">${zoneRows(s.meters, s.from, s.zones)}</div><p class="hint measured"></p></fieldset>
    <div class="row"><label class="grow">${t("grossAmount")}<span class="inline"><input name="amount" type="number" min="0" step="0.01" value="${s.amount ?? ""}" class="num"> ${esc(cur())}</span></label>
    <label class="grow">${t("fixedFeeTotal")} (${t("gross")})<span class="inline"><input name="fixedFees" type="number" min="0" step="0.01" value="${s.fixedFees ?? ""}" class="num"> ${esc(cur())}</span><small class="muted">${t("fixedFeesHint")}</small></label>
    <label class="grow">${t("note")}<input name="note" maxlength="300" value="${esc(s.note)}"></label></div>`,
    async (f) => {
      const meters = selected();
      if (!meters.length) throw new Error(t("pickMeter"));
      const item = {
        id: settlement?.id ?? slug("settlement_" + f.from.value, allIds()),
        number: f.number.value.trim(), issued: f.issued.value, from: f.from.value, to: f.to.value, kind: f.kind.value,
        zones: readZones().filter((z) => z.kwh !== "").map((z) => ({ ...z, kwh: Number(z.kwh) })),
        meters, amount: f.amount.value === "" ? null : Number(f.amount.value), note: f.note.value.trim(),
        fixedFees: f.fixedFees.value === "" ? null : Number(f.fixedFees.value),
      };
      const next = clone(c);
      next.settlements = settlement ? next.settlements.map((x) => (x.id === settlement.id ? item : x)) : [item, ...next.settlements];
      await saveConfig(next);
      if (importedPdf) {
        if (settlementPdfs.has(item.id)) URL.revokeObjectURL(settlementPdfs.get(item.id).url);
        settlementPdfs.set(item.id, { url: URL.createObjectURL(importedPdf), name: importedPdf.name });
        state.openSettlements.add(item.id);
        render();
      }
    }, { wide: true });
  const selected = () => $$("[name=meter]:checked", form).map((x) => x.value);
  const readZones = () => $$(".zone-kwh", form).map((row) => ({
    name: row.dataset.zone, kwh: $("[name=kwh]", row).value, production: Number($("[name=production]", row).value || 0),
  }));
  const redraw = (values = readZones()) => {
    $(".zone-rows", form).innerHTML = zoneRows(selected(), form.from.value, values);
    measured();
  };
  let request = 0;
  async function measured() {
    const id = ++request, hint = $(".measured", form), meters = selected();
    if (!meters.length || !form.from.value || !form.to.value || form.to.value < form.from.value) return (hint.textContent = "");
    try {
      const results = await Promise.all(meters.map((target) => api("api/analysis", { method: "POST", body: JSON.stringify({ scope:"settlements", documentId:settlement?.id, target, view: "custom", from: form.from.value, to: form.to.value }) })));
      if (id !== request) return;
      const zones = new Map();
      for (const a of results) for (const z of a.zones) zones.set(z.name, (zones.get(z.name) ?? 0) + z.kwh);
      for (const row of $$(".zone-kwh", form)) $("[name=kwh]", row).placeholder = zones.has(row.dataset.zone) ? number(lang, zones.get(row.dataset.zone), 1) : "";
      hint.textContent = `${t("measured")}: ${[...zones].filter(([, v]) => v).map(([n, v]) => zoneName(lang, n) + " " + number(lang, v, 1) + " kWh").join(" · ") || "0 kWh"}`;
    } catch (error) {
      if (id === request) hint.textContent = error.message;
    }
  }
  $$("[name=meter]", form).forEach((x) => (x.onchange = () => redraw()));
  $$("[data-sum]", form).forEach((b) => (b.onclick = () => {
    const sum = c.sums.find((x) => x.id === b.dataset.sum);
    for (const box of $$("[name=meter]", form)) box.checked = sum.meters.includes(box.value);
    redraw();
  }));
  form.from.onchange = form.to.onchange = () => redraw();

  const status = $(".pdf-status", form), drop = $("[data-pdf]", form);
  async function loadPdf(file) {
    if (!file) return;
    status.classList.remove("error");
    status.textContent = t("readingPdf");
    try {
      const response = await fetch("api/invoice-pdf", { method: "POST", headers: { "Content-Type": "application/pdf" }, body: file });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || response.statusText);
      if (result.from && result.to) { form.from.value = result.from; form.to.value = result.to; }
      if (result.number) form.number.value = result.number;
      form.kind.value = result.kind ?? "full";
      if (result.amount != null) form.amount.value = result.amount;
      const fixed = result.lines.filter((l) => l.type === "fee" && (form.kind.value === "full" || l.by === form.kind.value));
      form.fixedFees.value = fixed.length ? (fixed.reduce((sum, l) => sum + lineValues(l).gross, 0)).toFixed(2) : "";
      const tariff = tariffOfTarget(selected()[0] ?? first.id, form.from.value);
      const values = readZones().map((z) => ({ ...z, kwh: "" }));
      for (const z of result.zones) {
        const name = zoneFor(tariff, z.hint, z.label) || z.label;
        const row = values.find((v) => v.name === name);
        if (row) row.kwh = (Number(row.kwh) || 0) + z.kwh;
        else values.push({ name, kwh: z.kwh, production: 0 });
      }
      redraw(values);
      importedPdf = file;
      status.textContent = t("pdfRead", result.zones.length);
    } catch (error) {
      status.classList.add("error");
      status.textContent = error.message;
    }
  }
  $("[name=pdf]", form).onchange = (e) => loadPdf(e.target.files[0]);
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); loadPdf(e.dataTransfer.files[0]); };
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
