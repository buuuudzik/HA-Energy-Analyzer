import { normalizeRule } from "./filters.mjs";
export const CURRENT = 1;
const ID = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ENTITY = /^[a-z_]+\.[a-z0-9_]+$/;
const COLOR = /^#[0-9a-f]{6}$/i;

function powerSources(m) {
  const result = {}, used = new Set();
  for (const kind of ["power", "reactive"]) {
    const ids = list(m[kind], kind, 3);
    if (kind === "power" && m.powerDifference === true) {
      if (ids.length !== 2) fail("Expected two sensors for A − B");
      result.powerDifference = true;
    } else if (!ids.length) continue;
    else if (ids.length !== 1 && ids.length !== 3) fail("Expected one or three power sensors");
    for (const id of ids) {
      if (typeof id !== "string" || !/^sensor\.[a-z0-9_]+$/.test(id) || id === m.entity || used.has(id))
        fail("Invalid or duplicate power sensor");
      used.add(id);
    }
    result[kind] = [...ids];
  }
  if (result.power && m.filterId && m.filterPower === false) result.filterPower = false;
  if (result.reactive && m.reverseQ === true) result.reverseQ = true;
  return result;
}

function meterSource(m, i) {
  if (m.virtual == null)
    return {entity: ENTITY.test(m.entity ?? "") ? m.entity : fail("Meter " + (m.name ?? i + 1) + " needs an energy entity.")};
  const {key, source, watts} = m.virtual;
  if (typeof key !== "string" || key.length > 48 || !/^[a-z0-9]+(?:_[a-z0-9]+)*$/.test(key)) fail("Invalid virtual meter key.");
  if (typeof source !== "string" || !/^[a-z][a-z0-9_]*\.[a-z0-9_]+$/.test(source) || source.startsWith("sensor.energy_analyzer_"))
    fail("Invalid virtual meter source.");
  return {
    entity: `sensor.energy_analyzer_${key}_energy`,
    virtual: {key, source, watts: number(watts, "Power (W)", 0.001, 1e9)},
  };
}

export const defaults = () => ({
  version: CURRENT,
  language: "auto",
  currency: "PLN",
  widgetsAdminOnly: false,
  holidays: { country: "PL", custom: [] },
  tariffs: [],
  filters: [],
  meters: [],
  sums: [],
  invoices: [],
  settlements: [],
});

const fail = (message) => { throw new Error(message); };
const text = (value, field, max = 60) => {
  const result = String(value ?? "").trim();
  if (!result) fail(field + " is required.");
  if (result.length > max) fail(field + " is too long.");
  return result;
};
const id = (value, field) => (ID.test(value ?? "") ? value : fail(field + " has an invalid identifier."));
const number = (value, field, min, max) => {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value.replace(",", ".")) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max) fail(field + ` must be between ${min} and ${max}.`);
  return n;
};
const integer = (value, field, min, max) => {
  const n = number(value, field, min, max);
  return Number.isInteger(n) ? n : fail(field + " must be a whole number.");
};
const date = (value, field, optional = true) => {
  if (optional && (value == null || value === "")) return "";
  return DATE.test(value ?? "") && !Number.isNaN(Date.parse(value)) ? value : fail(field + " must be a date (YYYY-MM-DD).");
};
const list = (value, field, max) => {
  if (value == null) return [];
  if (!Array.isArray(value)) fail(field + " must be a list.");
  if (value.length > max) fail(field + ` allows at most ${max} items.`);
  return value;
};
const unique = (items, key, field) => {
  const seen = new Set();
  for (const item of items) {
    const value = String(item[key]).toLowerCase();
    if (seen.has(value)) fail(field + " must be unique: " + item[key]);
    seen.add(value);
  }
  return items;
};
const subset = (value, allowed, field) => {
  const items = [...new Set(list(value, field, allowed.length).map(Number))].sort((a, b) => a - b);
  if (items.some((x) => !allowed.includes(x))) fail(field + " contains an invalid value.");
  return items;
};

const supplier = (value) => (value === "seller" ? "seller" : "operator");
export const LINE_TYPES = ["energy", "charge", "fee"];

