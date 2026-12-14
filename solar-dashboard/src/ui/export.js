"use strict";
function dialog(title,body){
 el("dialogTitle").textContent=title;el("dialogBody").innerHTML=body;
 el("dialog").showModal();
}
function exportMenu(){
 const entries=[["brief","Policy brief","Markdown · settings, outcomes and budget risks"],["print","Print or save as PDF","Formatted plan comparison and risks"],["state","State totals","CSV · current plan and comparison"],["zip","ZIP schedule","CSV · "+num(ctx.indices.length)+" ZIP codes in the planning region"],["stress","Budget scenarios","CSV · annual outcomes under all four models"],["annual","Annual projections","CSV · five-year trajectories for both plans"]];
 dialog("Export results",`<p class="caption">${planDescription()}</p><div class="stack actionrow">${entries.map(([k,title,desc])=>act("download",icon("export")+`<span>${title}<small>${desc}</small></span>`,k,"")).join("")}</div><p class="note">ZIP downloads cover the full planning region. Import the ZIP column as text to preserve leading zeros.</p>`);
}
function csv(rows){
 const cell=v=>v==null?"":'"'+String(typeof v==="number"?+v.toFixed(6):v).replace(/"/g,'""')+'"';
 return "\uFEFF"+rows.map(r=>r.map(cell).join(",")).join("\r\n")+"\r\n";
}
function csvData(k){
 const {result,base,e,b,budget,indices}=ctx;
 const meta=["region","period","budget_usd","plan","comparison","planning_model","assumptions","weights_if_targeted"];
 const stamp=[e.scopeCode,"2027-2031",budget,ctx.plan,ctx.comparison,cfg.model+" "+modelNames[cfg.model],"v2",targeted(cfg.plan)?Object.keys(ws).map(k=>k+"="+result.weights[k]).join(" "):""];
 let cols,body;
 if(k==="zip"||k==="area"){
  cols=["zip","state","tier","rebate_usd","net_cost_usd","payback_yr","viable_roofs","median_income_usd","annual_tco2e_per_system","new_without_offer","new_systems","added_systems","payments_usd","windfall_pct","lifetime_added_tco2e","comparison_rebate_usd","comparison_new","comparison_added","comparison_payments_usd"];
  body=(k==="area"?SolarArea.parse(DB,indices,ui.area).indices:indices).map(i=>{const offer=result.rebateSchedule[i],alt=base.rebateSchedule[i],no=simulate(i,0).newInstalls,actual=simulate(i,offer),other=simulate(i,alt),additional=Math.max(0,actual.newInstalls-no);return [zip(i),stateOf(i).code,result.tierIndexPerZip[i],result.rebateSchedule[i],17500-result.rebateSchedule[i],e.zipPaybackY1[i],DB.zips[i][8],DB.zips[i][10],DB.zips[i][6],no,actual.newInstalls,additional,actual.totalSpend,e.zipWindfallPct[i],additional*DB.zips[i][6]*23.5,alt,other.newInstalls,Math.max(0,other.newInstalls-no),other.totalSpend]});
 }else if(k==="state"){
  cols=["state","name","zip_count","households","viable_roofs","new","paid","added","spending_usd","cost_per_added_usd","under_75k_pct","windfall_pct","lifetime_added_tco2e","cost_per_added_tco2e_usd","monthly_non_solar_usd","comparison_spending_usd","comparison_added","comparison_under_75k_pct","comparison_lifetime_added_tco2e"];
  body=stateRows(e).map(s=>{
   const a=b.stateBreakdown[s.stateIdx];
   return [s.code,s.name,s.zipCount,s.households,s.qualifiedRoofs,s.newInstalls,s.paidInstalls,s.additionalInstalls,s.totalSpendUsd,s.costPerAddedUsd,s.lmiSharePct,s.windfallDollarPct,s.additionalLifetimeCo2Tons,s.netCostPerTonUsd,s.ratepayerBillMonthlyUsd,a.totalSpendUsd,a.additionalInstalls,a.lmiSharePct,a.additionalLifetimeCo2Tons];
  });
 }else if(k==="stress"){
  cols=["response","rule","year","multiplier","year_spending_usd","year_new","year_delta_vs_no_offer","five_year_spending_usd","five_year_over_budget_usd","five_year_added","under_75k_pct","windfall_pct","lifetime_added_tco2e","adjusted_value_gap_pct"];
  body=stress().flatMap(r=>(result.planDef.isDynamic?["lockedEv","activeEv"]:["lockedEv"]).flatMap(key=>{
   const a=r[key],dyn=key==="activeEv";
   return years.map((y,j)=>[modelNames[r.behaviorId],dyn?"Adjusted":"Fixed",y,dyn?r.annualMultipliers[j]:1,a.yearlySpendUsd[j],a.yearlyInstalls[j],a.yearlyAdditionalInstalls[j],a.totalSpendUsd,a.totalSpendUsd-budget,a.additionalInstalls,a.lmiSpendSharePct,a.windfallDollarPct,a.additionalLifetimeCo2Mt*1e6,dyn?r.regretPct:null]);
  }));
 }else{
  cols=["year","spending_usd","new","net_new_vs_no_offer","annual_added_tco2e","comparison_spending_usd","comparison_new","comparison_net_new_vs_no_offer","comparison_annual_added_tco2e"];
  body=years.map((year,j)=>[year,...[e,b].flatMap(a=>[a.yearlySpendUsd[j],a.yearlyInstalls[j],a.yearlyAdditionalInstalls[j],a.cumulativeYearlyCo2Mt[j]*1e6])]);
 }
 return csv([[...cols,...meta],...body.map(row=>[...row,...stamp])]);
}
function report(print){
 const {e,b,budget,result,comparison}=ctx;
 const setup=`${region()} · 2027–2031 · ${num(ctx.indices.length)} sampled ZIP codes · ${usd(budget)} target`;
 const assumptions=`${ctx.plan} vs. ${comparison}. Household response follows ${modelNames[cfg.model].toLowerCase()} (${cfg.model}). Timing and hedging follow the revised paper. Fixed schedule unless marked adjusted.`;
 const tiers=result.tierSummary.filter(t=>t.zipCount).map(t=>usd(t.nominalUsd)+" in "+num(t.zipCount)+" ZIPs").join(" · ");
 const weights=targeted(cfg.plan)?weightsText(result)+". Relative weights in this order are "+Object.keys(ws).map(k=>result.weights[k]).join(", ")+".":"Uniform offers do not use priority weights.";
 const caveat="Model projections for sampled ZIP codes. Each 7 kW system costs $17,500 before rebates. Additional systems are the positive ZIP-level differences from no new support. All rebates count toward costs. Estimated windfalls pay for installations expected anyway. Monthly cost assumes equal recovery from non-solar households for 60 months. Actual tariffs, coverage and adoption may differ.";
 const riskRows=stress().map(r=>[modelNames[r.behaviorId],money(r.lockedSpendUsd),budgetDiff(r.lockedSpendUsd,budget),...(result.planDef.isDynamic?[money(r.totalSpendUsd),budgetDiff(r.totalSpendUsd,budget)]:[])]);
 const head=["Response","Fixed","Budget gap",...(result.planDef.isDynamic?["Adjusted","Budget gap"]:[])];
 const tail="Source • SunSight data and Beyond Flat Credits, revised e-Energy 2027 working draft. All results are simulations. The target may differ from modeled payments. Verify coverage, demand and cost recovery before setting offers.";
 if(print)return `<h1>Solar rebate policy brief</h1><p><b>${setup}</b></p><p>${assumptions}</p><p>${takeaway()}</p><p>${tiers}</p><p>${weights}</p>${comparisons(false)}<section><h2>Budget risk</h2>${table("Budget risk",head,riskRows)}</section><p>${caveat}</p><p>${tail}</p>`;
 const md=(header,rows)=>[header,header.map(()=>"---"),...rows].map(row=>"| "+row.join(" | ")+" |").join("\n");
 return ["# Solar rebate policy brief",setup,assumptions,takeaway().replace(/<[^>]*>/g,""),"## Offers and priorities",tiers,weights,"## Projected results",md(["Measure","Plan",comparison,"Change"],metricRows.map(r=>[r[0],r[2](e[r[1]]),r[2](b[r[1]]),delta(r,e,b)])),"The plan is "+budgetDiff(e.totalSpendUsd,budget)+" budget. The comparison is "+budgetDiff(b.totalSpendUsd,budget)+" budget. Differences use unrounded values. A dash means undefined. pp = percentage points, t = metric tons, kt = thousand metric tons, Mt = million metric tons.","## Budget risk",md(head,riskRows),"## Interpretation",caveat,tail].join("\n\n")+"\n";
}
function download(k){
 if(el("dialog").open)el("dialog").close();
 if(k==="print"){el("print").innerHTML=report(true);window.print();return}
 const md=k==="brief",text=md?report(false):csvData(k);
 const a=document.createElement("a");
 const url=URL.createObjectURL(new Blob([text],{type:(md?"text/markdown":"text/csv")+";charset=utf-8"}));
 a.download="solar-"+ctx.e.scopeCode+"-"+cfg.plan+"-"+k+(md?".md":".csv");
 a.href=url;document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),20000);
}
