// Calendar, tariff and cost logic. Pure functions, shared by the runtime and tests.
export const HOUR = 3600000;
export const HOLIDAY = 8;

const formatters = new Map();
function formatter(timeZone) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "numeric",
      day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

export function parts(ms, timeZone) {
  const p = {};
  for (const { type, value } of formatter(timeZone).formatToParts(new Date(ms)))
    if (type !== "literal") p[type] = Number(value);
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() || 7;
  return { year: p.year, month: p.month, day: p.day, hour: p.hour % 24, minute: p.minute, second: p.second, weekday };
}

function offset(ms, timeZone) {
  const p = parts(ms, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

// Local wall-clock time to epoch ms. Day and month overflow is normalised like Date.UTC.
export function localTime(year, month, day, hour, timeZone) {
  const guess = Date.UTC(year, month - 1, day, hour);
  let ms = guess - offset(guess, timeZone);
  const second = offset(ms, timeZone);
  if (guess - ms !== second) ms = guess - second;
  return ms;
}

export function dateKey(year, month, day) {
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
}
export const keyOf = (ms, timeZone) => {
  const p = parts(ms, timeZone);
  return dateKey(p.year, p.month, p.day);
};
export const splitKey = (key) => key.split("-").map(Number);
export const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();

export function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  return [Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1];
}

const holidayCache = new Map();
export function polishHolidays(year) {
  let set = holidayCache.get(year);
  if (set) return set;
  const [em, ed] = easter(year);
  const shift = (days) => dateKey(year, em, ed + days);
  set = new Set([
    dateKey(year, 1, 1), dateKey(year, 1, 6), shift(0), shift(1),
    dateKey(year, 5, 1), dateKey(year, 5, 3), shift(49), shift(60),
    dateKey(year, 8, 15), dateKey(year, 11, 1), dateKey(year, 11, 11),
    ...(year >= 2025 ? [dateKey(year, 12, 24)] : []),
    dateKey(year, 12, 25), dateKey(year, 12, 26),
  ]);
  holidayCache.set(year, set);
  return set;
}

export function holidayList(year, holidays = {}) {
  const auto = holidays.country === "PL" ? [...polishHolidays(year)] : [];
  return [...new Set([...auto, ...(holidays.custom ?? []).filter((d) => d.startsWith(year + "-"))])].sort();
}

export const isHoliday = (key, holidays = {}) =>
  (holidays.country === "PL" && polishHolidays(Number(key.slice(0, 4))).has(key)) ||
  (holidays.custom ?? []).includes(key);

const inHours = (from, to, hour) =>
  from === to || (from < to ? hour >= from && hour < to : hour >= from || hour < to);

const ruleMatches = (rule, day, p) =>
  rule.days.includes(day) &&
  (!rule.months?.length || rule.months.includes(p.month)) &&
  inHours(rule.from, rule.to % 24, p.hour);

// Holiday rules take precedence on holidays; otherwise the weekday rules apply.
export function zoneAt(tariff, p, holiday) {
  const rule =
    (holiday && tariff.rules.find((r) => ruleMatches(r, HOLIDAY, p))) ||
    tariff.rules.find((r) => ruleMatches(r, p.weekday, p));
  const id = rule?.zone ?? tariff.defaultZone ?? tariff.zones[0]?.id;
  return tariff.zones.find((z) => z.id === id) ?? tariff.zones[0];
}

export function tariffFor(tariffs, ids, key) {
  let best;
  for (const tariff of tariffs) {
    if (ids?.length && !ids.includes(tariff.id)) continue;
    if (tariff.validFrom && key < tariff.validFrom) continue;
    if (tariff.validTo && key > tariff.validTo) continue;
    if (!best || (tariff.validFrom || "") >= (best.validFrom || "")) best = tariff;
  }
  return best;
}

export function weekStart(key) {
  const [y, m, d] = splitKey(key);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
  return dateKey(y, m, d - weekday + 1);
}

// Billing day d means the period runs from day d to day d-1 of the next month.
export function billingStart(key, billingDay = 1, offsetMonths = 0) {
  const [y, m, d] = splitKey(key);
  const start = Math.min(Math.max(1, billingDay), 28);
  return dateKey(y, m - (d < start ? 1 : 0) + offsetMonths, start);
}

export const VIEWS = ["today", "24h", "week", "month", "billing", "year", "custom"];

export function resolveRange({ view = "billing", offset = 0, from, to, billingDay = 1 }, now, timeZone) {
  const today = keyOf(now, timeZone);
  const [y, m, d] = splitKey(today);
  const at = (key, days = 0) => {
    const [a, b, c] = splitKey(key);
    return localTime(a, b, c + days, 0, timeZone);
  };
  let start, end, bucket = "day";
  if (view === "today") {
    start = localTime(y, m, d + offset, 0, timeZone);
    end = localTime(y, m, d + offset + 1, 0, timeZone);
    bucket = "hour";
  } else if (view === "24h") {
    end = Math.floor(now / HOUR) * HOUR + HOUR + offset * 24 * HOUR;
    start = end - 24 * HOUR;
    bucket = "hour";
  } else if (view === "week") {
    const monday = weekStart(today);
    start = at(monday, offset * 7);
    end = at(monday, offset * 7 + 7);
  } else if (view === "month") {
    start = localTime(y, m + offset, 1, 0, timeZone);
    end = localTime(y, m + offset + 1, 1, 0, timeZone);
  } else if (view === "year") {
    start = localTime(y + offset, 1, 1, 0, timeZone);
    end = localTime(y + offset + 1, 1, 1, 0, timeZone);
    bucket = "month";
  } else if (view === "billing") {
    const [a, b, c] = splitKey(billingStart(today, billingDay, offset));
    start = localTime(a, b, c, 0, timeZone);
    end = localTime(a, b + 1, c, 0, timeZone);
  } else if (view === "custom") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(to ?? "") || to < from)
      throw new Error("Invalid custom range.");
    start = at(from);
    end = at(to, 1);
    const days = Math.round((end - start) / (24 * HOUR));
    if (days > 1100) throw new Error("Custom range is limited to three years.");
    bucket = days <= 2 ? "hour" : days <= 92 ? "day" : "month";
  } else throw new Error("Unknown view.");
  return { view, offset, start, end, bucket, from: keyOf(start, timeZone), to: keyOf(end - 1, timeZone) };
}

