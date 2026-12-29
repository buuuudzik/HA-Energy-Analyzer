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
      const label = String(p.hour).padStart(2, "0") + ":00";
      list.push({ key: String(t), start: t, label, detailLabel: dateKey(p.year,p.month,p.day)+" "+label });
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

export const vatFactor = (tariff) => 1 + (tariff?.vat ?? 0) / 100;
export const chargePrice = (charge, zoneId) => charge.zones?.[zoneId] ?? charge.price ?? 0;

// Invoice line amounts, rounded per line like printed invoices.
export function lineValues({ quantity = 0, price = 0, vat = 0 }) {
  const net = round(quantity * price, 2);
  const tax = round((net * vat) / 100, 2);
  return { net, vat: tax, gross: round(net + tax, 2) };
}

// Fixed fees per hour, gross. visit(fee, gross, t, net).
function feesBetween(meter, tariffs, start, end, timeZone, visit) {
  let total = 0;
  for (let t = start; t < end; t += HOUR) {
    const p = parts(t, timeZone), key = dateKey(p.year, p.month, p.day);
    const tariff = tariffFor(tariffs, meter.tariffs, key);
    for (const fee of tariff?.fees ?? []) {
      const net = hourlyFee(fee, p, key, timeZone);
      const gross = net * vatFactor(tariff);
      total += gross;
      visit?.(fee, gross, t, net);
    }
  }
  return total;
}

export function settlementFixedFees(meters, tariffs, start, end, timeZone, kind = "full") {
  let total = 0;
  for (let t = start; t < end; t += HOUR) {
    const p = parts(t, timeZone), key = dateKey(p.year, p.month, p.day);
    const active = new Map(meters.map((meter) => tariffFor(tariffs, meter.tariffs, key)).filter(Boolean).map((tariff) => [tariff.id, tariff]));
    for (const tariff of active.values())
      for (const fee of tariff.fees ?? [])
        if (kind === "full" || (fee.by ?? "operator") === kind)
          total += hourlyFee(fee, p, key, timeZone) * vatFactor(tariff);
  }
  return round(total, 2);
}

function elapsedDays(range, until, timeZone) {
  const days = new Map();
  const [year, month, day] = splitKey(range.from);
  let start = localTime(year, month, day, 0, timeZone);
  for (let d = day; start < until; d++) {
    const end = localTime(year, month, d + 1, 0, timeZone);
    if (end > until) break;
    // Recorder timestamps are aligned to UTC hours and classified by their local start date.
    const expectedHours = Math.ceil(end / HOUR) - Math.ceil(start / HOUR);
    if (start >= range.start && expectedHours > 0)
      days.set(dateKey(year, month, d), { expectedHours, completeMeters: 0, kwh: new Map() });
    start = end;
  }
  return days;
}

function dailySummary(days, meterCount, zones) {
  const complete = meterCount ? [...days.values()].filter((day) => day.completeMeters === meterCount) : [];
  const stats = (values) => ({
    min: round(Math.min(...values)), max: round(Math.max(...values)),
    average: round(values.reduce((sum, value) => sum + value, 0) / complete.length),
  });
  return {
    days: complete.length,
    possibleDays: days.size,
    ...(complete.length && { total: stats(complete.map((day) => [...day.kwh.values()].reduce((sum, value) => sum + value, 0))) }),
    zones: complete.length ? [...zones.values()].map(({ name, color }) => ({
      name, color, ...stats(complete.map((day) => day.kwh.get(name) ?? 0)),
    })) : [],
  };
}

// Exclusions cover [from, to). Merge before prorating so overlapping trips
// never subtract the same sample twice. Keep the recorder cache immutable.
export function wallMinute(value, timeZone) {
  const [year, month, day, hour, minute] = value.split(/[-T:]/).map(Number);
  const ms = localTime(year, month, day, hour, timeZone) + minute * 60000;
  const p = parts(ms, timeZone);
  if (p.year !== year || p.month !== month || p.day !== day || p.hour !== hour || p.minute !== minute)
    throw new Error("Invalid local time: " + value + " (" + timeZone + ")");
  return ms;
}

export function appliesTo(rule, scope) {
  return rule.scopes.includes(scope) || rule.scopes.includes(scope.split(":")[0]);
}

