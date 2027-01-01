import { pdfText } from "./pdf.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createRuntime } from "./runtime.mjs";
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
      if (type === "energy_analyzer/status") return { version: "0.5.0" };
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

test("named exclusions merge per meter and scoped signed corrections reach invoices, sums and settlements", async () => {
  const { runtime } = memoryRuntime();
  await runtime.start();
  const scopes = ["analysis","invoices","settlements"];
  const date = "2026-03-19", range = { from: date, to: date };
  const corrections = [
    { name:"Away", from:date+"T12:30", to:date+"T18:30", scopes },
    { name:"Overlap", from:date+"T14:00", to:date+"T16:30", scopes },
    { name:"Extra", from:date+"T14:00", zone:"All", kwh:2, scopes },
    { name:"Deduct", from:date+"T15:00", zone:"All", kwh:-1.25, scopes:["analysis"] },
  ];
  const source = { ...config, meters:[{...config.meters[0],adjustments:corrections},config.meters[1]],
    invoices:[{ id:"inv", target:"ab", ...range, zones:{ All:50 },amount:70 }],
    settlements:[{id:"s",...range,meters:["a","b"],zones:[{name:"All",kwh:50}],amount:70}] };
  await runtime.configure(source);
  const request = { ...range, target:"ab", view:"custom" };
  const r = await runtime.analysis(request);
  assert.equal(r.totals.kwh,42.75);
  assert.equal(r.totals.variableCost,42.75);
  assert.equal(r.totals.fees,2);
  assert.equal(r.dailyUsage.total.average,42.75);
  assert.deepEqual(r.meterBreakdown.map(m=>m.kwh),[18.75,24]);
  assert.equal(r.buckets.filter(b=>b.changes).length,7);
  assert.equal(r.buckets[12].changes[0].estimated,true);
  assert.equal(r.buckets[18].total,1.5);
  assert.equal(r.buckets[15].total,-.25);
  assert.equal((await runtime.analysis(request)).totals.kwh,42.75);
  const [inv]=await runtime.invoices(), [bill]=await runtime.settlements();
  assert.equal(inv.measuredKwh,44);
  assert.equal(inv.invoicedKwh,50);
  assert.equal(inv.estimated,46);
  assert.equal(bill.totals.measured,44);
  assert.equal(bill.totals.cost,44);
  assert.equal(bill.totals.unexplained,6);
  assert.deepEqual(bill.meters.map(m=>m.kwh),[20,24]);
  assert.deepEqual(inv.adjusted.buckets,bill.adjusted.buckets);
  assert.equal(JSON.stringify(await runtime.widgetAnalysis(request)).includes("Away"),false);
  assert.deepEqual(r.corrections.map(c=>[c.name,c.kwh]),[["Away",-6],["Overlap",0],["Extra",2],["Deduct",-1.25]]);
  assert.equal(r.corrections[1].overlap,true);
  assert.equal(r.corrections[0].zones[0].kwh,-6);
  assert.equal(r.corrections[0].seller,-6);
  assert.deepEqual(bill.adjusted.corrections.map(c=>c.name),["Away","Overlap","Extra"]);
  const snapshot=await runtime.saveReport({settlement:"s", language:"pl"});
  const {pdf}=await runtime.reportPdf(snapshot.id);
  const text=pdfText(pdf).flat().map(line=>line.map(c=>c.text).join(" ")).join("\n");
  for (const name of ["Away","Extra","Overlap","12:30","18:30"]) assert.ok(text.includes(name),name);
  assert.ok(!text.includes("Deduct"));
  const backup=runtime.backup();
  await runtime.configure(config);
  assert.equal((await runtime.analysis(request)).totals.kwh,48);
  await runtime.restore(backup);
  assert.equal((await runtime.analysis(request)).totals.kwh,42.75);
});

