import test from "node:test";
import assert from "node:assert/strict";
import {
  analyze, billingStart, compareInvoice, invoiceAmount, lineValues, easter, holidayList, isHoliday, localTime, keyOf, parts, resolveRange, settlementFixedFees, tariffFor, weekStart, zoneAt, HOUR,
} from "./tariff.mjs";
import { tariffTemplate } from "./web/templates.js";

const TZ = "Europe/Warsaw";
const at = (y, m, d, h = 0) => localTime(y, m, d, h, TZ);
const zone = (tariff, ms, holiday = false) => zoneAt(tariff, parts(ms, TZ), holiday).id;

test("Easter and Polish public holidays", () => {
  assert.deepEqual(easter(2026), [4, 5]);
  assert.deepEqual(easter(2025), [4, 20]);
  const list = holidayList(2026, { country: "PL" });
  for (const day of ["2026-01-01", "2026-01-06", "2026-04-06", "2026-05-03", "2026-06-04", "2026-11-11", "2026-12-24", "2026-12-26"])
    assert.ok(list.includes(day), day);
  assert.equal(list.length, 14);
  assert.ok(!holidayList(2024, { country: "PL" }).includes("2024-12-24"));
  assert.ok(isHoliday("2026-08-20", { country: "none", custom: ["2026-08-20"] }));
  assert.ok(!isHoliday("2026-11-11", { country: "none", custom: [] }));
});

test("G12 night zone wraps midnight and covers the afternoon", () => {
  const g12 = tariffTemplate("G12", "en");
  assert.equal(zone(g12, at(2026, 3, 10, 23)), "night");
  assert.equal(zone(g12, at(2026, 3, 10, 3)), "night");
  assert.equal(zone(g12, at(2026, 3, 10, 6)), "day");
  assert.equal(zone(g12, at(2026, 3, 10, 13)), "night");
  assert.equal(zone(g12, at(2026, 3, 10, 15)), "day");
  // G12 does not treat weekends as off-peak.
  assert.equal(zone(g12, at(2026, 3, 14, 12)), "day");
});

test("G12w uses the night zone on weekends and holidays", () => {
  const g12w = tariffTemplate("G12w", "en");
  assert.equal(zone(g12w, at(2026, 3, 14, 12)), "night");
  assert.equal(zone(g12w, at(2026, 3, 10, 12)), "day");
  assert.equal(zone(g12w, at(2026, 11, 11, 12), true), "night");
});

test("Month-limited rules and the default zone", () => {
  const tariff = {
    zones: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
    defaultZone: "a",
    rules: [{ zone: "b", days: [1, 2, 3, 4, 5], from: 10, to: 12, months: [6, 7] }],
  };
  assert.equal(zone(tariff, at(2026, 6, 1, 10)), "b");
  assert.equal(zone(tariff, at(2026, 5, 4, 10)), "a");
  assert.equal(zone(tariff, at(2026, 6, 1, 12)), "a");
});

test("The tariff valid on a date wins and later starts take precedence", () => {
  const tariffs = [
    { id: "old", validFrom: "2025-01-01", validTo: "2025-12-31" },
    { id: "new", validFrom: "2026-01-01", validTo: "" },
    { id: "promo", validFrom: "2026-06-01", validTo: "2026-06-30" },
  ];
  assert.equal(tariffFor(tariffs, [], "2025-07-01").id, "old");
  assert.equal(tariffFor(tariffs, [], "2026-03-01").id, "new");
  assert.equal(tariffFor(tariffs, [], "2026-06-15").id, "promo");
  assert.equal(tariffFor(tariffs, ["old"], "2026-03-01"), undefined);
});

test("Billing periods start on the configured day", () => {
  assert.equal(billingStart("2026-03-20", 15), "2026-03-15");
  assert.equal(billingStart("2026-03-10", 15), "2026-02-15");
  assert.equal(billingStart("2026-01-10", 15), "2025-12-15");
  assert.equal(billingStart("2026-03-10", 15, 1), "2026-03-15");
  assert.equal(weekStart("2026-03-15"), "2026-03-09");
  const range = resolveRange({ view: "billing", billingDay: 15 }, at(2026, 3, 10, 12), TZ);
  assert.deepEqual([range.from, range.to, range.bucket], ["2026-02-15", "2026-03-14", "day"]);
  const previous = resolveRange({ view: "billing", billingDay: 15, offset: -1 }, at(2026, 3, 10, 12), TZ);
  assert.deepEqual([previous.from, previous.to], ["2026-01-15", "2026-02-14"]);
});

