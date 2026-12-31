const isEntity = id => typeof id === "string" && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(id);
const paired = field => ["compare","difference","percent"].includes(field);
const operators = ["=","!=","<",">","<=",">="];

export function normalizeRule(root) {
  let count = 0;
  function visit(r, depth) {
    if (!r || ++count > 64 || depth > 8) throw Error("Invalid filter (max 64 nodes, depth 8)");
    if (["all","any","none"].includes(r.mode)) {
      if (!Array.isArray(r.rules) || !r.rules.length) throw Error("Empty filter group");
      return { mode:r.mode, rules:r.rules.map(child => visit(child, depth + 1)) };
    }
    const {entity, field, attribute, op} = r;
    const value = String(r.value ?? "").trim();
    if (!isEntity(entity) || !operators.includes(op)) throw Error("Invalid filter condition");
    if (paired(field)) {
      if (!isEntity(r.other) || (r.positive !== undefined && typeof r.positive !== "boolean"))
        throw Error("Invalid comparison");
      const threshold = field === "compare" ? "0" : value.replace(",", ".");
      if (!threshold || threshold.length > 255 || !Number.isFinite(Number(threshold)))
        throw Error("Invalid difference threshold");
      return {entity, field, other:r.other, op, value:threshold, positive:r.positive === true};
    }
    if (!["state","attribute","age"].includes(field) ||
        (field === "attribute" && (typeof attribute !== "string" || !attribute.trim())) ||
        !value || value.length > 255 ||
        (field === "age" && (["=","!="].includes(op) || Number(value) < 0 || Number(value) > 525600)) ||
        (!["=","!="].includes(op) && !Number.isFinite(Number(value)))) throw Error("Invalid filter condition");
    return {entity, field, op, value, ...(field === "attribute" && {attribute:attribute.trim()})};
  }
  return visit(root, 1);
}

const leaves = r => r.rules ? r.rules.flatMap(leaves) : [r];
// Recorder can timestamp the initial snapshot at the query boundary.
export const lookback = rule => Math.max(0,...leaves(rule).filter(r => r.field === "age").map(r => Number(r.value)*60000+1000));
export const needsAttributes = rule => leaves(rule).some(r => r.field === "attribute" || paired(r.field));
export const dependencies = rule => [...new Set(leaves(rule).flatMap(r => paired(r.field) ? [r.entity,r.other] : [r.entity]))];