test("boundary uses five-minute changes instead of assuming constant load", async () => {
  const ha=fakeHa(), original=ha.call.bind(ha);
  ha.call=async (type,data)=>{
    if(data?.period!=="5minute") return original(type,data);
    return {"sensor.a":Array.from({length:12},(_,i)=>({start:Date.parse(data.start_time)+i*300000,change:i===9?1:0}))};
  };
  const {runtime}=memoryRuntime(ha);
  await runtime.start();
  const date="2026-03-10";
  const rule={name:"Charging",from:date+"T12:30",to:date+"T13:00",scopes:["analysis"]};
  await runtime.configure({...config,meters:[{...config.meters[0],adjustments:[rule]},config.meters[1]]});
  const result=await runtime.analysis({target:"a",view:"custom",from:date,to:date});
  assert.equal(result.totals.kwh,23);
  assert.equal(result.buckets[12].changes[0].excluded,1);
  assert.ok(!result.buckets[12].changes[0].estimated);
  assert.equal((await runtime.analysis({target:"a",view:"custom",from:date,to:date,scope:"invoices"})).totals.kwh,24);
});

test("invalid intervals, spring clock gaps and invalid zones do not replace saved configuration",async()=>{
  const {runtime}=memoryRuntime();
  await runtime.start();
  await runtime.configure(config);
  const before=runtime.config();
  for(const entry of [
    {from:"2026-03-29T02:30",to:"2026-03-29T04:30"},
    {from:"2026-03-10T02:30",to:"2026-03-10T02:30"},
    {from:"2026-02-31T02:30",to:"2026-03-02T03:30"},
    {from:"2026-03-10T02:30",zone:"other",kwh:1},
    {from:"2026-03-10T02:30",zone:"All",kwh:0},
  ]){
    assert.throws(()=>runtime.configure({...config,meters:[{...config.meters[0],adjustments:[{...entry,name:"X",scopes:["analysis"]}]},config.meters[1]]}));
    assert.equal(runtime.config(),before);
  }
});

test("one invoice and one settlement can be adjusted without changing other documents for the same dates",async()=>{
  const {runtime}=memoryRuntime();
  await runtime.start();
  const period={from:"2026-03-10",to:"2026-03-10"};
  const rule={name:"Away",from:"2026-03-10T00:00",to:"2026-03-11T00:00",scopes:["invoices:v1","settlements:s1"]};
  const source={...config,meters:[{...config.meters[0],adjustments:[rule]},config.meters[1]],
    invoices:["v1","v2"].map(id=>({id,...period,target:"a",zones:{All:24}})),
    settlements:["s1","s2"].map(id=>({id,...period,meters:["a","b"],zones:[{name:"All",kwh:48}]}))};
  await runtime.configure(source);
  assert.deepEqual((await runtime.invoices()).map(v=>v.measuredKwh),[0,24]);
  assert.deepEqual((await runtime.settlements()).map(s=>s.totals.measured),[24,48]);
  assert.equal((await runtime.analysis({...period,target:"a",view:"custom"})).totals.kwh,24);
  await runtime.configure({...source,invoices:[],settlements:[]});
  assert.deepEqual(runtime.config().meters[0].adjustments,[]);
});

