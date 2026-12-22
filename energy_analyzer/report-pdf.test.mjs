import test from "node:test";
import assert from "node:assert/strict";
import { settlementPdf, textWidth } from "./report-pdf.mjs";
import { pdfText } from "./pdf.mjs";
import { settle } from "./tariff.mjs";

const analysis = (zones, buckets) => ({
  zones, buckets, start: 0, end: 10, measuredUntil: 5,
  totals: { kwh: zones.reduce((a, z) => a + z.kwh, 0), energyCost: 10, chargeItems: [{ by: "operator", amount: 4 }, { by: "seller", amount: 1 }] },
});

test("settle splits the bill per zone and meter", () => {
  const settlement = { id: "s", number: "1", from: "2026-01-01", to: "2026-01-31", kind: "operator", amount: 40,
    zones: [{ name: "Dzienna", kwh: 100, production: 10 }, { name: "Nocna", kwh: 50, production: 0 }] };
  const a = analysis([{ name: "Dzienna", kwh: 60, color: "#f00" }], [{ key: "k", label: "1", total: 60 }]);
  const b = analysis([{ name: "Nocna", kwh: 40, color: "#00f" }, { name: "Szczyt", kwh: 5 }], [{ key: "k", label: "1", total: 45 }]);
  const combined = analysis([{ name: "Dzienna", kwh: 60, color: "#f00" }, { name: "Nocna", kwh: 40, color: "#00f" }, { name: "Szczyt", kwh: 5 }], [{ key: "k", label: "1", total: 105 }]);
  const r = settle(settlement, combined, [{ meter: { id: "a", name: "A" }, analysis: a }, { meter: { id: "b", name: "B" }, analysis: b }]);
  assert.deepEqual(r.zones.map((z) => [z.name, z.invoiced, z.measured, z.share, z.billed]),
    [["Dzienna", 100, 60, 0.6, 90], ["Nocna", 50, 40, 0.8, 50], ["Szczyt", 0, 5, null, 0]]);
  assert.equal(r.totals.share, 0.7);
  assert.equal(r.totals.unexplained, 45);
  // Operator bill: only operator per-kWh charges count.
  assert.deepEqual(r.meters.map((m) => m.cost), [4, 4]);
  assert.equal(r.totals.costShare, 0.2);
  assert.equal(r.totals.unitPrice, 0.2857);
  assert.deepEqual(r.buckets[0].meters, [60, 45]);
  assert.equal(r.coverage, 0.5);
});

test("settlement PDF is valid and keeps Polish letters", () => {
  const report = {
    number: "OSD/2026/01", issued: "2026-02-03", from: "2026-01-01", to: "2026-01-31", kind: "operator", note: "Zażółć gęślą jaźń",
    zones: [{ name: "Dzienna", color: "#f2a516", invoiced: 100, production: 5, billed: 95, measured: 70, unexplained: 30, share: 0.7 }],
    meters: [{ id: "a", name: "Pompa ciepła", kwh: 70, zones: { Dzienna: 70 }, cost: 12.5, share: 0.7 }],
    totals: { invoiced: 100, production: 5, billed: 95, measured: 70, unexplained: 30, share: 0.7, amount: 50, cost: 12.5, costShare: 0.25, unexplainedCost: 37.5, unitPrice: 0.5263 },
    buckets: Array.from({ length: 31 }, (_, i) => ({ key: String(i), label: String(i + 1), total: 2, meters: [2] })),
    coverage: 1,
  };
  const pdf = settlementPdf(report, { language: "pl", currency: "PLN", created: "2026-02-05T10:00:00Z", version: "0.3.0" });
  assert.equal(pdf.subarray(0, 8).toString("latin1"), "%PDF-1.4");
  assert.match(pdf.subarray(-6).toString("latin1"), /%%EOF/);
  const text = pdfText(pdf).flat().map((l) => l.map((c) => c.text).join(" ")).join("\n");
  for (const expected of ["Raport rozliczenia faktury", "OSD/2026/01", "Pompa ciepła", "Zażółć gęślą jaźń", "70,0 %", "Uzasadnione"])
    assert.ok(text.includes(expected), expected + " missing in:\n" + text);
  assert.ok(textWidth("Wąż", 10) > textWidth("ił", 10));
});
