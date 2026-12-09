/**
 * src/ui/app.js
 * -----------------------------------------------------------------------------
 * Reactive application controller for the simplified Solar Incentive Policy
 * Planner (strictly aligned with the e-Energy '27 working draft scope).
 */

(function (global) {
  "use strict";

  function fmtMoney(usd) {
    const abs = Math.abs(usd);
    if (abs >= 1.2e9) {
      const b = usd / 1e9;
      return "$" + (Math.abs(b) >= 10 ? b.toFixed(1) : b.toFixed(2)) + "B";
    }
    if (abs >= 1e6) {
      const m = usd / 1e6;
      return "$" + (Math.abs(m) >= 100 ? Math.round(m) : m.toFixed(1)) + "M";
    }
    if (abs >= 1e3) return "$" + Math.round(usd).toLocaleString();
    return "$" + usd.toFixed(0);
  }

  function fmtCount(n) {
    const abs = Math.abs(n);
    if (abs >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (abs >= 10000) return Math.round(n / 1000).toLocaleString() + "k";
    return Math.round(n).toLocaleString();
  }

  function fmtCountExact(n) {
    return Math.round(n).toLocaleString();
  }

  function fmtCo2(mt) {
    const abs = Math.abs(mt);
    if (abs < 2.0) return mt.toFixed(2) + " Mt";
    return mt.toFixed(1) + " Mt";
  }

  function formatDelta(actVal, baseVal, fmtFn, invertGood, suffix) {
    const diff = actVal - baseVal;
    const rel = Math.abs(baseVal) > 1e-6 ? Math.abs(diff / baseVal) : Math.abs(diff);
    if (rel < 0.004 || Math.abs(diff) < 1e-4) {
      return { text: "Same as baseline", cls: "delta-neutral" };
    }
    const isGood = invertGood ? diff < 0 : diff > 0;
    const sign = diff > 0 ? "+" : "-";
    return {
      text: `${sign}${fmtFn(Math.abs(diff))}${suffix || ""}`,
      cls: isGood ? "delta-good" : "delta-warn"
    };
  }

  function downloadFile(filename, text, mimeType) {
    const blob = new Blob([text], { type: mimeType || "text/plain;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 150);
  }

  function initApp() {
    const data = global.SUNSIGHT_DATA;
    const behMod = global.SolarBehavior;
    const optMod = global.SolarOptimizer;
    const mapMod = global.SolarMap;
    const chartsMod = global.SolarCharts;

    if (!data || !behMod || !optMod || !mapMod || !chartsMod) {
      console.error("Solar Incentive Policy Planner modules failed to load.");
      return;
    }

    const el = (id) => document.getElementById(id);

    const zipCodeToIdx = new Map();
    for (let i = 0; i < data.zips.length; i++) {
      zipCodeToIdx.set(String(data.zips[i][0]).padStart(5, "0"), i);
    }
    const stateCodeToIdx = new Map();
    data.states.forEach((st, idx) => stateCodeToIdx.set(st.code, idx));

    const defaultZipIdx = zipCodeToIdx.get("25301") ?? 0;

    const DEFAULT_STATE = {
      activePreset: "national",
      planId: "balanced",
      baselineId: "equal_budget_flat",
      behaviorId: "B2",
      budgetCapB: 15.2,
      stateBudgetM: 420,
      tierCount: 5,
      annualReprice: true,
      weights: { ...optMod.POLICY_PLANS.balanced.weights },
      filterStateIdx: null,
      selectedZipIdx: defaultZipIdx,
      pinnedTier: null,
      activeTab: "map",
      mapColorMode: "rebate",
      paretoAxisMode: "equity_vs_carbon",
      trajectoryMetricMode: "caused_installs",
      stateSortKey: "additionalInstalls",
      stateSortAsc: false,
      stateSearchQuery: ""
    };

    const TAB_HINTS = {
      map: "Click any ZIP dot or tier card to inspect",
      objectives: "Drag weights or click any Pareto dot to switch",
      behavior: "Toggle Annual Re-Pricing or click any B1–B4 card",
      states: "Click any column to sort · click a state row to zoom"
    };

    const state = { ...DEFAULT_STATE, weights: { ...DEFAULT_STATE.weights } };

    let activeResult = null;
    let baselineResult = null;
    let benchmarkSuite = null;
    let benchmarkDirty = true;
    let stressRows = null;
    let stressDirty = true;
    let paretoHits = [];
    let hoveredParetoId = null;

    // Populate Scope selector
    const scopeSelect = el("ctrl-scope");
    if (scopeSelect) {
      let html = `<option value="ALL">United States (All 50 + D.C.)</option>`;
      data.states.forEach((st, idx) => {
        html += `<option value="${idx}">${st.name} (${st.code})</option>`;
      });
      scopeSelect.innerHTML = html;
    }

    // Initialize Map
    const mapInstance = mapMod.createZipMap(el("zip-map-canvas"), el("zip-map-tooltip"), {
      onSelectZip(zipIdx) {
        state.selectedZipIdx = zipIdx;
        renderZipReceipt();
        if (state.activeTab === "behavior") {
          chartsMod.drawHouseholdCurveChart(el("chart-household-curve"), data, state.selectedZipIdx, activeResult);
        }
        mapInstance.setSelectedZip(zipIdx);
      }
    });

    function buildConfig() {
      return {
        planId: state.planId,
        behaviorId: state.behaviorId,
        budgetCapB: state.budgetCapB,
        stateBudgetM: state.stateBudgetM,
        tierCount: state.tierCount,
        weights: state.weights,
        filterStateIdx: state.filterStateIdx
      };
    }

    function computeCore() {
      const cfg = buildConfig();
      if (state.planId === "custom") {
        activeResult = optMod.solvePolicyPlan(data, cfg);
      } else {
        activeResult = optMod.solveCanonicalPlan(data, cfg, state.planId);
      }
      baselineResult = optMod.solveCanonicalPlan(data, cfg, state.baselineId);
      benchmarkDirty = true;
      stressDirty = true;
    }

    function ensureBenchmarks() {
      if (benchmarkDirty || !benchmarkSuite) {
        benchmarkSuite = optMod.computeBenchmarkSuite(data, buildConfig());
        benchmarkDirty = false;
      }
    }

    function syncBudgetSlider() {
      const slider = el("ctrl-budget");
      const valEl = el("ctrl-budget-val");
      const titleEl = el("lbl-budget-title");
      const ticksEl = el("budget-scale-ticks");
      if (!slider || !valEl) return;

      const isDyn = optMod.POLICY_PLANS[state.planId]?.isDynamic;
      slider.disabled = !isDyn;
      el("budget-ctrl-wrap").style.opacity = isDyn ? "1" : "0.6";

      if (state.filterStateIdx !== null) {
        const stCode = data.states[state.filterStateIdx].code;
        titleEl.textContent = `${stCode} 5-Yr Budget`;
        slider.min = "25";
        slider.max = "1800";
        slider.step = "5";
        slider.value = String(state.stateBudgetM);
        valEl.textContent = isDyn
          ? `$${state.stateBudgetM}M · $${Math.round(state.stateBudgetM / 5)}M/yr`
          : activeResult
          ? `${fmtMoney(activeResult.evaluation.totalSpendUsd)} (Fixed Rate)`
          : "—";
        ticksEl.innerHTML = `<span>$25M</span><span>State Cap</span><span>$1.8B</span>`;
      } else {
        titleEl.textContent = "5-Yr National Budget";
        slider.min = "3.0";
        slider.max = "35.0";
        slider.step = "0.2";
        slider.value = String(state.budgetCapB);
        valEl.textContent = isDyn
          ? `$${state.budgetCapB.toFixed(1)}B · $${(state.budgetCapB / 5).toFixed(1)}B/yr`
          : activeResult
          ? `${fmtMoney(activeResult.evaluation.totalSpendUsd)} (Fixed Rate)`
          : "—";
        ticksEl.innerHTML = `<span>$3B</span><span>$15.2B ref</span><span>$35B</span>`;
      }
    }

    function syncWeightReadouts() {
      const keys = ["wCO", "wEG", "wIE", "wRE"];
      const sum = keys.reduce((acc, k) => acc + (state.weights[k] || 0), 0);
      // Largest-remainder rounding so displayed shares always sum to exactly 100%
      const exact = keys.map((k) => (sum > 0 ? (100 * (state.weights[k] || 0)) / sum : 25));
      const floored = exact.map((v) => Math.floor(v));
      let rem = 100 - floored.reduce((a, b) => a + b, 0);
      const order = exact
        .map((v, idx) => ({ idx, frac: v - floored[idx] }))
        .sort((a, b) => b.frac - a.frac);
      for (let i = 0; i < rem; i++) floored[order[i].idx] += 1;

      keys.forEach((k, idx) => {
        const inp = el(`slider-${k}`);
        const lbl = el(`val-${k}`);
        if (inp) inp.value = state.weights[k];
        if (lbl) lbl.textContent = `${floored[idx]}%`;
      });
    }

    function syncAllControls() {
      el("ctrl-scope").value = state.filterStateIdx === null ? "ALL" : String(state.filterStateIdx);
      el("ctrl-plan").value = state.planId;
      el("ctrl-behavior").value = state.behaviorId;
      el("ctrl-baseline").value = state.baselineId;
      el("ctrl-annual-reprice").checked = state.annualReprice;

      syncWeightReadouts();
      syncBudgetSlider();

      // Quick-start chips
      document.querySelectorAll("[data-preset]").forEach((btn) => {
        btn.classList.toggle("is-active", btn.getAttribute("data-preset") === state.activePreset);
      });

      // Tier segmented control
      const isDynTargeted = optMod.POLICY_PLANS[state.planId]?.isDynamic && !optMod.POLICY_PLANS[state.planId]?.isFlatBudgetMatched;
      document.querySelectorAll("[data-tiers]").forEach((btn) => {
        const k = parseInt(btn.getAttribute("data-tiers"), 10);
        btn.disabled = !isDynTargeted;
        btn.style.opacity = isDynTargeted ? "1" : "0.45";
        btn.classList.toggle("is-active", isDynTargeted && state.tierCount === k);
      });

      // Tabs + dynamic context hint
      ["map", "objectives", "behavior", "states"].forEach((tab) => {
        el(`tab-btn-${tab}`).classList.toggle("is-active", state.activeTab === tab);
        el(`tab-pane-${tab}`).classList.toggle("hidden", state.activeTab !== tab);
      });
      const hintEl = el("tab-context-hint");
      if (hintEl) hintEl.textContent = TAB_HINTS[state.activeTab] || "";
    }

    function renderTakeaway() {
      const box = el("executive-takeaway");
      if (!box || !activeResult || !baselineResult) return;
      const act = activeResult.evaluation;
      const base = baselineResult.evaluation;
      const scope = state.filterStateIdx !== null ? data.states[state.filterStateIdx].code : "U.S.";
      const planName = activeResult.planDef.name;
      const baseName = optMod.POLICY_PLANS[state.baselineId].name;

      if (state.planId === state.baselineId) {
        box.innerHTML = `<strong>${scope} · ${planName}</strong> (${fmtMoney(act.totalSpendUsd)}): causes <strong>+${fmtCount(act.additionalInstalls)}</strong> homes (${act.windfallDollarPct.toFixed(0)}% windfall, <strong>${fmtCo2(act.additionalLifetimeCo2Mt)}</strong> CO₂).`;
        return;
      }

      const dWf = base.windfallDollarPct - act.windfallDollarPct;
      const dLmi = act.lmiSpendSharePct - base.lmiSpendSharePct;
      const dCo2 = act.additionalLifetimeCo2Mt - base.additionalLifetimeCo2Mt;
      const dSpend = act.totalSpendUsd - base.totalSpendUsd;

      const parts = [];
      if (dWf >= 1.5) parts.push(`cuts windfall <strong>${base.windfallDollarPct.toFixed(0)}% → ${act.windfallDollarPct.toFixed(0)}%</strong>`);
      else if (dWf <= -1.5) parts.push(`windfall <strong>${act.windfallDollarPct.toFixed(0)}%</strong>`);

      if (dCo2 >= 0.05) parts.push(`<strong>+${fmtCo2(dCo2)}</strong> CO₂`);
      else if (dCo2 <= -0.05) parts.push(`<strong>-${fmtCo2(Math.abs(dCo2))}</strong> CO₂`);

      if (dLmi >= 1.5) parts.push(`<strong>+${dLmi.toFixed(0)} pts</strong> to &lt;$75k homes`);

      const budgetTag =
        Math.abs(dSpend) <= Math.max(2e7, 0.045 * Math.max(1, base.totalSpendUsd))
          ? `same ${fmtMoney(act.totalSpendUsd)} cap`
          : dSpend < 0
          ? `saves ${fmtMoney(Math.abs(dSpend))}`
          : `${fmtMoney(act.totalSpendUsd)} spend`;

      box.innerHTML = `<strong>${scope} · ${planName}</strong> vs. ${baseName} (${budgetTag}): ${parts.length ? parts.join(" · ") : `causes <strong>+${fmtCount(act.additionalInstalls)}</strong> homes`}.`;
    }

    function renderKpis() {
      const act = activeResult.evaluation;
      const base = baselineResult.evaluation;

      // 1. Cost per Caused Home & Windfall
      el("kpi-cost-val").textContent = act.costPerAddedInstallUsd > 0 ? `$${Math.round(act.costPerAddedInstallUsd).toLocaleString()}` : "$0";
      el("kpi-cost-sub").textContent = `${act.windfallDollarPct.toFixed(0)}% windfall share`;
      const dCost =
        act.costPerAddedInstallUsd > 0 && base.costPerAddedInstallUsd > 0
          ? formatDelta(act.costPerAddedInstallUsd, base.costPerAddedInstallUsd, (v) => "$" + Math.round(v).toLocaleString(), true, "/home")
          : formatDelta(act.windfallDollarPct, base.windfallDollarPct, (v) => v.toFixed(0) + " pts", true, " windfall");
      el("kpi-cost-delta").textContent = dCost.text;
      el("kpi-cost-delta").className = `kpi-delta ${dCost.cls}`;

      // 2. 5-Yr Spend & Non-Solar Bill Equivalent
      el("kpi-spend-val").textContent = fmtMoney(act.totalSpendUsd);
      el("kpi-spend-sub").textContent = `$${act.ratepayerBillMonthlyUsd.toFixed(2)}/mo per non-solar home`;
      const relSpendDiff = Math.abs(act.totalSpendUsd - base.totalSpendUsd) / Math.max(1e6, base.totalSpendUsd);
      if (base.totalSpendUsd > 1e6 && relSpendDiff <= 0.015) {
        el("kpi-spend-delta").textContent = "Same budget cap";
        el("kpi-spend-delta").className = "kpi-delta delta-neutral";
      } else {
        const dSpend = formatDelta(act.totalSpendUsd, base.totalSpendUsd, fmtMoney, true, "");
        el("kpi-spend-delta").textContent = dSpend.text;
        el("kpi-spend-delta").className = `kpi-delta ${dSpend.cls}`;
      }

      // 3. Caused Installations
      el("kpi-inst-val").textContent = `+${fmtCount(act.additionalInstalls)}`;
      const capStr = act.addedCapacityGw >= 1 ? `${act.addedCapacityGw.toFixed(1)} GW` : `${Math.round(act.addedCapacityGw * 1000)} MW`;
      el("kpi-inst-sub").textContent = `${fmtCount(act.newInstalls)} total · ${capStr}`;
      const dInst = formatDelta(act.additionalInstalls, base.additionalInstalls, fmtCount, false, " caused");
      el("kpi-inst-delta").textContent = dInst.text;
      el("kpi-inst-delta").className = `kpi-delta ${dInst.cls}`;

      // 4. 25-Yr Induced Carbon Avoided
      el("kpi-co2-val").textContent = fmtCo2(act.additionalLifetimeCo2Mt);
      el("kpi-co2-sub").textContent =
        act.netCostPerAddTonUsd > 0
          ? `$${Math.round(act.netCostPerAddTonUsd)}/t net · ${act.lifetimeEnergyTwh.toFixed(1)} TWh`
          : `${act.lifetimeEnergyTwh.toFixed(1)} TWh clean energy`;
      const dCo2 = formatDelta(act.additionalLifetimeCo2Mt, base.additionalLifetimeCo2Mt, fmtCo2, false, "");
      el("kpi-co2-delta").textContent = dCo2.text;
      el("kpi-co2-delta").className = `kpi-delta ${dCo2.cls}`;

      // 5. Equity & LMI Dollar Share
      el("kpi-eq-val").textContent = `${act.lmiSpendSharePct.toFixed(0)}% LMI $`;
      el("kpi-eq-sub").textContent = `${act.incomeParityPct.toFixed(0)}% inc · ${act.racialParityPct.toFixed(0)}% racial parity`;
      const dEq = formatDelta(act.lmiSpendSharePct, base.lmiSpendSharePct, (v) => v.toFixed(1) + " pts", false, " LMI $");
      el("kpi-eq-delta").textContent = dEq.text;
      el("kpi-eq-delta").className = `kpi-delta ${dEq.cls}`;

      syncBudgetSlider();
    }

    function renderMapChromeAndTiers() {
      const modeCfg = mapMod.MAP_MODES[state.mapColorMode] || mapMod.MAP_MODES.rebate;
      const pals = mapMod.isLightTheme() ? mapMod.PALETTES_LIGHT : mapMod.PALETTES_DARK;
      const stops = pals[modeCfg.palette];

      el("map-legend-bar").style.background = `linear-gradient(90deg, ${stops
        .map((c, idx) => `rgb(${c[0]},${c[1]},${c[2]}) ${(idx / (stops.length - 1)) * 100}%`)
        .join(", ")})`;
      el("map-legend-labels").innerHTML = modeCfg.legendStops.map((s) => `<span>${s}</span>`).join("");

      const heading = el("map-panel-heading");
      if (state.filterStateIdx !== null) {
        const st = data.states[state.filterStateIdx];
        const zipCnt = activeResult.evaluation.stateBreakdown[state.filterStateIdx].zipCount;
        heading.textContent = `${st.name} · ${zipCnt.toLocaleString()} ZIP Codes`;
        el("btn-exit-state").classList.remove("hidden");
      } else {
        heading.textContent = "United States · 10,497 ZIP Codes";
        el("btn-exit-state").classList.add("hidden");
      }

      const cert = el("solver-cert-pill");
      if (cert && activeResult) {
        const msStr = activeResult.solveMs < 1 ? "<1 ms" : `${Math.round(activeResult.solveMs)} ms`;
        cert.textContent =
          activeResult.planDef.isDynamic && activeResult.dualGapPct >= 0
            ? `Dual gap ≤ ${Math.max(0.001, activeResult.dualGapPct).toFixed(3)}% · ${msStr}`
            : `Solved in ${msStr}`;
      }

      const tierBox = el("tier-schedule-pills");
      if (tierBox && activeResult) {
        tierBox.innerHTML = activeResult.tierSummary
          .map((t) => {
            const swatch = mapMod.getRebateColor(t.nominalUsd);
            const isPinned = state.pinnedTier === t.tier;
            return `
              <button type="button" class="tier-pill ${isPinned ? "is-pinned" : ""}" data-tier-pin="${t.tier}" title="Click to isolate ${t.label} ZIPs on the map">
                <div class="tier-top">
                  <span class="tier-swatch" style="background:${swatch};"></span>
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${t.label}</span>
                </div>
                <div class="tier-bottom">
                  <span class="tier-usd">$${t.nominalUsd.toLocaleString()}</span>
                  <span class="tier-zips">${t.zipCount.toLocaleString()} ZIPs</span>
                </div>
              </button>`;
          })
          .join("");

        tierBox.querySelectorAll("[data-tier-pin]").forEach((btn) => {
          const tIdx = parseInt(btn.getAttribute("data-tier-pin"), 10);
          btn.addEventListener("mouseenter", () => {
            if (state.pinnedTier === null) mapInstance.setHighlightTier(tIdx);
          });
          btn.addEventListener("mouseleave", () => {
            if (state.pinnedTier === null) mapInstance.setHighlightTier(null);
          });
          btn.addEventListener("click", () => {
            state.pinnedTier = state.pinnedTier === tIdx ? null : tIdx;
            mapInstance.setHighlightTier(state.pinnedTier);
            renderMapChromeAndTiers();
          });
        });
      }
    }

    function renderZipReceipt() {
      const box = el("zip-receipt-body");
      if (!box || state.selectedZipIdx === null || !activeResult) return;

      const idx = state.selectedZipIdx;
      const z = data.zips[idx];
      const st = data.states[z[1]];
      const zipStr = String(z[0]).padStart(5, "0");

      const rebUsd = Math.round(activeResult.rebateSchedule[idx]);
      const baseCost = behMod.BASE_SYSTEM_COST_USD;
      const netCost = Math.max(behMod.COST_FLOOR_USD, baseCost - rebUsd);
      const tIdx = activeResult.tierIndexPerZip[idx];
      const tierObj = activeResult.tierSummary.find((t) => t.tier === tIdx);
      const tierLabel = tierObj ? tierObj.label : `Tier ${tIdx}`;

      const nInst = activeResult.evaluation.zipInstalls[idx];
      const nZero = activeResult.zeroBaselineInstalls[idx];
      const nAdd = activeResult.evaluation.zipAdditionalInstalls[idx];
      const wfPct = activeResult.evaluation.zipWindfallPct[idx];
      const pb = activeResult.evaluation.zipPaybackY1[idx];

      el("zip-receipt-title").textContent = `ZIP ${zipStr} · ${st.name}`;
      el("zip-search-input").value = zipStr;

      document.querySelectorAll("[data-sample-zip]").forEach((b) => {
        b.classList.toggle("is-active", b.getAttribute("data-sample-zip") === zipStr);
      });

      let rationale = "";
      if (rebUsd === 0) {
        rationale = `Assigned $0 (Tier 0): local retail rate ($${z[14].toFixed(2)}/kWh) and median income ($${z[10].toLocaleString()}) already generate ~${Math.round(nZero)} private installs, avoiding windfall spend.`;
      } else if (z[5] >= 550 && z[10] <= 65000) {
        rationale = `Top-priority high-carbon, lower-income ZIP (${z[6]} tCO₂/yr, $${z[10].toLocaleString()} income): rebate cuts payback to ${pb.toFixed(1)} yrs and causes +${Math.round(nAdd)} net-new homes.`;
      } else if (z[10] <= 65000) {
        rationale = `Lower-income community ($${z[10].toLocaleString()} median income): targeted upfront rebate eases cash barriers and brings payback to ${pb.toFixed(1)} yrs.`;
      } else if (z[5] >= 550) {
        rationale = `High-emissions grid (${z[6]} tCO₂/yr per system): prioritized for strong lifetime carbon abatement per dollar.`;
      } else {
        rationale = `Moderate-priority tier balancing solar yield (${z[4]} kWh/kW), payback (${pb.toFixed(1)} yrs), and regional equity.`;
      }

      const causedPct = rebUsd > 0 ? Math.max(0, Math.min(100, 100 - wfPct)) : 0;

      box.innerHTML = `
        <div class="invoice-box">
          <div class="invoice-row">
            <span>Standard 7 kW PV System</span>
            <span class="mono">$${baseCost.toLocaleString()}</span>
          </div>
          <div class="invoice-row is-rebate">
            <span>Upfront Rebate (${tierLabel})</span>
            <span class="mono">−$${rebUsd.toLocaleString()}</span>
          </div>
          <div class="invoice-total">
            <span class="invoice-total-label">Net Upfront Cost</span>
            <span class="invoice-total-val">$${netCost.toLocaleString()} <span class="invoice-payback">(${pb < 45 ? pb.toFixed(1) + " yr payback" : "N/A"})</span></span>
          </div>
        </div>

        <div class="receipt-block">
          <div class="receipt-block-title">5-Year Local Additionality</div>
          <div class="invoice-row">
            <span>Counterfactual ($0 rebate)</span>
            <span class="mono">${Math.round(nZero).toLocaleString()} homes</span>
          </div>
          <div class="invoice-row">
            <span>With Active Schedule</span>
            <span class="mono" style="font-weight:700;color:var(--ink);">${Math.round(nInst).toLocaleString()} (+${Math.round(nAdd).toLocaleString()} caused)</span>
          </div>
          ${
            rebUsd > 0
              ? `
            <div class="stacked-bar" style="margin-top:3px;">
              <div class="bar-seg" style="width:${causedPct.toFixed(1)}%;background:var(--good);"></div>
              <div class="bar-seg" style="width:${wfPct.toFixed(1)}%;background:var(--solar);"></div>
            </div>
            <div class="invoice-row" style="font-size:11.5px;">
              <span style="color:var(--good);font-weight:600;">${causedPct.toFixed(0)}% net-new</span>
              <span style="color:var(--warn);font-weight:600;">${wfPct.toFixed(0)}% windfall</span>
            </div>`
              : `<div style="font-size:11.5px;color:var(--good);font-weight:600;margin-top:2px;">$0 public spend · Zero windfall leakage</div>`
          }
        </div>

        <div class="mini-metrics">
          <div class="mini-metric">
            <div class="mini-metric-lbl">Grid Carbon</div>
            <div class="mini-metric-val">${z[6]} t/yr</div>
          </div>
          <div class="mini-metric">
            <div class="mini-metric-lbl">Med. Income</div>
            <div class="mini-metric-val">$${Math.round(z[10] / 1000)}k</div>
          </div>
          <div class="mini-metric">
            <div class="mini-metric-lbl">Elec. Rate</div>
            <div class="mini-metric-val">$${z[14].toFixed(2)}/kWh</div>
          </div>
        </div>

        <p class="receipt-rationale">${rationale}</p>
      `;
    }

    function renderDistributionalCard() {
      const box = el("distributional-breakdown-body");
      if (!box || !activeResult || !baselineResult) return;
      const act = activeResult.evaluation;
      const base = baselineResult.evaluation;
      const actName = activeResult.planDef.name;
      const baseName = optMod.POLICY_PLANS[state.baselineId].name;
      const showBase = state.planId !== state.baselineId && base.totalSpendUsd > 1;

      const wfBar = (label, ev) => {
        const caused = Math.max(0, Math.min(100, 100 - ev.windfallDollarPct));
        const wf = Math.max(0, Math.min(100, ev.windfallDollarPct));
        return `
          <div class="bar-group">
            <div class="bar-head">
              <span style="font-weight:600;">${label}</span>
              <span class="mono" style="color:var(--ink-muted);">${caused.toFixed(0)}% Net-New · ${wf.toFixed(0)}% Windfall</span>
            </div>
            <div class="stacked-bar">
              <div class="bar-seg" style="width:${caused.toFixed(1)}%;background:var(--good);"></div>
              <div class="bar-seg" style="width:${wf.toFixed(1)}%;background:var(--solar);"></div>
            </div>
          </div>`;
      };

      const cohortBar = (label, ev) => {
        const [q1, q2, q3, q4] = ev.cohortSpendSharePct;
        return `
          <div class="bar-group">
            <div class="bar-head">
              <span style="font-weight:600;">${label}</span>
              <span class="mono" style="color:var(--ink-muted);">${(q1 + q2).toFixed(0)}% to &lt;$75k</span>
            </div>
            <div class="stacked-bar">
              <div class="bar-seg" style="width:${q1.toFixed(1)}%;background:#c2410c;"></div>
              <div class="bar-seg" style="width:${q2.toFixed(1)}%;background:#d97706;"></div>
              <div class="bar-seg" style="width:${q3.toFixed(1)}%;background:#0f766e;"></div>
              <div class="bar-seg" style="width:${q4.toFixed(1)}%;background:#0284c7;"></div>
            </div>
          </div>`;
      };

      box.innerHTML = `
        <div class="stack" style="gap:9px;">
          <div class="ctrl-label">A. Net-New Additionality vs. Windfall</div>
          ${wfBar(actName, act)}
          ${showBase ? wfBar(baseName + " (Baseline)", base) : ""}
        </div>

        <div class="stack" style="gap:9px;padding-top:12px;border-top:1px solid var(--border);">
          <div class="ctrl-label">B. Share of Dollars by Household Income</div>
          ${cohortBar(actName, act)}
          ${showBase ? cohortBar(baseName + " (Baseline)", base) : ""}
          <div class="legend-inline">
            <span class="legend-item"><span class="legend-dot" style="background:#c2410c;"></span>&lt;$35k (${act.cohortSpendSharePct[0].toFixed(0)}%)</span>
            <span class="legend-item"><span class="legend-dot" style="background:#d97706;"></span>$35–75k (${act.cohortSpendSharePct[1].toFixed(0)}%)</span>
            <span class="legend-item"><span class="legend-dot" style="background:#0f766e;"></span>$75–150k (${act.cohortSpendSharePct[2].toFixed(0)}%)</span>
            <span class="legend-item"><span class="legend-dot" style="background:#0284c7;"></span>$150k+ (${act.cohortSpendSharePct[3].toFixed(0)}%)</span>
          </div>
        </div>
      `;
    }

    function renderBehaviorView() {
      // 4 clickable model cards
      const cardsGrid = el("behavior-cards-grid");
      if (cardsGrid) {
        cardsGrid.innerHTML = behMod.BEHAVIOR_ORDER.map((id) => {
          const m = behMod.BEHAVIOR_MODELS[id];
          const isAct = state.behaviorId === id;
          return `
            <button type="button" class="beh-card ${isAct ? "is-active" : ""}" data-beh-card="${id}">
              <div class="beh-card-head">
                <span class="beh-id-pill">${m.id}</span>
                ${isAct ? `<span class="pill pill-accent">Active Plan</span>` : `<span style="font-size:11px;color:var(--ink-muted);">${m.axis}</span>`}
              </div>
              <div class="beh-card-title">${m.shortName}</div>
              <div class="beh-card-desc">${m.driver}</div>
            </button>`;
        }).join("");

        cardsGrid.querySelectorAll("[data-beh-card]").forEach((btn) => {
          btn.addEventListener("click", () => {
            state.behaviorId = btn.getAttribute("data-beh-card");
            state.activePreset = null;
            syncAllControls();
            updateDashboard();
          });
        });
      }

      // Robust button state
      const robustBtn = el("btn-activate-robust");
      if (robustBtn) {
        const isRobust = state.planId === "behavior_robust";
        robustBtn.textContent = isRobust ? "✓ Behavior-Robust Active" : "Apply Behavior-Robust Hedge";
        robustBtn.className = isRobust ? "btn" : "btn btn-primary";
      }

      if (stressDirty || !stressRows) {
        stressRows = optMod.stressTestAcrossBehaviors(data, activeResult, state.filterStateIdx, state.annualReprice);
        stressDirty = false;
      }

      const targetBudgetB = activeResult.evaluation.totalSpendB;
      chartsMod.drawBehaviorStressChart(el("chart-behavior-stress"), stressRows, targetBudgetB, state.annualReprice);
      chartsMod.drawHouseholdCurveChart(el("chart-household-curve"), data, state.selectedZipIdx, activeResult);

      const statusPill = el("reprice-status-pill");
      if (statusPill) {
        if (state.annualReprice && activeResult.planDef.isDynamic) {
          statusPill.textContent = "Damped Annual Re-Pricing ON (±20%/yr)";
          statusPill.className = "pill pill-good";
        } else {
          statusPill.textContent = "Locked 5-Yr Schedule (No Annual Adjustment)";
          statusPill.className = "pill pill-warn";
        }
      }

      const tbody = el("behavior-matrix-tbody");
      if (tbody) {
        tbody.innerHTML = stressRows
          .map((r) => {
            const meta = behMod.BEHAVIOR_MODELS[r.behaviorId];
            const realStr = fmtMoney(r.totalSpendUsd);
            const lockStr = fmtMoney(r.lockedSpendUsd);
            const isOver = targetBudgetB > 0.01 && r.totalSpendB > targetBudgetB * 1.10;
            const changed = state.annualReprice && Math.abs(r.totalSpendUsd - r.lockedSpendUsd) > 0.025 * Math.max(1e6, r.lockedSpendUsd);

            const multTrail = changed
              ? `<div class="mono" style="font-size:11px;color:var(--ink-muted);margin-top:2px;">r: ${r.annualMultipliers.map((m) => m.toFixed(2)).join("→")}</div>`
              : "";

            const spendCell = changed
              ? `<span style="font-weight:700;color:var(--good);">${realStr}</span> <span style="color:var(--ink-muted);">(was ${lockStr})</span>${multTrail}`
              : `<span style="font-weight:700;color:${isOver ? "var(--danger)" : "var(--ink)"};">${realStr}</span>`;

            const regretCls = r.regretPct <= 10 ? "pill-good" : "pill-warn";

            return `
              <tr class="${r.isPlanningModel ? "is-highlighted" : ""}" data-select-beh="${r.behaviorId}">
                <td>
                  <div style="font-weight:700;">${meta.label} ${r.isPlanningModel ? `<span class="pill pill-accent" style="margin-left:6px;">Planning</span>` : ""}</div>
                  <div style="font-size:11.5px;color:var(--ink-muted);margin-top:1px;">${meta.citation}</div>
                </td>
                <td class="num" style="font-weight:700;">+${fmtCountExact(r.additionalInstalls)}</td>
                <td class="num">${r.costPerAddedInstallUsd > 0 ? "$" + Math.round(r.costPerAddedInstallUsd).toLocaleString() : "—"}</td>
                <td class="num">${r.windfallDollarPct.toFixed(0)}%</td>
                <td class="num"><span class="pill ${regretCls}">${r.regretPct.toFixed(1)}%</span></td>
                <td class="num">${r.netCostPerAddTonUsd > 0 ? "$" + Math.round(r.netCostPerAddTonUsd) + "/t" : "—"}</td>
                <td class="num">${spendCell}</td>
              </tr>`;
          })
          .join("");

        tbody.querySelectorAll("[data-select-beh]").forEach((tr) => {
          tr.addEventListener("click", () => {
            state.behaviorId = tr.getAttribute("data-select-beh");
            state.activePreset = null;
            syncAllControls();
            updateDashboard();
          });
        });
      }
    }

    function renderStatesTable() {
      const tbody = el("states-ledger-tbody");
      if (!tbody || !activeResult) return;

      // Sync active column sort arrows
      document.querySelectorAll("[data-sort-state]").forEach((th) => {
        const k = th.getAttribute("data-sort-state");
        const baseLbl = th.getAttribute("data-label") || th.textContent.replace(/\s*[↕↑↓]$/, "");
        const isActive = k === state.stateSortKey;
        th.classList.toggle("is-sorted", isActive);
        th.textContent = `${baseLbl} ${isActive ? (state.stateSortAsc ? "↑" : "↓") : "↕"}`;
      });

      const q = (state.stateSearchQuery || "").trim().toLowerCase();
      let rows = activeResult.evaluation.stateBreakdown.filter((r) => {
        if (!q) return true;
        return r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q);
      });

      const key = state.stateSortKey;
      const dir = state.stateSortAsc ? 1 : -1;
      rows = [...rows].sort((a, b) => {
        if (typeof a[key] === "string") return a[key].localeCompare(b[key]) * dir;
        return ((a[key] || 0) - (b[key] || 0)) * dir;
      });

      tbody.innerHTML = rows
        .map(
          (r) => `
          <tr class="${state.filterStateIdx === r.stateIdx ? "is-highlighted" : ""}" data-state-row="${r.stateIdx}">
            <td style="font-weight:600;">${r.name} <span style="color:var(--ink-muted);font-weight:500;">(${r.code})</span></td>
            <td class="num" style="font-weight:700;">$${Math.round(r.avgRebateUsd).toLocaleString()}</td>
            <td class="num">$${Math.round(r.totalSpendM).toLocaleString()}M</td>
            <td class="num">$${r.ratepayerBillMonthlyUsd.toFixed(2)}/mo</td>
            <td class="num" style="font-weight:700;">+${Math.round(r.additionalInstalls).toLocaleString()}</td>
            <td class="num">${r.costPerAddedUsd > 0 ? "$" + Math.round(r.costPerAddedUsd).toLocaleString() : "—"}</td>
            <td class="num">${r.windfallDollarPct.toFixed(0)}%</td>
            <td class="num">${r.lmiSharePct.toFixed(0)}%</td>
            <td class="num">${r.netCostPerTonUsd > 0 ? "$" + Math.round(r.netCostPerTonUsd) : "—"}</td>
          </tr>`
        )
        .join("");

      tbody.querySelectorAll("[data-state-row]").forEach((tr) => {
        tr.addEventListener("click", () => {
          const idx = Number(tr.getAttribute("data-state-row"));
          selectStateScope(state.filterStateIdx === idx ? null : idx);
          state.activeTab = "map";
          syncAllControls();
          updateDashboard();
        });
      });
    }

    function renderActiveTab() {
      if (state.activeTab === "map") {
        mapInstance.update(data, activeResult, {
          colorMode: state.mapColorMode,
          filterStateIdx: state.filterStateIdx,
          selectedZipIdx: state.selectedZipIdx,
          highlightTier: state.pinnedTier
        });
        renderMapChromeAndTiers();
        renderZipReceipt();
      } else if (state.activeTab === "objectives") {
        ensureBenchmarks();
        renderDistributionalCard();
        paretoHits = chartsMod.drawParetoChart(
          el("chart-pareto"),
          benchmarkSuite,
          activeResult,
          state.paretoAxisMode,
          hoveredParetoId
        );
        chartsMod.drawTrajectoryChart(
          el("chart-trajectory"),
          activeResult.evaluation,
          baselineResult ? baselineResult.evaluation : null,
          activeResult.planDef.name,
          optMod.POLICY_PLANS[state.baselineId].name,
          state.trajectoryMetricMode
        );
      } else if (state.activeTab === "behavior") {
        renderBehaviorView();
      } else if (state.activeTab === "states") {
        renderStatesTable();
      }
    }

    function updateDashboard() {
      computeCore();
      renderTakeaway();
      renderKpis();
      renderActiveTab();
    }

    function selectStateScope(nextStateIdx) {
      state.filterStateIdx = nextStateIdx;
      state.pinnedTier = null;
      if (nextStateIdx !== null) {
        state.stateBudgetM = optMod.getDefaultStateBudgetM(data, nextStateIdx);
        if (data.zips[state.selectedZipIdx][1] !== nextStateIdx) {
          let bestIdx = state.selectedZipIdx;
          let maxHH = -1;
          for (let i = 0; i < data.zips.length; i++) {
            if (data.zips[i][1] === nextStateIdx && data.zips[i][9] > maxHH) {
              maxHH = data.zips[i][9];
              bestIdx = i;
            }
          }
          state.selectedZipIdx = bestIdx;
        }
      }
    }

    function applyPreset(presetId) {
      Object.assign(state, { ...DEFAULT_STATE, weights: { ...DEFAULT_STATE.weights } });
      state.activePreset = presetId;

      if (presetId === "ma") {
        state.filterStateIdx = stateCodeToIdx.get("MA");
        state.stateBudgetM = 420;
        state.selectedZipIdx = zipCodeToIdx.get("01104") ?? defaultZipIdx;
        state.activeTab = "map";
      } else if (presetId === "il") {
        state.filterStateIdx = stateCodeToIdx.get("IL");
        state.stateBudgetM = 550;
        state.selectedZipIdx = zipCodeToIdx.get("60623") ?? defaultZipIdx;
        state.activeTab = "map";
      } else if (presetId === "wv") {
        state.filterStateIdx = stateCodeToIdx.get("WV");
        state.stateBudgetM = 95;
        state.selectedZipIdx = zipCodeToIdx.get("25301") ?? defaultZipIdx;
        state.activeTab = "map";
      } else if (presetId === "robust") {
        state.filterStateIdx = null;
        state.budgetCapB = 15.2;
        state.planId = "behavior_robust";
        state.annualReprice = true;
        state.activeTab = "behavior";
      }

      syncAllControls();
      updateDashboard();
    }

    // Header actions
    el("btn-toggle-guide").addEventListener("click", () => el("quick-guide-drawer").classList.toggle("hidden"));
    el("btn-close-guide").addEventListener("click", () => el("quick-guide-drawer").classList.add("hidden"));
    el("btn-theme-toggle").addEventListener("click", () => {
      const dark = document.documentElement.classList.toggle("dark");
      el("btn-theme-toggle").textContent = dark ? "Light" : "Dark";
      renderActiveTab();
    });
    el("btn-reset-all").addEventListener("click", () => applyPreset("national"));

    // Quick-start chips
    document.querySelectorAll("[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => applyPreset(btn.getAttribute("data-preset")));
    });

    // Core 4 Controls
    el("ctrl-scope").addEventListener("change", (e) => {
      state.activePreset = null;
      selectStateScope(e.target.value === "ALL" ? null : parseInt(e.target.value, 10));
      syncAllControls();
      updateDashboard();
    });

    el("ctrl-plan").addEventListener("change", (e) => {
      state.activePreset = null;
      state.pinnedTier = null;
      state.planId = e.target.value;
      const pDef = optMod.POLICY_PLANS[state.planId];
      if (pDef && pDef.weights) state.weights = { ...pDef.weights };
      syncAllControls();
      updateDashboard();
    });

    el("ctrl-budget").addEventListener("input", (e) => {
      state.activePreset = null;
      if (state.filterStateIdx !== null) state.stateBudgetM = parseFloat(e.target.value);
      else state.budgetCapB = parseFloat(e.target.value);
      document.querySelectorAll("[data-preset]").forEach((b) => b.classList.remove("is-active"));
      updateDashboard();
    });

    el("ctrl-behavior").addEventListener("change", (e) => {
      state.activePreset = null;
      state.behaviorId = e.target.value;
      syncAllControls();
      updateDashboard();
    });

    el("ctrl-baseline").addEventListener("change", (e) => {
      state.baselineId = e.target.value;
      updateDashboard();
    });

    // Tier Segmented Buttons
    document.querySelectorAll("[data-tiers]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activePreset = null;
        state.pinnedTier = null;
        state.tierCount = parseInt(btn.getAttribute("data-tiers"), 10);
        syncAllControls();
        updateDashboard();
      });
    });

    // Tabs
    ["map", "objectives", "behavior", "states"].forEach((tab) => {
      el(`tab-btn-${tab}`).addEventListener("click", () => {
        state.activeTab = tab;
        syncAllControls();
        requestAnimationFrame(() => renderActiveTab());
      });
    });

    // Map Controls & ZIP Search
    el("btn-exit-state").addEventListener("click", () => {
      state.activePreset = null;
      selectStateScope(null);
      syncAllControls();
      updateDashboard();
    });

    el("ctrl-map-layer").addEventListener("change", (e) => {
      state.mapColorMode = e.target.value;
      mapInstance.setColorMode(state.mapColorMode);
      renderMapChromeAndTiers();
    });

    const handleZipSearch = () => {
      const raw = (el("zip-search-input").value || "").trim().replace(/\D/g, "");
      if (!raw) return;
      const padded = raw.padStart(5, "0");
      if (zipCodeToIdx.has(padded)) {
        const zIdx = zipCodeToIdx.get(padded);
        state.selectedZipIdx = zIdx;
        if (state.filterStateIdx !== null && data.zips[zIdx][1] !== state.filterStateIdx) {
          selectStateScope(data.zips[zIdx][1]);
          state.selectedZipIdx = zIdx;
          syncAllControls();
          updateDashboard();
          return;
        }
        mapInstance.setSelectedZip(zIdx);
        renderZipReceipt();
      } else {
        el("zip-receipt-title").textContent = `ZIP ${padded} not in dataset`;
      }
    };

    el("btn-zip-search").addEventListener("click", handleZipSearch);
    el("zip-search-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") handleZipSearch();
    });
    document.querySelectorAll("[data-sample-zip]").forEach((btn) => {
      btn.addEventListener("click", () => {
        el("zip-search-input").value = btn.getAttribute("data-sample-zip");
        handleZipSearch();
      });
    });

    // Tab 2: Priority Weight Sliders & Interactive Pareto Canvas
    ["wCO", "wEG", "wIE", "wRE"].forEach((k) => {
      el(`slider-${k}`).addEventListener("input", (e) => {
        state.activePreset = null;
        state.weights[k] = parseInt(e.target.value, 10);
        state.planId = "custom";
        syncAllControls();
        updateDashboard();
      });
    });

    el("btn-reset-weights").addEventListener("click", () => {
      state.planId = "balanced";
      state.weights = { ...optMod.POLICY_PLANS.balanced.weights };
      syncAllControls();
      updateDashboard();
    });

    el("ctrl-pareto-axis").addEventListener("change", (e) => {
      state.paretoAxisMode = e.target.value;
      ensureBenchmarks();
      paretoHits = chartsMod.drawParetoChart(el("chart-pareto"), benchmarkSuite, activeResult, state.paretoAxisMode, hoveredParetoId);
    });

    el("ctrl-traj-metric").addEventListener("change", (e) => {
      state.trajectoryMetricMode = e.target.value;
      chartsMod.drawTrajectoryChart(
        el("chart-trajectory"),
        activeResult.evaluation,
        baselineResult ? baselineResult.evaluation : null,
        activeResult.planDef.name,
        optMod.POLICY_PLANS[state.baselineId].name,
        state.trajectoryMetricMode
      );
    });

    // Pareto interactive hover & click-to-select strategy
    const paretoCanvas = el("chart-pareto");
    const paretoTip = el("pareto-tooltip");
    if (paretoCanvas) {
      const hitTestPareto = (ev) => {
        const rect = paretoCanvas.getBoundingClientRect();
        const mx = ev.clientX - rect.left;
        const my = ev.clientY - rect.top;
        let best = null, bestD2 = 225;
        for (const p of paretoHits) {
          const d2 = (p.px - mx) ** 2 + (p.py - my) ** 2;
          if (d2 < bestD2) { bestD2 = d2; best = p; }
        }
        return { best, mx, my, rect };
      };

      paretoCanvas.addEventListener("mousemove", (ev) => {
        const { best, mx, my, rect } = hitTestPareto(ev);
        const nextId = best ? best.id : null;
        if (nextId !== hoveredParetoId) {
          hoveredParetoId = nextId;
          paretoCanvas.style.cursor = best ? "pointer" : "default";
          paretoHits = chartsMod.drawParetoChart(paretoCanvas, benchmarkSuite, activeResult, state.paretoAxisMode, hoveredParetoId);
        }
        if (best && paretoTip) {
          paretoTip.innerHTML = `
            <div class="tt-head"><span>${best.label}</span><span class="tt-badge">${fmtMoney(best.ev.totalSpendUsd)}</span></div>
            <div class="tt-grid">
              <span>Caused Installs</span><span class="tt-val">+${fmtCount(best.ev.additionalInstalls)}</span>
              <span>Windfall Share</span><span class="tt-val">${best.ev.windfallDollarPct.toFixed(0)}%</span>
              <span>25-Yr CO₂</span><span class="tt-val">${fmtCo2(best.ev.additionalLifetimeCo2Mt)}</span>
              <span>LMI $ Share</span><span class="tt-val">${best.ev.lmiSpendSharePct.toFixed(0)}%</span>
            </div>`;
          paretoTip.classList.remove("hidden");
          paretoTip.style.left = `${Math.min(rect.width - 218, Math.max(8, mx + 12))}px`;
          paretoTip.style.top = `${Math.min(rect.height - 110, Math.max(8, my - 16))}px`;
        } else if (paretoTip) {
          paretoTip.classList.add("hidden");
        }
      });

      paretoCanvas.addEventListener("mouseleave", () => {
        hoveredParetoId = null;
        if (paretoTip) paretoTip.classList.add("hidden");
        if (state.activeTab === "objectives" && benchmarkSuite) {
          paretoHits = chartsMod.drawParetoChart(paretoCanvas, benchmarkSuite, activeResult, state.paretoAxisMode, null);
        }
      });

      paretoCanvas.addEventListener("click", (ev) => {
        const { best } = hitTestPareto(ev);
        if (best && best.id !== "custom" && optMod.POLICY_PLANS[best.id]) {
          state.activePreset = null;
          state.planId = best.id;
          state.weights = { ...optMod.POLICY_PLANS[best.id].weights };
          syncAllControls();
          updateDashboard();
        }
      });
    }

    // Tab 3: Annual Re-Pricing & Behavior-Robust CTA
    el("ctrl-annual-reprice").addEventListener("change", (e) => {
      state.annualReprice = e.target.checked;
      stressDirty = true;
      if (state.activeTab === "behavior") renderBehaviorView();
    });

    el("btn-activate-robust").addEventListener("click", () => {
      state.activePreset = null;
      state.planId = "behavior_robust";
      state.annualReprice = true;
      syncAllControls();
      updateDashboard();
    });

    // Tab 4: Search, Sort & Exports
    el("state-table-search").addEventListener("input", (e) => {
      state.stateSearchQuery = e.target.value || "";
      renderStatesTable();
    });

    document.querySelectorAll("[data-sort-state]").forEach((th) => {
      th.addEventListener("click", () => {
        const k = th.getAttribute("data-sort-state");
        if (state.stateSortKey === k) state.stateSortAsc = !state.stateSortAsc;
        else {
          state.stateSortKey = k;
          state.stateSortAsc = k === "name";
        }
        renderStatesTable();
      });
    });

    el("btn-export-brief").addEventListener("click", () => {
      const act = activeResult.evaluation;
      const base = baselineResult.evaluation;
      const tiersMd = activeResult.tierSummary
        .map((t) => `- **${t.label}**: $${t.nominalUsd.toLocaleString()}/system (${t.zipCount.toLocaleString()} ZIPs)`)
        .join("\n");

      const md = [
        `# Solar Incentive Policy Brief — ${act.scopeLabel}`,
        ``,
        `- **Strategy**: ${activeResult.planDef.name}`,
        `- **Planning Behavior Model**: ${behMod.BEHAVIOR_MODELS[state.behaviorId].fullName} (${state.behaviorId})`,
        `- **Closed-Loop Annual Re-Pricing**: ${state.annualReprice ? "Enabled" : "Disabled"}`,
        `- **Comparison Baseline**: ${optMod.POLICY_PLANS[state.baselineId].name}`,
        ``,
        `## 5-Year Projected Outcomes (2027–2031)`,
        ``,
        `| Metric | Selected Schedule | Baseline | Difference |`,
        `| :--- | ---: | ---: | ---: |`,
        `| 5-Yr Total Spend | ${fmtMoney(act.totalSpendUsd)} | ${fmtMoney(base.totalSpendUsd)} | ${fmtMoney(act.totalSpendUsd - base.totalSpendUsd)} |`,
        `| Non-Solar Bill Equivalent | $${act.ratepayerBillMonthlyUsd.toFixed(2)}/mo | $${base.ratepayerBillMonthlyUsd.toFixed(2)}/mo | $${(act.ratepayerBillMonthlyUsd - base.ratepayerBillMonthlyUsd).toFixed(2)}/mo |`,
        `| Program-Caused Installs | +${fmtCountExact(act.additionalInstalls)} | +${fmtCountExact(base.additionalInstalls)} | ${fmtCountExact(act.additionalInstalls - base.additionalInstalls)} |`,
        `| Cost per Caused Home | $${Math.round(act.costPerAddedInstallUsd).toLocaleString()} | $${Math.round(base.costPerAddedInstallUsd).toLocaleString()} | $${Math.round(act.costPerAddedInstallUsd - base.costPerAddedInstallUsd).toLocaleString()} |`,
        `| Windfall Share | ${act.windfallDollarPct.toFixed(1)}% | ${base.windfallDollarPct.toFixed(1)}% | ${(act.windfallDollarPct - base.windfallDollarPct).toFixed(1)} pts |`,
        `| 25-Yr Induced CO₂ Avoided | ${fmtCo2(act.additionalLifetimeCo2Mt)} | ${fmtCo2(base.additionalLifetimeCo2Mt)} | ${fmtCo2(act.additionalLifetimeCo2Mt - base.additionalLifetimeCo2Mt)} |`,
        `| Net Abatement Cost | $${Math.round(act.netCostPerAddTonUsd)}/t | $${Math.round(base.netCostPerAddTonUsd)}/t | $${Math.round(act.netCostPerAddTonUsd - base.netCostPerAddTonUsd)}/t |`,
        `| Lower-Income (<$75k) $ Share | ${act.lmiSpendSharePct.toFixed(1)}% | ${base.lmiSpendSharePct.toFixed(1)}% | ${(act.lmiSpendSharePct - base.lmiSpendSharePct).toFixed(1)} pts |`,
        `| Income / Racial Equity Parity | ${act.incomeParityPct.toFixed(0)}% / ${act.racialParityPct.toFixed(0)}% | ${base.incomeParityPct.toFixed(0)}% / ${base.racialParityPct.toFixed(0)}% | — |`,
        ``,
        `## Active Statutory Tiers`,
        tiersMd
      ].join("\n");

      downloadFile(`solar_policy_brief_${act.scopeCode.toLowerCase()}_${state.planId}.md`, md, "text/markdown;charset=utf-8;");
    });

    el("btn-export-states").addEventListener("click", () => {
      const headers = [
        "StateCode",
        "StateName",
        "ZIPCount",
        "AvgRebateUSD",
        "TotalSpend5Yr_MillionsUSD",
        "NonSolarBill_MonthlyUSD",
        "TotalNewInstalls5Yr",
        "CausedInstalls5Yr",
        "CostPerCausedInstallUSD",
        "WindfallSharePct",
        "LMISpendSharePct",
        "InducedLifetimeCO2_Mt",
        "NetCostPerTonCO2_USD"
      ];
      const lines = [headers.join(",")];
      activeResult.evaluation.stateBreakdown.forEach((r) => {
        lines.push(
          [
            r.code,
            `"${r.name}"`,
            r.zipCount,
            Math.round(r.avgRebateUsd),
            r.totalSpendM.toFixed(2),
            r.ratepayerBillMonthlyUsd.toFixed(2),
            Math.round(r.newInstalls),
            Math.round(r.additionalInstalls),
            Math.round(r.costPerAddedUsd),
            r.windfallDollarPct.toFixed(1),
            r.lmiSharePct.toFixed(1),
            r.additionalLifetimeCo2Mt.toFixed(3),
            r.netCostPerTonUsd.toFixed(1)
          ].join(",")
        );
      });
      downloadFile(`solar_state_ledger_${state.planId}.csv`, lines.join("\n"), "text/csv;charset=utf-8;");
    });

    el("btn-export-zips").addEventListener("click", () => {
      const headers = [
        "ZIP",
        "State",
        "TierIndex",
        "UpfrontRebateUSD",
        "TotalInstalls5Yr",
        "CausedInstalls5Yr",
        "WindfallSharePct",
        "GridCO2_tPerSysYr",
        "MedianIncomeUSD",
        "ElecRate_USDkWh"
      ];
      const lines = [headers.join(",")];
      for (let i = 0; i < data.zips.length; i++) {
        const z = data.zips[i];
        if (state.filterStateIdx !== null && z[1] !== state.filterStateIdx) continue;
        lines.push(
          [
            String(z[0]).padStart(5, "0"),
            data.states[z[1]].code,
            activeResult.tierIndexPerZip[i],
            Math.round(activeResult.rebateSchedule[i]),
            activeResult.evaluation.zipInstalls[i].toFixed(1),
            activeResult.evaluation.zipAdditionalInstalls[i].toFixed(1),
            activeResult.evaluation.zipWindfallPct[i].toFixed(1),
            z[6],
            z[10],
            z[14]
          ].join(",")
        );
      }
      const scope = state.filterStateIdx !== null ? data.states[state.filterStateIdx].code.toLowerCase() : "national";
      downloadFile(`solar_zip_schedule_${scope}_${state.planId}.csv`, lines.join("\n"), "text/csv;charset=utf-8;");
    });

    window.addEventListener("resize", () => renderActiveTab());

    syncAllControls();
    updateDashboard();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initApp);
  } else {
    initApp();
  }
})(typeof window !== "undefined" ? window : globalThis);