test("filter preview, meter, sum and widget dependencies use historical conditions", async () => {
  const ha = fakeHa(), call = ha.call;
  const start = localTime(2026,3,19,0,TZ);
  ha.call = async (type,data) => type !== "history/history_during_period" ? call(type,data) : {
    "climate.car":[{lu:start/1000,s:"cool",a:{hvac_action:"cooling"}},{lu:start/1000+1800,s:"off",a:{hvac_action:"idle"}}],
    "device_tracker.car":[{lu:start/1000+900,s:"home"}]
  };
  const {runtime} = memoryRuntime(ha);
  await runtime.start();
  const next = structuredClone(config);
  next.filters = [
    {id:"cool",name:"Cooling",rule:{mode:"all",rules:[{entity:"climate.car",field:"attribute",attribute:"hvac_action",op:"=",value:"cooling"}]}},
    {id:"home",name:"Home",rule:{mode:"any",rules:[{entity:"device_tracker.car",field:"state",op:"=",value:"home"}]}}
  ];
  next.meters[0].filterId = "cool";
  next.sums[0].filterId = "home";
  await runtime.configure(next);
  const range = {view:"custom",from:"2026-03-19",to:"2026-03-19"};
  assert.deepEqual((await runtime.preview({...range,id:"cool"})).map(s => s.value),[true,false]);
  assert.equal((await runtime.analysis({...range,target:"a"})).totals.kwh,0.5);
  assert.equal((await runtime.analysis({...range,target:"b"})).totals.kwh,24);
  const sum = await runtime.widgetAnalysis({...range,target:"ab"});
  assert.equal(sum.totals.kwh,24);
  assert.equal(sum.filterIncomplete,true);
  assert.deepEqual(sum.entities,["sensor.a","sensor.b","climate.car","device_tracker.car"]);
});

test("virtual meter bridge and widget permissions follow configuration changes", async () => {
  const {runtime} = memoryRuntime();
  await runtime.start();
  const virtual = {key:"hall_1234",source:"switch.hall",watts:80};
  const next = structuredClone(config);
  next.meters[0].virtual = virtual;
  await runtime.configure(next);
  assert.deepEqual(runtime.virtualMeters(), [{name:"A", ...virtual}]);
  const result = await runtime.widgetAnalysis({target:"ab",view:"today"});
  assert.deepEqual(result.entities, ["sensor.energy_analyzer_hall_1234_energy","switch.hall","sensor.b"]);
  await runtime.configure(config);
  assert.deepEqual(runtime.virtualMeters(), []);
});

test("comparison filters keep both entity dependencies in backups and widget permissions",async()=>{
  const ha=fakeHa(), call=ha.call;
  ha.call=async(type,data)=>{
    if(type!=="history/history_during_period") return call(type,data);
    assert.deepEqual(data.entity_ids,["sensor.wall","sensor.car"]);
    return {"sensor.wall":[{lu:0,s:"5"}],"sensor.car":[{lu:0,s:"4"}]};
  };
  const {runtime}=memoryRuntime(ha);
  await runtime.start();
  const next=structuredClone(config);
  next.filters=[{id:"diff",name:"Diff",rule:{entity:"sensor.wall",other:"sensor.car",field:"difference",op:">",value:"0,5",positive:true}}];
  next.meters[0].filterId="diff";
  await runtime.configure(next);
  await runtime.restore(runtime.backup());
  assert.equal(runtime.config().filters[0].rule.value,"0.5");
  const result=await runtime.widgetAnalysis({target:"ab",view:"today"});
  assert.deepEqual(result.entities,["sensor.a","sensor.b","sensor.wall","sensor.car"]);
});

test("Core reports the bundled integration version independently of the app release",async()=>{
  const {runtime}=memoryRuntime();
  assert.equal(await runtime.loaded(),true);
});

const heating = {mode:"all",rules:[
  {entity:"binary_sensor.preparing",field:"state",op:"=",value:"on"},
  {entity:"device_tracker.car",field:"state",op:"=",value:"home"},
  {entity:"sensor.wall_power",field:"state",op:">",value:"0"},
  {entity:"sensor.car_power",field:"state",op:"=",value:"0"},
]};
const filteredConfig = rule => ({...config,filters:[{id:"heat",name:"Heating",rule}],
  meters:config.meters.map(m=>({...m,filterId:"heat"}))});