test("Ranges handle DST days and custom limits", () => {
  const day = resolveRange({ view: "today" }, at(2026, 3, 29, 12), TZ);
  assert.equal((day.end - day.start) / HOUR, 23);
  const autumn = resolveRange({ view: "today" }, at(2026, 10, 25, 12), TZ);
  assert.equal((autumn.end - autumn.start) / HOUR, 25);
  assert.equal(resolveRange({ view: "custom", from: "2026-01-01", to: "2026-01-02" }, Date.now(), TZ).bucket, "hour");
  assert.equal(resolveRange({ view: "custom", from: "2026-01-01", to: "2026-03-01" }, Date.now(), TZ).bucket, "day");
  assert.equal(resolveRange({ view: "custom", from: "2025-01-01", to: "2026-03-01" }, Date.now(), TZ).bucket, "month");
  assert.throws(() => resolveRange({ view: "custom", from: "2026-02-01", to: "2026-01-01" }, Date.now(), TZ));
  assert.throws(() => resolveRange({ view: "custom", from: "2020-01-01", to: "2026-01-01" }, Date.now(), TZ));
  const year = resolveRange({ view: "year" }, at(2026, 5, 5), TZ);
  assert.deepEqual([year.from, year.to, year.bucket], ["2026-01-01", "2026-12-31", "month"]);
  assert.equal(keyOf(year.end, TZ), "2027-01-01");
});

test("Analysis splits energy by zone and accrues fixed fees", () => {
  const tariff = { ...tariffTemplate("G12", "en", { validFrom: "2026-01-01", validTo: "2026-12-31", id: "g12" }), fees: [{ name: "Fee", amount: 31, per: "month" }] };
  tariff.zones.find((z) => z.id === "day").price = 1;
  tariff.zones.find((z) => z.id === "night").price = 0.5;
  const range = resolveRange({ view: "month" }, at(2026, 3, 20), TZ);
  const hours = [];
  for (let t = range.start; t < range.end; t += HOUR) hours.push({ t, kwh: 1 });
  const result = analyze({ readings: [{ meter: { tariffs: [] }, hours }], tariffs: [tariff], holidays: { country: "PL" }, range, timeZone: TZ, now: range.end + HOUR });
  const day = result.zones.find((z) => z.name === tariff.zones.find((x) => x.id === "day").name);
  const night = result.zones.find((z) => z.name === tariff.zones.find((x) => x.id === "night").name);
  // March 2026 has 743 hours (DST); night is 22–6 and 13–15, i.e. 10 h a day.
  assert.equal(result.totals.kwh, 743);
  assert.equal(night.kwh, 309);
  assert.equal(day.kwh, 434);
  assert.equal(result.totals.energyCost, 434 + 309 * 0.5);
  assert.equal(result.totals.fees, 31);
  assert.equal(result.buckets.length, 31);
  assert.equal(result.buckets[28].total, 23);
  assert.equal(result.forecast, undefined);
});

test("settlement fixed fees come from each selected tariff once and follow invoice kind", () => {
  const tariff = {
    id: "flat", validFrom: "2026-01-01", validTo: "2026-12-31", vat: 10,
    fees: [{ name: "Operator", amount: 31, per: "month", by: "operator" }, { name: "Seller", amount: 12.5, per: "month", by: "seller" }],
  };
  const meters = [{ tariffs: ["flat"] }, { tariffs: ["flat"] }];
  const start = at(2026, 3, 1), end = at(2026, 3, 11);
  assert.equal(settlementFixedFees(meters, [tariff], start, end, TZ, "operator"), 11);
  assert.equal(settlementFixedFees(meters, [tariff], start, end, TZ, "seller"), 4.44);
  assert.equal(settlementFixedFees(meters, [tariff], start, end, TZ, "full"), 15.44);
});

