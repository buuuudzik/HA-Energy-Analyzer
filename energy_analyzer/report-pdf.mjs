import { deflateSync } from "node:zlib";
import { t as translate, number, money, day } from "./web/locale.js";

// Standard Helvetica with WinAnsi encoding; rarely used code points carry the Polish letters.
const EXTRA = [
  ["Ą", "Aogonek"], ["Ć", "Cacute"], ["Ę", "Eogonek"], ["Ł", "Lslash"], ["Ń", "Nacute"], ["Ś", "Sacute"], ["Ź", "Zacute"], ["Ż", "Zdotaccent"],
  ["ą", "aogonek"], ["ć", "cacute"], ["ę", "eogonek"], ["ł", "lslash"], ["ń", "nacute"], ["ś", "sacute"], ["ź", "zacute"], ["ż", "zdotaccent"],
];
const SLOTS = [0x81, 0x83, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x8b, 0x8d, 0x8e, 0x8f, 0x90, 0x98, 0x9a, 0x9b, 0x9d];
const CODES = new Map([
  ...EXTRA.map(([c], i) => [c, SLOTS[i]]),
  ["€", 0x80], ["…", 0x85], ["‘", 0x91], ["’", 0x92], ["“", 0x93], ["”", 0x94], ["•", 0x95], ["–", 0x96], ["—", 0x97],
  ["™", 0x99], ["Œ", 0x8c], ["œ", 0x9c], ["ž", 0x9e], ["Ÿ", 0x9f], ["\u00a0", 0x20], ["\u202f", 0x20], ["\u2009", 0x20], ["−", 0x2d],
]);
const DIFFERENCES = "[" + EXTRA.map(([, name], i) => SLOTS[i] + " /" + name).join(" ") + "]";

// Helvetica advance widths for ASCII 32–126 (1/1000 em).
const WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667,
  611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833,
  556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const base = (c) => (c === "ł" ? "l" : c === "Ł" ? "L" : c.normalize("NFD")[0]);
function charWidth(c) {
  const code = base(c).charCodeAt(0);
  return code >= 32 && code <= 126 ? WIDTHS[code - 32] : 556;
}
export const textWidth = (s, size, bold = false) => ([...String(s)].reduce((a, c) => a + charWidth(c), 0) * size * (bold ? 1.05 : 1)) / 1000;

function encode(s) {
  let out = "";
  for (const c of String(s)) {
    let code = CODES.get(c) ?? c.charCodeAt(0);
    if (!CODES.has(c) && !((code >= 32 && code <= 126) || (code >= 0xa0 && code <= 0xff))) {
      const b = base(c).charCodeAt(0);
      code = b >= 32 && b <= 126 ? b : 63;
    }
    out += code === 40 || code === 41 || code === 92 ? "\\" + String.fromCharCode(code)
      : code > 126 ? "\\" + code.toString(8).padStart(3, "0") : String.fromCharCode(code);
  }
  return out;
}

const rgb = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? "");
  const n = m ? parseInt(m[1], 16) : 0x9aa7b1;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => (x / 255).toFixed(3)).join(" ");
};
const f = (n) => (Math.round(n * 100) / 100).toString();

const W = 595, H = 842, M = 40;