function adjustedHours(meter, hours, range, until, timeZone, scope, items) {
  const rules = meter.adjustments?.filter(a => appliesTo(a, scope)) ?? [];
  if (!rules.length) return hours;
  const intervals = [], manual = [];
  for (const a of rules) {
    const start = wallMinute(a.from, timeZone);
    if (start >= until) continue;
    const end = a.to ? wallMinute(a.to, timeZone) : start;
    if (a.to ? end <= range.start : start < range.start) continue;
    const item = {
      name: a.name, meter: meter.name, from: a.from, to: a.to,
      start: Math.max(range.start,start), end: Math.min(until,end),
      kwh: 0, seller: 0, operator: 0, zones: [],
    };
    items.push(item);
    if (a.to) intervals.push({ start, end, item });
    else manual.push({ t: start, kwh: a.kwh, manualZone: a.zone, effects: [{item, delta:a.kwh}] });
  }
  const merged = [];
  for (const span of intervals.sort((a,b) => a.start-b.start)) {
    const last = merged.at(-1);
    // Give the shared part to the first exclusion in chronological order.
    if (last && last.end > span.start) {
      span.item.overlap = true;
      span.start = last.end;
    }
    if (span.end > span.start) merged.push(span);
  }
  const result = [];
  for (const row of hours) {
    const end = Math.min(row.t + HOUR, until);
    const cuts = merged.filter(i => i.start < end && i.end > row.t);
    if (!cuts.length || end <= row.t) { result.push(row); continue; }
    let removed = 0, estimated = false;
    const effects = [];
    for (const sample of row.samples ?? [row]) {
      const stop = row.samples ? (sample.end ?? sample.t + HOUR / 12) : end;
      for (const cut of cuts) {
        const overlap = Math.min(stop, cut.end) - Math.max(sample.t, cut.start);
        if (overlap <= 0) continue;
        if (overlap < stop - sample.t) estimated = cut.item.estimated = true;
        const amount = sample.kwh * overlap / (stop - sample.t);
        effects.push({item:cut.item, delta:-amount});
        removed += amount;
      }
    }
    result.push({ ...row, kwh: row.kwh - removed, removed, estimated, effects });
  }
  return result.concat(manual);
}

