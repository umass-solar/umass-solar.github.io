"use strict";
function announce(msg){el("notice").textContent=msg}
function jump(id){
 const section=el(id);if(!section)return;
 if(!section.hasAttribute("tabindex")&&section.tagName!=="INPUT")section.tabIndex=-1;
 section.focus({preventScroll:true});section.scrollIntoView({block:"nearest"});
}
function selectScope(idx){
 cfg.scope=idx;
 cfg.budget=idx<0?15.2:opt.getDefaultStateBudgetM(DB,idx);
 const code=DB.states[idx]?.code;
 ui.selected=zipMap.get(({MA:"01104",WV:"25301",IL:"60623"})[code]||"25301");
 Object.assign(ui,{mapState:-1,sq:"",zq:"",zp:0,other:null,tier:null});
}
function choosePlan(id){
 const prior=cfg.plan;
 if(id==="custom"&&targeted(cfg.plan)&&cfg.plan!=="custom")cfg.weights={...opt.POLICY_PLANS[cfg.plan].weights};
 cfg.plan=id;
 if(id===cfg.compare)cfg.compare=id==="equal_budget_flat"?"zero_subsidy":"equal_budget_flat";
 else if(prior==="equal_budget_flat"&&cfg.compare==="zero_subsidy"&&targeted(id))cfg.compare="equal_budget_flat";
 if(id==="equal_budget_flat")cfg.tiers=1;
 else if(cfg.tiers===1)cfg.tiers=5;
 if(id==="custom")el("weightsBlock").open=true;
}
function setTiers(n){
 if(n===1)choosePlan("equal_budget_flat");
 else{if(!targeted(cfg.plan))choosePlan("balanced");cfg.tiers=n}
}
function preset(id){
 cfg=initial();ui=uiInitial();prevPage="overview";
 selectScope(stateIdx(id));
 if(id==="hedge"){choosePlan("behavior_robust");ui.page="risk"}
 el("settings").querySelectorAll("details").forEach(n=>n.open=false);
 expand(false);update(true);
}
function expand(open){
 document.querySelector(".setup").classList.toggle("expanded",open);
 el("edit").textContent=open?"Done":"Edit";
 el("edit").setAttribute("aria-expanded",String(open));
}
function sync(){
 const st=cfg.scope>=0;
 el("scope").value=cfg.scope;
 el("strategy").value=cfg.plan;
 el("model").value=cfg.model;
 el("goal").textContent=goals[cfg.plan];
 el("modelHint").textContent=modelNotes[cfg.model];
 const range=st?[10,1800,1]:[3,35,.1];
 el("budgetError").textContent="";
 el("budgetUnit").textContent=st?"million":"billion";
 for(const id of ["budget","budgetRange"]){
  const input=el(id);input.min=range[0];input.max=range[1];input.step=range[2];input.value=cfg.budget;
 }
 el("budgetRange").setAttribute("aria-valuetext",usd(cfg.budget,st?0:1)+" "+el("budgetUnit").textContent);
 el("budgetHelp").innerHTML=st?"<span>$10M</span><span>$1.8B</span>":"<span>$3B</span><span>$35B</span>";
 el("tierField").hidden=!opt.POLICY_PLANS[cfg.plan].isDynamic;
 el("weightsBlock").hidden=!targeted(cfg.plan);
 for(const k of [1,3,5,9])el("tier"+k).checked=cfg.tiers===k;
 const weights=cfg.plan==="custom"?cfg.weights:opt.POLICY_PLANS[cfg.plan].weights;
 const sum=Object.values(weights).reduce((s,v)=>s+v,0);
 for(const k in ws){
  el(k).value=weights[k];el("out"+k).textContent=pct(weights[k]*100/sum,1);
  el(k).setAttribute("aria-valuetext",weights[k]+" out of 100, normalized weight "+el("out"+k).textContent);
 }
}
function contextHtml(){
 if(ui.page==="guide")return `<h1>Quick start</h1><p class="lead">A five-year rebate comparison in three steps</p>`;
 const compare=["overview","trade","zip"].includes(ui.page);
 const desc=`<b>${region()}</b> · ${num(ctx.indices.length)} sampled ZIP codes · ${ctx.plan} · ${money(ctx.budget)} target`;
 return `<div class="between"><div><h1>${ui.page==="overview"?"Program overview":pages[ui.page]}</h1><p class="lead">${desc}</p></div>
 ${compare?`<div><label for="compare">Compare with</label><select id="compare">${options(Object.fromEntries(Object.entries(baselineChoices).filter(([k])=>k!==cfg.plan)),cfg.compare)}</select></div>`:""}</div>`;
}
function render(move=false){
 const token=++generation;
 const before=document.activeElement;
 const id=before?.id;
 const tab=ui.page;
 document.title=pages[tab]+" · Solar Incentive Planner";
 el("shell").classList.toggle("guide",tab==="guide");
 document.querySelectorAll("header [data-page]").forEach(b=>{if(b.dataset.page===tab)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current")});
 el("context").innerHTML=contextHtml();
 const out=el("results");
 const show=()=>{
  if(token!==generation)return;
  out.innerHTML=({overview,trade,risk,states,zip:localView,guide})[tab]();
  out.removeAttribute("aria-busy");
  if(tab==="zip")drawMap();
  if(!move&&id&&before!==document.activeElement&&el(id))el(id).focus({preventScroll:true});
  announce(tab==="guide"?"Quick start":pages[tab]+", "+region()+", "+money(ctx.e.totalSpendUsd)+" projected, "+num(ctx.e.additionalInstalls)+" additional systems.");
 };
 if(tab==="risk"&&!ctx.stress){
  out.setAttribute("aria-busy","true");out.innerHTML='<p class="card" role="status">Testing the four household responses…</p>';
  requestAnimationFrame(()=>requestAnimationFrame(show));
 }else show();
 if(move){window.scrollTo(0,0);el("view").focus({preventScroll:true})}
}
function update(move=false){
 clearTimeout(refreshTimer);
 ui.tier=null;ui.zp=0;
 compute();sync();render(move);
}
function navigate(tab){
 if(ui.page!=="guide")prevPage=ui.page;
 ui.page=tab;expand(false);render(true);
}
function setupPlanner(){
 el("quick").innerHTML=icon("guide",18)+"Quick start";
 el("exports").innerHTML=icon("export",18)+"Export";
 el("reset").innerHTML=icon("reset",15)+"Reset";
 el("reset").insertAdjacentHTML("afterend",'<button class="link" id="edit" data-do="edit" aria-expanded="false">Edit</button>');
 el("nav").innerHTML=Object.keys(pages).filter(k=>k!=="guide").map(k=>`<button data-page="${k}">${icon(k,18)}${pages[k]}</button>`).join("");
 const stateOptions=DB.states.map((s,i)=>[s.name,i]).sort((a,b)=>a[0].localeCompare(b[0]));
 el("scope").innerHTML='<option value="-1">United States</option>'+stateOptions.map(([name,i])=>`<option value="${i}">${name}</option>`).join("");
 el("strategy").innerHTML=options(names,cfg.plan);el("model").innerHTML=options(modelNames,cfg.model);
 el("tierOptions").innerHTML=[1,3,5,9].map(k=>`<label><input class="sr" type="radio" name="tiers" id="tier${k}" value="${k}"><span>${k}</span></label>`).join("");
 el("weights").innerHTML=Object.entries(ws).map(([k,label])=>`<div class="weight"><div class="between"><label for="${k}">${label}</label><output id="out${k}" for="${k}"></output></div><input type="range" min="0" max="100" step="5" id="${k}"></div>`).join("");
 update();
}
// Keep all views on the same scenario and handle actions on regenerated controls.
document.addEventListener("click",evt=>{
 const btn=evt.target.closest("button");if(!btn||btn.disabled)return;
 const {page,do:action,val}=btn.dataset;
 if(page){navigate(page);return}
 switch(action){
 case "edit":expand(btn.getAttribute("aria-expanded")!=="true");break;
 case "reset":preset("US");break;
 case "preset":preset(val);break;
 case "return":navigate(prevPage);break;
 case "methods":navigate("guide");jump("methods");break;
 case "area":navigate("zip");jump("areaCard");break;
 case "plan":choosePlan(val);update(true);break;
 case "tiers":setTiers(+val);update(true);break;
 case "model":cfg.model=val;update(true);break;
 case "zip":chooseZip(+val,true);break;
 case "pin":ui.other=ui.other===ui.selected?null:ui.selected;el("receipt").innerHTML=receipt();el("zipPair").innerHTML=zipPair();jump("zipSearch");break;
 case "unpin":ui.other=null;el("receipt").innerHTML=receipt();el("zipPair").innerHTML="";jump("receipt");break;
 case "list":jump("zipListCard");break;
 case "clearZip":ui.tier=null;ui.zq="";ui.zp=0;ui.mapState=-1;render();jump("zq");break;
 case "tier":ui.tier=ui.tier===+val?null:+val;ui.zp=0;refreshZipList();drawMap();announce(ui.tier===null?"All tiers shown.":"Tier highlighted. ZIP list filtered.");el("tierButtons").querySelector('[data-val="'+val+'"]')?.focus({preventScroll:true});break;
 case "next":case "prev":ui.zp+=action==="next"?1:-1;el("zipTable").innerHTML=zipTable();jump("zipTable");break;
 case "response":
   ui.response=ctx.result.rebateSchedule[ui.selected]||4000;
   dialog("Test an offer · "+zip(ui.selected),`<p class="caption">This illustration leaves the regional plan unchanged.</p><div class="field actionrow"><label for="trial">Test rebate · <output for="trial" id="trialPrice">${usd(ui.response)}</output></label><input type="range" min="0" max="11250" step="50" id="trial" value="${ui.response}"></div><div id="responseBody" aria-live="polite">${responseBody()}</div>`);
   break;
 case "zoom":
   ui.mapState=cfg.scope>=0?-1:+val;ui.tier=null;ui.zq="";ui.zp=0;
   if(DB.zips[ui.selected][1]!==+val)ui.selected=ctx.indices.find(i=>DB.zips[i][1]===+val);
   navigate("zip");break;
 case "sort":
   ui.asc=ui.sort===val?!ui.asc:val==="name";ui.sort=val;
   el("ledger").innerHTML=stateTable();el("ledger").querySelector('[data-val="'+val+'"]')?.focus({preventScroll:true});break;
 case "close":el("dialog").close();break;
 case "export":exportMenu();break;
 case "download":download(val);break;
 }
});
document.addEventListener("submit",evt=>{
 evt.preventDefault();
 if(evt.target.id==="findZip"){
  const q=el("zipSearch").value.trim(),i=zipMap.get(q);
  if(i!==undefined&&ctx.indices.includes(i)){chooseZip(i,true);return}
  el("zipError").textContent=(!/^\d{5}$/.test(q)?"Enter all five digits, including leading zeros.":i===undefined?"ZIP "+q+" is missing from the sample. No estimate is available.":"ZIP "+q+" is in "+stateOf(i).name+", outside this plan. Change the planning region to include it.")+" The receipt still shows "+zip(ui.selected)+".";
 }else if(evt.target.id==="areaForm"){
  ui.area=el("area").value;ui.areaApplied=true;el("areaResults").innerHTML=areaResults();
 }
});
let refreshTimer;
function refreshSoon(){
 clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>{update()},ui.page==="risk"?300:95);
}
document.addEventListener("input",evt=>{
 const t=evt.target,v=t.value;
 if(t.id==="budgetRange"){cfg.budget=+v;el("budget").value=v;refreshSoon()}
 if(t.id==="budget"){t.setCustomValidity("");el("budgetError").textContent=""}
 if(Object.hasOwn(ws,t.id)){
  if(cfg.plan!=="custom")choosePlan("custom");
  cfg.weights[t.id]=+v;
  if(!Object.values(cfg.weights).some(n=>n>0)){cfg.weights[t.id]=5;announce("At least one priority must have a positive weight.")}
  sync();refreshSoon();
 }
 if(t.id==="stateSearch"){ui.sq=v;el("ledger").innerHTML=stateTable()}
 if(t.id==="zq"){ui.zq=v.trim();ui.zp=0;el("zipTable").innerHTML=zipTable()}
 if(t.id==="area"){ui.area=v;ui.areaApplied=false;el("areaResults").textContent=""}
 if(t.id==="trial"){ui.response=+v;el("trialPrice").textContent=usd(+v);el("responseBody").innerHTML=responseBody()}
});
document.addEventListener("keydown",evt=>{
 if(evt.key==="Enter"&&evt.target.id==="budget"){evt.preventDefault();evt.target.blur()}
});
document.addEventListener("change",evt=>{
 const t=evt.target,v=t.value;
 if(t.name==="tiers"){setTiers(+v);update();return}
 if(Object.hasOwn(ws,t.id)||t.id==="budgetRange"){clearTimeout(refreshTimer);update();return}
 switch(t.id){
 case "scope":selectScope(+v);break;
 case "strategy":choosePlan(v);break;
 case "model":cfg.model=v;break;
 case "compare":cfg.compare=v;break;
 case "budget":
   if(!v||!t.validity.valid){
    t.value=cfg.budget;
    el("budgetError").textContent="Enter "+t.min+" to "+t.max+" "+el("budgetUnit").textContent+" in steps of "+t.step+". The previous budget is restored.";return;
   }
   cfg.budget=+v;break;
 case "layer":ui.layer=v;drawMap();return;
 case "mapState":ui.mapState=+v;ui.selected=mapIndices().includes(ui.selected)?ui.selected:mapIndices()[0];ui.zq="";ui.zp=0;ui.tier=null;render();return;
 case "annual":ui.yearly=v;render();return;
 case "tradeX":ui.tradeX=v;render();return;
 case "riskModel":ui.riskModel=v;el("riskPath").innerHTML=riskPath();return;
 default:return;
 }
 update();
});
window.addEventListener("beforeprint",()=>{el("print").innerHTML=report(true)});
setupPlanner();