class Canvas {
  constructor() { this.pages = []; this.add(); }
  add() { this.ops = []; this.pages.push(this.ops); this.y = M; }
  ensure(height) { if (this.y + height > H - M - 16) this.add(); }
  text(x, y, s, { size = 9, bold = false, color = "#1f2a33", align = "left" } = {}) {
    const w = textWidth(s, size, bold);
    const left = align === "right" ? x - w : align === "center" ? x - w / 2 : x;
    this.ops.push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${rgb(color)} rg ${f(left)} ${f(H - y)} Td (${encode(s)}) Tj ET`);
  }
  rect(x, y, w, h, color) { if (w > 0 && h > 0) this.ops.push(`${rgb(color)} rg ${f(x)} ${f(H - y - h)} ${f(w)} ${f(h)} re f`); }
  line(x1, y1, x2, y2, color = "#d5dbe0", width = 0.6) { this.ops.push(`${rgb(color)} RG ${width} w ${f(x1)} ${f(H - y1)} m ${f(x2)} ${f(H - y2)} l S`); }
  wrap(s, width, size) {
    const lines = [];
    let line = "";
    for (const word of String(s).split(/\s+/)) {
      const next = line ? line + " " + word : word;
      if (line && textWidth(next, size) > width) { lines.push(line); line = word; } else line = next;
    }
    if (line) lines.push(line);
    return lines;
  }
  paragraph(s, { size = 8, color = "#5b6873", width = W - 2 * M } = {}) {
    for (const line of this.wrap(s, width, size)) {
      this.ensure(size + 3);
      this.text(M, this.y + size, line, { size, color });
      this.y += size + 3;
    }
  }
}

function build(pages, footer) {
  const objects = [];
  const add = (body) => objects.push(body) - 1 + 1;
  const catalog = add(""), tree = add("");
  const encoding = add(`<< /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences ${DIFFERENCES} >>`);
  const regular = add(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding ${encoding} 0 R >>`);
  const bold = add(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding ${encoding} 0 R >>`);
  const kids = [];
  pages.forEach((ops, i) => {
    const page = new Canvas();
    page.ops = ops;
    page.line(M, H - 30, W - M, H - 30);
    page.text(M, H - 18, footer, { size: 7, color: "#7b8791" });
    page.text(W - M, H - 18, `${i + 1} / ${pages.length}`, { size: 7, color: "#7b8791", align: "right" });
    const data = deflateSync(Buffer.from(ops.join("\n"), "latin1"));
    const stream = add({ head: `<< /Length ${data.length} /Filter /FlateDecode >>`, data });
    kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >> /Contents ${stream} 0 R >>`));
  });
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  objects[tree - 1] = `<< /Type /Pages /Kids [${kids.map((k) => k + " 0 R").join(" ")}] /Count ${kids.length} >>`;
  const chunks = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let length = chunks[0].length;
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(length);
    const parts = typeof body === "string"
      ? [Buffer.from(`${i + 1} 0 obj\n${body}\nendobj\n`, "latin1")]
      : [Buffer.from(`${i + 1} 0 obj\n${body.head}\nstream\n`, "latin1"), body.data, Buffer.from("\nendstream\nendobj\n", "latin1")];
    for (const p of parts) { chunks.push(p); length += p.length; }
  });
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("")}`;
  chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${length}\n%%EOF\n`, "latin1"));
  return Buffer.concat(chunks);
}

export const METER_COLORS = ["#2f7fd8", "#20a37a", "#e2742b", "#8e5bd8", "#d94f70", "#00a5c8", "#b59a00", "#6b8e23"];

