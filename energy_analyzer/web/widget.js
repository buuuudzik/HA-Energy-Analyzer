import { resolveLanguage, t, number, money } from "./locale.js";
import { chartSvg, esc, rangeLabel, splitBar, zoneName } from "./chart.js";

const REFRESH = 5 * 60 * 1000;
const VIEWS = ["today", "24h", "week", "month", "billing", "year"];

const style = `
:host { display: block; }
ha-card { padding: 14px 16px; }
.head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.head svg { width: 22px; height: 22px; color: var(--primary-color); flex: none; }
.head strong { font-size: 1.05rem; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.muted { color: var(--secondary-text-color); font-size: .82rem; }
.error { color: var(--error-color, #c0262d); font-size: .9rem; }
.target { padding: 8px 0; border-top: 1px solid var(--divider-color); }
.target:first-of-type { border-top: 0; }
.line { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
.line b { font-size: 1.1rem; }
.ea-split { display: flex; height: 8px; border-radius: 5px; overflow: hidden; background: var(--divider-color); gap: 2px; margin: 5px 0; }
.ea-split i { display: block; }
.chips { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0 8px; }
.chips button, .nav button { font: inherit; font-size: .78rem; border: 1px solid var(--divider-color); background: none; color: inherit; border-radius: 999px; padding: 2px 9px; cursor: pointer; }
.chips button[aria-pressed] { background: var(--primary-color); color: var(--text-primary-color, #fff); border-color: var(--primary-color); }
.nav { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: .85rem; }
.nav button { padding: 2px 8px; font-size: .95rem; line-height: 1; }
.ea-chart { width: 100%; height: auto; display: block; color: var(--primary-text-color); margin: 4px 0; }
.legend { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: .8rem; }
.legend i { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 4px; }
.totals { display: flex; justify-content: space-between; gap: 8px; margin-top: 6px; }
.totals div { display: flex; flex-direction: column; }
.totals b { font-size: 1.15rem; }
`;
const bolt = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/></svg>`;

function failure(lang, error) {
  return t(lang, error?.code === "unknown_command" ? "widgetRestart" : "widgetError");
}

const legend = (lang, zones) =>
  `<div class="legend">${zones.map((z) => `<span><i style="background:${esc(z.color)}"></i>${esc(zoneName(lang, z.name))} ${number(lang, z.kwh, z.kwh < 100 ? 1 : 0)}</span>`).join("")}</div>`;

class Base extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.data = null;
    this.error = null;
    this.loading = false;
  }
  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    const lang = resolveLanguage(hass?.locale?.language ?? hass?.language);
    if (lang !== this.lang) { this.lang = lang; if (!first) this.draw(); }
    if (first) this.refresh();
  }
  connectedCallback() {
    this.timer = setInterval(() => this.refresh(), REFRESH);
    if (this._hass && !this.data) this.refresh();
  }
  disconnectedCallback() {
    clearInterval(this.timer);
  }
  async refresh() {
    if (!this._hass || !this.isConnected) return;
    if (this.loading) return void (this.pending = true);
    this.loading = true;
    try {
      this.data = await this.load();
      this.error = null;
    } catch (error) {
      this.error = error;
    } finally {
      this.loading = false;
    }
    this.draw();
    if (this.pending) {
      this.pending = false;
      this.refresh();
    }
  }
  frame(title, content) {
    this.shadowRoot.innerHTML = `<style>${style}</style><ha-card><div class="head">${bolt}<strong>${esc(title)}</strong></div>${content}</ha-card>`;
  }
  getCardSize() {
    return 3;
  }
}

class EnergyAnalyzerCard extends Base {
  setConfig(config) {
    this.config = config ?? {};
  }
  load() {
    return this._hass.callWS({ type: "energy_analyzer/status" });
  }
  draw() {
    const lang = this.lang, d = this.data;
    const title = this.config?.title || "Energy Analyzer";
    if (this.error) return this.frame(title, `<p class="error">${esc(failure(lang, this.error))}</p>`);
    if (!d) return this.frame(title, `<p class="muted">…</p>`);
    if (d.accessDenied) return this.frame(title, `<p class="muted">${esc(t(lang, "accessDenied"))}</p>`);
    if (!d.targets.length) return this.frame(title, `<p class="muted">${esc(t(lang, "empty"))}</p>`);
    this.frame(title, d.targets.map((x) => x.error
      ? `<div class="target"><div class="line"><span>${esc(x.name)}</span><span class="error">${esc(x.error)}</span></div></div>`
      : `<div class="target">
          <div class="line"><span>${x.kind === "sum" ? "Σ " : ""}${esc(x.name)}</span><b>${number(lang, x.kwh, x.kwh < 100 ? 1 : 0)} kWh</b></div>
          ${splitBar(x.zones, x.kwh)}
          <div class="line muted"><span>${esc(rangeLabel(lang, { from: x.from, to: x.to }))}</span><span>${money(lang, x.total, d.currency)}${x.forecast ? " → " + money(lang, x.forecast.total, d.currency) : ""}</span></div>
          <div class="line muted"><span>${esc(t(lang, "todayUsage"))}</span><span>${number(lang, x.today, 1)} kWh</span></div>
        </div>`).join(""));
  }
  static getStubConfig() {
    return {};
  }
}

class EnergyAnalyzerMeterCard extends Base {
  setConfig(config) {
    this.config = config ?? {};
    this.view = VIEWS.includes(config?.view) ? config.view : "billing";
    this.offset = 0;
  }
  async load() {
    let target = this.config.meter;
    if (!target) {
      const status = await this._hass.callWS({ type: "energy_analyzer/status" });
      if (status.accessDenied) return status;
      target = status.targets[0]?.id;
      if (!target) return { empty: true };
    }
    return this._hass.callWS({ type: "energy_analyzer/analysis", target, view: this.view, offset: this.offset });
  }
  draw() {
    const lang = this.lang, a = this.data;
    const title = this.config?.title || a?.target?.name || "Energy Analyzer";
    if (this.error) return this.frame(title, `<p class="error">${esc(failure(lang, this.error))}</p>`);
    if (!a) return this.frame(title, `<p class="muted">…</p>`);
    if (a.accessDenied) return this.frame(title, `<p class="muted">${esc(t(lang, "accessDenied"))}</p>`);
    if (a.empty) return this.frame(title, `<p class="muted">${esc(t(lang, "empty"))}</p>`);
    const zones = a.zones.filter((z) => z.kwh > 0);
    this.frame(title, `
      <div class="chips">${VIEWS.map((v) => `<button data-view="${v}" ${v === this.view ? "aria-pressed" : ""}>${esc(t(lang, v))}</button>`).join("")}</div>
      <div class="nav"><button data-step="-1" aria-label="${esc(t(lang, "previous"))}">‹</button><span>${esc(rangeLabel(lang, a))}</span><button data-step="1" aria-label="${esc(t(lang, "next"))}">›</button></div>
      ${chartSvg(a, lang, { height: 170, width: Math.max(280, (this.getBoundingClientRect().width || 400) - 32) })}
      ${legend(lang, zones)}
      <div class="totals"><div><span class="muted">kWh</span><b>${number(lang, a.totals.kwh, a.totals.kwh < 100 ? 1 : 0)}</b></div>
        <div><span class="muted">${esc(t(lang, "total"))}</span><b>${money(lang, a.totals.total, a.currency)}</b></div>
        ${a.forecast ? `<div><span class="muted">${esc(t(lang, "forecast"))}</span><b>${money(lang, a.forecast.total, a.currency)}</b></div>` : ""}</div>`);
    this.shadowRoot.querySelectorAll("[data-view]").forEach((b) => (b.onclick = () => {
      this.view = b.dataset.view;
      this.offset = 0;
      this.refresh();
    }));
    this.shadowRoot.querySelectorAll("[data-step]").forEach((b) => (b.onclick = () => {
      this.offset = Math.max(-600, Math.min(600, this.offset + Number(b.dataset.step)));
      this.refresh();
    }));
  }
  getCardSize() {
    return 5;
  }
  static getStubConfig() {
    return { view: "billing" };
  }
}

for (const [type, tag, name, description] of [
  ["energy-analyzer", EnergyAnalyzerCard, "Energy Analyzer", "Energy Analyzer · overview"],
  ["energy-analyzer-meter", EnergyAnalyzerMeterCard, "Energy Analyzer meter", "Energy Analyzer · tariff chart"],
]) {
  if (!customElements.get(type)) customElements.define(type, tag);
  window.customCards ??= [];
  if (!window.customCards.some((card) => card.type === type))
    window.customCards.push({ type, name, description, preview: true });
}