const power = new Map([["W",1],["kW",1000],["MW",1e6]]);
function numeric(row) {
  const raw = row?.s;
  if (!["string","number"].includes(typeof raw) || !String(raw).trim()) return null;
  const n = Number(String(raw).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

// A is the reference unit for absolute differences. B is the percentage baseline.
function comparison(rule, states) {
  const first = states.get(rule.entity), second = states.get(rule.other);
  const a = numeric(first), b = numeric(second);
  const unit = first?.a?.unit_of_measurement ?? "", otherUnit = second?.a?.unit_of_measurement ?? "";
  const result = {a,b,unit,otherUnit,delta:null,percent:null};
  if (a == null || b == null) return result;
  let base = b;
  if (unit !== otherUnit) {
    if (!power.has(unit) || !power.has(otherUnit)) return result;
    base *= power.get(otherUnit)/power.get(unit);
  }
  // Suppress subtraction noise at strict thresholds such as 0.6 - 0.1 > 0.5.
  const delta = Number((a-base).toPrecision(13));
  if (Number.isFinite(delta)) result.delta = delta;
  if (base !== 0 && Number.isFinite(delta/base*100))
    result.percent = Number((delta/Math.abs(base)*100).toPrecision(13));
  return result;
}

function evaluate(rule, states, time) {
  if (rule.rules) {
    let missing = false;
    for (const child of rule.rules) {
      const value = evaluate(child, states, time);
      if (value === null) missing = true;
      else if (value === (rule.mode !== "all")) return rule.mode === "any";
    }
    return missing ? null : rule.mode !== "any";
  }
  if (paired(rule.field)) {
    const {a,delta,percent} = comparison(rule,states);
    if (rule.positive && a != null && a <= 0) return false;
    const value = rule.field === "percent" ? percent : delta;
    if (value == null) return null;
    const limit = Number(rule.value);
    return {"=":value===limit, "!=":value!==limit, "<":value<limit, ">":value>limit,
      "<=":value<=limit, ">=":value>=limit}[rule.op];
  }
  const row = states.get(rule.entity);
  if (!row || row.s == null || ["unknown","unavailable"].includes(row.s)) return null;
  let v = row.s;
  if (rule.field === "attribute") v = Object.hasOwn(row.a ?? {}, rule.attribute) ? row.a[rule.attribute] : null;
  if (rule.field === "age") v = (time - row.lu * 1000) / 60000;
  if (v == null || typeof v === "object") return null;
  if (rule.op === "=" || rule.op === "!=") {
    // Recorder can report the same numeric zero as "0", "0.0" or "0.00".
    const zero = rule.field === "state" && /^(sensor|number|input_number)\./.test(rule.entity)
      && /^[-+]?0+([.,]0+)?$/.test(rule.value) && numeric(row) === 0;
    return (zero || String(v) === rule.value) === (rule.op === "=");
  }
  const n = Number(v), target = Number(rule.value);
  if (!String(v).trim() || !Number.isFinite(n)) return null;
  return {"<":n<target, ">":n>target, "<=":n<=target, ">=":n>=target}[rule.op];
}

// Evaluate between events, including expiry of an update without a new state.
export function timeline(rule, history, start, end) {
  // Merge chronological Recorder streams in place. Keep only one cursor per
  // entity instead of copying every event into a second, sorted time index.
  const states = new Map(), spans = [];
  const fields = leaves(rule);
  const streams = dependencies(rule).map(id => ({
    id, rows:history[id] ?? [], index:0,
    ages:fields.filter(r => r.entity === id && r.field === "age").map(r => Number(r.value)*60000),
  }));
  for (let t=start; t<end;) {
    let stop = end;
    for (const stream of streams) {
      const {id,rows,ages} = stream;
      while (stream.index < rows.length) {
        const row = rows[stream.index], at = row.lu*1000;
        if (at > t) {
          stop = Math.min(stop,at);
          break;
        }
        if (Number.isFinite(at)) states.set(id,row);
        stream.index++;
      }
      for (const age of ages) {
        const expiry = states.get(id)?.lu*1000 + age;
        if (expiry > t) stop = Math.min(stop,expiry);
      }
    }
    const value = evaluate(rule,states,(t+stop)/2);
    if (spans.at(-1)?.value === value) spans.at(-1).end = stop;
    else spans.push({t,end:stop,value});
    t = stop;
  }
  return spans;
}

export function filteredHours(hours, spans, until) {
  let index = 0;
  return hours.map(row => {
    const samples = [];
    for (const s of row.samples ?? [row]) {
      const stop = Math.min(until, s.end ?? s.t + (row.samples ? 300000 : 3600000));
      while (spans[index]?.end <= s.t) index++;
      for (let j=index; j<spans.length && spans[j].t<stop; j++) {
        const span = spans[j];
        const t = Math.max(s.t,span.t), end = Math.min(stop,span.end);
        if (span.value && end>t) samples.push({t,end,kwh:s.kwh*(end-t)/(stop-s.t)});
      }
    }
    return {...row,samples,kwh:samples.reduce((n,s) => n+s.kwh,0)};
  });
}

const stateLists = new Map([
  ["climate","hvac_modes"], ["select","options"], ["input_select","options"],
  ["sensor","options"], ["water_heater","operation_list"], ["humidifier","available_modes"]
]);
const attributeLists = new Map([
  ["source","source_list"], ["sound_mode","sound_mode_list"], ["effect","effect_list"],
  ["preset_mode","preset_modes"], ["fan_mode","fan_modes"], ["swing_mode","swing_modes"],
  ["swing_horizontal_mode","swing_horizontal_modes"], ["operation_mode","operation_list"],
  ["mode","available_modes"], ["color_mode","supported_color_modes"], ["current_option","options"]
]);
const switches = new Set(["binary_sensor","switch","input_boolean","light","fan","automation","humidifier","siren","remote","update"]);
const fixedStates = new Map([
  ["cover",["open","opening","closed","closing"]],
  ["sun",["above_horizon","below_horizon"]],
  ["timer",["idle","active","paused"]],
  ["calendar",["on","off"]],
  ["schedule",["on","off"]]
]);
const scalar = v => ["boolean","number","string"].includes(typeof v);

function choices(field, row, current) {
  const domain = field.entity.split(".")[0];
  if (field.field === "age") return [];
  if (field.field === "state" && switches.has(domain)) return ["on","off"];
  if (field.field === "state" && fixedStates.has(domain)) return fixedStates.get(domain);
  if (typeof current === "boolean") return ["true","false"];
  const list = field.field === "state" ? stateLists.get(domain) : attributeLists.get(field.attribute);
  const options = list && row.a[list];
  return Array.isArray(options) ? [...new Set(options.filter(scalar).map(String))] : [];
}

// Only return requested fields, never the full get_states response.
export function liveFilter({fields,rule,draft}, snapshot, time) {
  let test = rule ? normalizeRule(rule) : null;
  if (!test && draft) {
    // Reuse the live preview request for a verdict once the draft is complete.
    try { test = normalizeRule(draft); } catch { /* Still editing: show values only. */ }
  }
  const items = test ? leaves(test) : fields;
  if (!Array.isArray(items) || items.length > 64) throw Error("Invalid filter fields");
  const states = new Map(snapshot.map(s => [s.entity_id, {
    s:s.state, a:s.attributes ?? {}, lu:Date.parse(s.last_updated)/1000
  }]));
  const rows = items.map(field => {
    const row = states.get(field.entity);
    const result = test ? evaluate(field,states,time) : undefined;
    if (paired(field.field)) return {pair:comparison(field,states), result};
    if (!row) return {current:null,options:[],attributes:[],result};
    const attributes = field.field === "attribute" ? Object.keys(row.a).filter(k => scalar(row.a[k])).sort() : [];
    let current = row.s;
    if (field.field === "attribute") current = attributes.includes(field.attribute) ? row.a[field.attribute] : null;
    if (field.field === "age") current = Number.isFinite(row.lu) ? (time-row.lu*1000)/60000 : null;
    return {current:scalar(current) ? current : null, options:choices(field,row,current), attributes,result};
  });
  return {time,rows,result:test ? evaluate(test,states,time) : undefined};
}
