import { HOUR, resolveRange } from "./tariff.mjs";

const units = { power: {w:1, kw:1000, mw:1e6}, reactive: {var:1, kvar:1000, mvar:1e6} };
export function scale(kind, unit) {
  const name = String(unit ?? "").trim();
  if (name.startsWith("m")) return null; // milliwatts are not megawatts
  const key = name.toLowerCase();
  return Object.hasOwn(units[kind], key) ? units[kind][key] : null;
}

// Integrate before reducing chart density. Keep both extrema and gaps in each pixel bucket.
function channel(start, end, threshold) {
  const candidates=new Map();
  let rising=false, lastChange;
  let duration=0, area=0, working=0, workArea=0, peak=null, low=null;
  let bucket=-1, group=[], previous;
  const points=[];
  function flush() {
    if (!group.length) return;
    const valid=group.filter(p=>p[1]!=null);
    const keep=new Set([group[0],group.at(-1),group.find(p=>p[1]==null)]);
    if(valid.length) {
      keep.add(valid.reduce((a,b)=>a[1]<=b[1]?a:b));
      keep.add(valid.reduce((a,b)=>a[1]>=b[1]?a:b));
    }
    for(const p of group) if(keep.has(p)) points.push(p);
    group=[];
  }
  return {
    add(t,dt,v) {
      if(v!==previous) {
        if(rising && v!=null && v<previous) {
          const minute=Math.floor(lastChange/60000);
          if(!candidates.has(minute) || candidates.get(minute)[1]<previous)
            candidates.set(minute,[lastChange,previous]);
        }
        rising=v!=null && previous!=null && v>previous;
        lastChange=t;
        const index=Math.floor(1000*(t-start)/(end-start));
        if(bucket!==index) flush();
        bucket=index;
        group.push([t,v]);
        previous=v;
      }
      if(v==null) return;
      duration+=dt;
      area+=dt*v;
      if(v>threshold){ working+=dt; workArea+=dt*v; }
      if(!peak || v>peak[1]) peak=[t,v];
      if(!low || v<low[1]) low=[t,v];
    },
    finish() {
      flush();
      const peaks=[];
      if(peak) {
        for(const candidate of [peak,...[...candidates.values()].sort((a,b)=>b[1]-a[1])]) {
          if(peaks.every(p=>Math.abs(p[0]-candidate[0])>=300000)) peaks.push(candidate);
          if(peaks.length===5) break;
        }
      }
      return {duration,working,peaks,mean:duration?area/duration:null,workMean:working?workArea/working:null,peak,low,points};
    },
  };
}

function demo(ids,start,end) {
  const history={};
  for(const id of ids) {
    const index=Number(id.at(-1)) || 1;
    const rows=history[id]=[], q=id.startsWith("sensor.demo_q");
    for(let t=start;t<end;t+=60000) {
      const minute=Math.floor(t/60000), cycle=(minute+(index-1)*17)%90;
      const load=cycle<40?700+index*120+90*Math.sin(minute/3)+(cycle===3?1700:0):2;
      rows.push({lu:t/1000,s:q?load*.49-100:load,a:{unit_of_measurement:q?"var":"W"}});
    }
  }
  return history;
}

