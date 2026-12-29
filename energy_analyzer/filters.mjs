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
    if (typeof entity !== "string" || !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(entity) ||
        !["state","attribute","age"].includes(field) ||
        (field === "attribute" && (typeof attribute !== "string" || !attribute.trim())) ||
        !["=","!=","<",">","<=",">="].includes(op) || !value || value.length > 255 ||
        (field === "age" && (["=","!="].includes(op) || Number(value) < 0 || Number(value) > 525600)) ||
        (!["=","!="].includes(op) && !Number.isFinite(Number(value)))) throw Error("Invalid filter condition");
    return {entity, field, op, value, ...(field === "attribute" && {attribute:attribute.trim()})};
  }
  return visit(root, 1);
}

const leaves = r => r.rules ? r.rules.flatMap(leaves) : [r];
// Recorder can timestamp the initial snapshot at the query boundary.
export const lookback = rule => Math.max(0,...leaves(rule).filter(r => r.field === "age").map(r => Number(r.value)*60000+1000));
export const dependencies = rule => [...new Set(leaves(rule).map(r => r.entity))];

function evaluate(rule, states, time) {
  if (rule.rules) {
    const values = rule.rules.map(r => evaluate(r, states, time));
    const all = rule.mode === "all";
    if (values.includes(!all)) return rule.mode === "any";
    return values.includes(null) ? null : rule.mode !== "any";
  }
  const row = states.get(rule.entity);
  if (!row || row.s == null || ["unknown","unavailable"].includes(row.s)) return null;
  let v = row.s;
  if (rule.field === "attribute") v = Object.hasOwn(row.a ?? {}, rule.attribute) ? row.a[rule.attribute] : null;
  if (rule.field === "age") v = (time - row.lu * 1000) / 60000;
  if (v == null || typeof v === "object") return null;
  if (rule.op === "=") return String(v) === rule.value;
  if (rule.op === "!=") return String(v) !== rule.value;
  const n = Number(v), target = Number(rule.value);
  if (!String(v).trim() || !Number.isFinite(n)) return null;
  return {"<":n<target, ">":n>target, "<=":n<=target, ">=":n>=target}[rule.op];
}

// Evaluate between events, including expiry of an update without a new state.
export function timeline(rule, history, start, end) {
  const events = new Map([[start, []]]);
  const states = new Map();
  for (const id of dependencies(rule)) {
    const ages = leaves(rule).filter(r => r.entity === id && r.field === "age");
    for (const row of history[id] ?? []) {
      const t = row.lu * 1000;
      if (!Number.isFinite(t) || t >= end) continue;
      const at = Math.max(start,t);
      if (!events.has(at)) events.set(at, []);
      events.get(at).push([id,row]);
      for (const r of ages) {
        const expiry = t + Number(r.value)*60000;
        if (expiry > start && expiry < end && !events.has(expiry)) events.set(expiry, []);
      }
    }
  }
  const times = [...events.keys()].sort((a,b) => a-b);
  const spans = [];
  times.forEach((t,i) => {
    for (const [id,row] of events.get(t)) states.set(id,row);
    const stop = times[i+1] ?? end;
    const value = evaluate(rule, states, (t+stop)/2);
    if (spans.at(-1)?.value === value) spans.at(-1).end = stop;
    else if (stop > t) spans.push({t,end:stop,value});
  });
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