test("monthly heating filter bounds traffic, shares concurrent reads and batches detail", async t=>{
  const ha=fakeHa(), original=ha.call;
  const {runtime}=memoryRuntime(ha);
  let queries=0, events=0, detail=0, maxRows=0;
  ha.call=async(type,data)=>{
    if(type!=="history/history_during_period"){
      if(data?.period==="5minute") detail++;
      return original(type,data);
    }
    queries++;
    assert.equal(data.no_attributes,true);
    assert.equal(data.include_start_time_state,true);
    const start=Date.parse(data.start_time),end=Date.parse(data.end_time);
    assert.ok(end-start<=24*HOUR);
    const [prepare,tracker,wall,car]=data.entity_ids;
    const history={[prepare]:[{lu:start/1000,s:"on"}],[tracker]:[{lu:start/1000,s:"home"}],[wall]:[],[car]:[]};
    for(let ms=start;ms<end;ms+=10000){
      history[wall].push({lu:ms/1000,s:String(8+(ms%70000)/100000)});
      history[car].push({lu:ms/1000,s:ms%HOUR<HOUR/2?"0.00":"8"});
    }
    events+=history[wall].length*2+2;
    maxRows=Math.max(maxRows,history[wall].length*2+2);
    return history;
  };
  await runtime.start();
  await runtime.configure(filteredConfig(heating));
  const request={target:"a",view:"custom",from:"2026-01-01",to:"2026-01-31"};
  const [a,b]=await Promise.all([runtime.analysis(request),runtime.analysis(request)]);
  assert.equal(a.totals.kwh,372);
  assert.equal(b.totals.kwh,372);
  assert.equal(queries,31);
  assert.equal(detail,5);
  assert.equal(events,535742);
  assert.equal(maxRows,17282);
  await runtime.analysis(request);
  assert.equal(queries,31);
  assert.equal(detail,5);
  t.diagnostic(JSON.stringify({queries,detail,events,maxRows,kwh:a.totals.kwh}));
});

test("retry smaller history windows after disconnect without gaps or duplicate energy",async()=>{
  const ha=fakeHa(), original=ha.call, windows=[];
  const {runtime}=memoryRuntime(ha);
  let interrupted=false, waits=0;
  ha.waitForConnection=async()=>{if(interrupted){waits++;interrupted=false;}};
  ha.call=async(type,data)=>{
    if(type!=="history/history_during_period")return original(type,data);
    const from=Date.parse(data.start_time), to=Date.parse(data.end_time);
    windows.push((to-from)/HOUR);
    if(windows.length===1){interrupted=true;throw Error("Home Assistant connection closed");}
    return {"sensor.wall":[{lu:from/1000,s:"1"}]};
  };
  await runtime.start();
  await runtime.configure(filteredConfig({entity:"sensor.wall",field:"state",op:">",value:"0"}));
  const result=await runtime.analysis({target:"a",view:"custom",from:"2026-01-01",to:"2026-01-02"});
  assert.deepEqual(windows,[24,12,12,12,12]);
  assert.equal(waits,1);
  assert.equal(result.totals.kwh,48);
});

test("age expiry survives history boundaries and failed history isn't cached",async()=>{
  const ha=fakeHa(), original=ha.call;
  const {runtime}=memoryRuntime(ha);
  const start=localTime(2026,1,1,0,TZ);
  let calls=0;
  ha.call=async(type,data)=>{
    if(type!=="history/history_during_period")return original(type,data);
    if(++calls===1)throw Error("Access denied");
    if(!data.include_start_time_state)return {};
    return {"sensor.wall":[{lu:(start+23.5*HOUR)/1000,s:"1"}]};
  };
  await runtime.start();
  await runtime.configure(filteredConfig({entity:"sensor.wall",field:"age",op:"<",value:"60"}));
  const request={id:"heat",from:"2026-01-01",to:"2026-01-02"};
  await assert.rejects(runtime.preview(request),/Access denied/);
  const spans=await runtime.preview(request);
  assert.deepEqual(spans.map(s=>[(s.t-start)/HOUR,s.value]),[[0,null],[23.5,true],[24.5,false]]);
});