// Prices are net. Costs include tariff VAT. Fixed fees accrue until now.
export function analyze({ scope = "analysis", readings, tariffs, holidays, range, timeZone, now, includeMeterBreakdown = false, includeDailyUsage = false, includeFixedFees = true }) {
  const corrections = [];
  const buckets = bucketList(range, timeZone);
  const index = new Map(buckets.map((b) => [b.key, b]));
  for (const b of buckets) Object.assign(b, { kwh: Object.create(null), total: 0, cost: 0 });
  const zones = new Map();
  const zone = (entries, z) => {
    const name = z?.name ?? "";
    if (!entries.has(name)) entries.set(name, { name, color: z?.color ?? "#9aa7b1", kwh: 0, cost: 0, variableNet: 0, variableGross: 0, seller: 0, operator: 0 });
    return entries.get(name);
  };
  const addReading = (entry, kwh, energyGross, net, gross) => {
    entry.kwh += kwh;
    entry.cost += energyGross;
    entry.variableNet += net;
    entry.variableGross += gross;
  };
  const withinRange = tariffs.filter((tariff) =>
    (!tariff.validFrom || tariff.validFrom <= range.to) && (!tariff.validTo || tariff.validTo >= range.from));
  const eligible = (meter, tariff) => !meter.tariffs?.length || meter.tariffs.includes(tariff.id);
  for (const tariff of withinRange)
    if (readings.some(({ meter }) => eligible(meter, tariff)))
      for (const z of tariff.zones) zone(zones, z);
  const fees = new Map(), charges = new Map(), by = { seller: 0, operator: 0 };
  const meterBreakdown = includeMeterBreakdown ? [] : null;
  let energyCost = 0, chargeCost = 0, net = 0, kwh = 0, latest = 0;
  const until = Math.min(range.end, now);
  const days = includeDailyUsage ? elapsedDays(range, until, timeZone) : null;
  for (const { meter, hours } of readings) {
    const meterZones = meterBreakdown ? new Map() : null;
    const hoursByDay = days?.size ? new Map() : null;
    let hasReadings = false, fixedNet = 0, fixedGross = 0;
    if (meterZones)
      for (const tariff of withinRange)
        if (eligible(meter, tariff))
          for (const z of tariff.zones) zone(meterZones, z);
    for (const { t, kwh: value, complete, removed, manualZone, estimated, effects } of adjustedHours(meter, hours, range, until, timeZone, scope, corrections)) {
      if (t < range.start || t >= range.end || !Number.isFinite(value)) continue;
      const p = parts(t, timeZone), key = dateKey(p.year, p.month, p.day);
      const tariff = tariffFor(tariffs, meter.tariffs, key);
      const z = manualZone ? tariff?.zones.find(zone => zone.name === manualZone)
        : tariff ? zoneAt(tariff, p, isHoliday(key, holidays)) : undefined;
      if (manualZone && !z) throw new Error(meter.name + " · " + key + " · " + manualZone + " — invalid tariff zone");
      const factor = vatFactor(tariff), entry = zone(zones, z);
      const daily = hoursByDay && days.get(key);
      if (daily && manualZone) daily.kwh.set(entry.name, (daily.kwh.get(entry.name) ?? 0) + value);
      if (daily && !manualZone && complete !== false && t % HOUR === 0 && t + HOUR <= now) {
        let seen = hoursByDay.get(key);
        if (!seen) hoursByDay.set(key, seen = new Set());
        if (!seen.has(t)) {
          seen.add(t);
          daily.kwh.set(entry.name, (daily.kwh.get(entry.name) ?? 0) + value);
          if (seen.size === daily.expectedHours) daily.completeMeters++;
        }
      }
      const energy = value * (z?.price ?? 0), energyGross = energy * factor;
      let costNet = energy, cost = energyGross;
      by.seller += energyGross;
      let seller = energyGross, operator = 0;
      for (const charge of tariff?.charges ?? []) {
        const amount = value * chargePrice(charge, z?.id);
        const gross = amount * factor;
        const item = charges.get(charge.name) ?? { name: charge.name, by: charge.by, kwh: 0, amount: 0 };
        item.kwh += value;
        item.amount += gross;
        charges.set(charge.name, item);
        by[charge.by] += gross;
        if (charge.by === "seller") seller += gross;
        else operator += gross;
        chargeCost += gross;
        costNet += amount;
        cost += gross;
      }
      if (effects) {
        // Price the delta even for a fully excluded hour with zero remaining kWh.
        const rates = { seller: (z?.price ?? 0)*factor, operator: 0 };
        for (const charge of tariff?.charges ?? []) rates[charge.by] += chargePrice(charge,z?.id)*factor;
        for (const {item,delta} of effects) {
          let detail = item.zones.find(q=>q.name===entry.name);
          if (!detail) item.zones.push(detail={name:entry.name,kwh:0});
          detail.kwh += delta;
          item.kwh += delta;
          item.seller += delta*rates.seller;
          item.operator += delta*rates.operator;
        }
      }
      addReading(entry, value, energyGross, costNet, cost);
      entry.seller += seller;
      entry.operator += operator;
      if (meterZones) {
        addReading(zone(meterZones, z), value, energyGross, costNet, cost);
        hasReadings = true;
      }
      net += costNet;
      energyCost += energyGross;
      kwh += value;
      if (!manualZone) latest = Math.max(latest, t + HOUR);
      const bucket = index.get(bucketKey(t, range.bucket, timeZone));
      if (bucket) {
        bucket.kwh[entry.name] = (Object.hasOwn(bucket.kwh,entry.name) ? bucket.kwh[entry.name] : 0) + value;
        if (removed != null || manualZone) {
          const changes = bucket.changes ??= [];
          let change = changes.find(c => c.zone === entry.name);
          if (!change) changes.push(change = { zone: entry.name, excluded: 0, adjustment: 0 });
          change.excluded += removed ?? 0;
          if (manualZone) change.adjustment += value;
          if (estimated) change.estimated = true;
        }
        bucket.total += value;
        bucket.cost += cost;
      }
    }
    feesBetween(meter, tariffs, range.start, until, timeZone, (fee, amount, t, feeNet) => {
      const item = fees.get(fee.name) ?? { name: fee.name, by: fee.by ?? "operator", amount: 0 };
      item.amount += amount;
      fees.set(fee.name, item);
      if (includeFixedFees) {
        by[item.by] += amount;
        net += feeNet;
        const bucket = index.get(bucketKey(t, range.bucket, timeZone));
        if (bucket) bucket.cost += amount;
      }
      if (meterZones) {
        fixedNet += feeNet;
        fixedGross += amount;
      }
    });
    if (meterZones) {
      let totalKwh = 0, totalNet = 0, totalGross = 0;
      const details = [...meterZones.values()].map(({ name, color, kwh, variableNet, variableGross }) => {
        totalKwh += kwh;
        totalNet += variableNet;
        totalGross += variableGross;
        return { name, color, kwh: round(kwh), net: round(variableNet, 2), gross: round(variableGross, 2) };
      });
      meterBreakdown.push({
        id: meter.id, name: meter.name, hasReadings, zones: details, kwh: round(totalKwh),
        variableCost: { net: round(totalNet, 2), gross: round(totalGross, 2) },
        fixedFees: { net: round(fixedNet, 2), gross: round(fixedGross, 2) },
      });
    }
  }
  const feeTotal = [...fees.values()].reduce((a, b) => a + b.amount, 0);
  const variableCost = energyCost + chargeCost;
  const total = variableCost + (includeFixedFees ? feeTotal : 0);
  const result = {
    ...range,
    timeZone,
    ...(corrections.length && { corrections: corrections.sort((a,b)=>a.start-b.start) }),
    ...(meterBreakdown && { meterBreakdown }),
    ...(days && { dailyUsage: dailySummary(days, readings.length, zones) }),
    zones: [...zones.values()].map(({ name, color, kwh, cost, variableNet, variableGross, seller, operator }) => ({
      name, color, kwh: round(kwh), cost: round(cost, 2),
      seller: round(seller, 2), operator: round(operator, 2),
      averageRate: name && kwh > 0 ? { net: round(variableNet / kwh, 5), gross: round(variableGross / kwh, 5) } : null,
    })),
    buckets: buckets.map((b) => ({
      ...b,
      total: round(b.total),
      cost: round(b.cost, 2),
      kwh: Object.fromEntries(Object.entries(b.kwh).map(([k, v]) => [k, round(v)])),
    })),
    totals: {
      kwh: round(kwh),
      energyCost: round(energyCost, 2),
      charges: round(chargeCost, 2),
      variableCost: round(variableCost, 2),
      fees: round(feeTotal, 2),
      vat: round(total - net, 2),
      total: round(total, 2),
      seller: round(by.seller, 2),
      operator: round(by.operator, 2),
      chargeItems: [...charges.values()].map((c) => ({ ...c, kwh: round(c.kwh), amount: round(c.amount, 2) })),
      feeItems: [...fees.values()].map((f) => ({ ...f, amount: round(f.amount, 2) })),
    },
    measuredUntil: latest || null,
  };
  if (range.view !== "24h" && now > range.start && now < range.end) {
    // Linear projection of energy use plus fixed fees for the whole period.
    const share = (now - range.start) / (range.end - range.start);
    const fullFees = includeFixedFees
      ? readings.reduce((sum, { meter }) => sum + feesBetween(meter, tariffs, range.start, range.end, timeZone), 0) : 0;
    result.forecast = share > 0.02
      ? { kwh: round(kwh / share, 1), total: round(variableCost / share + fullFees, 2) }
      : null;
  }
  return result;
}

