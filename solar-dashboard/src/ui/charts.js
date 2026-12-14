"use strict";
const keyLabel=(text,cls="")=>`<span class="key"><i class="sw ${cls}" aria-hidden="true"></i>${text}</span>`;
function paired(labels,a,b,format,max,large=false){
 const top=max||Math.max(1,...a,...b);
 const bar=(v,isB)=>`<div class="bar ${isB?"b":""}" style="width:${Math.max(0,100*(v||0)/top)}%"><b><span class="sr">${isB?ctx.comparison:"This plan"} </span>${format(v)}</b></div>`;
 return `<div class="legend">${keyLabel("This plan · top")}${keyLabel(ctx.comparison+" · bottom","b")}</div>`+labels.map((l,i)=>`<div class="pair"><span>${l}</span><div class="bars ${large?"money":""}">${bar(a[i],false)}${bar(b[i],true)}</div></div>`).join("");
}
function incomeBars(){
 const {e,b}=ctx;
 const foot=valid(e.lmiSpendSharePct)?`<strong>${pct(e.lmiSpendSharePct)}</strong> goes to households earning under $75,000${valid(b.lmiSpendSharePct)?", compared with <strong>"+pct(b.lmiSpendSharePct)+"</strong> under the alternative":""}.`:"This plan pays no rebates. A dash indicates no spending to distribute.";
 return section("Who receives the rebates?","Share of rebate dollars by annual household income",paired(incomes,e.cohortSpendSharePct,b.cohortSpendSharePct,pct)+`<p class="endnote">${foot}</p>`);
}
function hundred(){
 const {e,b}=ctx;
 if(!valid(e.windfallDollarPct))return section("Rebate spending","This plan has no payments.",`<p class="endnote">The model still projects <strong>${num(e.newInstalls)}</strong> installations without a rebate. The share of dollars going to these households is undefined.</p>`);
 const n=Math.round(e.additionalityPct);
 return section("Where does $100 go?","Each square represents $1 of this plan’s spending.",`<div class="waffle" aria-hidden="true">${Array.from({length:100},(_,i)=>`<i class="${i<n?"fill":""}"></i>`).join("")}</div>
 <div class="moneyrow"><i class="sw"></i><b>${usd(n)}</b><span>For additional installations</span></div>
 <div class="moneyrow"><i class="sw neutral"></i><b>${usd(100-n)}</b><span>For installations expected anyway</span></div>
 <p class="endnote">The <b>windfall share</b> for installations expected anyway is ${pct(e.windfallDollarPct)}${valid(b.windfallDollarPct)?" here and "+pct(b.windfallDollarPct)+" under the comparison":" of spending"}.</p>`);
}
function kpi(ico,label,value,hint){return `<div class="kpi"><div class="tag">${icon(ico)}${label}</div><div class="big">${value}</div><p class="hint">${hint}</p></div>`}
function overview(){
 const {e,budget,comparison}=ctx;
 
 const under=e.totalSpendUsd<=budget+1;
 const flags=budgetCaveat();
 return `<section class="card kpis" aria-label="Five-year plan outcomes">
 ${kpi("spend","Projected spending",money(e.totalSpendUsd),`<strong class="${under?"":"warn"}">${budgetDiff(e.totalSpendUsd,budget)}${Math.abs(e.totalSpendUsd-budget)<1?"":" budget"}</strong>`)}
 ${kpi("home","Additional systems",num(e.additionalInstalls),"Added by the rebate")}
 ${kpi("cost","Cost per added system",usd(e.costPerAddedInstallUsd),e.additionalInstalls?"All rebates included":"No added systems")}
 ${kpi("leaf","CO₂e avoided",carbon(e.additionalLifetimeCo2Mt),"Added systems · 25 years")}
 </section><p class="callout">${takeaway()}</p>${flags}
 <div class="duo">${incomeBars()}${hundred()}</div>
 ${section("Plan comparison",ctx.plan+" vs. "+comparison+". Both use the "+modelNames[cfg.model].toLowerCase()+" model.",`<p class="endnote">Without a rebate, the model projects <b>${num(solve("zero_subsidy").evaluation.newInstalls)}</b> installations. With this plan, it projects <b>${num(e.newInstalls)}</b>. The model counts additional systems by comparing these two estimates within each ZIP code.</p>${comparisons()}<div class="spread actionrow">${go("trade","Compare strategies")}${go("zip","Inspect local rebates")}</div>`)}
 ${annualChart()}`;
}
function annualChart(){
 const {e,b}=ctx,k=ui.yearly;
 const labels={yearlySpendUsd:"Rebate spending",yearlyInstalls:"New installations",yearlyAdditionalInstalls:"Additional installations",cumulativeYearlyCo2Mt:"Annual CO₂e avoided"};
 const f=k==="yearlySpendUsd"?money:k==="cumulativeYearlyCo2Mt"?carbon:num;
 const arr=e[k],alt=b[k],neg=[...arr,...alt].some(n=>n<0);
 const explain=k==="cumulativeYearlyCo2Mt"?"Annual CO₂e avoided by added systems installed through each year, before degradation.":k==="yearlyAdditionalInstalls"?"Yearly installations minus that year’s no-rebate estimate. Timing shifts can make a year negative.":"Offers stay fixed over five years. Budget risk tests annual adjustments.";
 return `<section class="card"><div class="spread"><h2>Year by year</h2><select id="annual" aria-label="Annual outcome">${options(labels,k)}</select></div><p class="caption">${explain}</p>
 ${neg?"":paired(years,arr,alt,f,null,true)}
 ${neg?annualTable():details("Yearly values for both plans",annualTable())}</section>`;
}
function annualTable(){
 return table("Annual estimates",["Year","Plan","Spending","New systems","Added systems","Annual CO₂e avoided"],years.flatMap((y,i)=>[ctx.e,ctx.b].map((a,j)=>[y,j?ctx.comparison:"This plan",money(a.yearlySpendUsd[i]),num(a.yearlyInstalls[i]),num(a.yearlyAdditionalInstalls[i]),carbon(a.cumulativeYearlyCo2Mt[i])])));
}
function tradeChart(rows){
 const x=ui.tradeX;
 const axes={lmiSpendSharePct:"Share paid below $75k",incomeParityPct:"Income parity (0–100)",racialParityPct:"Racial parity (0–100)",totalSpendUsd:"Five-year spending",additionalInstalls:"Additional systems",netCostPerAddTonUsd:"Cost per ton avoided"};
 const f=x==="totalSpendUsd"?money:x==="lmiSpendSharePct"?pct:x==="additionalInstalls"?num:x==="netCostPerAddTonUsd"?usd:n=>num(n,1);
 const high=k=>Math.max(1e-10,...rows.map(r=>r.evaluation[k]??0));
 const ymax=high("additionalLifetimeCo2Mt"),xmax=["incomeParityPct","racialParityPct","lmiSpendSharePct"].includes(x)?100:high(x);
 const measure=(v,max,fmt,alt=false)=>`<div class="meter ${alt?"alt":""}"><i aria-hidden="true"><span style="width:${v===null?0:100*v/max}%"></span></i><b>${fmt(v)}</b></div>`;
 return `<div class="spread actionrow"><h3>Compare two outcomes</h3><select id="tradeX" aria-label="Outcome to compare with lifetime avoided emissions">${options(axes,x)}</select></div>
 <div class="comparisonRows"><div class="match head"><span>Strategy</span><span>Lifetime CO₂e avoided</span><span>${axes[x]}</span></div>
 ${rows.map((r,j)=>`<div class="match ${j===0?"chosen":""}"><div>${j===0?`<b>${planLabel(r)}</b> <small>· Current</small>`:act("plan",planLabel(r),r.planDef.id)}</div>
 <div><span class="mLabel">Lifetime CO₂e avoided</span>${measure(r.evaluation.additionalLifetimeCo2Mt,ymax,carbon)}</div>
 <div><span class="mLabel">${axes[x]}</span>${measure(r.evaluation[x],xmax,f,true)}</div></div>`).join("")}</div>
 <p class="note">Each column starts at zero. Compare bar lengths within the same column. A dash means there is no basis for a share or cost.</p>`;
}
function trade(){
 const {e,b}=ctx;
 const rows=[ctx.result,...allPlans.filter(p=>p!==cfg.plan).map(p=>solve(p))];
 const rHtml=rows.map((r,j)=>{
  const a=r.evaluation;
  return [`${j+1}. ${j===0?planLabel(r):act("plan",planLabel(r),r.planDef.id)}`,money(a.totalSpendUsd),num(a.additionalInstalls),usd(a.costPerAddedInstallUsd),carbon(a.additionalLifetimeCo2Mt),pct(a.lmiSpendSharePct),pct(a.windfallDollarPct),num(a.incomeParityPct,1),num(a.racialParityPct,1)];
 });
 const tierResults=[1,3,5,9].map(k=>{
  const r=solve(k===1?"equal_budget_flat":targeted(cfg.plan)?cfg.plan:"balanced",k),a=r.evaluation;
  return [act("tiers",k===1?"1 · Uniform":k+" tiers",k),money(a.totalSpendUsd),num(a.subsidizedZipCount),num(a.additionalInstalls),carbon(a.additionalLifetimeCo2Mt),pct(a.lmiSpendSharePct)];
 });
 const parity=["incomePair","racePair"].flatMap((k,j)=>(j?["Black population share ≥ "+pct(e.medBlackThreshold),"Black population share below "+pct(e.medBlackThreshold)]:["Median income ≤ "+usd(e.medIncThreshold),"Median income above "+usd(e.medIncThreshold)]).map((desc,i)=>[desc,...[e,b].map(s=>{const val=s[k][i?"rateB":"rateA"];return valid(val)?pct(val*100,2):"—"})]));
 return `${section("Which strategy fits the program?",`Select a strategy below to use it. Targeted alternatives use ${cfg.tiers===1?5:cfg.tiers} tiers. Fixed offers can spend more or less than the budget.`,tradeChart(rows)+details("All strategy results",table("Alternate strategies",["Strategy","Spend","Added systems","Cost per added","CO₂e avoided","Under $75k","Windfall","Income parity","Racial parity"],rHtml))+`<p class="note">Spending shares refer to dollars. Emissions cover the 25-year life of additional systems. Parity uses a 0–100 scale.</p>`)}
 ${section("How many tiers are worth managing?",`Compare a uniform offer with three levels of complexity. Targeted rows use ${targeted(cfg.plan)?names[cfg.plan].toLowerCase():"balanced"} priorities and include $0 as a possible offer.`,table("Tier comparison",["Tier limit","Spend","ZIPs with offers","Added systems","CO₂e avoided","Under $75k"],tierResults))}
 ${section("Where are installation rates unequal?","Five-year new installations as a percentage of all viable roofs in each group of ZIP codes.",table("ZIP group installation rates",["ZIP group","This plan",ctx.comparison],parity,1)+`<p class="endnote">Equal installation rates give a parity score of 100. The score compares areas. It does not identify the race of households receiving payments.</p>`)}
 ${section("Payments by income","Household estimates within each ZIP, summed over all five years.",table("Income breakdown",["Income","Payments","Share","Comparison payments","Comparison share","All new systems"],incomes.map((l,j)=>[l,money(e.cohortSpendUsd[j]),pct(e.cohortSpendSharePct[j]),money(b.cohortSpendUsd[j]),pct(b.cohortSpendSharePct[j]),num(e.cohortInstalls[j])])))}`;
}
