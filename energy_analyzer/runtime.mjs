import { analyzePower, scale } from "./power.mjs";
import { liveFilter, lookback, needsAttributes, dependencies, timeline, filteredHours } from "./filters.mjs";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { defaults, fromBackup, validate } from "./config.mjs";
import { appliesTo, wallMinute, analyze, chargePrice, compareInvoice, HOUR, invoiceAmount, tariffFor, holidayList, keyOf, parts, resolveRange, round, settle, settlementFixedFees, variableCost, VIEWS } from "./tariff.mjs";
import { settlementPdf } from "./report-pdf.mjs";
import { demoConfig, label as demoLabel } from "./web/templates.js";

export const VERSION = "0.7.1";
const FIVE_MINUTES = HOUR / 12;
const ENERGY_UNITS = ["Wh", "kWh", "MWh", "GWh"];
const DEMO = [
  ["demo.house_energy", "Demo · House"],
  ["demo.heat_pump_energy", "Demo · Heat pump"],
  ["demo.garage_energy", "Demo · Garage"],
];

function hash(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}
const noise = (t, seed) => {
  const x = Math.sin((t / HOUR) * 12.9898 + seed) * 43758.5453;
  return x - Math.floor(x);
};

// Deterministic synthetic hourly readings for the demo meters.
export function demoSeries(entity, start, end, timeZone) {
  const seed = hash(entity) % 1000;
  const hours = [];
  for (let t = Math.floor(start / HOUR) * HOUR; t < end; t += HOUR) {
    const { hour, month, weekday } = parts(t, timeZone);
    const winter = [11, 12, 1, 2, 3].includes(month) ? 1.7 : [4, 10].includes(month) ? 1 : 0.35;
    const r = noise(t, seed);
    let kwh;
    if (entity.includes("heat_pump"))
      kwh = winter * (hour >= 22 || hour < 6 ? 1.3 : hour >= 13 && hour < 15 ? 1.1 : 0.35) * (0.75 + r * 0.5);
    else if (entity.includes("garage"))
      kwh = hour >= 23 || hour < 4 ? (noise(Math.floor(t / 86400000), seed) > 0.55 ? 3.4 : 0.05) : 0.04 + r * 0.04;
    else {
      const evening = hour >= 17 && hour < 22 ? 0.85 : 0, morning = hour >= 6 && hour < 8 ? 0.45 : 0;
      kwh = (0.18 + evening + morning + (weekday >= 6 && hour >= 10 && hour < 16 ? 0.4 : 0)) * (0.7 + r * 0.6);
    }
    const share = Math.min(1, (end - t) / HOUR);
    hours.push({ t, kwh: Math.round(kwh * share * 1000) / 1000 });
  }
  return hours;
}

const stamp = (value) => (typeof value === "number" ? (value < 1e11 ? value * 1000 : value) : Date.parse(value));

