"use strict";
const el=id=>document.getElementById(id);
const DB=window.SUNSIGHT_DATA, opt=window.SolarOptimizer, beh=window.SolarBehavior;
const names={balanced:"Balanced",carbon_max:"Avoided emissions",energy_max:"Electricity generation",equity_first:"Equitable access",behavior_robust:"Hedge across models",custom:"Custom priorities",equal_budget_flat:"Uniform rebate",flat_4000:"Fixed $4,000",legacy_30:"Fixed $5,250",zero_subsidy:"No rebate"};
const goals={balanced:"Weighs emissions, electricity and access together.",carbon_max:"Favors sites where added systems avoid more emissions.",energy_max:"Favors sites where added systems generate more electricity.",equity_first:"Gives more weight to income and racial equity across ZIP codes.",behavior_robust:"Favors offers that work across several response models.",custom:"Set your own priorities below.",equal_budget_flat:"Fits one amount to the budget across the region.",flat_4000:"Every new system gets $4,000, regardless of the budget.",legacy_30:"Every new system gets 30% of the $17,500 price.",zero_subsidy:"Estimates how many households would install without support."};
const modelNames={B1:"Simple payback",B2:"Financing",B3:"Neighbor effects",B4:"Purchase timing"};
const modelNotes={B1:"Households consider how soon bill savings cover their costs.",B2:"Income affects borrowing and the value of future bill savings.",B3:"More nearby installations can encourage others to adopt.",B4:"Expected rebate changes can prompt households to wait or act sooner."};
const ws={wCO:"Avoided emissions",wEG:"Electricity generation",wIE:"Income equity",wRE:"Racial equity"};
const incomes=["Under $35k","$35k to &lt;$75k","$75k to &lt;$150k","$150k or more"];
const pages={overview:"Overview",zip:"ZIP explorer",trade:"Trade-offs",risk:"Budget risk",states:"State results",guide:"Quick start"};
const years=[2027,2028,2029,2030,2031];
const icons={
overview:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
zip:'<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.8"/>',
trade:'<path d="M3 7h17l-4-4m5 14H4l4 4M3 7l4 4m14 6-4-4"/>',
risk:'<path d="M12 2 3 6v6c0 5 9 10 9 10s9-5 9-10V6L12 2Z"/><path d="m8 12 3 3 5-6"/>',
states:'<rect x="2.5" y="4" width="19" height="16" rx="2"/><path d="M3 9h18M3 14h18M10 9v11"/>',
guide:'<path d="M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5Q17 3 12 6Zm0 0v15"/>',
export:'<path d="M12 2v13m-5-5 5 5 5-5M4 16v5h16v-5"/>',
reset:'<path d="M4 11a8 8 0 1 1 1 6M4 5v6h6"/>',
cost:'<circle cx="12" cy="12" r="9.5"/><path d="M15 8h-4a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4H9m3-10v2m0 8v2"/>',
spend:'<rect x="3" y="6" width="18" height="14" rx="2"/><path d="m3 8 1-4 13-2v4m4 5h-6v4h6"/>',
home:'<path d="m2 11 10-9 10 9M5 9v12h14V9m-7 2v7m-3.5-3.5h7"/>',
leaf:'<path d="M5 18C0 4 16 8 20 3c2 14-5 20-15 15ZM3 21l12-10"/>',
next:'<path d="M3 12h18m-7-7 7 7-7 7"/>'
};
function icon(k,size=17){return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icons[k]}</svg>`}
const nf=Array.from({length:7},(_,n)=>new Intl.NumberFormat("en-US",{minimumFractionDigits:n,maximumFractionDigits:n}));
const valid=x=>typeof x==="number"&&Number.isFinite(x);
const num=(x,d=0)=>valid(x)?nf[d].format(x):"—";
const usd=(x,d=0)=>valid(x)?(x<0?"−":"")+"$"+num(Math.abs(x),d):"—";
const pct=(x,d=1)=>valid(x)?num(x,d)+"%":"—";
const scale=(x,f,s,d)=>num(x/f,d)+s;
function money(x){
 if(!valid(x))return "—";
 const a=Math.abs(x), q=a>=1e9?1e9:a>=1e6?1e6:a>=1e4?1e3:1;
 return (x<0?"−":"")+"$"+scale(a,q,({1:"",1000:"k",1000000:"M",1000000000:"B"})[q],q===1?0:a/q>=100?1:2).replace(/\.0+(?=[kMB])/,"").replace(/(\.\d)0(?=[kMB])/,"$1");
}
function carbon(mt){return !valid(mt)?"—":mt===0?"0 t":Math.abs(mt)>=1?num(mt,2)+" Mt":Math.abs(mt)>=.01?num(mt*1000,1)+" kt":num(mt*1e6)+" t"}
function signed(x,f=num,unit=""){
 if(!valid(x))return "—";
 const v=f(Math.abs(x));return (x===0||v===f(0)?"":x>0?"+":"−")+v+unit;
}
function budgetDiff(sp,b){const d=sp-b;return Math.abs(d)<1?"On budget":money(Math.abs(d))+(d>0?" over":" under")}
const zip=i=>String(DB.zips[i][0]).padStart(5,"0");
const zipMap=new Map(DB.zips.map((_,i)=>[zip(i),i]));
const stateOf=i=>DB.states[DB.zips[i][1]];
const stateIdx=code=>DB.states.findIndex(x=>x.code===code);
const examples={"01104":"Springfield","02421":"Lexington","60623":"Chicago","25301":"Charleston","90210":"Beverly Hills"};
function zname(i){return [examples[zip(i)],stateOf(i).code,zip(i)].filter(Boolean).join(" ")}
function escapeText(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
const options=(obj,sel)=>Object.entries(obj).map(([k,v])=>`<option value="${k}" ${String(sel)===k?"selected":""}>${escapeText(v)}</option>`).join("");
const act=(action,label,value="",cls="link")=>`<button class="${cls}" data-do="${action}" data-val="${value}">${label}</button>`;
const go=(id,label=pages[id])=>`<button class="link" data-page="${id}">${label} ${icon("next",15)}</button>`;
const section=(title,sub,content,cls="")=>`<section class="card ${cls}"><h2>${title}</h2>${sub?`<p class="caption">${sub}</p>`:""}${content}</section>`;
const details=(title,body,id="")=>`<details ${id?`id="${id}"`:""}><summary>${title}</summary>${body}</details>`;
const row=(label,value,cls="")=>`<div class="between ${cls}"><span>${label}</span><b>${value}</b></div>`;
const wrapTable=(title,head,body)=>`<div class="scroll" role="region" tabindex="0" aria-label="${escapeText(title)}"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
const table=(title,headers,rows,focus=-1)=>wrapTable(title,headers.map((h,j)=>`<th scope="col" class="${j===focus?"active":""}">${h}</th>`).join(""),rows.map(r=>`<tr><th scope="row">${r[0]}</th>${r.slice(1).map((c,j)=>`<td class="${j+1===focus?"active":""}">${c}</td>`).join("")}</tr>`).join(""));
const initial=()=>({scope:-1,plan:"balanced",compare:"equal_budget_flat",model:"B2",tiers:5,budget:15.2,weights:{...opt.POLICY_PLANS.balanced.weights}});
const uiInitial=()=>({page:"overview",selected:zipMap.get("25301"),other:null,tier:null,layer:"rebate",mapState:-1,zq:"",zp:0,sort:"additionalInstalls",asc:false,sq:"",yearly:"yearlySpendUsd",tradeX:"lmiSpendSharePct",riskModel:"B3",area:"",areaApplied:false,response:4000});
let cfg=initial(),ui=uiInitial(),ctx,prevPage="overview",generation=0;
const region=()=>cfg.scope<0?"United States":DB.states[cfg.scope].name;
const allPlans=["balanced","carbon_max","energy_max","equity_first","behavior_robust","equal_budget_flat","flat_4000","legacy_30","zero_subsidy"];
const targeted=p=>opt.POLICY_PLANS[p].category==="targeted";
const baselineChoices={equal_budget_flat:"Uniform · same target",zero_subsidy:"No rebate",flat_4000:"Uniform · $4,000",legacy_30:"Uniform · $5,250"};
function planLabel(r){
 const p=r.planDef.id;
 return targeted(p)?names[p]+" · "+r.tierCount+" tiers":p==="equal_budget_flat"?"Uniform "+usd(r.tierSummary[0].nominalUsd):names[p];
}
const weightsText=r=>Object.entries(ws).map(([k,v])=>v+" "+pct(100*r.weights[k]/Object.values(r.weights).reduce((s,w)=>s+w,0))).join(" · ");
const solutions=new Map();
function solve(p,k=cfg.tiers,weights){
 const conf={filterStateIdx:cfg.scope,planId:p,behaviorId:cfg.model,tierCount:targeted(p)?(k===1?5:k):1,budgetCapB:cfg.budget,stateBudgetM:cfg.budget,weights:weights||(p==="custom"?cfg.weights:undefined)};
 const key=JSON.stringify(conf);
 if(!solutions.has(key)){
   if(solutions.size>23)solutions.delete(solutions.keys().next().value);
   solutions.set(key,opt.solvePolicyPlan(DB,conf));
 }
 return solutions.get(key);
}
function compute(){
 const result=solve(cfg.plan),base=solve(cfg.compare),indices=DB.zips.map((_,i)=>i).filter(i=>cfg.scope<0||DB.zips[i][1]===cfg.scope);
 if(!indices.includes(ui.selected)){
   ui.selected=indices.reduce((a,i)=>DB.zips[i][9]>DB.zips[a][9]?i:a,indices[0]);
 }
 ctx={result,base,e:result.evaluation,b:base.evaluation,budget:result.targetBudgetUsd,indices,data:DB,plan:planLabel(result),comparison:planLabel(base)};
}
function stress(){
 if(!ctx.stress)ctx.stress=opt.stressTestAcrossBehaviors(DB,ctx.result,cfg.scope,true);
 return ctx.stress;
}
function planDescription(){return [region(),ctx.plan,modelNames[cfg.model],money(ctx.budget)+" target"].join(" · ")}
function takeaway(){
 const {e,b}=ctx, diff=Math.round(e.additionalInstalls-b.additionalInstalls),sp=e.totalSpendUsd-b.totalSpendUsd;
 if(cfg.compare===cfg.plan)return "Both columns show the same rebate schedule. Choose another comparison to see a difference.";
 const volume=diff===0?"about as many installations":num(Math.abs(diff))+(diff>0?" more":" fewer")+" installations";
 const cost=Math.abs(sp)<1?"about the same cost":money(Math.abs(sp))+(sp>0?" more":" less");
 const other=cfg.compare==="zero_subsidy"?"no rebate":"a uniform "+usd(ctx.base.tierSummary[0].nominalUsd)+" rebate";
 return `Compared with ${other}, the model predicts <strong>${volume}</strong> for <strong>${cost}</strong>.`;
}
function budgetCaveat(){
 const {e,b,budget}=ctx;
 const notes=[];
 if(ctx.indices.length<50)notes.push("Only "+ctx.indices.length+" ZIP codes are represented here. Check sample coverage before using these totals for the whole region.");
 if(e.totalSpendUsd>budget+1)notes.push("This plan exceeds the target by "+money(e.totalSpendUsd-budget)+".");
 if(b.totalSpendUsd>budget+1)notes.push("The comparison exceeds the target by "+money(b.totalSpendUsd-budget)+".");
 if(e.totalSpendUsd<budget*.9&&opt.POLICY_PLANS[cfg.plan].isDynamic)notes.push("This plan leaves "+money(budget-e.totalSpendUsd)+" unused. Offer limits and the number of eligible roofs can restrict spending.");
 if(!opt.POLICY_PLANS[cfg.plan].isDynamic||["flat_4000","legacy_30"].includes(cfg.compare))notes.push("Fixed offers do not adjust to the budget.");
 return notes.length?`<p class="attention">${notes.join(" ")}</p>`:"";
}
const metricRows=[
 ["Rebate spending","totalSpendUsd",money,"All payments over five years"],
 ["New installations","newInstalls",num,"All systems installed in 2027–2031"],
 ["Rebates paid","paidInstalls",num,"Systems receiving a positive rebate"],
 ["Additional systems","additionalInstalls",num,"Above the no-rebate estimate in each ZIP"],
 ["Cost per additional system","costPerAddedInstallUsd",usd,"All rebate spending divided by additional systems"],
 ["Windfall share","windfallDollarPct",pct,"Dollars paid for installations expected anyway","pp"],
 ["Share to households under $75k","lmiSpendSharePct",pct,"Of all rebate dollars","pp"],
 ["Monthly cost per non-solar household","ratepayerBillMonthlyUsd",x=>usd(x,2),"If non-solar households split spending over 60 months"],
 ["Lifetime CO₂e avoided","additionalLifetimeCo2Mt",carbon,"Additional systems only, over 25 years"],
 ["Rebate cost per metric ton of CO₂e","netCostPerAddTonUsd",x=>usd(x,2),"Spending divided by lifetime emissions avoided"],
 ["Electricity from all new systems","lifetimeEnergyTwh",x=>num(x,3)+" TWh","25 years of generation"],
 ["Electricity from additional systems","additionalLifetimeEnergyTwh",x=>num(x,3)+" TWh","25 years of generation"],
 ["Income parity","incomeParityPct",x=>num(x,1),"ZIP groups by income, 100 = equal installation rates","pts"],
 ["Racial parity","racialParityPct",x=>num(x,1),"ZIP groups by share of Black residents, 100 = equal rates","pts"],
 ["ZIP codes with a rebate","subsidizedZipCount",num,"Positive upfront rebate"]
];
function delta(r,a,b){
 const [,k,f,,unit]=r;
 return valid(a[k])&&valid(b[k])?signed(a[k]-b[k],unit?x=>num(x,1):f,unit?" "+unit:""):"—";
}
function comparisons(verbose=true){
 const {e,b,comparison,budget}=ctx;
 const rows=metricRows.map(r=>[r[0]+(verbose?`<small>${r[3]}</small>`:""),r[2](e[r[1]]),r[2](b[r[1]]),delta(r,e,b)]);
 rows.splice(1,0,["Against budget",budgetDiff(e.totalSpendUsd,budget),budgetDiff(b.totalSpendUsd,budget),""]);
 return table("Program comparison",["Measure","This plan",comparison,"Difference"],rows,1)+`<p class="note">Differences use unrounded estimates. “pp” means percentage points. A dash means the measure is undefined. One Mt is a million metric tons and one kt is a thousand.</p>`;
}