export const invoiceAmount = (invoice) =>
  invoice.amount ?? (invoice.lines?.length ? round(invoice.lines.reduce((sum, l) => sum + lineValues(l).gross, 0), 2) : null);

export function compareInvoice(invoice, analysis) {
  const names = new Set([...Object.keys(invoice.zones ?? {}), ...analysis.zones.filter((z) => z.kwh).map((z) => z.name)]);
  const zones = [...names].map((name) => {
    const measured = analysis.zones.find((z) => z.name === name)?.kwh ?? 0;
    const invoiced = invoice.zones?.[name];
    return { name, measured, invoiced: invoiced ?? null, difference: invoiced == null ? null : round(measured - invoiced) };
  });
  const invoicedKwh = Object.values(invoice.zones ?? {}).reduce((a, b) => a + b, 0);
  const kind = invoice.kind ?? "full";
  const estimated = kind === "seller" ? analysis.totals.seller : kind === "operator" ? analysis.totals.operator : analysis.totals.total;
  const amount = invoiceAmount(invoice);
  return {
    id: invoice.id,
    ...(analysis.corrections?.length && { adjusted: { kind, timeZone: analysis.timeZone, corrections: analysis.corrections, zones: analysis.zones, buckets: analysis.buckets } }),
    kind,
    zones,
    measuredKwh: analysis.totals.kwh,
    invoicedKwh: round(invoicedKwh),
    kwhDifference: round(analysis.totals.kwh - invoicedKwh),
    estimated,
    amount,
    amountDifference: amount == null ? null : round(estimated - amount, 2),
    coverage: analysis.measuredUntil == null ? 0
      : round(Math.min(1, Math.max(0, (analysis.measuredUntil - analysis.start) / (analysis.end - analysis.start))), 3),
  };
}

// Energy-dependent cost of a period for the given invoice kind; fixed fees belong to the main connection.
export function variableCost(totals, kind = "full") {
  const charges = (by) => totals.chargeItems.filter((c) => !by || c.by === by).reduce((a, c) => a + c.amount, 0);
  const value = kind === "seller" ? totals.energyCost + charges("seller") : kind === "operator" ? charges("operator") : totals.energyCost + charges();
  return round(value, 2);
}

const ratio = (a, b) => (b > 0 ? round(a / b, 4) : null);

