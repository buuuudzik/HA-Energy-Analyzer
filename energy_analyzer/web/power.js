import { esc } from "./chart.js";

const kinds = ["power", "reactive"];
const unitName = {power:"W / kW", reactive:"var / kvar"};
export function powerFields(meter,data,t) {
  return kinds.map(kind=>{
    const ids=meter[kind] ?? [];
    const sensors=data.powerSensors.filter(s=>s.kind===kind);
    const example=meter.virtual && kind==="power" ? meter.entity.replace(/_energy$/,"_power") : "sensor."+kind;
    return `<fieldset class="power-config"><legend>${t(kind)} · ${unitName[kind]}</legend>
      <select aria-label="${t(kind)}" data-kind="${kind}">${[[0,"pNone"],[1,"pOne"],...(kind==="power"?[[2,"f_difference"]]:[]),[3,"pThree"]].map(([n,key])=>
        `<option value="${n}" ${ids.length===n?"selected":""}>${t(key)}</option>`).join("")}</select>
      <datalist id="${kind}-ids">${sensors.map(s=>`<option value="${esc(s.id)}">${esc(s.name)} · ${esc(s.unit)}</option>`).join("")}</datalist>
      ${[0,1,2].map(i=>`<label><span></span><input name="${kind}" list="${kind}-ids" placeholder="${esc(example)}" value="${esc(ids[i])}" pattern="sensor[.][a-z0-9_]+" autocomplete="off"></label>`).join("")}
      ${kind==="reactive"?`<label class="check"><input type="checkbox" name="reverseQ" ${meter.reverseQ?"checked":""}>${t("pReverse")}</label>`:""}
    </fieldset>`;
  }).join("");
}

export function bindPower(form) {
  const toggleFilter=()=>{
    form.querySelector("[data-power-filter]").hidden=!form.elements.filterId.value ||
      form.querySelector('[data-kind="power"]').value==="0";
  };
  form.elements.filterId.addEventListener("change",toggleFilter);
  for(const select of form.querySelectorAll("[data-kind]")) {
    select.onchange=()=>{
      toggleFilter();
      const count=Number(select.value);
      select.parentElement.querySelectorAll("input").forEach((input,i)=>{
        const sign=input.type==="checkbox", visible=sign?count>0:i<count;
        input.disabled=!visible;
        input.required=visible && !sign;
        input.parentElement.hidden=!visible;
        if(!sign) input.previousElementSibling.textContent=count===1?"Σ":count===2?["A","B"][i]:"L"+(i+1);
      });
    };
    select.onchange();
  }
}

export function readPower(form) {
  const values=new FormData(form);
  const power=values.getAll("power");
  return {power,powerDifference:power.length===2,filterPower:values.has("filterPower"),reactive:values.getAll("reactive"),reverseQ:values.has("reverseQ")};
}

