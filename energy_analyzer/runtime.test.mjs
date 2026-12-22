import test from "node:test";
import assert from "node:assert/strict";
import { createRuntime, VERSION } from "./runtime.mjs";
import { createApp } from "./server.mjs";
import { localTime, HOUR } from "./tariff.mjs";

const TZ = "Europe/Warsaw";
const NOW = localTime(2026, 3, 20, 12, TZ) + 30 * 60000;

function fakeHa({ connected = true, withoutReadings = [], currentTime = NOW, missingChange = null } = {}) {
  const calls = [];
  return {
    calls,
    connect(handlers) {
      if (connected) handlers.ready({ version: "2026.3.0", time_zone: TZ });
      else handlers.connection(false, "offline");
      return () => {};
    },
    async call(type, data) {
      calls.push({ type, data });
      if (type === "get_states")
        return [
          { entity_id: "sensor.grid", attributes: { friendly_name: "Grid", device_class: "energy", unit_of_measurement: "kWh", state_class: "total_increasing" } },
          { entity_id: "sensor.temperature", attributes: { unit_of_measurement: "°C" } },
          { entity_id: "sensor.import", attributes: { friendly_name: "Import", unit_of_measurement: "kWh" } },
          { entity_id: "sensor.raw", attributes: { friendly_name: "Raw", unit_of_measurement: "Wh" } },
        ];
      if (type === "recorder/list_statistic_ids") return [{ statistic_id: "sensor.import" }, { statistic_id: "sensor.grid" }];
      if (type === "recorder/statistics_during_period") {
        const id = data.statistic_ids[0], start = Date.parse(data.start_time), end = Date.parse(data.end_time);
        const rows = [];
        if (withoutReadings.includes(id)) return { [id]: rows };
        if (data.period === "hour")
          for (let t = start; t < end && t + HOUR <= currentTime - HOUR; t += HOUR) rows.push({ start: t, change: t === missingChange ? null : 1 });
        else for (let t = start; t < end; t += 300000) rows.push({ start: new Date(t).toISOString(), change: t === missingChange ? null : 0.05 });
        return { [id]: rows };
      }
      if (type === "energy_analyzer/status") return { version: VERSION };
      throw new Error("unexpected " + type);
    },
  };
}

function memoryRuntime(ha = fakeHa(), currentTime = NOW) {
  const files = new Map();
  const runtime = createRuntime({
    ha,
    file: "/data/ea.json",
    now: () => currentTime,
    timeZone: TZ,
    write: async (path, content) => files.set(path, content),
    move: async (from, to) => { files.set(to, files.get(from)); files.delete(from); },
    read: async (path) => { if (!files.has(path)) throw Object.assign(new Error("missing"), { code: "ENOENT" }); return files.get(path); },
    remove: async (path) => { if (!files.delete(path)) throw Object.assign(new Error("missing"), { code: "ENOENT" }); },
    makeDir: async () => {},
  });
  return { runtime, files, ha };
}

const config = {
  currency: "PLN",
  tariffs: [{ id: "flat", name: "Flat", zones: [{ id: "all", name: "All", color: "#f2a516", price: 1 }], rules: [], fees: [{ name: "Fee", amount: 31, per: "month" }] }],
  meters: [
    { id: "a", name: "A", entity: "sensor.a", billingDay: 1, tariffs: [] },
    { id: "b", name: "B", entity: "sensor.b", billingDay: 1, tariffs: [] },
  ],
  sums: [{ id: "ab", name: "A+B", meters: ["a", "b"], billingDay: 1 }],
};

test("analysis reads hourly statistics and fills the current hour", async () => {
  const { runtime, files } = memoryRuntime();
  await runtime.start();
  await runtime.configure(config);
  assert.ok(JSON.parse(files.get("/data/ea.json")).config.meters.length === 2);
  const today = await runtime.analysis({ target: "a", view: "today" });
  // 11 compiled hours, then 5-minute rows for 11:00–12:30.
  assert.equal(today.totals.kwh, 11 + 18 * 0.05);
  assert.equal(today.entities, undefined);
  assert.equal(today.meterBreakdown, undefined);
  const sum = await runtime.analysis({ target: "ab", view: "today" });
  assert.equal(sum.totals.kwh, 2 * today.totals.kwh);
  assert.equal(sum.target.kind, "sum");
  const widget = await runtime.widgetAnalysis({ target: "ab", view: "today" });
  assert.deepEqual(widget.entities, ["sensor.a", "sensor.b"]);
  assert.equal(widget.meterBreakdown, undefined);
  assert.equal(widget.dailyUsage, undefined);
  await assert.rejects(runtime.analysis({ target: "nope" }));
  await runtime.stop();
});

