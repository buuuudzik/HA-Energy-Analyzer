import { day, number, t } from "./locale.js";

export const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const zoneName = (language, name) => name || t(language, "noTariff");

// Axis maximum split into four round steps (1, 2, 2.5 or 5 × 10^n).
function niceMax(value) {
  if (!(value > 0)) return 1;
  const step = value / 4, power = 10 ** Math.floor(Math.log10(step));
  for (const s of [1, 2, 2.5, 5, 10]) if (s * power >= step - 1e-9) return 4 * s * power;
  return 40 * power;
}

export function rangeLabel(language, a) {
  if (a.from === a.to) return day(language, a.from, { weekday: "short", day: "numeric", month: "long", year: "numeric" });
  if (a.view === "month") return day(language, a.from, { month: "long", year: "numeric" });
  if (a.view === "year") return a.from.slice(0, 4);
  return day(language, a.from) + " – " + day(language, a.to);
}

// Stacked bars per bucket, one segment per tariff zone.
export function chartSvg(a, language, { height = 220, width = 720 } = {}) {
  const W = Math.max(280, Math.round(width)), H = height, L = 46, R = 6, T = 22, B = 24;
  const n = a.buckets.length || 1;
  const stacks = a.buckets.map(b=>Object.values(b.kwh));
  const extent = sign => Math.max(0,...stacks.map(values=>values.reduce((sum,v)=>sum+Math.max(0,sign*v),0)));
  const max = niceMax(extent(1)), min = extent(-1) ? -niceMax(extent(-1)) : 0;
  const slot = (W - L - R) / n, bar = Math.max(2, slot * 0.72);
  const y = (v) => T + (H - T - B) * ((max - v) / (max - min));
  const every = Math.ceil(n / Math.max(4, Math.floor((W - L) / 42)));
  const digits = Math.min(3, (String(+((max-min) / 4).toFixed(4)).split(".")[1] ?? "").length);
  let out = "";
  for (let i = 0; i <= 4; i++) {
    const v = min + ((max-min) / 4) * i;
    out += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="axis">${number(language, v, digits)}</text>`;
  }
  a.buckets.forEach((b, i) => {
    const x = L + slot * i + (slot - bar) / 2;
    if (b.weekday >= 6) out += `<rect x="${L + slot * i}" y="${T}" width="${slot}" height="${H - T - B}" class="weekend"/>`;
    if (b.changes) out += `<path d="M${x+bar/2} 7l5 5-5 5-5-5z" fill="currentColor"/>`;
    let positive = 0, negative = 0;
    const lines = [];
    for (const z of a.zones) {
      const v = b.kwh[z.name];
      if (!v) {
        if (b.changes?.some(c=>c.zone===z.name)) lines.push(esc(zoneName(language,z.name))+" · "+t(language,"includedKwh")+" 0 kWh");
        continue;
      }
      const top = v>0 ? positive : negative;
      const y0 = y(Math.min(top,top+v)), y1 = y(Math.max(top,top+v));
      out += `<rect x="${x.toFixed(1)}" y="${y1.toFixed(1)}" width="${bar.toFixed(1)}" height="${Math.max(0.5, y0 - y1).toFixed(1)}" fill="${esc(z.color)}" rx="${Math.min(3, bar / 4).toFixed(1)}"/>`;
      if (v>0) positive+=v; else negative+=v;
      lines.push(esc(zoneName(language, z.name)) + ": " + number(language, v, 3) + " kWh");
    }
    for (const c of b.changes ?? []) {
      const prefix = esc(zoneName(language,c.zone))+" · ";
      if (c.excluded) lines.push(prefix+t(language,"excludedKwh")+" "+(c.estimated?"≈ ":"")+number(language,c.excluded,3)+" kWh");
      if (c.adjustment) lines.push(prefix+t(language,"adjustEnergy")+" "+number(language,c.adjustment,3)+" kWh");
    }
    out += `<rect x="${L + slot * i}" y="4" width="${slot}" height="${H - 4 - B}" fill="transparent" data-energy-bar="${i}"><title>${esc(b.detailLabel ?? b.label)}\n${lines.join("\n")}${lines.length ? "\n" : ""}${t(language, "total")}: ${number(language, b.total, 3)} kWh</title></rect>`;
    if (i % every === 0)
      out += `<text x="${(L + slot * i + slot / 2).toFixed(1)}" y="${H - 7}" text-anchor="middle" class="axis">${esc(b.label.slice(0, 2))}</text>`;
  });
  if (min<0) out += `<line x1="${L}" x2="${W-R}" y1="${y(0)}" y2="${y(0)}" stroke="currentColor" opacity=".55" pointer-events="none"/>`;
  return `<svg class="ea-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t(language, "chart"))}">
<style>.ea-chart .grid{stroke:currentColor;opacity:.12}.ea-chart .axis{font:11px system-ui,sans-serif;fill:currentColor;opacity:.62}.ea-chart .weekend{fill:currentColor;opacity:.045}</style>
<text x="6" y="12" class="axis">kWh</text>${out}</svg>`;
}

// Horizontal split bar with zone shares.
export function splitBar(zones, total) {
  if (!(total > 0)) return `<div class="ea-split"></div>`;
  return `<div class="ea-split">${zones.filter((z) => z.kwh > 0).map((z) => `<i style="flex:${z.kwh};background:${esc(z.color)}"></i>`).join("")}</div>`;
}