export function powerView(main,{data,lang,t,api,state,icon,navigate}) {
  const kind=state.tab, q=kind==="reactive";
  const meters=data.config.meters.filter(m=>m[kind]?.length);
  const config=state.powerOptions ??= {period:"24",from:data.today,to:data.today,meters:{}};
  const meter=meters.find(m=>m.id===config.meter) ?? meters.find(m=>m.id===state.target) ?? meters[0];
  main.innerHTML=`<div class="section-head"><h2>${icon(kind)}${t(kind)}</h2><button data-setup>${icon("meters")}${t("meters")}</button></div>`;
  main.querySelector("[data-setup]").onclick=navigate;
  if(!meter) {
    main.insertAdjacentHTML("beforeend",`<section class="card">${t("pSetup")} · ${unitName[kind]}</section>`);
    return;
  }
  main.insertAdjacentHTML("beforeend",`<form class="card toolbar power-tools">
    <label class="grow">${t("meter")}<select name="meter">${meters.map(m=>`<option value="${esc(m.id)}" ${m===meter?"selected":""}>${esc(m.name)}${m.entity.startsWith("demo.")?" · "+t("demo"):""}</option>`).join("")}</select></label>
    <div class="segmented">${[["1","1 h"],["6","6 h"],["24","24 h"],["168","7 × 24 h"],["today",t("today")],["custom",t("custom")]].map(([key,title])=>
      `<button type="button" data-period="${key}">${title}</button>`).join("")}</div>
    <div class="row" data-dates>${["from","to"].map(key=>`<label>${t(key)}<input name="${key}" type="date" max="${data.today}" value="${config[key]}"></label>`).join("")}</div>
    <label>${t(q?"pRatio":"pThreshold")}<input class="num" name="limit" type="number" step="any" min="0" ${q?'max="10"':""} required></label>
    <button class="primary">${icon("analysis")}${t("pRun")}</button></form>
    <div class="grid power-results" aria-live="polite"></div>`);
  const form=main.querySelector("form"), output=main.querySelector(".power-results");
  const {limit,meter:selector}=form.elements;
  function showPeriod(){
    for(const b of form.querySelectorAll("[data-period]")){
      if(b.dataset.period===config.period) b.setAttribute("aria-pressed","true");
      else b.removeAttribute("aria-pressed");
    }
    form.querySelector("[data-dates]").hidden=config.period!=="custom";
  }
  async function load() {
    state.powerController?.abort();
    const controller=state.powerController=new AbortController();
    const selected=meters.find(m=>m.id===selector.value);
    config.meter=selected.id;
    config.meters[kind+selected.id]=limit.valueAsNumber;
    const request={meter:selected.id,kind,[q?"ratio":"threshold"]:limit.valueAsNumber};
    if(config.period==="custom"){
      config.from=request.from=form.elements.from.value;
      config.to=request.to=form.elements.to.value;
      const days=(Date.parse(request.to)-Date.parse(request.from))/86400000;
      if(!(days>=0 && days<7)){output.textContent=t("pDates");return;}
    } else if(config.period==="today") request.from=request.to=data.today;
    else request.hours=Number(config.period);
    output.textContent=t("loading");
    try {
      const result=await api("api/power",{method:"POST",body:JSON.stringify(request),signal:controller.signal});
      if(!output.isConnected || controller.signal.aborted) return;
      const filter=selected.filterPower!==false && data.config.filters.find(f=>f.id===selected.filterId);
      display(output,result,{q,t,lang,timeZone:data.timeZone,request,selected,filter});
    } catch(e) { if(!controller.signal.aborted) output.textContent=e.message; }
  }
  form.querySelector("[data-dates]").onchange=()=>form.requestSubmit();
  form.onsubmit=e=>{e.preventDefault();load();};
  for(const b of form.querySelectorAll("[data-period]")) b.onclick=()=>{
    config.period=b.dataset.period;
    showPeriod();
    form.requestSubmit();
  };
  selector.onchange=()=>{
    limit.value=config.meters[kind+selector.value] ?? (q?0.4:10);
    form.requestSubmit();
  };
  showPeriod();
  selector.onchange();
}