// report: result of settle(); meta: { language, currency, created, version }
export function settlementPdf(report, { language = "en", currency = "PLN", created = new Date().toISOString(), version = "" } = {}) {
  const t = (key, ...args) => translate(language, key, ...args);
  const kwh = (v, d = 1) => number(language, v, d) + " kWh";
  const pct = (v) => (v == null ? "—" : number(language, v * 100, 1) + " %");
  const cash = (v) => (v == null ? "—" : money(language, v, currency));
  const c = new Canvas();
  const tot = report.totals;
  const colorOf = (i) => METER_COLORS[i % METER_COLORS.length];

  c.text(M, c.y + 18, t("settlementReport"), { size: 18, bold: true });
  c.text(W - M, c.y + 8, "Energy Analyzer", { size: 8, bold: true, color: "#f2a516", align: "right" });
  c.text(W - M, c.y + 19, t("generated") + ": " + day(language, created.slice(0, 10)), { size: 7, color: "#7b8791", align: "right" });
  c.y += 34;
  const head = [report.number && t("invoiceNumber") + ": " + report.number, day(language, report.from) + " – " + day(language, report.to),
    report.issued && t("issued") + ": " + day(language, report.issued), t(report.kind === "seller" ? "kindSeller" : report.kind === "operator" ? "kindOperator" : "kindFull")].filter(Boolean);
  c.text(M, c.y, head.join("  ·  "), { size: 9, color: "#38444d" });
  c.y += 13;
  for (const line of c.wrap(t("subMeters") + ": " + report.meters.map((m) => m.name).join(", "), W - 2 * M, 9)) { c.text(M, c.y, line, { size: 9, color: "#38444d" }); c.y += 12; }
  c.y += 6;

  if (report.filterIncomplete) {
    for (const line of c.wrap(t("filterGap"), W - 2 * M, 9)) {
      c.text(M, c.y, line, { size: 9, color: "#ac5314" });
      c.y += 12;
    }
  }
  // Key figures.
  const tiles = [
    [t("invoiced"), kwh(tot.invoiced, 0)], [t("measured"), kwh(tot.measured, 0)], [t("explained"), pct(tot.share)], [t("unexplained"), kwh(tot.unexplained, 0)],
    ...(tot.amount == null ? [] : [[t("grossAmount"), cash(tot.amount)], [t("estimatedCost"), cash(tot.cost)], [t("costShare"), pct(tot.costShare)], [t("unitPrice"), tot.unitPrice == null ? "—" : cash(tot.unitPrice) + "/kWh"]]),
  ];
  const tw = (W - 2 * M - 3 * 8) / 4;
  tiles.forEach(([label, value], i) => {
    const x = M + (i % 4) * (tw + 8), y = c.y + Math.floor(i / 4) * 50;
    c.rect(x, y, tw, 42, i === 2 ? "#fff4dc" : "#f3f5f7");
    c.text(x + 8, y + 14, label, { size: 7.5, color: "#5b6873" });
    c.text(x + 8, y + 32, value, { size: 13, bold: true, color: i === 2 ? "#b36b00" : "#1f2a33" });
  });
  c.y += Math.ceil(tiles.length / 4) * 50 + 14;

  // Zones: invoiced energy split into sub-meters and the unexplained rest.
  c.ensure(40 + report.zones.length * 34);
  c.text(M, c.y, t("explainedByZone"), { size: 11, bold: true });
  c.y += 14;
  const scale = Math.max(1, ...report.zones.map((z) => Math.max(z.invoiced, z.measured)));
  const barX = M + 90, barW = W - M - barX - 110;
  for (const z of report.zones) {
    c.rect(M, c.y + 3, 6, 6, z.color);
    c.text(M + 10, c.y + 9, z.name, { size: 9, bold: true });
    c.rect(barX, c.y, (z.invoiced / scale) * barW, 14, "#e4e8ec");
    let x = barX;
    report.meters.forEach((m, i) => {
      const w = ((m.zones[z.name] ?? 0) / scale) * barW;
      c.rect(x, c.y, w, 14, colorOf(i));
      x += w;
    });
    if (z.invoiced) c.line(barX + (z.invoiced / scale) * barW, c.y - 3, barX + (z.invoiced / scale) * barW, c.y + 17, "#1f2a33", 1);
    c.text(W - M, c.y + 6, kwh(z.measured, 0) + " / " + kwh(z.invoiced, 0), { size: 8, align: "right" });
    c.text(W - M, c.y + 15, t("explained") + " " + pct(z.share), { size: 7.5, color: "#b36b00", align: "right" });
    c.y += 26;
  }
  let lx = barX;
  for (const [name, color] of [...report.meters.map((m, i) => [m.name, colorOf(i)]), [t("unexplained"), "#e4e8ec"]]) {
    const w = textWidth(name, 7.5) + 20;
    if (lx + w > W - M) { lx = barX; c.y += 11; }
    c.rect(lx, c.y - 6, 7, 7, color);
    c.text(lx + 10, c.y, name, { size: 7.5, color: "#38444d" });
    lx += w;
  }
  c.y += 16;

  const table = (columns, rows, { sum } = {}) => {
    const widths = columns.map((col) => col.w);
    const scaleW = (W - 2 * M) / widths.reduce((a, b) => a + b, 0);
    const xs = widths.reduce((acc, w, i) => [...acc, acc[i] + w * scaleW], [M]);
    const cell = (row, bold, color) => row.forEach((value, i) => {
      const right = i > 0, room = xs[i + 1] - xs[i] - (i ? 6 : columns[0].dot ? 14 : 6);
      const size = Math.max(5.5, Math.min(8, (8 * room) / Math.max(1, textWidth(value ?? "", 8, bold))));
      c.text(right ? xs[i + 1] - 4 : xs[i] + (columns[0].dot ? 12 : 4), c.y + 10, value ?? "", { size, bold, color, align: right ? "right" : "left" });
    });
    c.ensure(18 + rows.length * 15);
    c.rect(M, c.y, W - 2 * M, 15, "#eef1f4");
    cell(columns.map((col) => col.label), true, "#38444d");
    c.y += 15;
    rows.forEach((row, r) => {
      c.ensure(15);
      if (row.dot) c.rect(M + 3, c.y + 4, 6, 6, row.dot);
      cell(row.cells, sum && r === rows.length - 1);
      c.y += 15;
      c.line(M, c.y, W - M, c.y);
    });
    c.y += 14;
  };

  table(
    [{ label: t("zone"), w: 2, dot: true }, { label: t("invoiced"), w: 1.3 }, { label: t("production"), w: 1.3 }, { label: t("billedNet"), w: 1.3 },
      { label: t("measured"), w: 1.3 }, { label: t("remainingUsage"), w: 1.3 }, { label: t("explained"), w: 1 }],
    [...report.zones.map((z) => ({ dot: z.color, cells: [z.name, kwh(z.invoiced), kwh(z.production), kwh(z.billed), kwh(z.measured), kwh(z.unexplained), pct(z.share)] })),
      { cells: [t("total"), kwh(tot.invoiced), kwh(tot.production), kwh(tot.billed), kwh(tot.measured), kwh(tot.unexplained), pct(tot.share)] }],
    { sum: true },
  );
  table(
    [{ label: t("meter"), w: 3, dot: true }, { label: "kWh", w: 1.4 }, { label: t("share"), w: 1.2 }, { label: `${t("cost")} (${t("gross")})`, w: 1.8 }],
    [...report.meters.map((m, i) => ({ dot: colorOf(i), cells: [m.name, kwh(m.kwh), pct(m.share), cash(m.cost)] })),
      { cells: [t("estimatedCost"), kwh(tot.measured), pct(tot.share), cash(tot.cost)] },
      { cells: [t("fixedFeeTotal"), "", "", cash(tot.fixedFees)] },
      { cells: [t("remainingCost"), kwh(tot.unexplained), "", cash(tot.unexplainedCost)] }],
    { sum: true },
  );

  if (report.daily) {
    const { daily } = report;
    const amount = (v) => v == null ? "—" : number(language, v, 2);
    const stats = (s) => [amount(s?.min), amount(s?.average), amount(s?.max)];
    c.ensure(58);
    c.text(M, c.y, `${t("settlementDailyTitle")} (kWh)`, { size: 11, bold: true });
    c.y += 14;
    table(
      [{ label: t("zone"), w: 1.5 }, { label: t("dailyUsageSource"), w: 2.5 }, { label: t("minimum"), w: 1 },
        { label: t("average"), w: 1 }, { label: t("maximum"), w: 1 }, { label: t("dailyRemainder"), w: 1.7 }],
      [...daily.zones, { ...daily.total, name: t("total") }].flatMap((r) => [
        { cells: [r.name || t("noTariff"), t("subMeters"), ...stats(r.measured), "—"] },
        { cells: ["", t("settlementDailyEstimate"), ...stats(r.estimated), amount(r.remainderAverage)] },
      ]),
    );
    for (const line of c.wrap(t("settlementDailyHint", daily.measuredDays, daily.days), W - 2 * M, 8)) {
      c.ensure(12);
      c.text(M, c.y, line, { size: 8, color: "#38444d" });
      c.y += 12;
    }
  }

  // Timeline of sub-meter consumption.
  if (report.buckets.length) {
    const height = 140;
    c.ensure(height + 56);
    c.y += 6;
    c.text(M, c.y, t("timeline"), { size: 11, bold: true });
    c.y += 10;
    const extent = sign => Math.max(0,...report.buckets.map(b=>b.meters.reduce((sum,v)=>sum+Math.max(0,sign*v),0)));
    const top = c.y, max = Math.max(.001,extent(1)), min = -extent(-1);
    const zero = top + height * max / (max-min);
    const chartX = M + 34, chartW = W - M - chartX, step = chartW / report.buckets.length, bw = Math.max(1, step * 0.72);
    for (const k of [0, 0.5, 1]) {
      const y = top + height - k * height;
      c.line(chartX, y, W - M, y, k ? "#e4e8ec" : "#9aa7b1");
      c.text(chartX - 4, y + 3, number(language, min+(max-min)*k, max * k >= 10 ? 0 : 1), { size: 6.5, color: "#7b8791", align: "right" });
    }
    c.text(M, top - 2, "kWh", { size: 6.5, color: "#7b8791" });
    const every = Math.ceil(report.buckets.length / 16);
    report.buckets.forEach((b, i) => {
      let y = zero, bottom = zero;
      b.meters.forEach((v, j) => {
        const h = Math.abs(v) / (max-min) * height;
        c.rect(chartX + i * step + (step - bw) / 2, v<0 ? bottom : y - h, bw, h, colorOf(j));
        if(v<0) bottom+=h; else y -= h;
      });
      if (i % every === 0) c.text(chartX + i * step + step / 2, top + height + 9, b.label, { size: 6, color: "#7b8791", align: "center" });
    });
    c.y = top + height + 22;
  }

  if (report.adjusted) {
    const stamp = new Intl.DateTimeFormat(language,{timeZone:report.adjusted.timeZone,dateStyle:"short",timeStyle:"short"});
    c.ensure(64);
    c.text(M,c.y,t("appliedCorrections"),{size:11,bold:true});
    c.y+=15;
    for (const rule of report.adjusted.corrections) {
      const cost = report.kind==="seller" ? rule.seller : report.kind==="operator" ? rule.operator : rule.seller+rule.operator;
      const interval = stamp.format(rule.start)+(rule.to?" – "+stamp.format(rule.end):"");
      c.ensure(48);
      c.paragraph(rule.name+" · "+rule.meter+" · "+interval);
      c.paragraph(rule.zones.map(z=>(z.name||t("noTariff"))+" "+kwh(z.kwh,3)).join(" · ")+
        "  /  "+t("total")+" "+(rule.estimated?"~ ":"")+kwh(rule.kwh,3)+" · "+t("correctionImpact")+" "+cash(cost)+
        (rule.overlap?" · "+t("alreadyExcluded"):!rule.zones.length?" · "+t("noReadings"):""));
    }
    const changes = report.adjusted.buckets.flatMap(b=>b.changes??[]);
    const sum = key => number(language,changes.reduce((n,r)=>n+r[key],0),3)+" kWh";
    c.paragraph(t("excludedKwh")+" "+sum("excluded")+" · "+t("adjustEnergy")+" "+sum("adjustment"));
    if(changes.some(x=>x.estimated)) c.paragraph(t("prorated"));
  }
  if (report.coverage < 0.98) c.paragraph(t("coverage", number(language, report.coverage * 100, 0) + " %"), { color: "#b36b00" });
  c.paragraph(t("reportNote"));
  if (report.note) c.paragraph(report.note, { color: "#38444d" });
  return build(c.pages, `Energy Analyzer ${version} · ${t("settlementReport")} ${report.number || ""}`.trim());
}
