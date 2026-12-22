// Turns extracted invoice text into a standardised invoice draft. Heuristic; the user reviews the result.
import { pdfText } from "./pdf.mjs";
import { lineValues } from "./tariff.mjs";

const NUMBER = /^[-−]?\d{1,3}(?:[  .]\d{3})*(?:[.,]\d+)?$|^[-−]?\d+(?:[.,]\d+)?$/;
const parseNumber = (s) => {
  let v = String(s).replace(/[  ]/g, "").replace("−", "-");
  if (/,\d+$/.test(v)) v = v.replace(/\./g, "").replace(",", ".");
  else if (/^\-?\d{1,3}(\.\d{3})+$/.test(v)) v = v.replace(/\./g, "");
  return Number(v);
};
const isNumber = (s) => NUMBER.test(String(s).replace(/\s*(zł|zl|pln|eur|€|%)$/i, "").trim());
const num = (s) => parseNumber(String(s).replace(/\s*(zł|zl|pln|eur|€|%)$/i, "").trim());

const SELLER = /sprzeda[żz]y? energii|energy (supply|sale)|stromlieferung|energielieferung|suministro de energ|fourniture d.?[ée]nergie|vendita (di )?energia|fornecimento de energia/i;
const OPERATOR = /dystrybucj|distribution|netznutzung|netzentgelt|distribuci[óo]n|acheminement|trasporto|distribui[çc][ãa]o|redes/i;
const HEADER_PRICE = /cena|stawka|price|rate|preis|precio|prix|prezzo|pre[çc]o/i;
const HEADER_QTY = /ilo[śs][ćc]|quantit|menge|cantidad|quantidade/i;
const TOTAL = /^(razem|suma|total|gesamt|summe|totale)\b/i;
const OFFPEAK = /pozaszczyt|nocn|night|off.?peak|nacht|niedertarif|nt\b|valle|creuses|fuori punta|vazio/i;
const PEAK = /szczyt|dzienn|day|peak|tag|hochtarif|ht\b|punta|pleines|fora de vazio|cheia/i;
const ALLDAY = /całodob|calodob|all.?day|ganzt|todo el d|toute la journ|tutto il giorno|todo o dia/i;
const FEE_UNIT = /^(mc|m-c|m-ce|msc|mies|miesi|month|mon|monat|mes|mois|mese|m[êe]s)/i;
const DAY_UNIT = /^(d|dni|dzie|day|tag|d[íi]a|jour|giorn|dia)/i;
const ENERGY = /energi[ae] czynn|energia elektryczna|active energy|energy|wirkarbeit|energ[íi]a activa|[ée]nergie active|energia attiva|energia ativa/i;

const zoneHint = (s) => (OFFPEAK.test(s) ? "offpeak" : PEAK.test(s) ? "peak" : ALLDAY.test(s) ? "all" : "");
const isoDate = (s) => {
  const m = /(\d{4})-(\d{2})-(\d{2})|(\d{2})[./-](\d{2})[./-](\d{4})/.exec(s);
  return !m ? "" : m[1] ? `${m[1]}-${m[2]}-${m[3]}` : `${m[6]}-${m[5]}-${m[4]}`;
};
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

function parseRow(cells, section) {
  const [first, ...rest] = cells.map((c) => c.text);
  if (/^\d+\.$/.test(first) && rest.length) return parseRow(cells.slice(1), section);
  if (isNumber(first)) return null;
  if (!rest.length) return { group: first };
  const unitIndex = rest.findIndex((x) => !isNumber(x));
  if (unitIndex !== 1) return null;
  const unit = rest[1];
  const values = rest.slice(2).filter(isNumber).map(num);
  if (values.length < 2) return null;
  const quantity = num(rest[0]);
  // Expected order: price, net, VAT %, VAT amount, gross. Without a price column, derive it.
  let [price, net, vat] = values;
  if (values.length === 4) { [net, vat] = values; price = quantity ? net / quantity : 0; }
  const type = FEE_UNIT.test(unit) || DAY_UNIT.test(unit) ? "fee" : section === "seller" && ENERGY.test(first) ? "energy" : "charge";
  return { name: first, unit, quantity, price, net, vat: vat ?? 0, type, per: DAY_UNIT.test(unit) ? "day" : "month" };
}

