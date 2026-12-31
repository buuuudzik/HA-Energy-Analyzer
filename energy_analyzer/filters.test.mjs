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

const pair = {entity:"sensor.wall",other:"sensor.car",field:"percent",op:">",value:"5",positive:true};
const compare = (a,b,change={},unit="kW") => liveFilter({rule:{...pair,...change}},[
  {entity_id:pair.entity,state:String(a),attributes:{unit_of_measurement:"kW"}},
  {entity_id:pair.other,state:String(b),attributes:{unit_of_measurement:unit}},
],0);

test("paired live readings convert power to A units and respect strict relative and absolute thresholds",()=>{
  const result = compare(10.6,10000,{},"W");
  assert.equal(result.result,true);
  assert.equal(result.rows[0].pair.delta,0.6);
  assert.equal(result.rows[0].pair.percent,6);
  assert.equal(compare(10.5,10).result,false);
  assert.equal(compare(2.1,2).result,false);
  assert.equal(compare(2.1,2,{op:">="}).result,true);
  const absolute = {field:"difference",value:"0,5"};
  assert.equal(compare(1.1,0.6,absolute).result,false);
  assert.equal(compare(1.11,0.6,absolute).result,true);
  assert.equal(compare(1,0,absolute).result,true);
  assert.equal(compare(0,-1,absolute).result,false);
  assert.equal(compare(0,-1,{...absolute,positive:false}).result,true);
  assert.equal(compare(1,1000,{field:"compare",op:"="},"W").result,true);
  assert.equal(compare(1,2,{field:"compare",op:"<"}).result,true);
});

test("unknown pair measurements, incompatible units and zero baseline stay unknown",()=>{
  for (const b of ["unknown","unavailable","",0]) assert.equal(compare(2,b).result,null);
  assert.equal(compare(10,12,{},"kWh").result,null);
  for (const change of [{other:"bad"},{other:undefined},{value:"5%"},{positive:"false"}])
    assert.throws(()=>normalizeRule({...pair,...change}));
  const rule = normalizeRule({mode:"none",rules:[pair]});
  assert.equal(timeline(rule,{"sensor.wall":[{lu:0,s:"5"}]},0,1000)[0].value,null);
});

test("paired history reacts to either source including simultaneous changes",()=>{
  const row = (lu,s,unit) => ({lu,s,a:{unit_of_measurement:unit}});
  const spans = timeline(normalizeRule(pair),{
    "sensor.wall":[row(0,"10.5","kW"),row(30,"0","kW"),row(50,"11","kW")],
    "sensor.car":[row(0,"10000","W"),row(10,"9000","W"),row(20,"unavailable","W"),row(50,"10000","W")]
  },0,60000);
  assert.deepEqual(spans.map(s=>[s.t,s.value]),[[0,false],[10000,true],[20000,null],[30000,false],[50000,true]]);
});

test("live draft gives a verdict without a second request, including numeric zero",()=>{
  const fields=[{entity:"sensor.power",field:"state",op:"=",value:"0"}];
  const draft={mode:"all",rules:fields};
  for(const [state,expected] of [["0",true],["0.00",true],["0.0",true],["8",false],["unknown",null]]){
    const live=liveFilter({fields,draft},[{entity_id:"sensor.power",state}],0);
    assert.equal(live.result,expected);
    assert.equal(live.rows[0].result,expected);
    assert.equal(timeline(draft,{"sensor.power":[{s:state,lu:0}]},0,1)[0].value,expected);
  }
  fields[0].value="";
  const result=liveFilter({fields,draft},[{entity_id:"sensor.power",state:"8"}],0);
  assert.equal(result.result,undefined);
  assert.equal(result.rows[0].current,"8");
});