test("Only a complete set of five-minute readings counts toward a daily summary", async () => {
  const midnight = localTime(2026, 3, 20, 0, TZ);
  for (const missingChange of [null, midnight - 300000, midnight - 2 * HOUR]) {
    const { runtime } = memoryRuntime(fakeHa({ currentTime: midnight, missingChange }), midnight);
    await runtime.start();
    await runtime.configure(config);
    const result = await runtime.analysis({ target: "a", view: "today", offset: -1 });
    assert.equal(result.dailyUsage.possibleDays, 1);
    assert.equal(result.dailyUsage.days, missingChange === null ? 1 : 0);
    if (missingChange === null) assert.equal(result.dailyUsage.zones[0].average, 23.6);
    await runtime.stop();
  }
});

test("sum analysis breaks down net and gross zone costs using each meter's tariff and the sum's range", async () => {
  const { runtime, ha } = memoryRuntime(fakeHa({ withoutReadings: ["sensor.b"] }));
  const tariff = {
    name: "Two zones", defaultZone: "day",
    zones: [{ id: "day", name: "Day", price: 1 }, { id: "night", name: "Night", price: 0.5 }],
    rules: [{ zone: "night", days: [1, 2, 3, 4, 5, 6, 7], from: 0, to: 8 }],
    charges: [{ name: "Distribution", price: 0.25, zones: { night: 0.125 } }],
    fees: [{ name: "Fee", amount: 1, per: "day" }],
  };
  await runtime.start();
  await runtime.configure({
    ...config,
    tariffs: [{ ...tariff, id: "first", vat: 20 }, { ...tariff, id: "second", vat: 10,
      zones: [{ ...tariff.zones[0], price: 2 }, ...tariff.zones.slice(1)] }],
    meters: [{ ...config.meters[0], tariffs: ["first"] }, { ...config.meters[1], tariffs: ["second"] },
      { ...config.meters[0], id: "c", name: "C", entity: "sensor.c", tariffs: ["second"] }],
    sums: [{ ...config.sums[0], meters: ["a", "c", "b"], billingDay: 15 }],
  });
  const result = await runtime.analysis({ target: "ab", view: "billing", offset: -1 });
  assert.deepEqual([result.from, result.to], ["2026-02-15", "2026-03-14"]);
  assert.equal(ha.calls.filter((call) => call.type === "recorder/statistics_during_period").length, 3);
  const [a, c, missing] = result.meterBreakdown;
  assert.deepEqual([a.id, c.id, missing.id], ["a", "c", "b"]);
  assert.deepEqual(a.zones.map(({ name, kwh, net, gross }) => [name, kwh, net, gross]), [
    ["Day", 448, 560, 672], ["Night", 224, 140, 168],
  ]);
  assert.deepEqual(c.zones.map(({ name, kwh, net, gross }) => [name, kwh, net, gross]), [
    ["Day", 448, 1008, 1108.8], ["Night", 224, 140, 154],
  ]);
  assert.deepEqual(a.variableCost, { net: 700, gross: 840 });
  assert.deepEqual(c.variableCost, { net: 1148, gross: 1262.8 });
  assert.deepEqual(a.fixedFees, { net: 28, gross: 33.6 });
  assert.equal(a.hasReadings, true);
  assert.equal(missing.hasReadings, false);
  assert.deepEqual(result.missing, ["B"]);
  assert.equal(result.totals.variableCost, 2102.8);
  assert.equal(result.totals.total, 2198);
  await runtime.stop();
});

test("panel data lists energy entities and holidays", async () => {
  const { runtime } = memoryRuntime();
  await runtime.start();
  const panel = await runtime.panel();
  assert.equal(panel.connected, true);
  assert.equal(panel.today, "2026-03-20");
  assert.deepEqual(panel.entities.filter((e) => !e.demo).map((e) => [e.id, e.statistics]), [["sensor.grid", true], ["sensor.import", true], ["sensor.raw", false]]);
  assert.ok(panel.holidays[2026].includes("2026-04-06"));
});