function tariff(t, index) {
  const label = "Tariff " + (index + 1);
  const zones = unique(list(t.zones, label + " zones", 8).map((z, i) => ({
    id: id(z.id, label + " zone " + (i + 1)),
    name: text(z.name, label + " zone name", 40),
    color: COLOR.test(z.color ?? "") ? z.color : "#f2a516",
    price: number(z.price ?? 0, label + " zone price", 0, 1000),
  })), "id", label + " zone identifiers");
  unique(zones, "name", label + " zone names");
  if (!zones.length) fail(label + " needs at least one zone.");
  const ids = zones.map((z) => z.id);
  const rules = list(t.rules, label + " rules", 48).map((r) => {
    const rule = {
      zone: ids.includes(r.zone) ? r.zone : fail(label + " rule uses an unknown zone."),
      days: subset(r.days, [1, 2, 3, 4, 5, 6, 7, 8], label + " rule days"),
      from: integer(r.from, label + " rule start hour", 0, 23),
      to: integer(r.to, label + " rule end hour", 1, 24),
      months: subset(r.months, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], label + " rule months"),
    };
    if (!rule.days.length) fail(label + " rule needs at least one day.");
    return rule;
  });
  const validFrom = date(t.validFrom, label + " start"), validTo = date(t.validTo, label + " end");
  if (validFrom && validTo && validTo < validFrom) fail(label + " ends before it starts.");
  return {
    id: id(t.id, label),
    name: text(t.name, label + " name"),
    validFrom,
    validTo,
    zones,
    rules,
    defaultZone: ids.includes(t.defaultZone) ? t.defaultZone : ids[0],
    vat: number(t.vat ?? 0, label + " VAT", 0, 100),
    charges: list(t.charges, label + " charges", 30).map((c) => ({
      name: text(c.name, label + " charge name"),
      by: supplier(c.by),
      price: number(c.price ?? 0, label + " charge price", 0, 1000),
      zones: Object.fromEntries(Object.entries(c.zones ?? {}).filter(([k, v]) => ids.includes(k) && v !== "" && v != null)
        .map(([k, v]) => [k, number(v, label + " charge price", 0, 1000)])),
    })),
    fees: list(t.fees, label + " fees", 20).map((f) => ({
      name: text(f.name, label + " fee name"),
      by: supplier(f.by),
      amount: number(f.amount ?? 0, label + " fee amount", 0, 1e6),
      per: ["month", "day", "year"].includes(f.per) ? f.per : fail(label + " fee period is invalid."),
    })),
  };
}

function adjustment(a) {
  const minute = value => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ||
        !Number.isFinite(Date.parse(value + "Z")) || new Date(value + "Z").toISOString().slice(0,16) !== value)
      fail("Invalid adjustment date/time.");
    return value;
  };
  const scopes = [...new Set(list(a.scopes, "Adjustment scope", 3))];
  if (!scopes.length || scopes.some(s => typeof s !== "string" || !/^(analysis|(?:invoices|settlements)(?::[a-zA-Z0-9][a-zA-Z0-9_-]{0,39})?)$/.test(s))) fail("Invalid adjustment scope.");
  const item = { name: text(a.name, "Adjustment name", 100), from: minute(a.from), scopes };
  if (a.to != null) {
    if (minute(a.to) <= item.from) fail("Exclusion must end after it starts.");
    return { ...item, to: a.to };
  }
  const kwh = number(a.kwh, "Adjustment kWh", -1e7, 1e7);
  if (!kwh) fail("Adjustment must be nonzero.");
  return { ...item, zone: text(a.zone, "Adjustment zone", 40), kwh };
}