export function parseInvoiceLines(pages) {
  const lines = pages.flat();
  const text = lines.map((l) => l.map((c) => c.text).join(" ")).join("\n");
  const result = { number: "", from: "", to: "", amount: null, kind: "full", zones: [], lines: [] };

  // Invoice number: value next to the label or below it.
  for (let i = 0; i < lines.length && !result.number; i++) {
    const k = lines[i].findIndex((c) => /numer faktury|faktura (vat )?nr|nr faktury|invoice (no|number)|rechnungsnummer|n[º°]?\s*de factura|num[ée]ro de facture|numero fattura|n[úu]mero da fatura/i.test(c.text));
    if (k < 0) continue;
    const inline = lines[i][k].text.split(/[:]\s*/)[1] || lines[i][k + 1]?.text;
    const below = lines.slice(i + 1, i + 4).flat().find((c) => Math.abs(c.x - lines[i][k].x) < 30 && /\d/.test(c.text));
    const value = (inline && /\d/.test(inline) ? inline : below?.text) ?? "";
    if (/\d/.test(value)) result.number = value.slice(0, 60);
  }
  const period = /(\d{2}[./-]\d{2}[./-]\d{4}|\d{4}-\d{2}-\d{2})\s*(?:[-–—]|do|to|bis|al|au|a)\s*(\d{2}[./-]\d{2}[./-]\d{4}|\d{4}-\d{2}-\d{2})/i.exec(text);
  if (period) { result.from = isoDate(period[1]); result.to = isoDate(period[2]); }

  let section = "", table = false, group = "", readings = false;
  const sections = new Set();
  for (const cells of lines) {
    const joined = cells.map((c) => c.text).join(" ");
    if (cells.length === 1 && !/\d/.test(joined)) {
      if (SELLER.test(joined)) { section = "seller"; table = false; group = ""; }
      else if (OPERATOR.test(joined)) { section = "operator"; table = false; group = ""; }
    }
    // Meter readings: consumption per zone, e.g. "Licznik ... (pobór)" followed by zone rows.
    if (/licznik|meter|zähler|contador|compteur|contatore/i.test(joined) && cells.length === 1) {
      readings = /pob[óo]r|consum|bezug|import|prelievo|consommation/i.test(joined) || !/oddan|export|einspeis|injec|immiss|produc/i.test(joined) && !result.zones.length;
      continue;
    }
    if (readings) {
      const hint = zoneHint(cells[0].text);
      const last = cells.at(-1).text;
      if (hint && cells.length > 1 && isNumber(last)) { result.zones.push({ label: cells[0].text, hint, kwh: num(last) }); continue; }
      readings = false;
    }
    if (cells.some((c) => HEADER_PRICE.test(c.text)) && cells.some((c) => HEADER_QTY.test(c.text))) { table = true; group = ""; continue; }
    if (!table) continue;
    if (TOTAL.test(cells[0].text)) { table = false; continue; }
    const row = parseRow(cells, section);
    if (!row) continue;
    if (row.group) { group = row.group; continue; }
    const hint = zoneHint(row.name);
    const zoned = group && hint;
    const line = {
      name: zoned ? group : row.name,
      by: section || "operator",
      type: zoned && row.type === "fee" ? "charge" : row.type,
      zoneLabel: zoned ? row.name : "",
      zoneHint: zoned ? hint : "",
      quantity: row.quantity,
      unit: row.unit,
      price: round(row.price, 6),
      vat: row.vat,
      per: row.per,
    };
    if (zoned && section === "seller" && ENERGY.test(group)) line.type = "energy";
    if (!zoned) group = "";
    sections.add(line.by);
    result.lines.push(line);
  }
  if (sections.size === 1) result.kind = [...sections][0];
  if (!result.zones.length) {
    // Fall back to quantities of energy lines per zone.
    const source = result.lines.filter((l) => l.zoneHint && /kwh/i.test(l.unit));
    const first = source[0]?.name;
    for (const l of source.filter((x) => x.name === first)) result.zones.push({ label: l.zoneLabel, hint: l.zoneHint, kwh: l.quantity });
  }
  if (result.lines.length) result.amount = round(result.lines.reduce((sum, l) => sum + lineValues(l).gross, 0));
  else {
    const due = /(do zap[łl]aty|amount due|total due|zu zahlen|a pagar|[àa] payer|da pagare|total)\D{0,20}([\d  .,]+\d)/i.exec(text);
    if (due) result.amount = num(due[2].trim());
  }
  return result;
}

export function parseInvoicePdf(bytes) {
  const pages = pdfText(bytes);
  const result = parseInvoiceLines(pages);
  if (!result.lines.length && !result.from && !result.amount)
    throw new Error("No invoice data found. The PDF may be scanned; enter the values manually.");
  return result;
}
