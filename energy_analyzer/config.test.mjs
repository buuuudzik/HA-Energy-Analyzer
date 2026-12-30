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
    (c) => (c.tariffs[0].vat = 120),
    (c) => (c.tariffs[0].charges = [{ name: "", price: 1 }]),
    (c) => (c.tariffs[0].charges = [{ name: "X", price: -1 }]),
    (c) => (c.invoices[0].lines = [{ name: "", quantity: 1, price: 1 }]),
    (c) => (c.invoices[0].lines = [{ name: "X", quantity: 1, price: 1, vat: 101 }]),
  ];
  for (const change of cases) {
    const config = base();
    change(config);
    assert.throws(() => validate(config), undefined, change.toString());
  }
  assert.throws(() => validate(null));
  assert.throws(() => validate([]));
});

test("normalises tariff charges and invoice lines", () => {
  const config = base();
  config.tariffs[0].vat = "23";
  config.tariffs[0].charges = [{ name: "Network", price: "0.1", zones: { day: "0.3", night: "", gone: 1 } }];
  config.tariffs[0].fees = [{ name: "Capacity", amount: 24.05, per: "month", by: "seller" }, { name: "Meter", amount: 1, per: "month", by: "other" }];
  config.invoices[0].kind = "bogus";
  config.invoices[0].lines = [{ name: "Energy", by: "seller", type: "energy", zone: "Dzienna", quantity: "100", price: "0,6".replace(",", "."), vat: 23 }, { name: "Fee", type: "fee", quantity: 1, price: 10 }];
  const result = validate(config);
  assert.equal(result.tariffs[0].vat, 23);
  assert.deepEqual(result.tariffs[0].charges, [{ name: "Network", by: "operator", price: 0.1, zones: { day: 0.3 } }]);
  assert.deepEqual(result.tariffs[0].fees.map((f) => f.by), ["seller", "operator"]);
  assert.equal(result.invoices[0].kind, "full");
  assert.deepEqual(result.invoices[0].lines, [
    { name: "Energy", by: "seller", type: "energy", zone: "Dzienna", quantity: 100, unit: "kWh", price: 0.6, vat: 23 },
    { name: "Fee", by: "operator", type: "fee", zone: "", quantity: 1, unit: "mc", price: 10, vat: 0 },
  ]);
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

test("settlements are validated", () => {
  const settlement = { id: "s", from: "2026-01-01", to: "2026-02-28", kind: "operator", zones: [{ name: "Dzienna", kwh: "100,5", production: "" }], meters: ["house", "gone"], amount: "" };
  const config = validate({ ...base(), settlements: [settlement] });
  assert.deepEqual(config.settlements[0].zones, [{ name: "Dzienna", kwh: 100.5, production: 0 }]);
  assert.deepEqual(config.settlements[0].meters, ["house"]);
  assert.equal(config.settlements[0].amount, null);
  assert.equal(config.settlements[0].fixedFees, null);
  assert.equal(validate({ ...base(), settlements: [{ ...settlement, fixedFees: "42,34" }] }).settlements[0].fixedFees, 42.34);
  assert.throws(() => validate({ ...base(), settlements: [{ ...settlement, fixedFees: -1 }] }), /fixed fees/);
  assert.throws(() => validate({ ...base(), settlements: [{ ...settlement, meters: ["gone"] }] }), /meter/);
  assert.throws(() => validate({ ...base(), settlements: [{ ...settlement, zones: [] }] }), /zone/);
  assert.throws(() => validate({ ...base(), settlements: [{ ...settlement, to: "2025-12-31" }] }), /ends before/);
  assert.deepEqual(validate(base()).settlements, []);
});

test("virtual meters validate inputs and keep stable statistics IDs in backups", () => {
  const virtual = {key:"lamp_1234", source:"light.hall", watts:"7,5"};
  const meter = {id:"hall", name:"Hall", virtual};
  const {meters} = validate({meters:[meter]});
  assert.equal(meters[0].entity, "sensor.energy_analyzer_lamp_1234_energy");
  assert.equal(meters[0].virtual.watts, 7.5);
  assert.deepEqual(fromBackup({app:"energy_analyzer",config:{meters}}).meters, meters);
  for (const change of [{watts:0},{watts:-1},{watts:""},{watts:Infinity},{watts:undefined},
    {key:"a.b"},{source:"bad"},{source:meters[0].entity}])
    assert.throws(() => validate({meters:[{...meter, virtual:{...virtual,...change}}]}));
  assert.throws(() => validate({meters:[meter, {...meter,id:"duplicate"}]}));
});