test("Forecast extrapolates energy and includes fees for the whole period", () => {
  const tariff = { id: "flat", zones: [{ id: "all", name: "All", color: "#000000", price: 1 }], rules: [], defaultZone: "all", fees: [{ name: "Fee", amount: 30, per: "month" }] };
  const range = resolveRange({ view: "month" }, at(2026, 4, 16), TZ);
  const now = at(2026, 4, 16);
  const hours = [];
  for (let t = range.start; t < now; t += HOUR) hours.push({ t, kwh: 0.5 });
  const result = analyze({ readings: [{ meter: { tariffs: [] }, hours }], tariffs: [tariff], holidays: {}, range, timeZone: TZ, now });
  assert.equal(result.totals.kwh, 180);
  assert.equal(result.totals.fees, 15);
  assert.deepEqual(result.forecast, { kwh: 360, total: 390 });
  const rolling = analyze({ readings: [], tariffs: [tariff], holidays: {}, range: resolveRange({ view: "24h" }, now, TZ), timeZone: TZ, now });
  assert.equal(rolling.forecast, undefined);
});

test("Invoices are compared with measured values per zone", () => {
  const analysis = {
    start: 0, end: 100, measuredUntil: 50,
    zones: [{ name: "Day", kwh: 100 }, { name: "Night", kwh: 50 }],
    totals: { kwh: 150, total: 120 },
  };
  const result = compareInvoice({ id: "x", zones: { Day: 98, Night: 50 }, amount: 125 }, analysis);
  assert.deepEqual(result.zones.map((z) => z.difference), [2, 0]);
  assert.equal(result.kwhDifference, 2);
  assert.equal(result.amountDifference, -5);
  assert.equal(result.coverage, 0.5);
});

test("Charges per zone, VAT and the seller/operator split", () => {
  const tariff = {
    id: "g12", vat: 23, zones: [{ id: "day", name: "Day", color: "#000000", price: 0.6 }, { id: "night", name: "Night", color: "#000000", price: 0.4 }],
    rules: [{ zone: "night", days: [1, 2, 3, 4, 5, 6, 7], from: 0, to: 12 }], defaultZone: "day",
    charges: [{ name: "Network", by: "operator", price: 0, zones: { day: 0.3, night: 0.05 } }, { name: "OZE", by: "operator", price: 0.01, zones: {} }],
    fees: [{ name: "Capacity", by: "operator", amount: 31, per: "month" }, { name: "Trade", by: "seller", amount: 31, per: "month" }],
  };
  const range = resolveRange({ view: "month" }, at(2026, 1, 20), TZ);
  const hours = [];
  for (let t = range.start; t < range.end; t += HOUR) hours.push({ t, kwh: 1 });
  const { totals, zones } = analyze({ readings: [{ meter: { tariffs: [] }, hours }], tariffs: [tariff], holidays: {}, range, timeZone: TZ, now: range.end });
  // January: 372 night hours and 372 day hours.
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.011, `${a} ≠ ${b}`);
  near(totals.energyCost, (372 * 0.6 + 372 * 0.4) * 1.23);
  near(totals.charges, (372 * 0.3 + 372 * 0.05 + 744 * 0.01) * 1.23);
  near(totals.fees, 62 * 1.23);
  near(totals.vat, (totals.total / 1.23) * 0.23);
  near(totals.seller, (372 * 0.6 + 372 * 0.4 + 31) * 1.23);
  near(totals.seller + totals.operator, totals.total);
  assert.deepEqual(totals.chargeItems.map((c) => [c.name, c.kwh]), [["Network", 744], ["OZE", 744]]);
  assert.deepEqual(totals.feeItems.map((f) => f.by), ["operator", "seller"]);
  near(zones.find((zone) => zone.name === "Day").seller, 372 * 0.6 * 1.23);
  near(zones.find((zone) => zone.name === "Day").operator, 372 * 0.31 * 1.23);
  near(zones.find((zone) => zone.name === "Night").seller, 372 * 0.4 * 1.23);
  near(zones.find((zone) => zone.name === "Night").operator, 372 * 0.06 * 1.23);
  assert.deepEqual(zones.map(({ name, averageRate }) => [name, averageRate]), [
    ["Day", { net: 0.91, gross: 1.1193 }],
    ["Night", { net: 0.46, gross: 0.5658 }],
  ]);
});

