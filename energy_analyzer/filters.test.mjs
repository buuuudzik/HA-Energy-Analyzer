import test from "node:test";
import assert from "node:assert/strict";
import { liveFilter, filteredHours, normalizeRule, timeline } from "./filters.mjs";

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

test("draft uses fresh states, attribute options, age and the same three-valued logic as history", () => {
  const snapshot = [
    {entity_id:"binary_sensor.charging",state:"off"},
    {entity_id:"climate.car",state:"cool",attributes:{hvac_modes:["off","cool"],fan_modes:["auto","low"],fan_mode:"auto",active:false},last_updated:"2026-03-19T12:00:00Z"},
    {entity_id:"select.car",state:"eco",attributes:{options:["eco","normal"]}}
  ];
  const fields = [
    {entity:"binary_sensor.charging",field:"state",op:"=",value:"off"},
    {entity:"climate.car",field:"state",op:"=",value:"cool"},
    {entity:"climate.car",field:"attribute",attribute:"fan_mode",op:"=",value:"auto"},
    {entity:"climate.car",field:"attribute",attribute:"active",op:"=",value:"false"},
    {entity:"climate.car",field:"age",op:"<",value:"5"},
    {entity:"select.car",field:"state",op:"=",value:"eco"}
  ];
  const run = () => liveFilter({rule:{mode:"all",rules:fields}},snapshot,Date.parse("2026-03-19T12:03:00Z"));
  const result = run();
  assert.equal(result.result,true);
  assert.deepEqual(result.rows.map(r => r.current),["off","cool","auto",false,3,"eco"]);
  assert.deepEqual(result.rows.map(r => r.options),[["on","off"],["off","cool"],["auto","low"],["true","false"],[],["eco","normal"]]);
  snapshot[0].state = "unavailable";
  assert.equal(run().result,null);
  fields[5].value = "custom";
  assert.equal(run().result,false);
  assert.equal(liveFilter({fields:[{entity:"sensor.missing"}]},snapshot,0).rows[0].current,null);
});
