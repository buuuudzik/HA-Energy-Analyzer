import test from "node:test";
import assert from "node:assert/strict";
import {analyzePower} from "./power.mjs";
import {validate,fromBackup} from "./config.mjs";
import {HOUR} from "./tariff.mjs";

const meter={id:"main",name:"Main",entity:"sensor.energy",power:["sensor.a"],reactive:["sensor.q"]};
const row=(sec,s,unit="W")=>({lu:sec,s:String(s),a:{unit_of_measurement:unit}});
const run=(history,options={},m=meter)=>analyzePower(m,{hours:1,kind:"power",...options},HOUR,"UTC",async()=>history);

test("optional power bindings validate and survive backup",()=>{
  const config=validate({meters:[{...meter,reverseQ:true}]});
  assert.deepEqual(fromBackup({app:"energy_analyzer",config}).meters,config.meters);
  for(const power of [["sensor.a","sensor.b"],["sensor.a","sensor.a","sensor.c"],["sensor.q"],["switch.a"],["sensor.energy"]])
    assert.throws(()=>validate({meters:[{...meter,power}]}));
});

test("uneven samples, units, strict threshold, gaps and peak timestamp",async()=>{
  const {series:[s]}=await run({"sensor.a":[row(-5,0),row(600,0.1,"kW"),row(1200,100),row(1800,300),row(2400,"unavailable"),row(3000,10)]});
  assert.equal(s.duration,3000000);
  assert.equal(s.working,1800000);
  assert.equal(s.mean,102);
  assert.equal(s.workMean,500/3);
  assert.deepEqual(s.peak,[1800000,300]);
  assert.ok(s.points.some(p=>p[1]===null));
  assert.equal((await run({"sensor.a":[row(0,42,"kWh")]})).series[0].mean,null);
});

test("three phases align by timestamp before summing and require complete measurements",async()=>{
  const {series}=await run({"sensor.a":[row(0,100),row(600,500)],"sensor.b":[row(0,500),row(600,100)],"sensor.c":[row(300,10)]},{},{...meter,power:["sensor.a","sensor.b","sensor.c"]});
  assert.equal(series.length,4);
  assert.equal(series[0].peak[1],610);
  assert.equal(series[0].duration,3300000);
  assert.equal(series[3].mean,10);
});

test("Q sign, separate inductive and capacitive integrals and compensation only for imports",async()=>{
  const history={"sensor.a":[row(0,1000),row(2700,-100)],"sensor.q":[row(0,-0.6,"kVAr"),row(1800,200,"var")]};
  const r=await run(history,{kind:"reactive",ratio:0.4},{...meter,reverseQ:true});
  assert.equal(r.inductive,0.3);
  assert.equal(r.capacitive,0.1);
  assert.equal(r.paired,2700000);
  assert.equal(r.above,1800000);
  assert.equal(r.maxExcess,200);
  assert.equal(r.meanExcess,400/3);
  const q=await run(history,{kind:"reactive"},{...meter,power:[]});
  assert.equal(q.meanExcess,null);
  assert.equal(q.series[0].low[1],-600);
});

test("chart preserves subsecond peaks and caps output size",async()=>{
  const values=Array.from({length:36000},(_,i)=>row(i/10,i===9555?9000:i%3));
  const {series:[s]}=await run({"sensor.a":values});
  assert.equal(s.peak[1],9000);
  assert.ok(s.points.some(p=>p[1]===9000));
  assert.ok(s.points.length<=5000);
  assert.equal(s.peaks[0][1],9000);
  assert.ok(s.peaks.every((p,i)=>s.peaks.slice(i+1).every(v=>Math.abs(p[0]-v[0])>=300000)));
});

test("custom windows respect DST, retry smaller windows and reject oversized requests",async()=>{
  const now=Date.parse("2026-11-01T00:00Z");
  const request={from:"2026-10-25",to:"2026-10-25"};
  let calls=0;
  const r=await analyzePower(meter,request,now,"Europe/Warsaw",async(ids,start)=>{
    if(!calls++) throw Error("timeout");
    return {"sensor.a":[row(start/1000,25)]};
  });
  assert.equal(r.series[0].duration,25*HOUR);
  await assert.rejects(analyzePower(meter,{...request,from:"2026-10-18"},now,"Europe/Warsaw"),/range/);
});

test("difference is explicit, validated, and preserved in backups",()=>{
  const delta={...meter,power:["sensor.a","sensor.b"],powerDifference:true};
  const config=validate({meters:[delta]});
  assert.deepEqual(fromBackup({app:"energy_analyzer",config}).meters,config.meters);
  for(const power of [[],["sensor.a"],["sensor.a","sensor.a"],["sensor.a","sensor.b","sensor.c"]])
    assert.throws(()=>validate({meters:[{...delta,power}]}));
});

test("phase and total power are all masked, without changing source values",async()=>{
  const m={...meter,power:["sensor.a","sensor.b","sensor.c"]};
  const history=Object.fromEntries(m.power.map(id=>[id,[row(0,50)]]));
  const result=await analyzePower(m,{hours:1},HOUR,"UTC",async()=>history,async()=>[
    {t:0,end:HOUR/2,value:false},{t:HOUR/2,end:HOUR,value:true},
  ]);
  assert.deepEqual(result.series.map(s=>s.mean),[75,25,25,25]);
});