test("Average zone rates use measured kWh and the VAT in effect for each tariff", () => {
  const range = resolveRange({ view: "custom", from: "2026-03-01", to: "2026-03-03" }, at(2026, 3, 4), TZ);
  const tariff = { zones: [{ id: "day", name: "Day", price: 1 }, { id: "night", name: "Night", price: 0.5 }],
    defaultZone: "day", rules: [{ zone: "night", days: [1, 2, 3, 4, 5, 6, 7], from: 0, to: 6 }], fees: [] };
  const tariffs = [
    { ...tariff, id: "old", validTo: "2026-03-01", vat: 10 },
    { ...tariff, id: "new", validFrom: "2026-03-02", validTo: "2026-03-02", vat: 20,
      zones: [{ ...tariff.zones[0], price: 2 }, tariff.zones[1]] },
  ];
  const hours = [
    { t: at(2026, 3, 1, 12), kwh: 1 },
    { t: at(2026, 3, 2, 12), kwh: 3 },
    { t: at(2026, 3, 2, 2), kwh: 0 },
    { t: at(2026, 3, 3, 12), kwh: 2 },
  ];
  const run = () => analyze({ readings: [{ meter: { tariffs: [] }, hours }], tariffs, holidays: {}, range, timeZone: TZ, now: range.end });
  assert.deepEqual(run().zones.map(({ name, averageRate }) => [name, averageRate]), [
    ["Day", { net: 1.75, gross: 2.075 }],
    ["Night", null],
    ["", null],
  ]);
  hours[2].kwh = 0.005;
  const night = run().zones.find((z) => z.name === "Night");
  assert.equal(night.cost, 0);
  assert.deepEqual(night.averageRate, { net: 0.5, gross: 0.6 });
});

test("Invoice lines are rounded per line and compared by invoice kind", () => {
  assert.deepEqual(lineValues({ quantity: 392, price: 0.627, vat: 23 }), { net: 245.78, vat: 56.53, gross: 302.31 });
  const invoice = { id: "x", zones: {}, amount: null, lines: [{ quantity: 1, price: 10, vat: 23 }, { quantity: 2, price: 5, vat: 0 }] };
  assert.equal(invoiceAmount(invoice), 22.3);
  assert.equal(invoiceAmount({ ...invoice, amount: 20 }), 20);
  const analysis = { start: 0, end: 1, measuredUntil: 1, zones: [], totals: { kwh: 0, total: 30, seller: 12, operator: 18 } };
  assert.equal(compareInvoice({ ...invoice, kind: "seller" }, analysis).amountDifference, 12 - 22.3);
  assert.equal(compareInvoice({ ...invoice, kind: "operator" }, analysis).estimated, 18);
  assert.equal(compareInvoice(invoice, analysis).amountDifference, 7.7);
});

test("Cost without fixed fees is rounded after adding energy and per-kWh charges", () => {
  const tariff = {
    id: "flat", zones: [{ id: "all", name: "All", price: 0.004 }], defaultZone: "all", rules: [],
    charges: [{ name: "Variable", price: 0.004, by: "operator" }], fees: [{ name: "Fixed", amount: 1, per: "day" }],
  };
  const range = resolveRange({ view: "today" }, at(2026, 3, 20), TZ);
  const { totals } = analyze({
    readings: [{ meter: {}, hours: [{ t: range.start, kwh: 1 }] }],
    tariffs: [tariff], holidays: {}, range, timeZone: TZ, now: range.end,
  });
  assert.equal(totals.energyCost, 0);
  assert.equal(totals.charges, 0);
  assert.equal(totals.variableCost, 0.01);
  assert.equal(totals.total, 1.01);
});

test("Excluding fixed fees keeps their subtotal but removes them from costs, VAT and forecast", () => {
  const tariff = {
    id: "flat", vat: 25, zones: [{ id: "all", name: "All", price: 1 }], rules: [],
    charges: [{ name: "Distribution", price: 1, by: "operator" }],
    fees: [{ name: "Fixed", amount: 24, per: "day", by: "operator" }],
  };
  const now = at(2026, 3, 20, 12);
  const range = resolveRange({ view: "today" }, now, TZ);
  const hours = Array.from({ length: 12 }, (_, i) => ({ t: range.start + i * HOUR, kwh: 1 }));
  const options = { readings: [{ meter: {}, hours }], tariffs: [tariff], holidays: {}, range, timeZone: TZ, now };
  const full = analyze(options);
  const usage = analyze({ ...options, includeFixedFees: false });
  assert.equal(full.totals.total, 45);
  assert.equal(usage.totals.total, 30);
  assert.equal(usage.totals.fees, 15);
  assert.deepEqual(usage.totals.feeItems, full.totals.feeItems);
  assert.equal(usage.totals.vat, 6);
  assert.equal(usage.totals.operator, 15);
  assert.deepEqual(usage.buckets.slice(0, 12).map((b) => b.cost), Array(12).fill(2.5));
  assert.deepEqual(usage.forecast, { kwh: 24, total: 60 });
  assert.deepEqual(usage.zones, full.zones);
});

