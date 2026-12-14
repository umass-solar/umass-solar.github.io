"use strict";
const layerNames={rebate:"Rebate per system",added:"Additional systems per roof",windfall:"Windfall share",co2:"CO₂e avoided per system",income:"Median household income"};
function mapIndices(){
 return ui.mapState<0?ctx.indices:ctx.indices.filter(i=>DB.zips[i][1]===ui.mapState);
}
function drawMap(){
 const canvas=el("zipMap");if(!canvas)return;
 el("mapLegend").innerHTML=SolarMap.draw(canvas,{data:DB,result:ctx.result,indices:mapIndices(),selected:ui.selected,layer:ui.layer,tier:ui.tier,onPick:i=>chooseZip(i),tooltip:el("tooltip")});
}
function tierButtons(){
 const ids=mapIndices(),ts=ctx.result.tierSummary,counts=new Map();
 ids.forEach(i=>{const t=ctx.result.tierIndexPerZip[i];counts.set(t,(counts.get(t)||0)+1)});
 return `<div class="row actionrow">${ts.filter(t=>counts.has(t.tier)).map(t=>`<button data-do="tier" data-val="${t.tier}" class="pick" aria-pressed="${ui.tier===t.tier}" aria-label="Highlight ${usd(t.nominalUsd)} in ${num(counts.get(t.tier))} ZIP codes">${usd(t.nominalUsd)} <span class="coin">${num(counts.get(t.tier))}</span></button>`).join("")}</div><p class="note">Counts show ZIP codes per rebate. Select an amount to highlight it and filter the list. Select again to clear.</p>`;
}
function localView(){
 const viewStates=DB.states.map((s,i)=>[s.name,i]).sort((a,b)=>a[0].localeCompare(b[0]));
 const sampleLinks=Object.entries(examples).filter(([z])=>ctx.indices.includes(zipMap.get(z))).map(([z,t])=>act("zip",t+" "+z,zipMap.get(z))).join("");
 return `<section class="card"><form id="findZip" class="tool" style="margin:0">
 <div><label for="zipSearch">Find a ZIP code</label><input inputmode="numeric" autocomplete="postal-code" type="text" id="zipSearch" placeholder="Five digits" aria-describedby="zipError"></div>
 <button class="primary">Show offer</button>
 ${cfg.scope<0?`<div><label for="mapState">Zoom within national plan</label><select id="mapState"><option value="-1">All states</option>${viewStates.map(([name,i])=>`<option value="${i}" ${i===ui.mapState?"selected":""}>${name}</option>`).join("")}</select></div>`:""}
 </form><p id="zipError" role="alert" class="error"></p>${sampleLinks?`<div class="row"><span class="hint">Examples</span>${sampleLinks}</div>`:""}
 <p class="note">Looking up a ZIP keeps the current budget and offers. A $0 offer is different from a missing ZIP code.</p></section>
 <div class="zipgrid"><section class="card"><div class="spread"><h2>ZIP map</h2><select id="layer" aria-label="Map measure">${options(layerNames,ui.layer)}</select></div>
 <div class="mapwrap"><canvas id="zipMap" role="img" aria-label="Map of sampled ZIP codes. Use Find a ZIP code or the ZIP list below for the same values."></canvas><div id="tooltip" hidden></div></div><div id="mapLegend"></div>
 <div id="tierButtons">${tierButtons()}</div><div class="spread">${act("list","Browse ZIP list")}<small id="mapCount">${num(mapIndices().length)} ZIP codes</small></div></section>
 <section class="card invoice" id="receipt" aria-live="polite">${receipt()}</section></div>
 <div id="zipPair">${zipPair()}</div>
 <section class="card" id="zipListCard"><div class="spread"><h2>ZIP list</h2>${act("download","Download ZIP schedule","zip")}</div>
 <p class="caption">Select a ZIP code to inspect the offer. The download covers the full planning region.</p>
 <div class="tool"><div><label for="zq">Filter by ZIP prefix</label><input type="search" id="zq" value="${escapeText(ui.zq)}" inputmode="numeric" maxlength="5" placeholder="e.g. 011"></div>${act("clearZip","Clear filters","","")}</div>
 <div id="zipTable">${zipTable()}</div></section>
 <section class="card" id="areaCard"><h2>Utility service area</h2>
 <p class="caption">Paste full ZIP codes separated by commas or spaces. The planner totals the current offers in those ZIP codes without changing the plan.</p>
 <form id="areaForm" class="field actionrow"><label for="area">ZIP codes</label><textarea id="area" rows="3" placeholder="01104, 02421">${escapeText(ui.area)}</textarea><button class="primary">Compare area totals</button></form>
 <div id="areaResults" class="prose actionrow" aria-live="polite">${ui.areaApplied?areaResults():""}</div></section>`;
}
function areaResults(){
 const count=SolarArea.parse(DB,ctx.indices,ui.area).indices.length;
 return SolarArea.render(ctx,ui.area)+(count?act("download","Download "+num(count)+" matched ZIPs","area"):"");
}
function receipt(){
 const i=ui.selected,z=DB.zips[i],{result,e,base}=ctx,r=result.rebateSchedule[i],sim=simulate(i,0);
 const item=(t,v)=>row(t,v);
 return `<span class="pill">ZIP receipt</span><h2 class="actionrow">${zname(i)}</h2>
 <p class="caption">One residential rooftop system</p>
 ${item("Installed cost · 7 kW","$17,500")}${item("Upfront rebate",r?"−"+usd(r):"$0")}
 ${row("Household cost",usd(17500-r),"price")}
 ${item("Simple payback",num(e.zipPaybackY1[i],1)+" years")}
 <p class="hint">Average across income groups. Without the rebate, payback is ${num(sim.avgPaybackY1,1)} years.</p>
 <div class="rule"></div><h3>Five-year installations</h3>
 ${item("Without a rebate",num(sim.newInstalls,1))}${item("With this plan",num(e.zipInstalls[i],1))}${row("Additional systems",num(e.zipAdditionalInstalls[i],1),"price")}
 ${item("Rebate spending",usd(e.zipInstalls[i]*r))}${item("Windfall share",pct(e.zipWindfallPct[i]))}
 <p class="hint">Comparison offer · ${usd(base.rebateSchedule[i])} per system. Fractional systems are expected counts.</p>
 <p class="note">${targeted(cfg.plan)?"To assign tiers, the planner weighs the value of additional systems against the cost of paying every adopter in the ZIP.":"This plan has one offer across the region."}</p>
 <div class="row actionrow">${act("pin",ui.other===i?"Unpin ZIP":"Pin for comparison",i,"")}${act("response","Test an offer")}</div>`;
}
function zipPair(){
 const i=ui.selected,j=ui.other;
 if(j===null)return "";
 if(i===j)return `<p class="callout">${zname(j)} is pinned. Choose a second ZIP to compare both under this plan. ${act("unpin","Clear pin")}</p>`;
 const rows=[
 ["Upfront rebate",k=>usd(ctx.result.rebateSchedule[k])],["Household cost",k=>usd(17500-ctx.result.rebateSchedule[k])],
 ["Payback, years",k=>num(ctx.e.zipPaybackY1[k],1)],["New systems without a rebate",k=>num(simulate(k,0).newInstalls,1)],
 ["New systems with the plan",k=>num(ctx.e.zipInstalls[k],1)],["Additional systems",k=>num(ctx.e.zipAdditionalInstalls[k],1)],["Windfall share",k=>pct(ctx.e.zipWindfallPct[k])],
 ["Median household income",k=>usd(DB.zips[k][10])],["Annual CO₂e avoided per system",k=>num(DB.zips[k][6],2)+" t"]];
 return section("Two ZIP codes, one program","Both estimates use the same region, budget and strategy.",table("Two ZIP codes",["Measure",zname(j),zname(i)],rows.map(([l,f])=>[l,f(j),f(i)]))+act("unpin","Clear comparison"));
}
function simulate(i,usdAmount){
 const z=DB.zips[i];
 return beh.simulateZip5Year(z,stateOf(i),usdAmount,cfg.model,null,beh.getStateRefs(DB.states)[z[1]]);
}
function responseBody(){
 const i=ui.selected,z=DB.zips[i],price=ctx.result.rebateSchedule[i];
 const ref=beh.getStateRefs(DB.states)[z[1]],util=z[7]/z[8];
 const prob=(offer,j)=>100*beh.cohortAnnualProbFast(z[20+j],z[13],ref,j,offer,offer,0,util,util,cfg.model);
 const s=simulate(i,ui.response),no=simulate(i,0);
 return `<p class="caption">Estimated first-year adoption rate among available roofs, by income. Rates use the ${modelNames[cfg.model].toLowerCase()} model.</p>
 ${table("Adoption probabilities",["Income","No offer","Plan "+usd(price),"Test "+usd(ui.response)],incomes.map((l,j)=>[l,...[0,price,ui.response].map(a=>pct(prob(a,j),2))]),2)}
 <p class="endnote">Over five years, a constant <b>${usd(ui.response)}</b> offer projects <b>${num(s.newInstalls-no.newInstalls,1)}</b> additional systems at a cost of <b>${usd(s.totalSpend)}</b> across this ZIP code.</p>
 ${details("All nine candidate offers",table("Adoption by offer",["Offer",...incomes],opt.CANDIDATE_LEVELS.map(a=>[usd(a),...incomes.map((_,j)=>pct(prob(a,j),2))])))}`;
}
function zipTable(){
 const {result,e}=ctx,ids=mapIndices().filter(i=>(ui.tier===null||result.tierIndexPerZip[i]===ui.tier)&&zip(i).startsWith(ui.zq));
 if(!ids.length)return `<p class="endnote">No ZIP codes match these filters. Clear the filters to return to the full region.</p>`;
 const start=ui.zp*12;
 const rows=ids.slice(start,start+12).map(i=>[act("zip",zip(i)+" · "+stateOf(i).code,i),usd(result.rebateSchedule[i]),num(e.zipAdditionalInstalls[i],1),pct(100*e.zipAdditionalInstalls[i]/DB.zips[i][8],2),pct(e.zipWindfallPct[i]),num(DB.zips[i][6],2),usd(DB.zips[i][10])]);
 return table("ZIP results",["ZIP code","Rebate","Added","Added per roof","Windfall","Annual t CO₂e per system","Median income"],rows)+`<div class="spread actionrow"><span class="hint">${start+1}–${num(start+rows.length)} of ${num(ids.length)} ZIP codes${ui.tier===null?"":" · Tier filter active"}</span><div class="row"><button data-do="prev" ${start?"":"disabled"}>Previous</button><button data-do="next" ${start+12>=ids.length?"disabled":""}>Next</button></div></div>`;
}
function chooseZip(i,scroll=false){
 if(!ctx.indices.includes(i))return;
 if(ui.mapState>=0&&DB.zips[i][1]!==ui.mapState){ui.mapState=-1;el("mapState").value="-1"}
 ui.selected=i;ui.tier=null;ui.zp=0;ui.zq="";el("zq").value="";
 el("zipError").textContent="";el("zipSearch").value="";
 el("receipt").innerHTML=receipt();el("zipPair").innerHTML=zipPair();
 el("mapCount").textContent=num(mapIndices().length)+" ZIP codes";
 refreshZipList();drawMap();
 if(scroll||window.innerWidth<=1080)jump("receipt");
}
function refreshZipList(){
 el("tierButtons").innerHTML=tierButtons();el("zipTable").innerHTML=zipTable();
}
const columns={name:"State or DC",zipCount:"ZIP codes",totalSpendUsd:"Spending",additionalInstalls:"Added systems",costPerAddedUsd:"Cost per added",lmiSharePct:"Under $75k",additionalLifetimeCo2Mt:"CO₂e avoided",ratepayerBillMonthlyUsd:"Monthly cost"};
function stateRows(e){return e.stateBreakdown.filter(s=>cfg.scope<0||s.stateIdx===cfg.scope)}
function stateTable(){
 const key=ui.sort,needle=ui.sq.trim().toLowerCase();
 const rows=stateRows(ctx.e).filter(s=>s.name.toLowerCase().includes(needle)||s.code.toLowerCase()===needle).sort((a,b)=>{
 if(a[key]==null||b[key]==null)return Number(a[key]==null)-Number(b[key]==null);
 return (typeof a[key]==="string"?a[key].localeCompare(b[key]):a[key]-b[key])*(ui.asc?1:-1)});
 if(!rows.length)return '<p class="endnote">No state matches this search in the current region.</p>';
 const head=Object.entries(columns).map(([k,label])=>`<th scope="col" ${key===k?'aria-sort="'+(ui.asc?"ascending":"descending")+'"':""}>${act("sort",label+(key===k?(ui.asc?" ↑":" ↓"):""),k)}</th>`).join("");
 const largest=Math.max(1,...stateRows(ctx.e).map(s=>s.totalSpendUsd));
 const body=rows.map(s=>`<tr><th scope="row">${act("zoom",s.name,s.stateIdx)}</th><td>${num(s.zipCount)}</td><td><span class="withbars">${money(s.totalSpendUsd)}<i style="width:${100*s.totalSpendUsd/largest}%"></i></span></td><td>${num(s.additionalInstalls)}</td><td>${usd(s.costPerAddedUsd)}</td><td>${pct(s.lmiSharePct)}</td><td>${carbon(s.additionalLifetimeCo2Mt)}</td><td>${usd(s.ratepayerBillMonthlyUsd,2)}</td></tr>`).join("");
 return wrapTable("State outcomes",head,body);
}
function states(){
 return section(cfg.scope<0?"Allocation across 50 states and DC":"State program totals",cfg.scope<0?"Select a state to inspect its ZIP codes under the national allocation. Choose a new planning region to recalculate with a separate state budget.":"This state has its own budget. Select its name to explore ZIP codes.",`<div class="tool">${cfg.scope<0?'<div><label for="stateSearch">Find a state</label><input type="search" id="stateSearch" placeholder="Name or abbreviation" value="'+escapeText(ui.sq)+'"></div>':""}${act("download","State totals CSV","state","")}</div>
 <p class="endnote">Under $75k is the share of dollars paid to those households. Monthly cost assumes households without solar cover that state’s rebates over 60 months. CO₂e covers 25 years of additional systems.</p>
 <div id="ledger">${stateTable()}</div>`);
}