function bucketKey(ms, bucket, timeZone) {
  if (bucket === "hour") return String(Math.floor(ms / HOUR) * HOUR);
  const p = parts(ms, timeZone);
  return bucket === "month" ? dateKey(p.year, p.month, 1).slice(0, 7) : dateKey(p.year, p.month, p.day);
}

function bucketList(range, timeZone) {
  const list = [];
  if (range.bucket === "hour") {
    for (let t = range.start; t < range.end; t += HOUR) {
      const p = parts(t, timeZone);
      list.push({ key: String(t), start: t, label: String(p.hour).padStart(2, "0") + ":00" });
    }
    return list;
  }
  let [y, m, d] = splitKey(keyOf(range.start, timeZone));
  for (let t = range.start; t < range.end; ) {
    const p = parts(t, timeZone);
    list.push({
      key: bucketKey(t, range.bucket, timeZone),
      start: t,
      label: range.bucket === "month"
        ? String(p.month).padStart(2, "0") + "." + p.year
        : String(p.day).padStart(2, "0") + "." + String(p.month).padStart(2, "0"),
      weekday: p.weekday,
    });
    if (range.bucket === "month") { m += 1; d = 1; } else d += 1;
    t = localTime(y, m, d, 0, timeZone);
  }
  return list;
}

export const round = (value, digits = 3) => Math.round(value * 10 ** digits) / 10 ** digits;

const dayHours = new Map();
function hoursInDay(key, timeZone) {
  const cacheKey = key + timeZone;
  let hours = dayHours.get(cacheKey);
  if (hours == null) {
    const [y, m, d] = splitKey(key);
    hours = Math.round((localTime(y, m, d + 1, 0, timeZone) - localTime(y, m, d, 0, timeZone)) / HOUR);
    if (dayHours.size > 5000) dayHours.clear();
    dayHours.set(cacheKey, hours);
  }
  return hours;
}

export function hourlyFee(fee, p, key, timeZone) {
  const perDay =
    fee.per === "day" ? fee.amount
    : fee.per === "year" ? fee.amount / (daysInMonth(p.year, 2) === 29 ? 366 : 365)
    : fee.amount / daysInMonth(p.year, p.month);
  return perDay / hoursInDay(key, timeZone);
}

function feesBetween(meter, tariffs, start, end, timeZone, visit) {
  let total = 0;
  for (let t = start; t < end; t += HOUR) {
    const p = parts(t, timeZone), key = dateKey(p.year, p.month, p.day);
    for (const fee of tariffFor(tariffs, meter.tariffs, key)?.fees ?? []) {
      const amount = hourlyFee(fee, p, key, timeZone);
      total += amount;
      visit?.(fee, amount, t);
    }
  }
  return total;
}