export async function analyzePower(meter, request, now, zone, history, filterHistory) {
  const reactive=request.kind==="reactive";
  const kind=reactive?"reactive":"power";
  const ids=meter?.[kind];
  if(!ids?.length) throw Error("Missing power sensors");
  const threshold=request.threshold ?? 10, ratio=request.ratio ?? 0.4;
  if(!Number.isFinite(threshold)||threshold<0||!Number.isFinite(ratio)||ratio<0||ratio>10) throw Error("Invalid threshold");
  let end=now,start;
  if([1,6,24,168].includes(request.hours)) start=end-request.hours*HOUR;
  else {
    const range=resolveRange({view:"custom",from:request.from,to:request.to},now,zone);
    if(range.from!==request.from || range.to!==request.to) throw Error("Invalid dates");
    start=range.start;
    end=Math.min(now,range.end);
    if(!(end>start) || range.end-start>169*HOUR) throw Error("Invalid range (1–7 days)");
  }
  const spans=filterHistory ? await filterHistory({start,end}) : null;
  let spanIndex=0;
  const active=reactive?meter.power || []:[];
  const all=[...ids,...active];
  const series=Array.from({length:ids.length===3?4:1},()=>channel(start,end,threshold));
  const values=all.map(()=>null);
  const sum=arr=>arr.every(Number.isFinite)?arr.reduce((a,b)=>a+b,0):null;
  let inductive=0,capacitive=0,paired=0,excess=0,above=0,maxExcess=0;
  // Filter transitions can occur between two sensor updates, even without any
  // new power reading (e.g. a filter based on the age of an entity).
  function integrate(t,to) {
    while(t<to) {
      while(spans?.[spanIndex]?.end<=t) spanIndex++;
      const span=spans?.[spanIndex];
      const covered=span && span.t<=t;
      const stop=Math.min(to,covered?span.end:span?.t ?? to);
      accumulate(t,stop-t,!spans?true:covered?span.value:null);
      t=stop;
    }
  }
  function accumulate(t,dt,enabled) {
    const mask=v=>enabled===false?0:enabled===true?v:null;
    const power=arr=>{
      if(!arr.length || !arr.every(Number.isFinite)) return mask(null);
      return mask(meter.powerDifference?arr[0]-arr[1]:sum(arr));
    };
    const phases=values.slice(0,ids.length);
    const total=reactive?sum(phases):power(phases);
    series[0].add(t,dt,total);
    if(phases.length===3) phases.forEach((v,i)=>series[i+1].add(t,dt,reactive?v:mask(v)));
    if(!reactive || total==null) return;
    inductive+=Math.max(0,total)*dt;
    capacitive+=Math.max(0,-total)*dt;
    const p=power(values.slice(ids.length));
    if(p>0) {
      paired+=dt;
      const delta=Math.max(0,total-ratio*p);
      if(delta>0) above+=dt;
      excess+=delta*dt;
      maxExcess=Math.max(maxExcess,delta);
    }
  }
  // Apply simultaneous phase changes together. Missing states break the sum, never imply zero.
  let window=2*HOUR, retries=4;
  for(let from=start;from<end;) {
    const to=Math.min(end,from+window);
    let rows;
    try {
      rows=meter.entity.startsWith("demo.")?demo(all,from,to):await history(all,from,to);
    } catch(error) {
      if(!/timeout|connection closed/i.test(error.message) || retries--<=0) throw error;
      window=Math.max(15*60000,window/2);
      continue;
    }
    const changes=[];
    all.forEach((id,i)=>{
      const q=reactive && i<ids.length;
      for(const row of rows[id] || []) {
        const time=Math.round(row.lu*1000);
        if(!Number.isFinite(time)||time>=to) continue;
        const factor=scale(q?"reactive":"power",row.a?.unit_of_measurement);
        const value=factor && String(row.s??"").trim() && Number.isFinite(+row.s)
          ? +row.s*factor*(q && meter.reverseQ?-1:1):null;
        changes.push([Math.max(from,time),i,value]);
      }
    });
    let cursor=from;
    for(const [time,index,value] of changes.sort((a,b)=>a[0]-b[0])) {
      integrate(cursor,time);
      values[index]=value;
      cursor=time;
    }
    integrate(cursor,to);
    from=to;
  }
  return {start,end,series:series.map(c=>c.finish()),...(reactive && {
    inductive:inductive/HOUR/1000,capacitive:capacitive/HOUR/1000,
    paired,above,meanExcess:paired?excess/paired:null,maxExcess:paired?maxExcess:null,
  })};
}
