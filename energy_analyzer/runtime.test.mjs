import test from "node:test";
import assert from "node:assert/strict";
import { createRuntime, VERSION } from "./runtime.mjs";
import { createApp } from "./server.mjs";
import { localTime, HOUR } from "./tariff.mjs";

const TZ = "Europe/Warsaw";
const NOW = localTime(2026, 3, 20, 12, TZ) + 30 * 60000;

function fakeHa({ connected = true } = {}) {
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
        ];
      if (type === "recorder/statistics_during_period") {
        const id = data.statistic_ids[0], start = Date.parse(data.start_time), end = Date.parse(data.end_time);
        const rows = [];
        if (data.period === "hour")
          for (let t = start; t < end && t + HOUR <= NOW - HOUR; t += HOUR) rows.push({ start: t, change: 1 });
        else for (let t = start; t < end; t += 300000) rows.push({ start: new Date(t).toISOString(), change: 0.05 });
        return { [id]: rows };
      }
      if (type === "energy_analyzer/status") return { version: VERSION };
      throw new Error("unexpected " + type);
    },
  };
}

function memoryRuntime(ha = fakeHa()) {
  const files = new Map();
  const runtime = createRuntime({
    ha,
    file: "/data/ea.json",
    now: () => NOW,
    timeZone: TZ,
    write: async (path, content) => files.set(path, content),
    move: async (from, to) => { files.set(to, files.get(from)); files.delete(from); },
    read: async (path) => { if (!files.has(path)) throw Object.assign(new Error("missing"), { code: "ENOENT" }); return files.get(path); },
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
  const sum = await runtime.analysis({ target: "ab", view: "today" });
  assert.equal(sum.totals.kwh, 2 * today.totals.kwh);
  assert.equal(sum.target.kind, "sum");
  const widget = await runtime.widgetAnalysis({ target: "ab", view: "today" });
  assert.deepEqual(widget.entities, ["sensor.a", "sensor.b"]);
  await assert.rejects(runtime.analysis({ target: "nope" }));
  await runtime.stop();
});

test("panel data lists energy entities and holidays", async () => {
  const { runtime } = memoryRuntime();
  await runtime.start();
  const panel = await runtime.panel();
  assert.equal(panel.connected, true);
  assert.equal(panel.today, "2026-03-20");
  assert.deepEqual(panel.entities.filter((e) => !e.demo).map((e) => [e.id, e.statistics]), [["sensor.grid", true]]);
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
  const analysis = await response.json();
  assert.equal(analysis.entities, undefined);
  assert.equal(analysis.from, "2026-03-01");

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
