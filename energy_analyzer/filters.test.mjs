import test from "node:test";
import assert from "node:assert/strict";
import { filteredHours, normalizeRule, timeline } from "./filters.mjs";

const age = {entity:"sensor.car",field:"age",op:"<",value:"5"};
test("age expires between events and missing states cannot pass negation", () => {
  const rule = normalizeRule({mode:"none",rules:[{mode:"all",rules:[age]}]});
  const spans = timeline(rule,{"sensor.car":[{lu:60,s:"on"},{lu:480,s:"unavailable"}]},0,600000);
  assert.deepEqual(spans.map(s => [s.t,s.value]),[[0,null],[60000,false],[360000,true],[480000,null]]);
  const row = {t:0,kwh:6,samples:[{t:0,kwh:1},{t:300000,kwh:5}]};
  assert.equal(filteredHours([row],spans,600000)[0].kwh,2);
  assert.equal(row.kwh,6);
});
test("reject empty groups, malformed entities and invalid numeric comparisons", () => {
  for (const bad of [{mode:"all",rules:[]},{...age,entity:"*"}, {...age,value:"abc"}])
    assert.throws(() => normalizeRule(bad));
});
