"use strict";
function risk(){
 const rows=stress(),dyn=ctx.result.planDef.isDynamic,cap=ctx.budget;
 const worst=field=>rows.reduce((a,r)=>Math.abs(r[field].totalSpendUsd-cap)>Math.abs(a[field].totalSpendUsd-cap)?r:a);
 const fixed=worst("lockedEv"),adjusted=worst("activeEv");
 const text=(r,k)=>`<b>${modelNames[r.behaviorId]}</b> gives the largest gap at <b>${budgetDiff(r[k].totalSpendUsd,cap)}</b> budget.`;
 const styleGap=e=>`<span class="${e.totalSpendUsd>cap+1?"warn":""}">${budgetDiff(e.totalSpendUsd,cap)}</span>`;
 const scenarios=rows.map(r=>[modelNames[r.behaviorId]+(r.isPlanningModel?'<small>Planning model</small>':""),money(r.lockedSpendUsd),styleGap(r.lockedEv),...(dyn?[money(r.totalSpendUsd),styleGap(r.activeEv)]:[])]);
 const output=rows.flatMap(r=>(dyn?["lockedEv","activeEv"]:["lockedEv"]).map(k=>{
  const e=r[k];
  return [modelNames[r.behaviorId]+(dyn?" · "+(k==="activeEv"?"adjusted":"fixed"):""),num(e.additionalInstalls),usd(e.costPerAddedInstallUsd),pct(e.lmiSpendSharePct),pct(e.windfallDollarPct),carbon(e.additionalLifetimeCo2Mt),...(dyn?[k==="activeEv"?pct(r.regretPct):"—"]:[])];
 }));
 const label=dyn?"Keep the same ZIP assignments. Compare fixed offers with offers adjusted each year to track the remaining budget.":"This strategy fixes the payment in advance. Choose a targeted or budget-based uniform strategy to test annual adjustments.";
 return `${section("What if households respond differently?",label,`<div class="tray actionrow"><div><h3>Fixed payments</h3><p>${text(fixed,"lockedEv")}</p></div>${dyn?`<div><h3>Annual adjustments</h3><p>${text(adjusted,"activeEv")}</p></div>`:""}</div>
 ${table("Spending relative to budget",["Household behavior","Fixed spend","vs. "+money(cap),...(dyn?["Adjusted spend","vs. "+money(cap)]:[])],scenarios)}
 <p class="endnote">Purchase timing matches simple payback while offers stay fixed. Timing changes when the rebate changes. The four scenarios have no assigned probabilities.</p>`)}
 <section class="card"><div class="spread"><h2>Annual payments</h2><select id="riskModel" aria-label="Simulated household response">${options(modelNames,ui.riskModel)}</select></div><div id="riskPath">${riskPath()}</div></section>
 ${section("What changes with adoption?","The planning model sets offers. Each row then simulates another response to those offers.",table("Stress outcomes",["Scenario","Added systems","Cost per added","Under $75k","Windfall","CO₂e avoided",...(dyn?["Value gap"]:[])],output)+
 (dyn?details("How to read the value gap","<p>The gap estimates how much weighted value the adjusted schedule loses relative to a nine-offer plan designed for that response model at the adjusted spending level. The reference is approximate. The gap is floored at zero. A dash means the comparison was not calculated.</p>"):"")+act("download","Download stress scenarios","stress"))}
 ${section("Four ways to model adoption","Choose a model here to redesign the plan. This changes results throughout the dashboard.",`<div class="tray actionrow">${Object.entries(modelNames).map(([k,v])=>`<div><h3>${v}</h3><p>${modelNotes[k]}</p>${cfg.model===k?'<span class="pill actionrow">Planning model</span>':act("model","Use for planning",k)}</div>`).join("")}</div>`)}`;
}
function riskPath(){
 const r=stress().find(r=>r.behaviorId===ui.riskModel),dyn=ctx.result.planDef.isDynamic;
 let balance=ctx.budget;
 return table("Annual simulated payments",["Year","Fixed spending",...(dyn?["Offer multiplier","Adjusted spending"]:[]),"Budget remaining"],years.map((year,y)=>{
 const a=r.activeEv.yearlySpendUsd[y];balance-=a;
 return [year,money(r.lockedEv.yearlySpendUsd[y]),...(dyn?[num(r.annualMultipliers[y],3)+"×",money(a)]:[]),money(balance)];
 }))+`<p class="note">${dyn?"The balance follows the adjusted path. Each multiplier scales the initial offer, up to $13,500. It can move by 0.20 per year. After budget exhaustion, the next offer is zero. ":""}Negative balances indicate overspending. The available budget can run out before the next adjustment.</p>`;
}
function methods(){
 return `<section class="card" id="methods"><h2>Data and methods</h2><p class="caption">The planner simulates choices under one agency’s budget. Use local enrollment, tariff and interconnection records to check the assumptions before adopting a schedule.</p>
 ${details("Sample and household costs",`<div class="prose"><p>SunSight covers 10,497 ZIP codes in 50 states and DC, about 76% of the U.S. population. All totals describe this sample. Missing ZIP codes have no estimate. State coverage varies.</p>
 <p>The 2025 starting point has 95.8 million households, 63.3 million viable roofs and 2.09 million existing systems. The model divides remaining roofs into four income groups per ZIP code. Annual adoption cannot exceed 18% of remaining roofs in each group.</p>
 <p>Inputs combine Project Sunroof, the American Community Survey, EPA eGRID, electricity rates from the Open Energy Data Initiative and consumption data from the Residential Energy Consumption Survey. Generalized Census TIGER outlines provide map context only.</p>
 <p>Every new system costs $17,500 before the rebate. Simple payback divides household cost by annual bill savings, with a $180 savings floor. The receipt averages across the ZIP’s income mix. Battery storage, specific export tariffs, curtailment, administrative costs and hourly grid changes are outside the model.</p></div>`)}
 ${details("Comparisons and outcome measures",`<div class="prose"><p><b>Additional systems.</b> Simulate each ZIP with and without the offer for five years. Sum positive differences. All paid installations count toward spending. The agency’s cost per additional system includes rebates to households expected to install anyway.</p><p><b>Windfall.</b> In each ZIP, multiply spending by the fraction of installations expected without the rebate. Sum those dollars and divide by total spending. With changing offers, this is an allocation estimate.</p>
 <p><b>CO₂e.</b> Additional systems avoid the estimated annual grid emissions for 23.5 equivalent production years, allowing for degradation over a 25-year lifetime. Generation totals include all new installations unless labeled additional.</p>
 <p><b>Cost recovery.</b> Monthly cost divides rebate spending by 60 and by households without solar at program end. This is an illustrative funding scenario. A utility’s actual rates depend on how it recovers costs.</p></div>`)}
 ${details("Priority weights, tiers and equity",`<div class="prose"><p>The planner multiplies estimated additional installations by a weighted ZIP score. Its four inputs describe avoided emissions, electricity generation, income and racial equity. An income weight favors lower-income ZIPs. The racial equity factor favors areas with a higher Black population share and considers Hispanic population share below the threshold. No individual’s race determines their rebate.</p>
 <p>Parity compares all new installations per viable roof across two groups of ZIPs. The index starts at 100 and subtracts 50 times the absolute rate gap divided by the region’s overall rate, with a floor of zero. The split uses the regional median income or share of Black residents. For even state samples the upper median is used, with a 1.5% floor for the Black share. Household payment shares are calculated separately.</p>
 <p>Each ZIP starts with nine candidate amounts from $0 to $11,250. A shared price for budget dollars balances benefits against spending. Three or five tiers group positive offers and adjust them together, rounding to $100. One uniform rebate is fitted to the target and rounded to $50. These steps and offer limits can leave money unspent or push spending over budget.</p>
 <p>For the current plan, the estimated upper bound on improvement before grouping is <b>${targeted(cfg.plan)&&ctx.e.totalSpendUsd?pct(ctx.result.dualGapPct,4):"unavailable"}</b>. It applies only to the original nine-offer allocation and its planning objective, before grouping or annual changes.</p></div>`)}
 ${details("Household behavior and annual changes",`<div class="prose">${Object.entries(modelNames).map(([k,m])=>`<p><b>${m} (${k}).</b> ${modelNotes[k]}</p>`).join("")}
 <p><b>Hedging.</b> Each ZIP offer scores 55% on its mean normalized value across models and 45% on its weakest. The planning model still sets projected costs. The planner uses three distinct fixed-offer responses. Timing follows simple payback until offers change.</p>
 <p><b>Annual adjustments.</b> Budget risk simulates updated offers after every year. The forecast correction gives 60% weight to the latest observed-to-predicted adoption ratio. A common multiplier changes payments while preserving the initial ZIP assignments. There is no guarantee of meeting the target.</p></div>`)}
 <p class="endnote">All projections use the revised paper, <i>Beyond Flat Credits: Targeting Residential Solar Rebates under a Fixed Budget</i> (Sections 3–6 and Appendices A–B). Section 7 describes a planned evaluation.</p></section>`;
}
function guide(){
 return `<section class="card"><h2>Start with one decision</h2>
 <p class="lead">Would Massachusetts get more additional systems from one rebate or five tiers with a $420 million budget?</p>
 <div class="tile actionrow"><b>Three rebates can add just one system.</b> If two of three households would install solar anyway, the agency pays all three and credits one additional installation to the program.</div>
 <ol class="steps">
 <li><div><h3>Compare the plans</h3><p>Load the example below. On Overview, check projected spending before comparing additional systems and cost per added system. Then compare the shares paid to households earning under $75,000. Which plan better fits your priority?</p></div></li>
 <li><div><h3>Compare two ZIP codes</h3><p>In ZIP explorer, choose Springfield 01104, pin it, then choose Lexington 02421. Compare household costs and payback. A zero rebate still allows installations.</p></div></li>
 <li><div><h3>Test the budget</h3><p>Open Budget risk. Look for the largest overrun or shortfall if households respond differently. Check whether adjusting payments helps. Use Export to save your settings and results.</p></div></li>
 </ol>
 <div class="row">${act("preset","Load Massachusetts example","MA","primary") }${act("return","Return to my plan","","")}</div>
 <p class="note">Loading an example replaces the current settings. Opening this guide keeps them intact.</p>
 ${details("Check the Massachusetts example",`<p>The balanced financing example adds about 19,015 systems with five tiers and 19,328 with a uniform $5,500 rebate. The tiers send 43.8% of dollars to households earning under $75,000, compared with 28.5% under the uniform offer. The two plans spend about $417 million each.</p>`)}</section>
 ${section("Choose your starting point","The examples use a five-year budget, upfront rebates and the financing model.",`<div class="row actionrow">${[["US","National · $15.2B"],["IL","Illinois · $550M"],["WV","West Virginia · $95M"],["hedge","National hedge"]].map(([k,v])=>act("preset",v,k,"")).join("")}</div>
 <div class="tray actionrow"><div><h3>Utility analysts</h3><p>Paste your service ZIPs into the ZIP explorer. Review matched coverage and an illustrative monthly cost.</p>${act("area","Open area comparison")}</div><div><h3>State agencies</h3><p>Set a state budget. Compare tier counts and examine who receives payments alongside installation rates.</p>${go("trade")}</div><div><h3>Federal agencies</h3><p>Start with a national budget. Inspect state totals before setting a separate state budget.</p>${go("states")}</div></div>`)}
 ${methods()}`;
}