export function createRuntime({ ha, file, now = () => Date.now(), timeZone: fixedZone, write = writeFile, move = rename, read = readFile, remove = unlink, makeDir = mkdir }) {
  const reportDir = join(dirname(file), "reports"), reportIndex = join(reportDir, "index.json");
  let config = defaults(), configError = false;
  let connected = false, problem = "", disconnect, haVersion = "";
  let timeZone = fixedZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  let queue = Promise.resolve();
  const cache = new Map();
  let entityCache = { at: 0, list: [] };

  function enqueue(task) {
    const done = queue.then(task);
    queue = done.catch((e) => console.error(e.message));
    return done;
  }
  async function persist(c = config) {
    await write(file + ".tmp", JSON.stringify({ version: VERSION, config: c }), { mode: 0o600 });
    await move(file + ".tmp", file);
  }

  async function statistics(entity, start, end, period) {
    const read = () => recorder(() => ha.call("recorder/statistics_during_period", {
      start_time: new Date(start).toISOString(),
      end_time: new Date(end).toISOString(),
      statistic_ids: [entity],
      period,
      types: ["change"],
      units: { energy: "kWh" },
    }));
    const result = await read().catch(error => {
      if (!/connection closed/i.test(error.message)) throw error;
      return read();
    });
    return (result?.[entity] ?? [])
      .filter((row) => row.change != null)
      .map((row) => ({ t: stamp(row.start), kwh: Number(row.change) }))
      .filter((row) => Number.isFinite(row.t) && Number.isFinite(row.kwh));
  }

  async function fetchSeries(entity, start, end) {
    const current = now();
    if (entity.startsWith("demo.")) return demoSeries(entity, start, Math.min(end, current), timeZone);
    if (start >= current) return [];
    const hours = new Map();
    for (const row of await statistics(entity, start, end, "hour")) hours.set(row.t, row);
    // The last hour is compiled only after it ends, so 5-minute statistics fill the gap.
    if (end > current - 3 * HOUR) {
      const tail = Math.max(start, Math.max(...hours.keys(), 0) + HOUR);
      const until = Math.min(end, current);
      if (tail < until) {
        const samples = new Map();
        for (const row of await statistics(entity, tail, until, "5minute")) {
          const t = Math.floor(row.t / HOUR) * HOUR;
          if (t < tail - HOUR || hours.has(t)) continue;
          if (!samples.has(t)) samples.set(t, new Map());
          samples.get(t).set(row.t, row.kwh);
        }
        for (const [t, readings] of samples) {
          const kwh = [...readings.values()].reduce((sum, value) => sum + value, 0);
          const complete = t + HOUR <= until && Array.from({ length: 12 }, (_, i) => t + i * FIVE_MINUTES)
            .every((slot) => readings.has(slot));
          hours.set(t, { t, kwh, complete, samples: [...readings].map(([t,kwh]) => ({t,kwh})) });
        }
      }
    }
    return [...hours.values()].sort((a, b) => a.t - b.t);
  }

  function series(entity, start, end) {
    const key = entity + "|" + start + "|" + end;
    const ttl = end < now() - 2 * HOUR ? 3600000 : 60000;
    return cached(key,ttl,()=>fetchSeries(entity,start,end));
  }

  function ruleFor(item) {
    return config.filters.find(f => f.id === item.filterId)?.rule;
  }
  function sources(t) {
    return [...new Set([...t.meters.flatMap(m => m.virtual ? [m.entity, m.virtual.source] : [m.entity]), ...[...t.meters,t].map(ruleFor).filter(Boolean).flatMap(dependencies)])];
  }
  // Bound recorder work across concurrent dashboard, panel and settlement requests.
  const pending = [];
  let active = 0;
  async function recorder(task) {
    if (active >= 2) await new Promise(resolve => pending.push(resolve));
    else active++;
    try {
      await ha.waitForConnection?.();
      return await task();
    } finally {
      if (pending.length) pending.shift()();
      else active--;
    }
  }

  function cached(key, ttl, load) {
    const hit = cache.get(key);
    if (hit && now()-hit.at < ttl) return hit.promise;
    const promise = load();
    if (cache.size >= 300) cache.delete(cache.keys().next().value);
    cache.set(key,{at:now(),promise});
    const discard = () => { if (cache.get(key)?.promise === promise) cache.delete(key); };
    // Share in-flight work but do not retain huge arrays of rapidly flipping states.
    promise.then(rows => { if (rows.length > 10000) discard(); }, discard);
    return promise;
  }

  async function historyFor(rule, range) {
    const start = range.start, end = Math.min(range.end,now());
    if (start >= end) return [];
    const key = JSON.stringify([rule,start,range.end]);
    return cached(key, 60000, async () => {
      const ids = dependencies(rule), back = lookback(rule);
      const attributes = needsAttributes(rule);
      const spans = [];
      // Age rules must retain the actual last update, not a synthetic daily snapshot.
      const carry = new Map();
      const first = start-back;
      let window = (attributes ? 6 : 24)*HOUR;
      let retries = 3;
      async function read(from, to, retry = true) {
        let history;
        try {
          history = await recorder(() => ha.call("history/history_during_period", {
            entity_ids:ids, start_time:new Date(back && from !== first ? from-1 : from).toISOString(), end_time:new Date(to).toISOString(),
            significant_changes_only:false, minimal_response:false, no_attributes:!attributes,
            include_start_time_state:!back || from === first
          }));
        } catch (error) {
          if (!/connection closed|timeout/i.test(error.message) || retries-- <= 0) throw error;
          if (to-from <= HOUR) {
            if (!retry) throw error;
            return read(from,to,false);
          }
          // Resume only the failed interval with a smaller response.
          const middle = from + Math.floor((to-from)/2);
          window = Math.min(window,middle-from);
          const left = await read(from,middle);
          return left.concat(await read(middle,to));
        }
        if (back) {
          for (const id of ids) {
            const rows = history[id] ?? [];
            if (carry.has(id)) history[id] = [carry.get(id),...rows];
            if (rows.length) carry.set(id,rows.at(-1));
          }
        }
        return to <= start ? [] : timeline(rule,history,Math.max(start,from),to);
      }
      for (let from=first; from<end;) {
        const to = Math.min(end,from+window);
        const part = !back && to < now()-HOUR
          ? await cached(JSON.stringify(["span",rule,from,to]),3600000,()=>read(from,to))
          : await read(from,to);
        for (const span of part) {
          if (spans.at(-1)?.value === span.value) spans.at(-1).end = span.end;
          else spans.push({...span});
        }
        from = to;
      }
      return spans;
    });
  }
  async function meterSeries(meter, range, scope, sumRule) {
    const rules = [ruleFor(meter),sumRule].filter(Boolean);
    const spans = rules.length ? await historyFor(rules.length === 1 ? rules[0] : {mode:"all",rules},range) : null;
    const reading = await rawSeries(meter,range,scope,spans);
    if (!spans) return reading;
    return {meter, hours:filteredHours(reading.hours,spans,range.end), incomplete:spans.some(s => s.value === null)};
  }
  async function rawSeries(meter, range, scope, spans) {
    const hours = await series(meter.entity, range.start, range.end);
    if ((!spans && !meter.adjustments?.length) || meter.entity.startsWith("demo.")) return { meter, hours };
    const boundaries = new Set();
    for (const span of spans ?? []) {
      if (span.t % HOUR) boundaries.add(Math.floor(span.t/HOUR)*HOUR);
    }
    for (const a of meter.adjustments ?? []) {
      if (!a.to || !appliesTo(a, scope)) continue;
      for (const value of [a.from, a.to]) {
        const ms = wallMinute(value, timeZone);
        if (ms % HOUR && ms >= range.start && ms < range.end) boundaries.add(Math.floor(ms / HOUR) * HOUR);
      }
    }
    // Batch boundary hours, but never read more than a week of detail at once.
    const needed = hours.filter(row => boundaries.has(row.t) && !row.samples);
    const byHour = new Map();
    for (let i=0; i<needed.length;) {
      const from = needed[i++].t;
      while (i<needed.length && needed[i].t-from < 168*HOUR) i++;
      const to = needed[i-1].t + HOUR;
      const key = ["detail",meter.entity,from,to].join("|");
      const samples = await cached(key,3600000,()=>statistics(meter.entity,from,to,"5minute"))
        .catch(error => {
          if (/connection closed|timeout|disconnected/i.test(error.message)) throw error;
          return [];
        });
      for (const sample of samples) {
        const t = Math.floor(sample.t/HOUR)*HOUR;
        if (!boundaries.has(t)) continue;
        if (!byHour.has(t)) byHour.set(t,[]);
        byHour.get(t).push(sample);
      }
    }
    const enriched = [];
    for (const row of hours) {
      if (!byHour.has(row.t) || row.samples) { enriched.push(row); continue; }
      const samples = byHour.get(row.t).sort((a,b) => a.t-b.t);
      const full = samples.length === 12 && samples.every((s,i) => s.t === row.t + i * FIVE_MINUTES)
        && Math.abs(samples.reduce((sum,s) => sum + s.kwh, 0) - row.kwh) < 1e-6;
      enriched.push(full ? { ...row, samples } : row);
    }
    return { meter, hours: enriched };
  }

  function target(id) {
    const meter = config.meters.find((m) => m.id === id);
    if (meter) return { id, name: meter.name, kind: "meter", billingDay: meter.billingDay, meters: [meter] };
    const sum = config.sums.find((s) => s.id === id);
    if (sum)
      return { id, name: sum.name, kind: "sum", filterId:sum.filterId, billingDay: sum.billingDay, meters: sum.meters.map((m) => config.meters.find((x) => x.id === m)).filter(Boolean) };
    throw new Error("Unknown meter.");
  }

  async function analysis(request = {}, forPanel = false) {
    const t = target(request.target);
    const view = VIEWS.includes(request.view) ? request.view : "billing";
    const offset = Number.isInteger(request.offset) && Math.abs(request.offset) <= 600 ? request.offset : 0;
    const range = resolveRange({ view, offset, from: request.from, to: request.to, billingDay: t.billingDay }, now(), timeZone);
    if (!connected && t.meters.some((m) => !m.entity.startsWith("demo."))) throw new Error("Home Assistant is disconnected");
    const viewScope = ["invoices","settlements"].includes(request.scope) ? request.scope : "analysis";
    const scope = viewScope !== "analysis" && request.documentId ? viewScope + ":" + request.documentId : viewScope;
    const readings = await Promise.all(t.meters.map(meter => meterSeries(meter, range, scope, ruleFor(t))));
    const result = analyze({
      scope, readings, tariffs: config.tariffs, holidays: config.holidays, range, timeZone, now: now(),
      includeMeterBreakdown: forPanel && t.kind === "sum",
      includeDailyUsage: forPanel,
      includeFixedFees: !forPanel || request.includeFixedFees !== false,
    });
    return {
      ...result,
      target: { id: t.id, name: t.name, kind: t.kind, billingDay: t.billingDay, meters: t.meters.map((m) => m.name) },
      currency: config.currency,
      missing: range.start < now() ? t.meters.filter((_, i) => !readings[i].hours.length).map((m) => m.name) : [],
      invoices: config.invoices
        .filter((v) => v.target === t.id && v.from <= result.to && v.to >= result.from)
        .map((v) => ({ id: v.id, number: v.number, kind: v.kind, from: v.from, to: v.to, amount: invoiceAmount(v), kwh: Object.values(v.zones).reduce((a, b) => a + b, 0) })),
      entities: sources(t),
      ...(readings.some(r => r.incomplete) && {filterIncomplete:true}),
    };
  }

  async function settlementResult(settlement) {
    const meters = settlement.meters.map((id) => config.meters.find((m) => m.id === id)).filter(Boolean);
    if (!meters.length) throw new Error("Unknown meter.");
    if (!connected && meters.some((m) => !m.entity.startsWith("demo."))) throw new Error("Home Assistant is disconnected");
    const range = resolveRange({ view: "custom", from: settlement.from, to: settlement.to }, now(), timeZone);
    const readings = await Promise.all(meters.map(meter => meterSeries(meter, range, "settlements:" + settlement.id)));
    const current = now();
    const run = (list, includeDailyUsage = false) => analyze({
      scope: "settlements:" + settlement.id, readings: list, tariffs: config.tariffs, holidays: config.holidays, range, timeZone, now: current, includeDailyUsage,
    });
    const fixedFees = settlementFixedFees(meters, config.tariffs, range.start, range.end, timeZone, settlement.kind);
    const report = settle(settlement, run(readings, true), readings.map((r) => ({ meter: r.meter, analysis: run([r]) })), fixedFees);
    if (readings.some(r => r.incomplete)) report.filterIncomplete = true;
    return report;
  }

  async function settlements() {
    const rows = [];
    for (const settlement of config.settlements) {
      try {
        rows.push(await settlementResult(settlement));
      } catch (error) {
        rows.push({ id: settlement.id, error: error.message });
      }
    }
    return rows;
  }

  async function simulateSettlement(request) {
    const settlement = config.settlements.find((item) => item.id === request.settlement);
    const tariff = config.tariffs.find((item) => item.id === request.tariff);
    if (!settlement || !tariff) throw new Error("Unknown settlement or tariff.");
    const meters = settlement.meters.map((id) => config.meters.find((meter) => meter.id === id)).filter(Boolean);
    if (!meters.length) throw new Error("Unknown meter.");
    if (!connected && meters.some((meter) => !meter.entity.startsWith("demo."))) throw new Error("Home Assistant is disconnected");
    const range = resolveRange({ view: "custom", from: settlement.from, to: settlement.to }, now(), timeZone);
    const readings = await Promise.all(meters.map(meter => meterSeries(meter, range, "settlements:" + settlement.id)));
    const run = (items, tariffs = config.tariffs) => analyze({ scope: "settlements:" + settlement.id, readings: items, tariffs, holidays: config.holidays, range, timeZone, now: now() });
    const simulated = readings.map(({ meter, hours }) => ({ meter: { ...meter, tariffs: [tariff.id] }, hours }));
    const simulationTariffs = [{ ...tariff, validFrom: "", validTo: "" }];
    const kind = settlement.kind ?? "full";
    const current = run(readings), alternative = run(simulated, simulationTariffs);
    const currentFees = settlement.fixedFees ?? settlementFixedFees(meters, config.tariffs, range.start, range.end, timeZone, kind);
    const alternativeFees = settlementFixedFees(simulated.map((item) => item.meter), simulationTariffs, range.start, range.end, timeZone, kind);
    return { current: round(variableCost(current.totals, kind) + currentFees, 2), alternative: round(variableCost(alternative.totals, kind) + alternativeFees, 2), kwh: alternative.totals.kwh, zones: alternative.zones.map(({ name, kwh }) => ({ name, kwh })) };
  }

  async function reportList() {
    try {
      const list = JSON.parse(await read(reportIndex, "utf8"));
      return Array.isArray(list) ? list : [];
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }
  const reportFile = (id) => {
    if (!/^[a-f0-9]{16}$/.test(id ?? "")) throw new Error("Unknown report.");
    return join(reportDir, id + ".pdf");
  };

  async function invoices() {
    const rows = [];
    for (const invoice of config.invoices) {
      try {
        const result = await analysis({ scope: "invoices", documentId: invoice.id, target: invoice.target, view: "custom", from: invoice.from, to: invoice.to });
        rows.push({...compareInvoice(invoice, result), ...(result.filterIncomplete && {filterIncomplete:true})});
      } catch (error) {
        rows.push({ id: invoice.id, error: error.message });
      }
    }
    return rows;
  }

  async function energyEntities() {
    const demo = DEMO.map(([id, name]) => ({ id, name, unit: "kWh", demo: true }));
    if (!connected) return demo;
    if (now() - entityCache.at > 30000) {
      try {
        const states = await ha.call("get_states");
        // The recorder knows which entities really have long-term statistics; state_class alone is only a fallback.
        const recorded = await ha.call("recorder/list_statistic_ids", {})
          .then((rows) => new Set(rows.map((r) => r.statistic_id)), () => null);
        entityCache = {
          at: now(),
          sensors: states.filter(s => s.entity_id.startsWith("sensor.")).flatMap(s => {
            const unit = s.attributes?.unit_of_measurement;
            const kind = ["power","reactive"].find(k => scale(k,unit));
            return kind ? [{id:s.entity_id,name:s.attributes.friendly_name ?? s.entity_id,kind,unit}] : [];
          }),
          list: states
            .filter((s) => s.entity_id.startsWith("sensor.") &&
              (s.attributes?.device_class === "energy" || ENERGY_UNITS.includes(s.attributes?.unit_of_measurement)))
            .map((s) => ({
              id: s.entity_id,
              name: s.attributes.friendly_name ?? s.entity_id,
              unit: s.attributes.unit_of_measurement ?? "",
              statistics: recorded?.has(s.entity_id) || ["total", "total_increasing"].includes(s.attributes.state_class),
            }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        };
      } catch (error) {
        problem = error.message;
      }
    }
    return [...entityCache.list, ...demo];
  }

  async function overview() {
    const targets = [];
    for (const item of [...config.meters, ...config.sums]) {
      try {
        const [period, today] = await Promise.all([
          analysis({ target: item.id, view: "billing" }),
          analysis({ target: item.id, view: "today" }),
        ]);
        targets.push({
          id: item.id,
          name: item.name,
          kind: period.target.kind,
          from: period.from,
          to: period.to,
          kwh: period.totals.kwh,
          total: period.totals.total,
          forecast: period.forecast ?? null,
          zones: period.zones.filter((z) => z.kwh > 0 || z.name).map(({ name, color, kwh, cost }) => ({ name, color, kwh, cost })),
          today: today.totals.kwh,
          todayZones: today.zones.map(({ name, color, kwh }) => ({ name, color, kwh })),
          entities: period.entities,
        });
      } catch (error) {
        targets.push({ id: item.id, name: item.name, error: error.message, entities: sources(target(item.id)) });
      }
    }
    return targets;
  }

  return {
    async start() {
      try {
        const saved = JSON.parse(await read(file, "utf8"));
        config = fromBackup(saved.config ?? saved);
      } catch (error) {
        if (error.code !== "ENOENT") { configError = true; console.error("Configuration:", error.message); }
      }
      disconnect = ha.connect({
        ready(info) {
          connected = true;
          problem = "";
          haVersion = info?.version ?? "";
          if (!fixedZone && info?.time_zone) timeZone = info.time_zone;
          cache.clear();
          entityCache.at = 0;
        },
        connection(ok, message) {
          connected = ok;
          problem = message ?? "";
        },
      });
    },
    virtualMeters() {
      if (configError) throw Error("Configuration unavailable");
      return config.meters.filter(m => m.virtual).map(m => ({name:m.name, ...m.virtual}));
    },
    async filterEntities() {
      const states = await ha.call("get_states");
      return states.map(s => ({id:s.entity_id,state:s.state,unit:s.attributes?.unit_of_measurement ?? ""}))
        .sort((a,b) => a.id.localeCompare(b.id));
    },
    async live(request) {
      const states = await ha.call("get_states");
      return liveFilter(request,states,now());
    },
    async preview({id,from,to}) {
      const rule = config.filters.find(f => f.id === id)?.rule;
      if (!rule) throw Error("Unknown filter");
      return historyFor(rule,resolveRange({view:"custom",from,to},now(),timeZone));
    },
    async power(request, cancelled = () => false) {
      const meter = config.meters.find(m => m.id === request.meter);
      if (!meter) throw Error("Unknown meter");
      if (!connected && !meter.entity.startsWith("demo.")) throw Error("Home Assistant is disconnected");
      const rule = meter.power?.length && meter.filterPower !== false && ruleFor(meter);
      return analyzePower(meter,request,now(),timeZone,(ids,from,to) => {
        if (cancelled()) throw Error("Request cancelled");
        return recorder(() => ha.call("history/history_during_period", {
          entity_ids:ids, start_time:new Date(from).toISOString(), end_time:new Date(to).toISOString(),
          significant_changes_only:false, minimal_response:false, no_attributes:false, include_start_time_state:true,
        }));
      }, rule ? range => historyFor(rule,range) : null);
    },
    async panel() {
      const year = Number(keyOf(now(), timeZone).slice(0, 4));
      return {
        version: VERSION,
        config,
        connected,
        problem,
        haVersion,
        timeZone,
        today: keyOf(now(), timeZone),
        entities: await energyEntities(),
        powerSensors: connected ? entityCache.sensors ?? [] : [],
        holidays: { [year]: holidayList(year, config.holidays), [year + 1]: holidayList(year + 1, config.holidays) },
      };
    },
    analysis: async (request) => {
      const { entities, ...result } = await analysis(request, true);
      return result;
    },
    invoices,
    settlements,
    reports: reportList,
    // Reports are snapshots: the PDF and its figures are stored and never recomputed.
    async saveReport({ settlement: id, language = "en" } = {}) {
      const settlement = config.settlements.find((s) => s.id === id);
      if (!settlement) throw new Error("Unknown settlement.");
      const report = await settlementResult(settlement);
      const created = new Date(now()).toISOString();
      const entry = { id: randomBytes(8).toString("hex"), settlement: id, created, language: String(language).slice(0, 5), currency: config.currency, report };
      const pdf = settlementPdf(report, { language: entry.language, currency: config.currency, created, version: VERSION });
      return enqueue(async () => {
        await makeDir(reportDir, { recursive: true });
        await write(reportFile(entry.id), pdf, { mode: 0o600 });
        const list = [entry, ...(await reportList())];
        for (const old of list.splice(300)) await remove(reportFile(old.id)).catch(() => {});
        await write(reportIndex + ".tmp", JSON.stringify(list), { mode: 0o600 });
        await move(reportIndex + ".tmp", reportIndex);
        return entry;
      });
    },
    async reportPdf(id) {
      const entry = (await reportList()).find((r) => r.id === id);
      if (!entry) throw new Error("Unknown report.");
      return { entry, pdf: await read(reportFile(id)) };
    },
    deleteReport(id) {
      return enqueue(async () => {
        const list = await reportList();
        if (!list.some((r) => r.id === id)) throw new Error("Unknown report.");
        await remove(reportFile(id)).catch((error) => { if (error.code !== "ENOENT") throw error; });
        await write(reportIndex + ".tmp", JSON.stringify(list.filter((r) => r.id !== id)), { mode: 0o600 });
        await move(reportIndex + ".tmp", reportIndex);
      });
    },
    configure(input) {
      const next = validate(input);
      for (const meter of next.meters) for (const a of meter.adjustments) {
        wallMinute(a.from, timeZone);
        if (a.to) wallMinute(a.to, timeZone);
        else if (!tariffFor(next.tariffs, meter.tariffs, a.from.slice(0,10))?.zones.some(z => z.name === a.zone))
          throw new Error(meter.name + " · " + a.from + " · " + a.zone + " — invalid tariff zone");
      }
      return enqueue(async () => {
        await persist(next);
        config = next;
        configError = false;
        return config;
      });
    },
    restore(data) {
      return this.configure(fromBackup(data));
    },
    backup: () => ({ app: "energy_analyzer", version: VERSION, exported: new Date(now()).toISOString(), config }),
    async loadDemo({ language = "en" } = {}) {
      const year = Number(keyOf(now(), timeZone).slice(0, 4));
      const demo = demoConfig(language, year);
      const ids = new Set([...demo.meters, ...demo.sums].map((x) => x.id));
      const tariffIds = new Set(demo.tariffs.map((t) => t.id));
      const next = validate({
        ...config,
        tariffs: [...config.tariffs.filter((t) => !tariffIds.has(t.id)), ...demo.tariffs],
        meters: [...config.meters.filter((m) => !ids.has(m.id)), ...demo.meters],
        sums: [...config.sums.filter((s) => !ids.has(s.id)), ...demo.sums],
        invoices: config.invoices.filter((v) => !ids.has(v.target)),
        settlements: config.settlements.filter((v) => v.id !== "demo-settlement"),
      });
      await enqueue(async () => { config = next; });
      // A sample combined invoice for the previous billing period with slightly different readings.
      const last = await analysis({ target: "house", view: "billing", offset: -1 });
      const tariff = tariffFor(next.tariffs, next.meters.find((m) => m.id === "house").tariffs, last.from);
      const kwh = new Map(tariff.zones.map((z, i) => [z.id, Math.round((last.zones.find((x) => x.name === z.name)?.kwh ?? 0) * (i ? 0.99 : 1.015))]));
      const perZone = (name, by, type, price) => tariff.zones.map((z) => ({ name, by, type, zone: z.name, quantity: kwh.get(z.id), unit: "kWh", price: price(z), vat: tariff.vat }));
      next.invoices = [{
        id: "demo-invoice",
        target: "house",
        number: "FV/DEMO/" + last.from.slice(0, 7),
        kind: "full",
        from: last.from,
        to: last.to,
        zones: Object.fromEntries(tariff.zones.map((z) => [z.name, kwh.get(z.id)])),
        lines: [
          ...perZone(demoLabel("energy", language), "seller", "energy", (z) => z.price),
          ...tariff.charges.flatMap((c) => perZone(c.name, c.by, "charge", (z) => chargePrice(c, z.id))),
          ...tariff.fees.map((f) => ({ name: f.name, by: f.by, type: "fee", zone: "", quantity: 1, unit: "mc", price: f.amount, vat: tariff.vat })),
        ],
        amount: null,
        note: "Demo",
      }, ...next.invoices];
      // A sample operator bill explained by two sub-meters; the rest stays unexplained.
      const both = await analysis({ target: "house_total", view: "billing", offset: -1 });
      const fixedFees = settlementFixedFees(
        next.meters.filter((m) => ["house", "heat_pump"].includes(m.id)),
        next.tariffs, both.start, both.end, timeZone, "operator",
      );
      next.settlements = [{
        id: "demo-settlement",
        number: "OSD/DEMO/" + both.from.slice(0, 7),
        issued: "",
        from: both.from,
        to: both.to,
        kind: "operator",
        zones: both.zones.filter((z) => z.kwh).map((z, i) => ({ name: z.name, kwh: Math.round(z.kwh * 1.12), production: i ? 0 : Math.round(z.kwh * 0.2) })),
        meters: ["house", "heat_pump"],
        amount: round(variableCost(both.totals, "operator") * 1.12 + fixedFees, 2),
        note: "Demo",
      }, ...next.settlements];
      return this.configure(next);
    },
    async widgetView() {
      return { connected, widgetsAdminOnly: config.widgetsAdminOnly, currency: config.currency, targets: await overview() };
    },
    async widgetAnalysis(request) {
      const { corrections, ...result } = await analysis({ ...request, scope: "analysis" });
      return { ...result, widgetsAdminOnly: config.widgetsAdminOnly };
    },
    async loaded() {
      try {
        const manifest = new URL("./custom_components/energy_analyzer/manifest.json", import.meta.url);
        const integration = JSON.parse(await readFile(manifest, "utf8"));
        return (await ha.call("energy_analyzer/status")).version === integration.version;
      } catch {
        return false;
      }
    },
    simulateSettlement,
    config: () => config,
    async stop() {
      disconnect?.();
      await queue;
    },
  };
}
