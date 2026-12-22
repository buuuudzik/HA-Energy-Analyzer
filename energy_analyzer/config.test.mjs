import test from "node:test";
import assert from "node:assert/strict";
import { defaults, fromBackup, validate } from "./config.mjs";
import { demoConfig, tariffTemplate } from "./web/templates.js";

const base = () => ({
  ...defaults(),
  tariffs: [tariffTemplate("G12", "pl", { id: "g12", validFrom: "2026-01-01", validTo: "2026-12-31" })],
  meters: [{ id: "house", name: "House", entity: "sensor.house_energy", billingDay: 15, tariffs: ["g12", "gone"] }],
  sums: [{ id: "all", name: "All", meters: ["house", "house", "missing"], billingDay: 1 }],
  invoices: [{ id: "inv", target: "house", from: "2026-01-15", to: "2026-02-14", zones: { Dzienna: "120,5" }, amount: "" }],
});

test("validates and normalises a configuration", () => {
  const config = validate({ ...base(), currency: "eur", language: "xx" });
  assert.equal(config.currency, "EUR");
  assert.equal(config.language, "auto");
  assert.deepEqual(config.meters[0].tariffs, ["g12"]);
  assert.deepEqual(config.sums[0].meters, ["house"]);
  assert.equal(config.invoices[0].zones.Dzienna, 120.5);
  assert.equal(config.invoices[0].amount, null);
});

test("rejects invalid input", () => {
  const cases = [
    (c) => (c.meters[0].billingDay = 29),
    (c) => (c.meters[0].entity = "not an entity"),
    (c) => (c.meters[0].id = "../x"),
    (c) => (c.sums[0].id = "house"),
    (c) => (c.sums[0].meters = ["missing"]),
    (c) => (c.tariffs[0].validTo = "2025-12-31"),
    (c) => (c.tariffs[0].rules[0].zone = "unknown"),
    (c) => (c.tariffs[0].rules[0].days = []),
    (c) => (c.tariffs[0].rules[0].from = 24),
    (c) => (c.tariffs[0].zones[1].name = c.tariffs[0].zones[0].name),
    (c) => (c.tariffs[0].fees = [{ name: "Fee", amount: 1, per: "week" }]),
    (c) => (c.invoices[0].target = "missing"),
    (c) => (c.invoices[0].to = "2026-01-01"),
    (c) => (c.invoices[0].zones = { Day: -1 }),
  ];
  for (const change of cases) {
    const config = base();
    change(config);
    assert.throws(() => validate(config), undefined, change.toString());
  }
  assert.throws(() => validate(null));
  assert.throws(() => validate([]));
});

test("accepts exported backups and the demo configuration", () => {
  const config = validate(base());
  assert.deepEqual(fromBackup({ app: "energy_analyzer", version: "0.1.0", config }), config);
  for (const language of ["en", "pl", "de", "es", "fr", "it", "pt"]) {
    const demo = validate({ ...defaults(), ...demoConfig(language, 2026) });
    assert.equal(demo.meters.length, 3);
    assert.equal(demo.sums.length, 1);
    assert.ok(demo.tariffs.every((t) => t.zones.every((z) => z.name)));
  }
});