function settlementDaily(settlement, usage, zones, totals) {
  // Count civil dates rather than 24-hour spans: the bill dates are inclusive.
  const days = (Date.parse(settlement.to) - Date.parse(settlement.from)) / (24 * HOUR) + 1;
  const unusedZone = usage.days > 0 ? { min: 0, average: 0, max: 0 } : null;
  const row = ({ invoiced, unexplained }, measured) => {
    const remainder = unexplained != null && unexplained >= 0 ? unexplained / days : null;
    const canEstimate = measured && remainder != null && usage.days === days;
    return {
      measured: measured ?? null,
      remainderAverage: remainder == null ? null : round(remainder),
      estimated: {
        min: canEstimate ? round(measured.min + remainder) : null,
        average: round(invoiced / days),
        max: canEstimate ? round(measured.max + remainder) : null,
      },
    };
  };
  return {
    days, measuredDays: usage.days,
    zones: zones.map((zone) => ({
      name: zone.name, ...row(zone, usage.zones.find((entry) => entry.name === zone.name) ?? unusedZone),
    })),
    total: row({ ...totals, unexplained: zones.some((z) => z.unexplained < 0) ? null : totals.unexplained }, usage.total),
  };
}

// Explains an operator bill with sub-meters. combined: analysis of all meters together,
// parts: [{meter, analysis}] per meter for the breakdown.
export function settle(settlement, combined, parts, tariffFixedFees = null) {
  const kind = settlement.kind ?? "full";
  const names = [...new Set([...settlement.zones.map((z) => z.name), ...combined.zones.filter((z) => z.kwh).map((z) => z.name)])];
  const zones = names.map((name) => {
    const s = settlement.zones.find((z) => z.name === name), c = combined.zones.find((z) => z.name === name);
    const invoiced = s?.kwh ?? 0, production = s?.production ?? 0, measured = c?.kwh ?? 0;
    return {
      name, color: c?.color ?? "#9aa7b1", invoiced, production, billed: round(Math.max(0, invoiced - production)),
      measured, unexplained: round(invoiced - measured), share: ratio(measured, invoiced),
    };
  });
  const sum = (key) => round(zones.reduce((a, z) => a + z[key], 0));
  const invoiced = sum("invoiced"), measured = sum("measured"), billed = sum("billed");
  const unexplained = round(invoiced - measured);
  const meters = parts.map(({ meter, analysis }) => ({
    id: meter.id,
    name: meter.name,
    kwh: analysis.totals.kwh,
    zones: Object.fromEntries(analysis.zones.filter((z) => z.kwh).map((z) => [z.name, z.kwh])),
    zoneCosts: Object.fromEntries(analysis.zones.filter((z) => z.kwh).map((z) => [z.name, round(kind === "seller" ? z.seller : kind === "operator" ? z.operator : z.seller + z.operator, 2)])),
    cost: variableCost(analysis.totals, kind),
    share: ratio(analysis.totals.kwh, invoiced),
  }));
  const cost = round(meters.reduce((a, m) => a + m.cost, 0), 2);
  const amount = settlement.amount ?? null;
  const fixedFees = settlement.fixedFees ?? tariffFixedFees;
  const keys = combined.buckets.map((b) => b.key);
  return {
    id: settlement.id,
    ...(combined.corrections?.length && { adjusted: { kind, timeZone: combined.timeZone, corrections: combined.corrections, zones: combined.zones, buckets: combined.buckets } }),
    number: settlement.number,
    issued: settlement.issued,
    kind,
    from: settlement.from,
    to: settlement.to,
    note: settlement.note,
    zones,
    meters,
    ...(combined.dailyUsage && { daily: settlementDaily(settlement, combined.dailyUsage, zones, { invoiced, unexplained }) }),
    totals: {
      invoiced, production: sum("production"), billed, measured,
      unexplained, share: ratio(measured, invoiced),
      amount, cost, costShare: amount == null ? null : ratio(cost, amount),
      fixedFees, unexplainedCost: amount == null || fixedFees == null ? null : round(amount - cost - fixedFees, 2),
      unitPrice: amount == null ? null : ratio(amount, billed || invoiced),
    },
    bucket: combined.bucket,
    buckets: combined.buckets.map((b, i) => ({
      key: b.key, label: b.label, total: b.total,
      meters: parts.map(({ analysis }) => analysis.buckets.find((x) => x.key === keys[i])?.total ?? 0),
    })),
    coverage: combined.measuredUntil == null ? 0
      : round(Math.min(1, Math.max(0, (combined.measuredUntil - combined.start) / (combined.end - combined.start))), 3),
  };
}