// readings: [{meter, hours: [{t, kwh}]}]. Fixed fees accrue per hour until `now`.
export function analyze({ readings, tariffs, holidays, range, timeZone, now }) {
  const buckets = bucketList(range, timeZone);
  const index = new Map(buckets.map((b) => [b.key, b]));
  for (const b of buckets) Object.assign(b, { kwh: {}, total: 0, cost: 0 });
  const zones = new Map();
  const zone = (z) => {
    const name = z?.name ?? "";
    if (!zones.has(name)) zones.set(name, { name, color: z?.color ?? "#9aa7b1", kwh: 0, cost: 0 });
    return zones.get(name);
  };
  for (const tariff of tariffs)
    if (readings.some(({ meter }) => !meter.tariffs?.length || meter.tariffs.includes(tariff.id)) &&
        (!tariff.validFrom || tariff.validFrom <= range.to) && (!tariff.validTo || tariff.validTo >= range.from))
      for (const z of tariff.zones) zone(z);
  const fees = new Map();
  let energyCost = 0, kwh = 0, latest = 0;
  const until = Math.min(range.end, now);
  for (const { meter, hours } of readings) {
    for (const { t, kwh: value } of hours) {
      if (t < range.start || t >= range.end || !Number.isFinite(value)) continue;
      const p = parts(t, timeZone), key = dateKey(p.year, p.month, p.day);
      const tariff = tariffFor(tariffs, meter.tariffs, key);
      const z = tariff ? zoneAt(tariff, p, isHoliday(key, holidays)) : undefined;
      const entry = zone(z);
      const cost = value * (z?.price ?? 0);
      entry.kwh += value;
      entry.cost += cost;
      energyCost += cost;
      kwh += value;
      latest = Math.max(latest, t + HOUR);
      const bucket = index.get(bucketKey(t, range.bucket, timeZone));
      if (bucket) {
        bucket.kwh[entry.name] = (bucket.kwh[entry.name] ?? 0) + value;
        bucket.total += value;
        bucket.cost += cost;
      }
    }
    feesBetween(meter, tariffs, range.start, until, timeZone, (fee, amount, t) => {
      fees.set(fee.name, (fees.get(fee.name) ?? 0) + amount);
      const bucket = index.get(bucketKey(t, range.bucket, timeZone));
      if (bucket) bucket.cost += amount;
    });
  }
  const feeTotal = [...fees.values()].reduce((a, b) => a + b, 0);
  const result = {
    ...range,
    timeZone,
    zones: [...zones.values()].map((z) => ({ ...z, kwh: round(z.kwh), cost: round(z.cost, 2) })),
    buckets: buckets.map((b) => ({
      ...b,
      total: round(b.total),
      cost: round(b.cost, 2),
      kwh: Object.fromEntries(Object.entries(b.kwh).map(([k, v]) => [k, round(v)])),
    })),
    totals: {
      kwh: round(kwh),
      energyCost: round(energyCost, 2),
      fees: round(feeTotal, 2),
      total: round(energyCost + feeTotal, 2),
      feeItems: [...fees].map(([name, amount]) => ({ name, amount: round(amount, 2) })),
    },
    measuredUntil: latest || null,
  };
  if (range.view !== "24h" && now > range.start && now < range.end) {
    // Linear projection of energy use plus fixed fees for the whole period.
    const share = (now - range.start) / (range.end - range.start);
    const fullFees = readings.reduce((sum, { meter }) => sum + feesBetween(meter, tariffs, range.start, range.end, timeZone), 0);
    result.forecast = share > 0.02
      ? { kwh: round(kwh / share, 1), total: round(energyCost / share + fullFees, 2) }
      : null;
  }
  return result;
}

export function compareInvoice(invoice, analysis) {
  const names = new Set([...Object.keys(invoice.zones ?? {}), ...analysis.zones.filter((z) => z.kwh).map((z) => z.name)]);
  const zones = [...names].map((name) => {
    const measured = analysis.zones.find((z) => z.name === name)?.kwh ?? 0;
    const invoiced = invoice.zones?.[name];
    return { name, measured, invoiced: invoiced ?? null, difference: invoiced == null ? null : round(measured - invoiced) };
  });
  const invoicedKwh = Object.values(invoice.zones ?? {}).reduce((a, b) => a + b, 0);
  return {
    id: invoice.id,
    zones,
    measuredKwh: analysis.totals.kwh,
    invoicedKwh: round(invoicedKwh),
    kwhDifference: round(analysis.totals.kwh - invoicedKwh),
    estimated: analysis.totals.total,
    amount: invoice.amount ?? null,
    amountDifference: invoice.amount == null ? null : round(analysis.totals.total - invoice.amount, 2),
    coverage: analysis.measuredUntil == null ? 0
      : round(Math.min(1, Math.max(0, (analysis.measuredUntil - analysis.start) / (analysis.end - analysis.start))), 3),
  };
}