test("demo works offline and keeps user items", async () => {
  const { runtime } = memoryRuntime(fakeHa({ connected: false }));
  await runtime.start();
  await runtime.configure({ ...config, meters: [{ ...config.meters[0], entity: "demo.custom" }], sums: [] });
  const result = await runtime.loadDemo({ language: "pl-PL" });
  assert.ok(result.meters.some((m) => m.id === "a"));
  assert.ok(result.meters.some((m) => m.id === "house"));
  assert.equal(result.invoices[0].target, "house");
  const analysis = await runtime.analysis({ target: "house_total", view: "billing" });
  assert.ok(analysis.totals.kwh > 0);
  assert.ok(analysis.zones.length >= 2);
  const view = await runtime.widgetView();
  assert.equal(view.targets.length, 5);
  assert.ok(view.targets.every((t) => t.entities.length));
  const invoices = await runtime.invoices();
  assert.ok(invoices[0].zones.length >= 2);
  const [settlement] = await runtime.settlements();
  assert.ok(settlement.totals.share > 0.8 && settlement.totals.share < 1);
});

test("HTTP API saves, exports and restores the configuration", async (t) => {
  const { runtime } = memoryRuntime();
  await runtime.start();
  const server = createApp(runtime, { local: true, home: "/nonexistent" }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/";
  const send = (path, method, body) =>
    fetch(url + path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  let response = await send("api/config", "PUT", config);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).config.sums[0].id, "ab");
  response = await send("api/config", "PUT", { ...config, meters: [{ ...config.meters[0], billingDay: 31 }] });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Billing day/);

  response = await send("api/analysis", "POST", { target: "ab", view: "month" });
  assert.equal(response.status, 200);
  const analysis = await response.json();
  assert.equal(analysis.entities, undefined);
  assert.equal(analysis.from, "2026-03-01");
  assert.deepEqual(analysis.meterBreakdown.map((meter) => meter.name), ["A", "B"]);
  assert.deepEqual([analysis.dailyUsage.days, analysis.dailyUsage.possibleDays], [19, 19]);
  assert.equal(analysis.dailyUsage.zones[0].average, 48);
  response = await send("api/analysis", "POST", { target: "ab", view: "month", includeFixedFees: false });
  assert.equal(response.status, 200);
  const withoutFees = await response.json();
  assert.equal(withoutFees.totals.total, analysis.totals.variableCost);
  assert.equal(withoutFees.totals.fees, analysis.totals.fees);
  assert.ok(withoutFees.totals.fees > 0);
  const widget = await runtime.widgetAnalysis({ target: "ab", view: "month", includeFixedFees: false });
  assert.equal(widget.totals.total, analysis.totals.total);

  const backup = await (await fetch(url + "api/backup")).json();
  assert.equal(backup.app, "energy_analyzer");
  await send("api/config", "PUT", { ...config, sums: [] });
  response = await send("api/restore", "POST", backup);
  assert.equal((await response.json()).config.sums.length, 1);

  response = await fetch(url + "tariff.mjs");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-security-policy"), /default-src 'self'/);
  assert.equal((await fetch(url + "../server.mjs")).status, 404);
  assert.equal((await send("api/widgets", "POST", {})).status, 404);
  response = await fetch(url + "api/config", { method: "PUT", body: "{}" });
  assert.equal(response.status, 400);
});