export function validate(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("Configuration must be an object.");
  const base = defaults();
  const holidays = input.holidays ?? base.holidays;
  const config = {
    version: CURRENT,
    language: ["auto", "en-US", "pl-PL", "de-DE", "es-ES", "fr-FR", "it-IT", "pt-PT"].includes(input.language) ? input.language : "auto",
    currency: /^[A-Za-z]{3}$/.test(input.currency ?? "") ? input.currency.toUpperCase() : base.currency,
    widgetsAdminOnly: input.widgetsAdminOnly === true,
    holidays: {
      country: ["PL", "none"].includes(holidays.country) ? holidays.country : "none",
      custom: [...new Set(list(holidays.custom, "Holidays", 400).map((d) => date(d, "Holiday", false)))].sort(),
    },
  };
  config.tariffs = unique(list(input.tariffs, "Tariffs", 100).map(tariff), "id", "Tariff identifiers");
  const tariffIds = new Set(config.tariffs.map((t) => t.id));
  config.filters = list(input.filters, "Filters", 50).map(f => ({
    id:id(f.id,"Filter"), name:text(f.name,"Filter name"), rule:normalizeRule(f.rule)
  }));
  unique(config.filters,"id","Filter IDs");
  unique(config.filters,"name","Filter names");
  function binding(item) {
    if (!item.filterId) return {};
    if (!config.filters.some(f => f.id === item.filterId)) fail("Unknown filter");
    return {filterId:item.filterId};
  }
  config.meters = list(input.meters, "Meters", 50).map((m, i) => ({
    ...binding(m),
    id: id(m.id, "Meter " + (i + 1)),
    name: text(m.name, "Meter name"),
    ...meterSource(m, i),
    ...powerSources(m),
    billingDay: integer(m.billingDay ?? 1, "Billing day", 1, 28),
    adjustments: list(m.adjustments, "Adjustments", 200).map(adjustment),
    tariffs: list(m.tariffs, "Meter tariffs", 100).filter((t) => tariffIds.has(t)),
  }));
  unique(config.meters.filter(m => m.virtual), "entity", "Virtual meters");
  const meterIds = new Set(config.meters.map((m) => m.id));
  config.sums = list(input.sums, "Sums", 50).map((s, i) => {
    const meters = [...new Set(list(s.meters, "Sum meters", 50))].filter((m) => meterIds.has(m));
    if (!meters.length) fail("Sum " + (s.name ?? i + 1) + " needs at least one meter.");
    return { ...binding(s), id: id(s.id, "Sum " + (i + 1)), name: text(s.name, "Sum name"), meters, billingDay: integer(s.billingDay ?? 1, "Billing day", 1, 28) };
  });
  unique([...config.meters, ...config.sums], "id", "Meter and sum identifiers");
  const targets = new Set([...meterIds, ...config.sums.map((s) => s.id)]);
  config.invoices = unique(list(input.invoices, "Invoices", 2000).map((v, i) => {
    const label = "Invoice " + (i + 1);
    const from = date(v.from, label + " start", false), to = date(v.to, label + " end", false);
    if (to < from) fail(label + " ends before it starts.");
    const zones = Object.entries(v.zones ?? {});
    if (zones.length > 8) fail(label + " allows at most 8 zones.");
    return {
      id: id(v.id, label),
      target: targets.has(v.target) ? v.target : fail(label + " refers to an unknown meter."),
      number: v.number ? text(v.number, label + " number", 60) : "",
      from,
      to,
      kind: ["full", "seller", "operator"].includes(v.kind) ? v.kind : "full",
      zones: Object.fromEntries(zones.map(([k, x]) => [text(k, label + " zone", 40), number(x, label + " kWh", 0, 1e7)])),
      lines: list(v.lines, label + " lines", 60).map((l) => ({
        name: text(l.name, label + " line name", 80),
        by: supplier(l.by),
        type: LINE_TYPES.includes(l.type) ? l.type : "charge",
        zone: l.zone ? text(l.zone, label + " line zone", 40) : "",
        quantity: number(l.quantity ?? 0, label + " line quantity", -1e7, 1e7),
        unit: l.unit ? text(l.unit, label + " line unit", 12) : (l.type === "fee" ? "mc" : "kWh"),
        price: number(l.price ?? 0, label + " line price", -1e6, 1e6),
        vat: number(l.vat ?? 0, label + " line VAT", 0, 100),
      })),
      amount: v.amount == null || v.amount === "" ? null : number(v.amount, label + " amount", 0, 1e8),
      note: v.note ? text(v.note, label + " note", 300) : "",
    };
  }), "id", "Invoice identifiers").sort((a, b) => b.from.localeCompare(a.from));
  config.settlements = unique(list(input.settlements, "Settlements", 1000).map((s, i) => {
    const label = "Settlement " + (i + 1);
    const from = date(s.from, label + " start", false), to = date(s.to, label + " end", false);
    if (to < from) fail(label + " ends before it starts.");
    const zones = unique(list(s.zones, label + " zones", 8).map((z) => ({
      name: text(z.name, label + " zone", 40),
      kwh: number(z.kwh ?? 0, label + " kWh", 0, 1e7),
      production: number(z.production || 0, label + " production", 0, 1e7),
    })), "name", label + " zones");
    if (!zones.length) fail(label + " needs at least one zone.");
    const meters = [...new Set(list(s.meters, label + " meters", 50))].filter((m) => meterIds.has(m));
    if (!meters.length) fail(label + " needs at least one meter.");
    return {
      id: id(s.id, label),
      number: s.number ? text(s.number, label + " number", 60) : "",
      issued: date(s.issued, label + " issue date"),
      from,
      to,
      kind: ["full", "seller", "operator"].includes(s.kind) ? s.kind : "full",
      zones,
      meters,
      amount: s.amount == null || s.amount === "" ? null : number(s.amount, label + " amount", 0, 1e8),
      fixedFees: s.fixedFees == null || s.fixedFees === "" ? null : number(s.fixedFees, label + " fixed fees", 0, 1e8),
      note: s.note ? text(s.note, label + " note", 300) : "",
    };
  }), "id", "Settlement identifiers").sort((a, b) => b.from.localeCompare(a.from));
  // Never reuse a document-specific adjustment after deleting its document.
  const destinations = new Set(["analysis", "invoices", "settlements",
    ...config.invoices.map(v => "invoices:" + v.id), ...config.settlements.map(s => "settlements:" + s.id)]);
  for (const meter of config.meters) {
    for (const a of meter.adjustments) a.scopes = a.scopes.filter(s => destinations.has(s));
    meter.adjustments = meter.adjustments.filter(a => a.scopes.length);
  }
  return config;
}

// Accept either a raw configuration or an exported backup.
export function fromBackup(data) {
  if (data?.app === "energy_analyzer" && data.config) return validate(data.config);
  return validate(data);
}