const colors=["var(--accent)","#4389e7","#dd8c22","#ab68d4"];
function display(output,result,{q,t,lang,timeZone,request,selected,filter}) {
  const {start,end,series}=result, unit=q?"var":"W", total=series[0];
  const format=new Intl.NumberFormat(lang,{maximumFractionDigits:2});
  const fmt=v=>v==null?"—":format.format(v);
  const watts=v=>v==null?"—":fmt(v)+" "+unit;
  const time=new Intl.DateTimeFormat(lang,{timeZone,day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
  const stamp=ts=>time.format(ts);
  const duration=ms=>[Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,"0")).join(":");
  const name=i=>i?"L"+i:!q && selected.powerDifference?"A − B":t("total");
  const coverage=d=>t("coverage",fmt(100*d/(end-start))+"%");
  const tile=(key,value,note="")=>`<div><small>${t(key)}</small><strong>${value}</strong><small>${note}</small></div>`;
  if(!series.some(c=>c.duration)){
    output.innerHTML=`<p class="card">${t("pHistory")} · ${unitName[request.kind]}</p>`;
    return;
  }
  const extreme=(c,key,label)=>tile(label,watts(c[key]?.[1]),c[key]?stamp(c[key][0]):"");
  output.innerHTML=`<section class="card power-stats">
    ${extreme(total,"peak",q?"maximum":"pPeak")}
    ${q?extreme(total,"low","minimum"):tile("average",watts(total.mean))}
    ${q?tile("pInd",total.duration?fmt(result.inductive)+" kvarh":"—"):tile("pRunning",watts(total.workMean),"&gt; "+watts(request.threshold))}
    ${q?tile("pCap",total.duration?fmt(result.capacitive)+" kvarh":"—"):tile("pDuration",total.duration?duration(total.working):"—")}
    </section>
    <section class="card power-plot"><div class="row between"><b>${esc(selected.name)} · ${unit}</b><small>${stamp(start)} – ${stamp(end)}</small></div>
    ${!q && filter?`<p class="pill">${t("filter")} · ${esc(filter.name)} · false → 0 W</p>`:""}
    <div class="row">${series.map((c,i)=>`<label class="check"><input type="checkbox" checked style="accent-color:${colors[i]}">${name(i)}</label>`).join("")}</div>
    <div class="power-graph" tabindex="0" role="slider" aria-label="${t(request.kind)}" aria-valuemin="0" aria-valuemax="100"></div>
    <div class="power-readout"></div>
    <p class="hint">${coverage(total.duration)} ${t("pHint")}</p></section>
    ${!q && total.peaks.length?`<section class="card"><h3>${t("pPeaks")}</h3>
      <div class="row power-peaks">${total.peaks.map(([ts,v])=>`<button data-peak="${ts}"><b>${watts(v)}</b><small>${stamp(ts)}</small></button>`).join("")}</div></section>`:""}
    ${q?`<section class="card"><h3>${t("pEstimate")} · tg φ = ${fmt(request.ratio)}</h3>
      ${result.paired?`<div class="power-stats">${tile("pExcess",watts(result.meanExcess))}${tile("pHigh",watts(result.maxExcess))}${tile("pAbove",duration(result.above))}</div><p>${coverage(result.paired)}</p>`:t("pPair")}
      <p class="hint">${t("pQHint")}</p></section>`:""}
    ${series.length===1?"":`<div class="card power-table"><table><thead><tr><th>${unit}</th><th>${t("minimum")}</th><th>${t("average")}</th><th>${t("maximum")}</th><th>${q?"◷ "+t("minimum"):t("pRunning")}</th><th>${q?"◷ "+t("maximum"):t("pDuration")}</th></tr></thead>
      <tbody>${series.map((c,i)=>`<tr><th><span class="dot" style="background:${colors[i]}"></span>${name(i)}</th><td>${fmt(c.low?.[1])}</td><td>${fmt(c.mean)}</td><td>${fmt(c.peak?.[1])}</td>
      <td>${q?(c.low?stamp(c.low[0]):"—"):fmt(c.workMean)}</td><td>${q?(c.peak?stamp(c.peak[0]):"—"):(c.duration?duration(c.working):"—")}</td></tr>`).join("")}</tbody></table></div>`}
    <small class="muted">${selected[request.kind].map(esc).join(!q && selected.powerDifference?" − ":" · ")}</small>`;
  const graph=output.querySelector(".power-graph"), readout=output.querySelector(".power-readout");
  const checks=[...output.querySelectorAll("input")];
  const ticks=new Intl.DateTimeFormat(lang,{timeZone,hour:"2-digit",minute:"2-digit",hourCycle:"h23",...(end-start>86400000?{day:"numeric",month:"numeric"}:{})});
  let fraction=((total.peak?.[0]??start)-start)/(end-start);
  const left=64,top=14,height=212;
  function draw(){
    const width=Math.max(210,graph.clientWidth), span=width-left-8;
    const x=ts=>left+(ts-start)/(end-start)*span;
    const visible=series.filter((c,i)=>checks[i].checked);
    const min=Math.min(0,...visible.map(c=>c.low?.[1]??0)),max=Math.max(0,...visible.map(c=>c.peak?.[1]??0));
    const step=10**Math.floor(Math.log10((max-min||1)/4));
    const lo=Math.floor(min/step)*step,hi=Math.ceil(max/step)*step || (min===0?1:0);
    const y=v=>top+height*(hi-v)/(hi-lo);
    const grid=Array.from({length:5},(_,i)=>{
      const v=lo+(hi-lo)*i/4;
      return `<path d="M${left} ${y(v)}h${span}" stroke="var(--line)"/><text x="${left-7}" y="${y(v)+4}" text-anchor="end">${fmt(v)}</text>`;
    });
    const n=Math.min(width<480?2:width<760?4:6,Math.max(1,Math.floor(span/(end-start>86400000?125:70))));
    const labels=Array.from({length:n+1},(_,i)=>`<text x="${left+span*i/n}" y="248" text-anchor="${i===0?"start":i===n?"end":"middle"}">${ticks.format(start+(end-start)*i/n)}</text>`);
    const lines=series.map(({points,peak},i)=>{
      if(!checks[i].checked||!peak) return "";
      let d="",open=false;
      for(const [ts,v] of points){
        const px=x(ts).toFixed(2);
        if(open) d+="H"+px;
        if(v!=null) d+=(open?"V":"M"+px+" ")+y(v).toFixed(2);
        open=v!=null;
      }
      if(open)d+="H"+x(end);
      return `<path d="${d}" fill="none" stroke="${colors[i]}" stroke-width="${i?1.4:2.2}" stroke-linejoin="round"/><circle cx="${x(peak[0])}" cy="${y(peak[1])}" r="4" fill="${colors[i]}" stroke="var(--card)"/>`;
    });
    const reference=q?0:request.threshold;
    graph.innerHTML=`<svg width="100%" height="258" aria-hidden="true">${grid.join("")}${labels.join("")}
      ${reference<=hi?`<path d="M${left} ${y(reference)}h${span}" stroke="var(--muted)" stroke-dasharray="4 4"/>`:""}
      ${lines.join("")}<path class="cursor" d="M0 ${top}v${height}" stroke="var(--text)" opacity=".55"/></svg>`;
    function inspect(f){
      fraction=Math.max(0,Math.min(1,f));
      const ts=start+fraction*(end-start);
      graph.querySelector(".cursor").setAttribute("transform",`translate(${x(ts)},0)`);
      readout.innerHTML=`<b>${stamp(ts)}</b>`+series.map(({points},i)=>{
        if(!checks[i].checked)return "";
        const v=points.findLast(p=>p[0]<=ts)?.[1];
        return `<span><i class="dot" style="background:${colors[i]}"></i>${name(i)} ${watts(v)}</span>`;
      }).join("");
      graph.setAttribute("aria-valuenow",Math.round(fraction*100));
      graph.setAttribute("aria-valuetext",readout.innerText);
    }
    graph.onpointermove=graph.onpointerdown=e=>inspect((e.clientX-graph.getBoundingClientRect().left-left)/span);
    graph.onkeydown=e=>{
      if(["ArrowLeft","ArrowRight"].includes(e.key)){ e.preventDefault(); inspect(fraction+(e.key==="ArrowLeft"?-1:1)/span); }
    };
    for(const button of output.querySelectorAll("[data-peak]")) button.onclick=()=>{
      if(!checks[0].checked){checks[0].checked=true;draw();}
      inspect((Number(button.dataset.peak)-start)/(end-start));
      graph.focus({preventScroll:true});
      graph.scrollIntoView({block:"nearest"});
    };
    inspect(fraction);
  }
  checks.forEach(c=>c.onchange=()=>{if(!checks.some(x=>x.checked))c.checked=true;draw();});
  const observer=new ResizeObserver(()=>graph.isConnected?draw():observer.disconnect());
  observer.observe(graph);
}