test("many meters share a bounded recorder queue",async()=>{
  const ha=fakeHa(), original=ha.call;
  let active=0,peak=0;
  ha.call=async(type,data)=>{
    active++;
    peak=Math.max(peak,active);
    await new Promise(resolve=>setImmediate(resolve));
    active--;
    return original(type,data);
  };
  const {runtime}=memoryRuntime(ha);
  await runtime.start();
  const meters=Array.from({length:8},(_,i)=>({...config.meters[0],name:"M"+i,id:"m"+i,entity:"sensor.m"+i}));
  await runtime.configure({...config,meters,sums:[{...config.sums[0],meters:meters.map(m=>m.id)}]});
  await runtime.analysis({target:"ab",view:"today"});
  assert.equal(peak,2);
});

test("power analysis only queries configured sensors and asks for initial values with units", async () => {
  const {runtime,ha}=memoryRuntime();
  await runtime.start();
  await runtime.configure({...config,meters:[{...config.meters[0],power:["sensor.main_w"]},config.meters[1]]});
  const original=ha.call;
  ha.call=async(type,data)=>{
    if(type!=="history/history_during_period")return original(type,data);
    assert.deepEqual(data.entity_ids,["sensor.main_w"]);
    assert.equal(data.include_start_time_state,true);
    assert.equal(data.no_attributes,false);
    return {"sensor.main_w":[{lu:Date.parse(data.start_time)/1000,s:"1.2",a:{unit_of_measurement:"kW"}}]};
  };
  const result=await runtime.power({meter:"a",kind:"power",hours:1,entity_ids:["sensor.other"]});
  assert.equal(result.series[0].mean,1200);
  await assert.rejects(runtime.power({meter:"b",kind:"power",hours:1}),/Missing/);
  await assert.rejects(runtime.power({meter:"nope",kind:"power",hours:1}),/Unknown/);
  await runtime.stop();
});

test("active power difference follows meter filter transitions between readings", async () => {
  const {runtime,ha}=memoryRuntime();
  await runtime.start();
  const next=filteredConfig({entity:"binary_sensor.run",field:"state",op:"=",value:"on"});
  const meter=next.meters[0];
  Object.assign(meter,{power:["sensor.p1","sensor.p2"],powerDifference:true,reactive:["sensor.q"]});
  await runtime.configure(next);
  const original=ha.call, start=NOW-HOUR;
  const sample=(minutes,s,unit="W")=>({lu:start/1000+minutes*60,s:String(s),a:{unit_of_measurement:unit}});
  ha.call=async(type,data)=>{
    if(type!=="history/history_during_period")return original(type,data);
    if(data.entity_ids.includes("binary_sensor.run"))return {
      "binary_sensor.run":[sample(0,"off"),sample(10,"on"),sample(30,"unknown"),sample(40,"off"),sample(50,"on")],
    };
    return {
      "sensor.p1":[sample(0,1,"kW"),sample(45,50)],
      "sensor.p2":[sample(0,200),sample(20,400),sample(35,"unavailable"),sample(49,100)],
      "sensor.q":[sample(0,400,"var")],
    };
  };
  const request={meter:"a",kind:"power",hours:1};
  const {series:[s]}=await runtime.power(request);
  assert.deepEqual(s.points.map(([t,v])=>[(t-start)/60000,v]),[[0,0],[10,800],[20,600],[30,null],[40,0],[50,-50]]);
  assert.equal(s.duration,50*60000);
  assert.equal(s.mean,270);
  assert.equal(s.working,20*60000);
  assert.equal(s.workMean,700);
  const reactive=await runtime.power({...request,kind:"reactive"});
  assert.equal(reactive.series[0].mean,400);
  assert.equal(reactive.paired,20*60000);
  assert.equal(reactive.meanExcess,120);
  meter.filterPower=false;
  await runtime.configure(next);
  assert.equal((await runtime.power(request)).series[0].points[0][1],800);
  await runtime.stop();
});
