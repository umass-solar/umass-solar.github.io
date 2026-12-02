/**
 * src/ui/app.js
 * -----------------------------------------------------------------------------
 * Application controller for the Solar Incentive Policy Planner.
 * Connects the 10,497-ZIP simulation, optimization, ratepayer-accounting, and
 * annual re-pricing models to an intuitive interface built for utility, state,
 * and federal policy analysts.
 */

(function (global) {
  "use strict";

  function fmtMoneyAdaptive(usd) {
    const abs = Math.abs(usd);
    if (abs >= 1.2e9) {
      const b = usd / 1e9;
      return "$" + (Math.abs(b) >= 10 ? b.toFixed(1) : b.toFixed(2)) + "B";
    }
    if (abs >= 1e6) {
      const m = usd / 1e6;
      return "$" + (Math.abs(m) >= 100 ? Math.round(m) : m.toFixed(1)) + "M";
    }
    if (abs >= 1e3) {
      return "$" + Math.round(usd).toLocaleString();
    }
    return "$" + usd.toFixed(0);
  }

  function fmtCountAdaptive(n) {
    const abs = Math.abs(n);
    if (abs >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (abs >= 10000) return Math.round(n).toLocaleString();
    return Math.round(n).toLocaleString();
  }

  function fmtCo2Adaptive(mt) {
    const abs = Math.abs(mt);
    if (abs < 2.0) return mt.toFixed(2) + " Mt";
    if (abs < 20.0) return mt.toFixed(1) + " Mt";
    return mt.toFixed(1) + " Mt";
  }

  function formatSignedDelta(actVal, baseVal, fmtFn, invertGood, suffix) {
    const diff = actVal - baseVal;
    const rel = Math.abs(baseVal) > 1e-6 ? Math.abs(diff / baseVal) : Math.abs(diff);
    if (rel < 0.004 || Math.abs(diff) < 1e-4) {
      return { text: "Same as baseline", cls: "text-[var(--muted-foreground)]" };
    }
    const isGood = invertGood ? diff < 0 : diff > 0;
    const cls = isGood ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400";
    const sign = diff > 0 ? "+" : "-";
    return { text: `${sign}${fmtFn(Math.abs(diff))}${suffix || ""} vs. baseline`, cls };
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
    const behMod = global.SunSightBehavior;
    const optMod = global.SunSightOptimizer;
    const mapMod = global.SunSightMap;
    const chartsMod = global.SunSightCharts;

    if (!data || !behMod || !optMod || !mapMod || !chartsMod) {
      console.error("Solar Incentive Policy Planner modules failed to load.");
      return;
    }

    const zipCodeToIdx = new Map();
    for (let i = 0; i < data.zips.length; i++) {
      zipCodeToIdx.set(String(data.zips[i][0]).padStart(5, "0"), i);
    }

    const stateCodeToIdx = new Map();
    data.states.forEach((st, idx) => stateCodeToIdx.set(st.code, idx));

    const defaultZipIdx = zipCodeToIdx.get("25301") ?? 0;

    const DEFAULT_STATE = {
      activePreset: "national_compact",
      planId: "balanced_compact",
      baselineId: "equal_budget_flat",
      behaviorId: "B2",
      vehicle: "pos_rebate",
      budgetCapB: 15.2,
      stateBudgetM: 420,
      coordMode: "compact_fmap",
      baseFedShare: 0.70,
      tierCount: 5,
      annualReprice: true,
      temporalMode: "constant",
      deltaCostUsd: 0,
      weights: { ...optMod.POLICY_PLANS.balanced_compact.weights },
      filterStateIdx: null,
      selectedZipIdx: defaultZipIdx,
      activeTab: "map",
      mapColorMode: "total_incentive",
      paretoAxisMode: "equity_vs_carbon",
      trajectoryMetricMode: "installs",
      stateSortKey: "additionalInstalls",
      stateSortAsc: false,
      stateSearchQuery: ""
    };

    const state = { ...DEFAULT_STATE, weights: { ...DEFAULT_STATE.weights } };

    let activePolicyResult = null;
    let baselinePolicyResult = null;
    let benchmarkSuite = null;
    let benchmarkDirty = true;
    let cachedStressRows = null;
    let stressDirty = true;

    const el = (id) => document.getElementById(id);

    // Populate Jurisdiction dropdown
    const stateSelect = el("ctrl-state-filter");
    if (stateSelect) {
      let html = `<option value="ALL">All 50 States + D.C. (${data.zips.length.toLocaleString()} ZIPs)</option>`;
      data.states.forEach((st, idx) => {
        html += `<option value="${idx}">${st.name} (${st.code})</option>`;
      });
      stateSelect.innerHTML = html;
    }

    // Initialize Map
    const mapInstance = mapMod.createZipMap(el("zip-map-canvas"), el("zip-map-tooltip"), {
      onSelectZip(zipIdx) {
        state.selectedZipIdx = zipIdx;
        renderZipReceipt();
        if (state.activeTab === "behavior") {
          chartsMod.drawHouseholdCurveChart(el("chart-household-curve"), data, state.selectedZipIdx, activePolicyResult);
        }
        mapInstance.setSelectedZip(zipIdx);
      }
    });

    function isStateStandaloneMode() {
      return state.filterStateIdx !== null && state.coordMode === "standalone_state";
    }

    function buildConfig() {
      return {
        planId: state.planId,
        behaviorId: state.behaviorId,
        vehicle: state.vehicle,
        budgetCapB: state.budgetCapB,
        stateBudgetM: state.stateBudgetM,
        coordMode: state.coordMode,
        baseFedShare: state.baseFedShare,
        tierCount: state.tierCount,
        temporalMode: state.temporalMode,
        deltaCostUsd: state.deltaCostUsd,
        weights: state.weights,
        filterStateIdx: state.filterStateIdx
      };
    }

    function computeCore() {
      const cfg = buildConfig();
      if (state.planId === "custom") {
        activePolicyResult = optMod.solvePolicyPlan(data, cfg);
      } else {
        activePolicyResult = optMod.solveCanonicalPlan(data, cfg, state.planId);
      }
      baselinePolicyResult = optMod.solveCanonicalPlan(data, cfg, state.baselineId);
      benchmarkDirty = true;
      stressDirty = true;
    }

    function ensureBenchmarks() {
      if (benchmarkDirty || !benchmarkSuite) {
        benchmarkSuite = optMod.computeBenchmarkSuite(data, buildConfig());
        benchmarkDirty = false;
      }
    }

    function syncAllControlsToState() {
      el("ctrl-state-filter").value = state.filterStateIdx === null ? "ALL" : String(state.filterStateIdx);
      el("ctrl-plan").value = state.planId;
      el("ctrl-vehicle").value = state.vehicle;
      el("ctrl-coord-mode").value = state.coordMode;
      el("ctrl-tier-count").value = String(state.tierCount);
      el("ctrl-behavior").value = state.behaviorId;
      el("ctrl-baseline").value = state.baselineId;
      el("ctrl-annual-reprice").checked = state.annualReprice;
      if (el("ctrl-annual-reprice-tab3")) {
        el("ctrl-annual-reprice-tab3").checked = state.annualReprice;
      }
      el("ctrl-fed-share").value = Math.round(state.baseFedShare * 100);
      el("val-fed-share").textContent = `${Math.round(state.baseFedShare * 100)}% Fed / ${Math.round((1 - state.baseFedShare) * 100)}% State`;
      el("ctrl-temporal").value = state.temporalMode;
      el("ctrl-tariff").value = state.deltaCostUsd;
      const tSign = state.deltaCostUsd > 0 ? "+" : "";
      el("val-tariff").textContent = state.deltaCostUsd === 0 ? "$0 ($17.5k)" : `${tSign}$${state.deltaCostUsd.toLocaleString()}`;

      ["wCO", "wEG", "wIE", "wRE", "wCE"].forEach((k) => {
        const inp = el(`slider-${k}`);
        const lbl = el(`val-${k}`);
        if (inp) inp.value = state.weights[k];
        if (lbl) lbl.textContent = `${state.weights[k]}%`;
      });

      syncBudgetSlider();
      syncPresetPills();
      syncTabButtons();
    }

    function syncBudgetSlider() {
      const bSlider = el("ctrl-budget");
      const bVal = el("ctrl-budget-val");
      const bTitle = el("lbl-budget-title");
      const bTicks = el("budget-scale-ticks");
      if (!bSlider || !bVal) return;

      const isDyn = optMod.POLICY_PLANS[state.planId]?.isDynamic;
      bSlider.disabled = !isDyn;
      bSlider.parentElement.style.opacity = isDyn ? "1" : "0.65";

      if (isStateStandaloneMode()) {
        const stCode = data.states[state.filterStateIdx].code;
        bTitle.textContent = `4. ${stCode} 5-Yr Program Budget`;
        bSlider.min = "25";
        bSlider.max = "1800";
        bSlider.step = "10";
        bSlider.value = String(state.stateBudgetM);
        if (isDyn) {
          bVal.textContent = `$${state.stateBudgetM}M ($${Math.round(state.stateBudgetM / 5)}M/yr)`;
        } else if (activePolicyResult) {
          bVal.textContent = `${fmtMoneyAdaptive(activePolicyResult.evaluation.totalSpendUsd)} (Fixed Rate)`;
        }
        if (bTicks) {
          bTicks.innerHTML = `<span>$25M</span><span>State/Utility Cap</span><span>$1.8B</span>`;
        }
      } else {
        bTitle.textContent = "4. 5-Yr National Budget";
        bSlider.min = "3.0";
        bSlider.max = "35.0";
        bSlider.step = "0.2";
        bSlider.value = String(state.budgetCapB);
        if (isDyn) {
          bVal.textContent = `$${state.budgetCapB.toFixed(1)}B ($${(state.budgetCapB / 5).toFixed(1)}B/yr)`;
        } else if (activePolicyResult) {
          bVal.textContent = `${fmtMoneyAdaptive(activePolicyResult.evaluation.totalSpendUsd)} (Fixed Rate)`;
        }
        if (bTicks) {
          bTicks.innerHTML = `<span>$3B</span><span>$15.2B Ref</span><span>$35B</span>`;
        }
      }
    }

    function syncPresetPills() {
      document.querySelectorAll("[data-preset]").forEach((btn) => {
        const p = btn.getAttribute("data-preset");
        if (p === state.activePreset) {
          btn.className =
            "preset-pill px-2.5 py-1 rounded-md border border-blue-600 bg-blue-600 text-white font-semibold transition-colors";
        } else {
          btn.className =
            "preset-pill px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--secondary)] font-medium transition-colors";
        }
      });
    }

    function syncTabButtons() {
      ["map", "objectives", "behavior", "states"].forEach((tab) => {
        const btn = el(`tab-btn-${tab}`);
        const pane = el(`tab-pane-${tab}`);
        if (btn) {
          if (state.activeTab === tab) {
            btn.className =
              "px-3.5 py-2 text-xs font-semibold rounded-md bg-[var(--background)] text-[var(--foreground)] shadow-sm border border-[var(--border)]";
          } else {
            btn.className =
              "px-3.5 py-2 text-xs font-medium rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)]";
          }
        }
        if (pane) {
          pane.classList.toggle("hidden", state.activeTab !== tab);
        }
      });
    }

    function renderExecutiveTakeaway() {
      const box = el("executive-takeaway");
      if (!box || !activePolicyResult || !baselinePolicyResult) return;

      const act = activePolicyResult.evaluation;
      const base = baselinePolicyResult.evaluation;
      const scopePrefix = state.filterStateIdx !== null ? `In <strong>${act.scopeLabel}</strong>, ` : "Nationally, ";
      const planName = activePolicyResult.planDef.shortName;
      const baseName = optMod.POLICY_PLANS[state.baselineId].shortName;
      const vehName = behMod.DELIVERY_VEHICLES[state.vehicle].shortName;
      const behName = behMod.BEHAVIOR_MODELS[state.behaviorId].shortName;

      if (state.planId === state.baselineId) {
        box.innerHTML = `${scopePrefix}<strong>${planName}</strong> (${vehName}, assuming <em>${behName}</em>) spends <strong>${fmtMoneyAdaptive(act.totalSpendUsd)}</strong> over 5 years, causing <strong>+${fmtCountAdaptive(act.additionalInstalls)}</strong> net-new solar homes (${act.windfallDollarPct.toFixed(0)}% windfall share; <strong>$${Math.round(act.costPerAddedInstallUsd).toLocaleString()}</strong> per added system; <strong>$${act.ratepayerBillMonthlyUsd.toFixed(2)}/mo</strong> avg non-solar bill recovery).`;
        return;
      }

      const dAdded = act.additionalInstalls - base.additionalInstalls;
      const dWindfall = act.windfallDollarPct - base.windfallDollarPct;
      const dLmi = act.lmiSpendSharePct - base.lmiSpendSharePct;
      const dSpend = act.totalSpendUsd - base.totalSpendUsd;

      const spendNote =
        Math.abs(dSpend) <= Math.max(2e7, 0.04 * Math.max(1, base.totalSpendUsd))
          ? `on the <strong>same ${fmtMoneyAdaptive(act.totalSpendUsd)} budget</strong>`
          : dSpend < 0
          ? `while <strong>saving ${fmtMoneyAdaptive(Math.abs(dSpend))}</strong> (${fmtMoneyAdaptive(act.totalSpendUsd)} vs. ${fmtMoneyAdaptive(base.totalSpendUsd)})`
          : `at <strong>${fmtMoneyAdaptive(act.totalSpendUsd)}</strong> total spend`;

      const addedNote =
        dAdded >= 0
          ? `causes <strong>+${fmtCountAdaptive(dAdded)} more net-new solar installations</strong>`
          : `causes <strong>${fmtCountAdaptive(Math.abs(dAdded))} fewer added installations</strong>`;

      const wfNote =
        dWindfall <= -1.0
          ? `, cuts windfall share from <strong>${base.windfallDollarPct.toFixed(0)}% to ${act.windfallDollarPct.toFixed(0)}%</strong> (<strong>$${Math.round(act.costPerAddedInstallUsd).toLocaleString()}</strong>/added home)`
          : "";

      const lmiNote =
        dLmi >= 1.0
          ? `, and directs <strong>${act.lmiSpendSharePct.toFixed(0)}%</strong> of program dollars to &lt;$75k households (+${dLmi.toFixed(0)} pts)`
          : "";

      box.innerHTML = `${scopePrefix}compared to <strong>${baseName}</strong> under <em>${behName}</em>, <strong>${planName}</strong> (${vehName}) ${addedNote} ${spendNote}${wfNote}${lmiNote}.`;
    }

    function renderKpis() {
      const act = activePolicyResult.evaluation;
      const base = baselinePolicyResult.evaluation;

      // 1. Cost per Caused System & Windfall Share
      el("kpi-cost-val").textContent =
        act.costPerAddedInstallUsd > 0 ? `$${Math.round(act.costPerAddedInstallUsd).toLocaleString()}` : "$0";
      el("kpi-cost-sub").textContent = `${fmtMoneyAdaptive(act.totalSpendUsd)} spend · ${act.windfallDollarPct.toFixed(0)}% windfall`;
      if (base.costPerAddedInstallUsd > 0 && act.costPerAddedInstallUsd > 0) {
        const dCost = formatSignedDelta(
          act.costPerAddedInstallUsd,
          base.costPerAddedInstallUsd,
          (v) => "$" + Math.round(v).toLocaleString(),
          true,
          "/added"
        );
        el("kpi-cost-delta").textContent = dCost.text;
        el("kpi-cost-delta").className = `text-xs font-medium ${dCost.cls}`;
      } else {
        const dWf = formatSignedDelta(act.windfallDollarPct, base.windfallDollarPct, (v) => v.toFixed(0) + " pts", true, " windfall");
        el("kpi-cost-delta").textContent = dWf.text;
        el("kpi-cost-delta").className = `text-xs font-medium ${dWf.cls}`;
      }

      // 2. Non-Solar Ratepayer Bill Impact
      el("kpi-bill-val").textContent = `$${act.ratepayerBillMonthlyUsd.toFixed(2)}/mo`;
      el("kpi-bill-sub").textContent = `State/Util ${fmtMoneyAdaptive(act.stateSpendUsd)} · Fed ${fmtMoneyAdaptive(act.fedSpendUsd)}`;
      const dBill = formatSignedDelta(
        act.ratepayerBillMonthlyUsd,
        base.ratepayerBillMonthlyUsd,
        (v) => "$" + v.toFixed(2),
        true,
        "/mo"
      );
      el("kpi-bill-delta").textContent = dBill.text;
      el("kpi-bill-delta").className = `text-xs font-medium ${dBill.cls}`;

      // 3. 5-Yr Installations Caused (+Total)
      el("kpi-energy-val").textContent = `+${fmtCountAdaptive(act.additionalInstalls)}`;
      el("kpi-energy-sub").textContent = `${fmtCountAdaptive(act.newInstalls)} total · ${act.addedCapacityGw >= 1 ? act.addedCapacityGw.toFixed(1) + " GW" : (act.addedCapacityGw * 1000).toFixed(0) + " MW"}`;
      const dInst = formatSignedDelta(act.additionalInstalls, base.additionalInstalls, fmtCountAdaptive, false, " caused");
      el("kpi-energy-delta").textContent = dInst.text;
      el("kpi-energy-delta").className = `text-xs font-medium ${dInst.cls}`;

      // 4. 25-Yr Carbon Avoided (Induced)
      el("kpi-co2-val").textContent = fmtCo2Adaptive(act.additionalLifetimeCo2Mt);
      el("kpi-co2-sub").textContent =
        act.netCostPerAddTonUsd > 0
          ? `$${Math.round(act.netCostPerAddTonUsd)}/t net · ${fmtCo2Adaptive(act.lifetimeCo2Mt)} gross`
          : `${fmtCo2Adaptive(act.lifetimeCo2Mt)} total avoided`;
      const dCo2 = formatSignedDelta(act.additionalLifetimeCo2Mt, base.additionalLifetimeCo2Mt, fmtCo2Adaptive, false, " caused");
      el("kpi-co2-delta").textContent = dCo2.text;
      el("kpi-co2-delta").className = `text-xs font-medium ${dCo2.cls}`;

      // 5. Lower-Income (<$75k) Share of Dollars & Parity
      el("kpi-inceq-val").textContent = `${act.lmiSpendSharePct.toFixed(1)}% of $`;
      el("kpi-inceq-sub").textContent = `${act.lmiHouseholdSharePct.toFixed(1)}% of installs · ${act.incomeParityPct.toFixed(0)}% parity`;
      const dEq = formatSignedDelta(act.lmiSpendSharePct, base.lmiSpendSharePct, (v) => v.toFixed(1) + " pts", false, " LMI $");
      el("kpi-inceq-delta").textContent = dEq.text;
      el("kpi-inceq-delta").className = `text-xs font-medium ${dEq.cls}`;

      syncBudgetSlider();
    }

    function renderMapLegendAndTiers() {
      const modeCfg = mapMod.MAP_MODES[state.mapColorMode] || mapMod.MAP_MODES.total_incentive;
      const light = mapMod.isLightTheme();
      const pals = light ? mapMod.PALETTES_LIGHT : mapMod.PALETTES_DARK;
      const stops = pals[modeCfg.palette];

      const bar = el("map-legend-bar");
      if (bar) {
        const cssStops = stops.map((c, idx) => `rgb(${c[0]},${c[1]},${c[2]}) ${(idx / (stops.length - 1)) * 100}%`).join(", ");
        bar.style.background = `linear-gradient(90deg, ${cssStops})`;
      }
      const labelsEl = el("map-legend-labels");
      if (labelsEl) {
        labelsEl.innerHTML = modeCfg.legendStops.map((s) => `<span>${s}</span>`).join("");
      }

      const heading = el("map-panel-heading");
      if (heading) {
        heading.textContent =
          state.filterStateIdx !== null
            ? `${data.states[state.filterStateIdx].name} ZIP-Code Schedule & Impact Map`
            : "National ZIP-Code Schedule & Impact Map";
      }

      const tierBox = el("tier-schedule-pills");
      if (tierBox && activePolicyResult) {
        tierBox.innerHTML = activePolicyResult.tierSummary
          .map(
            (t) => `
          <div class="px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/45 text-xs">
            <div class="text-[var(--muted-foreground)] font-medium truncate" title="${t.label}">${t.label}</div>
            <div class="mt-0.5 flex items-baseline justify-between gap-1">
              <span class="font-mono font-bold text-[var(--foreground)]">$${t.nominalUsd.toLocaleString()}</span>
              <span class="text-[var(--muted-foreground)] font-mono">${t.zipCount.toLocaleString()} ZIPs</span>
            </div>
          </div>`
          )
          .join("");
      }

      const resetStateBtn = el("btn-reset-state");
      if (resetStateBtn) {
        if (state.filterStateIdx !== null) {
          resetStateBtn.classList.remove("hidden");
          resetStateBtn.textContent = `Show All 50 States (Exit ${data.states[state.filterStateIdx].code}) ×`;
        } else {
          resetStateBtn.classList.add("hidden");
        }
      }
    }

    function renderZipReceipt() {
      const box = el("zip-receipt-body");
      if (!box || state.selectedZipIdx === null || !activePolicyResult) return;

      const idx = state.selectedZipIdx;
      const z = data.zips[idx];
      const st = data.states[z[1]];
      const zipStr = String(z[0]).padStart(5, "0");

      const fedUsd = Math.round(activePolicyResult.fedSchedule[idx]);
      const stUsd = Math.round(activePolicyResult.stateSchedule[idx]);
      const totUsd = fedUsd + stUsd;
      const baseCost = 17500 + state.deltaCostUsd;

      const effQ1 = Math.round(behMod.effectiveSubsidy(fedUsd, stUsd, 0, state.vehicle, state.behaviorId));
      const effQ4 = Math.round(behMod.effectiveSubsidy(fedUsd, stUsd, 3, state.vehicle, state.behaviorId));

      const nInst = activePolicyResult.evaluation.zipInstalls[idx];
      const nZero = activePolicyResult.zeroBaselineInstalls[idx];
      const nAdd = activePolicyResult.evaluation.zipAdditionalInstalls[idx];
      const wfPct = activePolicyResult.evaluation.zipWindfallPct[idx];
      const pb = activePolicyResult.evaluation.zipPaybackY1[idx];

      el("zip-receipt-title").textContent = `ZIP ${zipStr} · ${st.name} (${st.code})`;
      el("zip-search-input").value = zipStr;

      let rationale = "";
      if (totUsd === 0) {
        rationale = `Assigned $0 rebate: local retail rate ($${z[14].toFixed(2)}/kWh) or income ($${z[10].toLocaleString()}) already supports ~${Math.round(nInst)} private installs without ratepayer windfall.`;
      } else if (z[5] >= 600 && z[10] <= 65000) {
        rationale = `High-priority high-carbon + lower-income community (${z[6]} tCO2/yr, $${z[10].toLocaleString()} median income): rebate lowers payback to ${pb.toFixed(1)} yrs and unlocks +${Math.round(nAdd)} net-new homes.`;
      } else if (z[10] <= 65000) {
        rationale = `Lower-income community ($${z[10].toLocaleString()} median income): targeted rebate narrows affordability gaps and lowers payback to ${pb.toFixed(1)} yrs.`;
      } else if (z[5] >= 600) {
        rationale = `High-emissions grid zone (${z[6]} tCO2/yr avoided per system): prioritized for strong carbon reduction per dollar.`;
      } else {
        rationale = `Standard tier balancing local solar yield (${z[4]} kWh/kW), payback (${pb.toFixed(1)} yrs), and community access.`;
      }

      let vehicleDiagnostic = "";
      if (state.vehicle === "tax_credit" && state.behaviorId !== "B1" && fedUsd > 600) {
        vehicleDiagnostic = `
          <div class="mt-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
            <strong>Tax-Liability Limit:</strong> Under a non-refundable tax credit, a &lt;$35k family here realizes only <strong>$${effQ1.toLocaleString()}</strong> (vs. <strong>$${effQ4.toLocaleString()}</strong> for $150k+ earners). Switch to <em>Upfront Rebate</em> to deliver full value.
          </div>`;
      } else if (state.vehicle === "perf_tariff" && state.behaviorId !== "B1" && totUsd > 600) {
        vehicleDiagnostic = `
          <div class="mt-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
            <strong>Delayed Tariff Discounting:</strong> Paid per kWh over time, $${totUsd.toLocaleString()} has an upfront perceived value of only <strong>$${effQ1.toLocaleString()}</strong> for cash-constrained (&lt;$35k) households vs. <strong>$${totUsd.toLocaleString()}</strong> as an instant upfront rebate.
          </div>`;
      }

      const fedShareLabel =
        activePolicyResult.coordMode === "standalone_state"
          ? "0% Fed"
          : activePolicyResult.coordMode === "uncoordinated_dsire"
          ? "Federal"
          : `${Math.round(activePolicyResult.stateFedShares[z[1]] * 100)}% Match`;

      box.innerHTML = `
        <div class="p-3 rounded-lg bg-[var(--secondary)]/60 border border-[var(--border)]">
          <div class="flex items-baseline justify-between">
            <span class="text-xs text-[var(--muted-foreground)]">7 kW System Base Cost</span>
            <span class="text-xs font-mono">$${baseCost.toLocaleString()}</span>
          </div>
          <div class="mt-1 flex items-baseline justify-between">
            <span class="text-xs text-[var(--muted-foreground)]">Federal Share (${fedShareLabel})</span>
            <span class="text-xs font-mono font-semibold text-blue-600 dark:text-blue-400">-$${fedUsd.toLocaleString()}</span>
          </div>
          <div class="mt-1 flex items-baseline justify-between">
            <span class="text-xs text-[var(--muted-foreground)]">State / Utility Share (${st.code})</span>
            <span class="text-xs font-mono font-semibold text-teal-600 dark:text-teal-400">-$${stUsd.toLocaleString()}</span>
          </div>
          <div class="mt-2 pt-2 border-t border-[var(--border)] flex items-baseline justify-between">
            <span class="text-xs font-semibold">Net Customer Cost</span>
            <span class="text-sm font-mono font-bold">$${Math.max(1200, baseCost - totUsd).toLocaleString()} <span class="text-xs font-normal text-[var(--muted-foreground)]">(${pb < 45 ? pb.toFixed(1) + " yr payback" : "N/A"})</span></span>
          </div>
        </div>

        ${vehicleDiagnostic}

        <div class="mt-2.5 p-2.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs space-y-1">
          <div class="font-semibold text-[var(--foreground)]">Local Additionality (What Incentives Buy Here)</div>
          <div class="flex justify-between text-[var(--muted-foreground)]">
            <span>Without Program ($0):</span>
            <span class="font-mono text-[var(--foreground)]">${Math.round(nZero).toLocaleString()} homes</span>
          </div>
          <div class="flex justify-between text-[var(--muted-foreground)]">
            <span>With Selected Schedule:</span>
            <span class="font-mono font-semibold text-[var(--foreground)]">${Math.round(nInst).toLocaleString()} homes (+${Math.round(nAdd).toLocaleString()} caused)</span>
          </div>
          <div class="flex justify-between text-[var(--muted-foreground)]">
            <span>Local Windfall Share:</span>
            <span class="font-mono text-[var(--foreground)]">${totUsd > 0 ? wfPct.toFixed(0) + "% would install anyway" : "$0 public spend"}</span>
          </div>
        </div>

        <div class="mt-2.5 grid grid-cols-2 gap-2 text-xs">
          <div class="p-2 rounded border border-[var(--border)]">
            <div class="text-[var(--muted-foreground)]">Grid Carbon (${z[15]})</div>
            <div class="font-semibold mt-0.5">${z[6]} tCO2/yr · ${z[5]} kg/MWh</div>
          </div>
          <div class="p-2 rounded border border-[var(--border)]">
            <div class="text-[var(--muted-foreground)]">Income &amp; Rate</div>
            <div class="font-semibold mt-0.5">$${z[10].toLocaleString()} · $${z[14].toFixed(2)}/kWh</div>
          </div>
        </div>

        <p class="mt-2.5 text-xs text-[var(--muted-foreground)] leading-relaxed">${rationale}</p>
      `;
    }

    function renderDistributionalCard() {
      const box = el("distributional-breakdown-body");
      if (!box || !activePolicyResult || !baselinePolicyResult) return;

      const act = activePolicyResult.evaluation;
      const base = baselinePolicyResult.evaluation;
      const actName = activePolicyResult.planDef.shortName;
      const baseName = optMod.POLICY_PLANS[state.baselineId].shortName;

      const buildWindfallBar = (label, ev) => {
        const caused = Math.max(0, Math.min(100, 100 - ev.windfallDollarPct));
        const wf = Math.max(0, Math.min(100, ev.windfallDollarPct));
        return `
          <div class="space-y-1">
            <div class="flex justify-between text-xs">
              <span class="font-medium">${label}</span>
              <span class="text-[var(--muted-foreground)] font-mono">${caused.toFixed(0)}% Net-New · ${wf.toFixed(0)}% Windfall</span>
            </div>
            <div class="w-full h-3 rounded-full overflow-hidden flex bg-[var(--secondary)] border border-[var(--border)]">
              <div style="width:${caused.toFixed(1)}%" class="bg-emerald-600 h-full" title="Causes new installations: ${caused.toFixed(1)}%"></div>
              <div style="width:${wf.toFixed(1)}%" class="bg-amber-500/75 h-full" title="Windfall (would install anyway): ${wf.toFixed(1)}%"></div>
            </div>
          </div>`;
      };

      const buildCohortBar = (label, ev) => {
        const [q1, q2, q3, q4] = ev.cohortSpendSharePct;
        return `
          <div class="space-y-1">
            <div class="flex justify-between text-xs">
              <span class="font-medium">${label}</span>
              <span class="text-[var(--muted-foreground)] font-mono">${(q1 + q2).toFixed(0)}% to &lt;$75k homes</span>
            </div>
            <div class="w-full h-3 rounded-full overflow-hidden flex bg-[var(--secondary)] border border-[var(--border)]">
              <div style="width:${q1.toFixed(1)}%" class="bg-orange-600 h-full" title="<$35k: ${q1.toFixed(1)}%"></div>
              <div style="width:${q2.toFixed(1)}%" class="bg-amber-500 h-full" title="$35k-$75k: ${q2.toFixed(1)}%"></div>
              <div style="width:${q3.toFixed(1)}%" class="bg-teal-600 h-full" title="$75k-$150k: ${q3.toFixed(1)}%"></div>
              <div style="width:${q4.toFixed(1)}%" class="bg-blue-600 h-full" title="$150k+: ${q4.toFixed(1)}%"></div>
            </div>
          </div>`;
      };

      box.innerHTML = `
        <div class="space-y-2">
          <div class="text-xs font-semibold text-[var(--muted-foreground)]">A. Additionality vs. Windfall Spending</div>
          ${buildWindfallBar(actName + " (Selected)", act)}
          ${state.planId !== state.baselineId ? buildWindfallBar(baseName + " (Baseline)", base) : ""}
        </div>

        <div class="pt-2 border-t border-[var(--border)] space-y-2">
          <div class="text-xs font-semibold text-[var(--muted-foreground)]">B. Share of Program Dollars by Household Income</div>
          ${buildCohortBar(actName + " (Selected)", act)}
          ${state.planId !== state.baselineId ? buildCohortBar(baseName + " (Baseline)", base) : ""}
          <div class="flex items-center gap-3 flex-wrap pt-1 text-xs text-[var(--muted-foreground)]">
            <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-sm bg-orange-600 inline-block"></span>&lt;$35k (${act.cohortSpendSharePct[0].toFixed(0)}%)</span>
            <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block"></span>$35–75k (${act.cohortSpendSharePct[1].toFixed(0)}%)</span>
            <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-sm bg-teal-600 inline-block"></span>$75–150k (${act.cohortSpendSharePct[2].toFixed(0)}%)</span>
            <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-sm bg-blue-600 inline-block"></span>$150k+ (${act.cohortSpendSharePct[3].toFixed(0)}%)</span>
          </div>
        </div>
      `;
    }

    function renderBehaviorView() {
      if (stressDirty || !cachedStressRows) {
        cachedStressRows = optMod.stressTestAcrossBehaviors(
          data,
          activePolicyResult,
          state.filterStateIdx,
          state.annualReprice
        );
        stressDirty = false;
      }

      const targetSpendB = activePolicyResult.evaluation.totalSpendB;
      chartsMod.drawBehaviorStressChart(el("chart-behavior-stress"), cachedStressRows, targetSpendB);
      chartsMod.drawHouseholdCurveChart(el("chart-household-curve"), data, state.selectedZipIdx, activePolicyResult);

      const statusPill = el("reprice-status-pill");
      if (statusPill) {
        if (state.annualReprice && activePolicyResult.planDef.isDynamic) {
          statusPill.textContent = "Annual Re-Pricing ON: Tiers adjust after Year 1 to protect fixed budget";
          statusPill.className = "text-xs font-medium px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
        } else {
          statusPill.textContent = "Annual Re-Pricing OFF: Fixed 5-year dollar rates (spend varies with uptake)";
          statusPill.className = "text-xs font-medium px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300";
        }
      }

      const tbody = el("behavior-matrix-tbody");
      if (tbody) {
        tbody.innerHTML = cachedStressRows
          .map((r) => {
            const meta = behMod.BEHAVIOR_MODELS[r.behaviorId];
            const activeBadge = r.isAssumedModel
              ? `<span class="ml-1.5 px-1.5 py-0.5 rounded bg-blue-600 text-white text-xs">Planning Model</span>`
              : "";
            const realStr = fmtMoneyAdaptive(r.totalSpendB * 1e9);
            const lockStr = fmtMoneyAdaptive(r.lockedSpendB * 1e9);
            const spendCell =
              state.annualReprice && Math.abs(r.totalSpendB - r.lockedSpendB) > 0.02 * Math.max(0.01, r.lockedSpendB)
                ? `<span class="font-semibold text-emerald-600 dark:text-emerald-400">${realStr}</span> <span class="text-[var(--muted-foreground)]">(was ${lockStr})</span>`
                : `<span>${realStr}</span>`;

            return `
              <tr class="border-b border-[var(--border)] hover:bg-[var(--secondary)]/40 cursor-pointer ${r.isAssumedModel ? "bg-blue-500/5" : ""}" data-select-beh="${r.behaviorId}">
                <td class="py-2.5 px-3">
                  <div class="font-semibold text-xs">${meta.analystLabel}${activeBadge}</div>
                  <div class="text-xs text-[var(--muted-foreground)] mt-0.5">${meta.citation}</div>
                </td>
                <td class="py-2.5 px-2 text-right font-mono text-xs">${fmtCountAdaptive(r.newInstalls)}</td>
                <td class="py-2.5 px-2 text-right font-mono text-xs font-semibold">+${fmtCountAdaptive(r.additionalInstalls)}</td>
                <td class="py-2.5 px-2 text-right font-mono text-xs">${r.costPerAddedInstallUsd > 0 ? "$" + Math.round(r.costPerAddedInstallUsd).toLocaleString() : "—"}</td>
                <td class="py-2.5 px-2 text-right font-mono text-xs">${r.windfallDollarPct.toFixed(0)}%</td>
                <td class="py-2.5 px-2 text-right font-mono text-xs">${r.lmiHouseholdSharePct.toFixed(1)}%</td>
                <td class="py-2.5 px-2 text-right font-mono text-xs">${r.netCostPerAddTonUsd > 0 ? "$" + Math.round(r.netCostPerAddTonUsd) + "/t" : "—"}</td>
                <td class="py-2.5 px-3 text-right font-mono text-xs">${spendCell}</td>
              </tr>
            `;
          })
          .join("");

        tbody.querySelectorAll("[data-select-beh]").forEach((row) => {
          row.addEventListener("click", () => {
            state.behaviorId = row.getAttribute("data-select-beh");
            state.activePreset = null;
            el("ctrl-behavior").value = state.behaviorId;
            syncPresetPills();
            updateDashboard();
          });
        });
      }

      const activeMeta = behMod.BEHAVIOR_MODELS[state.behaviorId];
      const detailEl = el("behavior-model-explainer");
      if (detailEl && activeMeta) {
        detailEl.innerHTML = `
          <div class="flex items-center justify-between flex-wrap gap-2">
            <span class="font-semibold text-sm">Active Planning Assumption: ${activeMeta.analystLabel}</span>
            <span class="px-2 py-0.5 rounded-full text-xs bg-[var(--secondary)] text-[var(--muted-foreground)]">${activeMeta.citation}</span>
          </div>
          <p class="mt-1.5 text-xs text-[var(--muted-foreground)] leading-relaxed">${activeMeta.summary}</p>
          <p class="mt-1 text-xs"><strong class="text-[var(--foreground)]">Why It Matters for Ratepayers &amp; Siting:</strong> <span class="text-[var(--muted-foreground)]">${activeMeta.blindSpot}</span></p>
        `;
      }
    }

    function renderStatesTable() {
      const tbody = el("states-compact-tbody");
      if (!tbody || !activePolicyResult) return;

      const q = (state.stateSearchQuery || "").trim().toLowerCase();
      let rows = activePolicyResult.evaluation.stateBreakdown.filter((r) => {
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
        <tr class="border-b border-[var(--border)] hover:bg-[var(--secondary)]/50 cursor-pointer ${state.filterStateIdx === r.stateIdx ? "bg-blue-500/10" : ""}" data-state-row="${r.stateIdx}">
          <td class="py-2 px-3 font-medium text-xs">${r.name} <span class="text-[var(--muted-foreground)]">(${r.code})</span></td>
          <td class="py-2 px-2 text-right font-mono text-xs font-semibold">$${Math.round(r.avgIncentiveUsd).toLocaleString()}</td>
          <td class="py-2 px-2 text-right font-mono text-xs">${r.fmapSharePct.toFixed(0)}% / ${(100 - r.fmapSharePct).toFixed(0)}%</td>
          <td class="py-2 px-2 text-right font-mono text-xs">$${r.fedSpendM.toFixed(0)}M</td>
          <td class="py-2 px-2 text-right font-mono text-xs">$${r.stateSpendM.toFixed(0)}M</td>
          <td class="py-2 px-2 text-right font-mono text-xs">$${r.ratepayerBillMonthlyUsd.toFixed(2)}/mo</td>
          <td class="py-2 px-2 text-right font-mono text-xs">${Math.round(r.newInstalls).toLocaleString()}</td>
          <td class="py-2 px-2 text-right font-mono text-xs font-semibold">+${Math.round(r.additionalInstalls).toLocaleString()}</td>
          <td class="py-2 px-2 text-right font-mono text-xs">${r.costPerAddedUsd > 0 ? "$" + Math.round(r.costPerAddedUsd).toLocaleString() : "—"}</td>
          <td class="py-2 px-2 text-right font-mono text-xs">${r.lmiSharePct.toFixed(1)}%</td>
          <td class="py-2 px-3 text-right font-mono text-xs">${r.netCostPerTonUsd > 0 ? "$" + Math.round(r.netCostPerTonUsd) : "—"}</td>
        </tr>`
        )
        .join("");

      tbody.querySelectorAll("[data-state-row]").forEach((tr) => {
        tr.addEventListener("click", () => {
          const idx = Number(tr.getAttribute("data-state-row"));
          selectStateScope(state.filterStateIdx === idx ? null : idx);
          state.activeTab = "map";
          syncTabButtons();
          updateDashboard();
        });
      });
    }

    function renderActiveTabVisuals() {
      if (state.activeTab === "map") {
        mapInstance.update(data, activePolicyResult, {
          colorMode: state.mapColorMode,
          filterStateIdx: state.filterStateIdx,
          selectedZipIdx: state.selectedZipIdx
        });
        renderMapLegendAndTiers();
        renderZipReceipt();
      } else if (state.activeTab === "objectives") {
        ensureBenchmarks();
        renderDistributionalCard();
        chartsMod.drawParetoChart(el("chart-pareto"), benchmarkSuite, activePolicyResult, state.paretoAxisMode);
        chartsMod.drawTrajectoryChart(
          el("chart-trajectory"),
          activePolicyResult.evaluation,
          baselinePolicyResult ? baselinePolicyResult.evaluation : null,
          activePolicyResult.planDef.shortName,
          optMod.POLICY_PLANS[state.baselineId].shortName,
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
      renderExecutiveTakeaway();
      renderKpis();
      renderActiveTabVisuals();
    }

    function selectStateScope(nextStateIdx) {
      state.filterStateIdx = nextStateIdx;
      el("ctrl-state-filter").value = nextStateIdx === null ? "ALL" : String(nextStateIdx);
      if (nextStateIdx !== null) {
        if (state.coordMode === "standalone_state") {
          state.stateBudgetM = optMod.getDefaultStateBudgetM(data, nextStateIdx);
        }
        // Pick largest-household ZIP in that state if current selected ZIP is outside it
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
      // Start clean from defaults
      Object.assign(state, { ...DEFAULT_STATE, weights: { ...DEFAULT_STATE.weights } });
      state.activePreset = presetId;

      if (presetId === "ma_standalone") {
        const maIdx = stateCodeToIdx.get("MA");
        state.filterStateIdx = maIdx;
        state.coordMode = "standalone_state";
        state.stateBudgetM = 420;
        state.planId = "balanced_compact";
        state.vehicle = "pos_rebate";
        state.tierCount = 5;
        state.baselineId = "equal_budget_flat";
        state.selectedZipIdx = zipCodeToIdx.get("01104") ?? defaultZipIdx;
        state.activeTab = "map";
      } else if (presetId === "il_standalone") {
        const ilIdx = stateCodeToIdx.get("IL");
        state.filterStateIdx = ilIdx;
        state.coordMode = "standalone_state";
        state.stateBudgetM = 550;
        state.planId = "balanced_compact";
        state.vehicle = "pos_rebate";
        state.tierCount = 5;
        state.baselineId = "equal_budget_flat";
        state.selectedZipIdx = zipCodeToIdx.get("60623") ?? defaultZipIdx;
        state.activeTab = "map";
      } else if (presetId === "wv_coal_lmi") {
        const wvIdx = stateCodeToIdx.get("WV");
        state.filterStateIdx = wvIdx;
        state.coordMode = "compact_fmap";
        state.budgetCapB = 15.2;
        state.planId = "balanced_compact";
        state.vehicle = "pos_lmi_finance";
        state.tierCount = 5;
        state.baselineId = "equal_budget_flat";
        state.selectedZipIdx = zipCodeToIdx.get("25301") ?? defaultZipIdx;
        state.activeTab = "map";
      } else if (presetId === "robust_stress") {
        state.filterStateIdx = null;
        state.coordMode = "compact_fmap";
        state.budgetCapB = 15.2;
        state.planId = "behavior_robust";
        state.vehicle = "pos_rebate";
        state.tierCount = 5;
        state.annualReprice = true;
        state.baselineId = "equal_budget_flat";
        state.activeTab = "behavior";
      }

      syncAllControlsToState();
      updateDashboard();
    }

    // Guide & Theme & Reset Controls
    el("btn-toggle-guide").addEventListener("click", () => {
      el("quick-guide-drawer").classList.toggle("hidden");
    });
    el("btn-close-guide").addEventListener("click", () => {
      el("quick-guide-drawer").classList.add("hidden");
    });
    el("btn-theme-toggle").addEventListener("click", () => {
      const root = document.documentElement;
      const currentlyLight = mapMod.isLightTheme();
      root.classList.remove("light", "dark");
      root.classList.add(currentlyLight ? "dark" : "light");
      renderActiveTabVisuals();
    });
    el("btn-reset-all").addEventListener("click", () => {
      applyPreset("national_compact");
    });

    document.querySelectorAll("[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        applyPreset(btn.getAttribute("data-preset"));
      });
    });

    // Primary Control Deck Listeners
    el("ctrl-state-filter").addEventListener("change", (e) => {
      state.activePreset = null;
      const v = e.target.value;
      selectStateScope(v === "ALL" ? null : parseInt(v, 10));
      syncPresetPills();
      updateDashboard();
    });

    el("ctrl-plan").addEventListener("change", (e) => {
      state.activePreset = null;
      state.planId = e.target.value;
      const pDef = optMod.POLICY_PLANS[state.planId];
      if (pDef && pDef.weights) {
        state.weights = { ...pDef.weights };
      }
      if (!pDef.isDynamic && state.coordMode !== "standalone_state") {
        state.coordMode = "uncoordinated_dsire";
        el("ctrl-coord-mode").value = "uncoordinated_dsire";
      } else if (pDef.isDynamic && state.coordMode === "uncoordinated_dsire" && state.filterStateIdx === null) {
        state.coordMode = "compact_fmap";
        el("ctrl-coord-mode").value = "compact_fmap";
      }
      syncAllControlsToState();
      updateDashboard();
    });

    el("ctrl-vehicle").addEventListener("change", (e) => {
      state.activePreset = null;
      state.vehicle = e.target.value;
      syncPresetPills();
      updateDashboard();
    });

    el("ctrl-budget").addEventListener("input", (e) => {
      state.activePreset = null;
      if (isStateStandaloneMode()) {
        state.stateBudgetM = parseFloat(e.target.value);
      } else {
        state.budgetCapB = parseFloat(e.target.value);
      }
      syncPresetPills();
      updateDashboard();
    });

    el("ctrl-coord-mode").addEventListener("change", (e) => {
      state.activePreset = null;
      state.coordMode = e.target.value;
      if (isStateStandaloneMode()) {
        state.stateBudgetM = optMod.getDefaultStateBudgetM(data, state.filterStateIdx);
      }
      syncAllControlsToState();
      updateDashboard();
    });

    el("ctrl-tier-count").addEventListener("change", (e) => {
      state.activePreset = null;
      state.tierCount = parseInt(e.target.value, 10);
      syncPresetPills();
      updateDashboard();
    });

    el("ctrl-behavior").addEventListener("change", (e) => {
      state.activePreset = null;
      state.behaviorId = e.target.value;
      syncPresetPills();
      updateDashboard();
    });

    el("ctrl-baseline").addEventListener("change", (e) => {
      state.activePreset = null;
      state.baselineId = e.target.value;
      syncPresetPills();
      updateDashboard();
    });

    const syncRepriceToggle = (checked) => {
      state.annualReprice = checked;
      el("ctrl-annual-reprice").checked = checked;
      if (el("ctrl-annual-reprice-tab3")) {
        el("ctrl-annual-reprice-tab3").checked = checked;
      }
      stressDirty = true;
      if (state.activeTab === "behavior") {
        renderBehaviorView();
      }
    };

    el("ctrl-annual-reprice").addEventListener("change", (e) => syncRepriceToggle(e.target.checked));
    if (el("ctrl-annual-reprice-tab3")) {
      el("ctrl-annual-reprice-tab3").addEventListener("change", (e) => syncRepriceToggle(e.target.checked));
    }

    if (el("btn-activate-robust")) {
      el("btn-activate-robust").addEventListener("click", () => {
        state.activePreset = null;
        state.planId = "behavior_robust";
        state.annualReprice = true;
        syncAllControlsToState();
        updateDashboard();
      });
    }

    el("btn-reset-state").addEventListener("click", () => {
      state.activePreset = null;
      selectStateScope(null);
      if (state.coordMode === "standalone_state") {
        state.coordMode = "compact_fmap";
        el("ctrl-coord-mode").value = "compact_fmap";
      }
      syncAllControlsToState();
      updateDashboard();
    });

    // Tab Navigation
    ["map", "objectives", "behavior", "states"].forEach((tab) => {
      el(`tab-btn-${tab}`).addEventListener("click", () => {
        state.activeTab = tab;
        syncTabButtons();
        requestAnimationFrame(() => renderActiveTabVisuals());
      });
    });

    // Map Layer & ZIP Search
    el("ctrl-map-layer").addEventListener("change", (e) => {
      state.mapColorMode = e.target.value;
      mapInstance.setColorMode(state.mapColorMode);
      renderMapLegendAndTiers();
    });

    const handleZipSearch = () => {
      const raw = (el("zip-search-input").value || "").trim().replace(/\D/g, "");
      if (!raw) return;
      const padded = raw.padStart(5, "0");
      if (zipCodeToIdx.has(padded)) {
        const zIdx = zipCodeToIdx.get(padded);
        state.selectedZipIdx = zIdx;
        if (state.filterStateIdx !== null && data.zips[zIdx][1] !== state.filterStateIdx) {
          // Switch scope cleanly if user searches a ZIP in another state
          selectStateScope(isStateStandaloneMode() ? data.zips[zIdx][1] : null);
          state.selectedZipIdx = zIdx;
          syncAllControlsToState();
          updateDashboard();
          return;
        }
        mapInstance.setSelectedZip(zIdx);
        renderZipReceipt();
        if (state.activeTab === "behavior") {
          chartsMod.drawHouseholdCurveChart(el("chart-household-curve"), data, state.selectedZipIdx, activePolicyResult);
        }
      } else {
        el("zip-receipt-title").textContent = `ZIP ${padded} not in SunSight sample`;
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

    // Priority Sliders & Mechanics in Tab 2
    ["wCO", "wEG", "wIE", "wRE", "wCE"].forEach((k) => {
      el(`slider-${k}`).addEventListener("input", (e) => {
        state.activePreset = null;
        state.weights[k] = parseInt(e.target.value, 10);
        el(`val-${k}`).textContent = `${state.weights[k]}%`;
        state.planId = "custom";
        el("ctrl-plan").value = "custom";
        syncPresetPills();
        updateDashboard();
      });
    });

    el("ctrl-fed-share").addEventListener("input", (e) => {
      state.activePreset = null;
      state.baseFedShare = parseInt(e.target.value, 10) / 100.0;
      el("val-fed-share").textContent = `${Math.round(state.baseFedShare * 100)}% Fed / ${Math.round((1 - state.baseFedShare) * 100)}% State`;
      syncPresetPills();
      updateDashboard();
    });

    el("ctrl-temporal").addEventListener("change", (e) => {
      state.activePreset = null;
      state.temporalMode = e.target.value;
      syncPresetPills();
      updateDashboard();
    });

    el("ctrl-tariff").addEventListener("input", (e) => {
      state.activePreset = null;
      state.deltaCostUsd = parseInt(e.target.value, 10);
      const sign = state.deltaCostUsd > 0 ? "+" : "";
      el("val-tariff").textContent = state.deltaCostUsd === 0 ? "$0 ($17.5k)" : `${sign}$${state.deltaCostUsd.toLocaleString()}`;
      syncPresetPills();
      updateDashboard();
    });

    el("ctrl-pareto-axis").addEventListener("change", (e) => {
      state.paretoAxisMode = e.target.value;
      ensureBenchmarks();
      chartsMod.drawParetoChart(el("chart-pareto"), benchmarkSuite, activePolicyResult, state.paretoAxisMode);
    });

    el("ctrl-traj-metric").addEventListener("change", (e) => {
      state.trajectoryMetricMode = e.target.value;
      chartsMod.drawTrajectoryChart(
        el("chart-trajectory"),
        activePolicyResult.evaluation,
        baselinePolicyResult ? baselinePolicyResult.evaluation : null,
        activePolicyResult.planDef.shortName,
        optMod.POLICY_PLANS[state.baselineId].shortName,
        state.trajectoryMetricMode
      );
    });

    // State Table Search, Sort & Exports
    if (el("state-table-search")) {
      el("state-table-search").addEventListener("input", (e) => {
        state.stateSearchQuery = e.target.value || "";
        renderStatesTable();
      });
    }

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
      const act = activePolicyResult.evaluation;
      const base = baselinePolicyResult.evaluation;
      const tiersMd = activePolicyResult.tierSummary
        .map((t) => `- **${t.label}**: $${t.nominalUsd.toLocaleString()} per system (${t.zipCount.toLocaleString()} ZIP codes)`)
        .join("\n");

      const brief = [
        `# Solar Incentive Policy Brief — ${act.scopeLabel}`,
        ``,
        `- **Strategy**: ${activePolicyResult.planDef.name}`,
        `- **Delivery Instrument**: ${behMod.DELIVERY_VEHICLES[state.vehicle].name}`,
        `- **Funding & Governance**: ${optMod.COORDINATION_MODES[state.coordMode].name}`,
        `- **Planning Behavior Model**: ${behMod.BEHAVIOR_MODELS[state.behaviorId].analystLabel}`,
        `- **Annual Re-Pricing from Observed Uptake**: ${state.annualReprice ? "Enabled (Protects Fixed Budget)" : "Disabled (Fixed 5-Yr Rates)"}`,
        `- **Comparison Baseline**: ${optMod.POLICY_PLANS[state.baselineId].name}`,
        ``,
        `## 5-Year Projected Outcomes (2027–2031)`,
        ``,
        `| Metric | Selected Policy | Baseline | Difference |`,
        `| :--- | ---: | ---: | ---: |`,
        `| Total 5-Yr Program Spend | ${fmtMoneyAdaptive(act.totalSpendUsd)} | ${fmtMoneyAdaptive(base.totalSpendUsd)} | ${fmtMoneyAdaptive(act.totalSpendUsd - base.totalSpendUsd)} |`,
        `| Non-Solar Ratepayer Bill Impact | $${act.ratepayerBillMonthlyUsd.toFixed(2)}/mo | $${base.ratepayerBillMonthlyUsd.toFixed(2)}/mo | $${(act.ratepayerBillMonthlyUsd - base.ratepayerBillMonthlyUsd).toFixed(2)}/mo |`,
        `| Total Rooftop Installations | ${Math.round(act.newInstalls).toLocaleString()} | ${Math.round(base.newInstalls).toLocaleString()} | ${Math.round(act.newInstalls - base.newInstalls).toLocaleString()} |`,
        `| Program-Caused Installations | +${Math.round(act.additionalInstalls).toLocaleString()} | +${Math.round(base.additionalInstalls).toLocaleString()} | ${Math.round(act.additionalInstalls - base.additionalInstalls).toLocaleString()} |`,
        `| Program Cost per Caused System | $${Math.round(act.costPerAddedInstallUsd).toLocaleString()} | $${Math.round(base.costPerAddedInstallUsd).toLocaleString()} | $${Math.round(act.costPerAddedInstallUsd - base.costPerAddedInstallUsd).toLocaleString()} |`,
        `| Windfall Share (Would Install Anyway) | ${act.windfallDollarPct.toFixed(1)}% | ${base.windfallDollarPct.toFixed(1)}% | ${(act.windfallDollarPct - base.windfallDollarPct).toFixed(1)} pts |`,
        `| 25-Yr Carbon Avoided (Caused) | ${fmtCo2Adaptive(act.additionalLifetimeCo2Mt)} | ${fmtCo2Adaptive(base.additionalLifetimeCo2Mt)} | ${fmtCo2Adaptive(act.additionalLifetimeCo2Mt - base.additionalLifetimeCo2Mt)} |`,
        `| Net Cost per Ton CO2 Avoided | $${Math.round(act.netCostPerAddTonUsd)}/t | $${Math.round(base.netCostPerAddTonUsd)}/t | $${Math.round(act.netCostPerAddTonUsd - base.netCostPerAddTonUsd)}/t |`,
        `| Lower-Income (<$75k) Dollar Share | ${act.lmiSpendSharePct.toFixed(1)}% | ${base.lmiSpendSharePct.toFixed(1)}% | ${(act.lmiSpendSharePct - base.lmiSpendSharePct).toFixed(1)} pts |`,
        ``,
        `## Active Statutory Tier Schedule`,
        tiersMd,
        ``,
        `*Generated by Solar Incentive Policy Planner (UMass Amherst SOLAR Lab · SunSight Data).*`
      ].join("\n");

      downloadFile(`solar_policy_brief_${act.scopeCode.toLowerCase()}_${state.planId}.md`, brief, "text/markdown;charset=utf-8;");
    });

    el("btn-export-states").addEventListener("click", () => {
      const headers = [
        "StateCode",
        "StateName",
        "ZIPCount",
        "AvgIncentiveUSD",
        "FederalSharePct",
        "FedSpend5Yr_MillionsUSD",
        "StateUtilitySpend5Yr_MillionsUSD",
        "NonSolarBillImpact_MonthlyUSD",
        "TotalNewInstalls5Yr",
        "ProgramCausedInstalls5Yr",
        "CostPerCausedInstallUSD",
        "WindfallDollarSharePct",
        "LMISharePct",
        "InducedLifetimeCO2_Mt",
        "NetCostPerTonCO2_USD"
      ];
      const lines = [headers.join(",")];
      activePolicyResult.evaluation.stateBreakdown.forEach((r) => {
        lines.push(
          [
            r.code,
            `"${r.name}"`,
            r.zipCount,
            Math.round(r.avgIncentiveUsd),
            r.fmapSharePct.toFixed(1),
            r.fedSpendM.toFixed(2),
            r.stateSpendM.toFixed(2),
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
      downloadFile(`solar_50state_ledger_${state.planId}.csv`, lines.join("\n"), "text/csv;charset=utf-8;");
    });

    el("btn-export-zips").addEventListener("click", () => {
      const headers = [
        "ZIP",
        "State",
        "TierIndex",
        "FederalIncentiveUSD",
        "StateUtilityIncentiveUSD",
        "TotalIncentiveUSD",
        "ProjectedInstalls5Yr",
        "ProgramCausedInstalls5Yr",
        "WindfallSharePct",
        "GridCO2_kgMWh",
        "MedianIncomeUSD",
        "ElecRate_USDkWh"
      ];
      const lines = [headers.join(",")];
      const Z = data.zips.length;
      for (let i = 0; i < Z; i++) {
        const z = data.zips[i];
        if (state.filterStateIdx !== null && z[1] !== state.filterStateIdx) continue;
        const fed = Math.round(activePolicyResult.fedSchedule[i]);
        const stSub = Math.round(activePolicyResult.stateSchedule[i]);
        lines.push(
          [
            String(z[0]).padStart(5, "0"),
            data.states[z[1]].code,
            activePolicyResult.tierIndexPerZip[i],
            fed,
            stSub,
            fed + stSub,
            activePolicyResult.evaluation.zipInstalls[i].toFixed(1),
            activePolicyResult.evaluation.zipAdditionalInstalls[i].toFixed(1),
            activePolicyResult.evaluation.zipWindfallPct[i].toFixed(1),
            z[5],
            z[10],
            z[14]
          ].join(",")
        );
      }
      const scope = state.filterStateIdx !== null ? data.states[state.filterStateIdx].code.toLowerCase() : "national";
      downloadFile(`solar_zip_schedule_${scope}_${state.planId}.csv`, lines.join("\n"), "text/csv;charset=utf-8;");
    });

    const observer = new MutationObserver(() => renderActiveTabVisuals());
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    window.addEventListener("resize", () => renderActiveTabVisuals());
    window.addEventListener("themechange", () => renderActiveTabVisuals());

    syncAllControlsToState();
    updateDashboard();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initApp);
  } else {
    initApp();
  }
})(typeof window !== "undefined" ? window : globalThis);