test("Daily zone min, average and max include zero-use days and exclude gaps from any meter", () => {
  const tariff = tariffTemplate("G12w", "en");
  const now = at(2026, 3, 10, 12);
  const range = resolveRange({ view: "custom", from: "2026-03-06", to: "2026-03-10" }, now, TZ);
  const hours = [];
  for (let t = range.start; t < now; t += HOUR) {
    const { day } = parts(t, TZ);
    hours.push({ t, kwh: day === 6 ? 1 : day === 7 ? 0 : day === 9 ? 2 : 10 });
  }
  const other = hours
    .filter(({ t }) => t !== at(2026, 3, 8, 11))
    .map(({ t, kwh }) => ({ t, kwh: kwh / 2 }));
  const run = (range) => analyze({
    readings: [{ meter: {}, hours }, { meter: {}, hours: other }],
    tariffs: [tariff], holidays: {}, range, timeZone: TZ, now, includeDailyUsage: true,
  }).dailyUsage;
  const result = run(range);
  assert.deepEqual([result.days, result.possibleDays], [3, 4]);
  assert.deepEqual(result.zones.map(({ name, min, average, max }) => [name, min, average, max]), [
    ["Day", 0, 21, 42], ["Night", 0, 15, 30],
  ]);
  assert.deepEqual(run({ ...range, bucket: "month" }), result);
});

test("Daily zone statistics count both DST day lengths without extrapolating partial ranges", () => {
  const tariff = { zones: [{ id: "flat", name: "All", price: 1 }], rules: [], fees: [] };
  for (const [month, day, expected] of [[3, 29, 23], [10, 25, 25]]) {
    const start = at(2026, month, day), end = at(2026, month, day + 1);
    const range = resolveRange({ view: "today" }, start, TZ);
    const hours = Array.from({ length: expected }, (_, i) => ({ t: start + i * HOUR, kwh: 1 }));
    const run = (range, now, hours) => analyze({
      readings: [{ meter: {}, hours }], tariffs: [tariff], holidays: {}, range, timeZone: TZ, now, includeDailyUsage: true,
    }).dailyUsage;
    assert.deepEqual(run(range, end, hours).zones.map(({ min, average, max }) => [min, average, max]), [[expected, expected, expected]]);
    assert.deepEqual(run({ ...range, start: start + HOUR }, end, hours), { days: 0, possibleDays: 0, zones: [] });
    assert.deepEqual(run(range, end - 1, hours), { days: 0, possibleDays: 0, zones: [] });
    const incomplete = [...hours.slice(1), hours[1]];
    assert.deepEqual(run(range, end, incomplete), { days: 0, possibleDays: 1, zones: [] });
  }
});

test("22 September exclusions cross tariff zones while manual kWh use the chosen rate and VAT",()=>{
  const date="2026-09-22", start=at(2026,9,22),now=start+24*HOUR;
  const tariff=tariffTemplate("G12","pl",{id:"g12",vat:23});
  tariff.zones[0].price=2;tariff.zones[1].price=1;
  tariff.charges=[{name:"Energy transport",by:"operator",price:0.5}];
  const meter={id:"car",tariffs:["g12"],adjustments:[
    {from:date+"T12:30",to:date+"T18:30",scopes:["analysis"]},
    {from:date+"T13:15",zone:tariff.zones[0].name,kwh:3,scopes:["analysis"]},
    {from:date+"T23:59",zone:tariff.zones[1].name,kwh:-1,scopes:["analysis"]},
  ]};
  const hours=Array.from({length:24},(_,i)=>({t:start+i*HOUR,kwh:1}));
  const r=analyze({readings:[{meter,hours}],tariffs:[tariff],holidays:{country:"none",custom:[]},
    range:resolveRange({view:"custom",from:date,to:date},now,TZ),timeZone:TZ,now});
  assert.equal(r.totals.kwh,20);
  assert.equal(r.buckets[13].kwh[tariff.zones[0].name],3);
  assert.equal(r.buckets[13].kwh[tariff.zones[1].name],0);
  assert.equal(r.totals.charges,12.3);
  assert.equal(r.totals.energyCost,Math.round((r.zones[0].kwh*2+r.zones[1].kwh)*123)/100);
  assert.equal(r.buckets[23].total,0);
});