test("non-ingress clients are rejected", async (t) => {
  const { runtime } = memoryRuntime();
  const server = createApp(runtime, { ingress: "10.9.9.9" }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const response = await fetch("http://127.0.0.1:" + server.address().port + "/api/status");
  assert.equal(response.status, 403);
});

test("settlements explain a bill with sub-meters and reports are stored as snapshots", async (t) => {
  const { runtime, files } = memoryRuntime();
  await runtime.start();
  await runtime.configure({ ...config, settlements: [{ id: "s1", number: "OSD/1", from: "2026-03-01", to: "2026-03-10", kind: "full", zones: [{ name: "All", kwh: 500, production: 20 }], meters: ["a", "b"], amount: 700 }] });
  const [result] = await runtime.settlements();
  // Ten full days of 1 kWh per hour on each meter.
  assert.equal(result.totals.measured, 480);
  assert.equal(result.totals.share, 0.96);
  assert.equal(result.zones[0].billed, 480);
  assert.deepEqual(result.meters.map((m) => [m.id, m.kwh, m.cost]), [["a", 240, 240], ["b", 240, 240]]);
  assert.deepEqual(result.meters.map((meter) => meter.zoneCosts), [{ All: 240 }, { All: 240 }]);
  assert.equal(result.totals.cost, 480);
  assert.equal(result.totals.fixedFees, 10);
  assert.equal(result.totals.unexplainedCost, 210);
  assert.equal(result.totals.costShare, 0.6857);
  assert.equal(result.buckets.length, 10);
  assert.deepEqual(result.daily.total.estimated, { min: 50, average: 50, max: 50 });
  assert.equal(result.daily.measuredDays, 10);

  const server = createApp(runtime, { local: true, home: "/nonexistent" }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/";
  const settlements = await fetch(url + "api/settlements");
  assert.equal(settlements.status, 200);
  assert.deepEqual((await settlements.json())[0].daily, result.daily);
  let response = await fetch(url + "api/reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settlement: "s1", language: "pl" }) });
  const entry = await response.json();
  assert.match(entry.id, /^[a-f0-9]{16}$/);
  assert.ok(files.get("/data/reports/" + entry.id + ".pdf").subarray(0, 5).equals(Buffer.from("%PDF-")));
  // Changing the settlement later does not alter the saved report.
  await runtime.configure({ ...config, settlements: [] });
  const list = await (await fetch(url + "api/reports")).json();
  assert.equal(list[0].report.totals.measured, 480);
  assert.equal(list[0].report.totals.fixedFees, 10);
  assert.equal(list[0].report.totals.unexplainedCost, 210);
  assert.deepEqual(list[0].report.daily, result.daily);
  response = await fetch(url + "api/reports/" + entry.id + ".pdf?download");
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.match(response.headers.get("content-disposition"), /^attachment; filename="energy-analyzer-OSD_1-/);
  assert.equal((await fetch(url + "api/reports/../ea.json")).status, 404);
  assert.equal((await fetch(url + "api/reports/0123456789abcdef.pdf")).status, 400);
  assert.deepEqual(await (await fetch(url + "api/reports/" + entry.id, { method: "DELETE" })).json(), []);
  assert.equal(files.has("/data/reports/" + entry.id + ".pdf"), false);
  await assert.rejects(runtime.saveReport({ settlement: "s1" }), /Unknown settlement/);
});

test("settlement tariff simulation recalculates readings without changing configuration", async (t) => {
  const { runtime } = memoryRuntime();
  await runtime.start();
  t.after(() => runtime.stop());
  const alternative = { ...config.tariffs[0], id: "alternative", name: "Alternative", validFrom: "2027-01-01", defaultZone: "day", zones: [{ id: "day", name: "Day", color: "#f2a516", price: 2 }, { id: "night", name: "Night", color: "#3f51d8", price: 1 }], rules: [{ zone: "night", days: [1, 2, 3, 4, 5, 6, 7], from: 0, to: 12 }] };
  await runtime.configure({ ...config, tariffs: [...config.tariffs, alternative], settlements: [{ id: "s1", from: "2026-03-01", to: "2026-03-10", kind: "full", zones: [{ name: "All", kwh: 500 }], meters: ["a", "b"], amount: 700 }] });
  const before = structuredClone(runtime.config());
  const result = await runtime.simulateSettlement({ settlement: "s1", tariff: "alternative" });
  assert.equal(result.kwh, 480);
  assert.equal(result.current, 490);
  assert.equal(result.alternative, 730);
  assert.deepEqual(result.zones, [{ name: "Day", kwh: 240 }, { name: "Night", kwh: 240 }]);
  assert.deepEqual(runtime.config(), before);
  await assert.rejects(runtime.simulateSettlement({ settlement: "s1", tariff: "missing" }), /Unknown/);
  const server = createApp(runtime, { local: true }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/settlement-simulation`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settlement: "s1", tariff: "alternative" }) });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), result);
});
