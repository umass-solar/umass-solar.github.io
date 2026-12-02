/**
 * src/models/optimizer.js
 * -----------------------------------------------------------------------------
 * Dynamic Budget-Constrained Incentive Optimizer, Behavior-Robust (All-Model
 * Hedge) Solver, Standalone State/Utility & Federal-State Cost-Share Modes,
 * K-Tier Statutory Discretization, and Annual Re-Pricing Stress Tester.
 */

(function (global) {
  "use strict";

  const CANDIDATE_LEVELS = [0, 1250, 2500, 4000, 5250, 6750, 8250, 9750, 11250];
  const ALL_BEH_IDS = ["B1", "B2", "B3", "B4", "B5"];

  const COORDINATION_MODES = {
    compact_fmap: {
      id: "compact_fmap",
      name: "Federal-State Cost-Share (Need-Based Match)",
      shortName: "Fed-State Cost-Share",
      desc: "Coordinated program where federal cost-share steps up (up to 90%) for lower-income, higher-carbon states while wealthier states co-fund more."
    },
    standalone_state: {
      id: "standalone_state",
      name: "Standalone State / Utility Program ($0 Federal)",
      shortName: "Standalone State/Utility",
      desc: "100% state or utility ratepayer-funded program with $0 federal residential tax credit (e.g., MA SMART, IL Shines, or utility rebate rider)."
    },
    equal_match: {
      id: "equal_match",
      name: "Uniform Federal-State Percentage Split",
      shortName: "Uniform Fed-State Split",
      desc: "Coordinated program applying the same federal/state funding percentage across all jurisdictions."
    },
    uncoordinated_dsire: {
      id: "uncoordinated_dsire",
      name: "Federal Only + Existing State Incentives",
      shortName: "Fed + Existing State",
      desc: "Federal subsidy layered onto static historical state DSIRE incentives without cost-share coordination."
    }
  };

  const POLICY_PLANS = {
    balanced_compact: {
      id: "balanced_compact",
      name: "Balanced: Affordability, Carbon & Equity",
      shortName: "Balanced Targeted",
      category: "Targeted Schedule",
      isDynamic: true,
      isRobust: false,
      weights: { wCO: 85, wEG: 35, wIE: 80, wRE: 80, wCE: 75 },
      tagline: "Recommended: Balances avoided carbon, lower-income access, and low windfall cost within a fixed budget."
    },
    behavior_robust: {
      id: "behavior_robust",
      name: "Behavior-Robust (Hedged Across All 5 Models)",
      shortName: "Behavior-Robust",
      category: "Targeted Schedule",
      isDynamic: true,
      isRobust: true,
      weights: { wCO: 85, wEG: 35, wIE: 80, wRE: 80, wCE: 75 },
      tagline: "Synthesizes a schedule that performs reliably across all 5 household behavior models when true post-2025 response is uncertain."
    },
    carbon_max: {
      id: "carbon_max",
      name: "Carbon-Efficient Siting (Max CO2 Avoided/$)",
      shortName: "Carbon-Efficient",
      category: "Targeted Schedule",
      isDynamic: true,
      isRobust: false,
      weights: { wCO: 100, wEG: 0, wIE: 0, wRE: 0, wCE: 85 },
      tagline: "Concentrates rebates in higher-emissions grid regions with highest marginal carbon avoided per dollar."
    },
    equity_first: {
      id: "equity_first",
      name: "Equitable Access (Low-Income & Underserved Priority)",
      shortName: "Equitable Access",
      category: "Targeted Schedule",
      isDynamic: true,
      isRobust: false,
      weights: { wCO: 25, wEG: 10, wIE: 100, wRE: 100, wCE: 65 },
      tagline: "Prioritizes lower-income and historically underserved communities to close adoption gaps."
    },
    energy_max: {
      id: "energy_max",
      name: "Clean Power Max (Max Solar kWh/$)",
      shortName: "Clean Power Max",
      category: "Targeted Schedule",
      isDynamic: true,
      isRobust: false,
      weights: { wCO: 0, wEG: 100, wIE: 0, wRE: 0, wCE: 80 },
      tagline: "Targets high-sunlight, price-responsive areas to maximize clean electricity per program dollar."
    },
    equal_budget_flat: {
      id: "equal_budget_flat",
      name: "Untargeted Flat Subsidy (Equal Budget)",
      shortName: "Equal-Budget Flat",
      category: "Untargeted Benchmark",
      isDynamic: true,
      isFlatBudgetMatched: true,
      weights: { wCO: 25, wEG: 25, wIE: 25, wRE: 25, wCE: 25 },
      tagline: "Spends the exact same fixed budget as an untargeted flat rebate across every eligible ZIP code."
    },
    status_quo_0: {
      id: "status_quo_0",
      name: "Post-2025 Status Quo ($0 New Federal)",
      shortName: "Post-2025 Status Quo",
      category: "Untargeted Benchmark",
      isDynamic: false,
      flatFedUsd: 0,
      weights: { wCO: 0, wEG: 0, wIE: 0, wRE: 0, wCE: 100 },
      tagline: "Post-2025 baseline after the 30% federal homeowner credit expired; only existing state programs remain."
    },
    paper3_flat_23: {
      id: "paper3_flat_23",
      name: "Moderate Flat Subsidy ($4,000 / ~23%)",
      shortName: "Flat $4,000 (~23%)",
      category: "Untargeted Benchmark",
      isDynamic: false,
      flatFedUsd: 4000,
      weights: { wCO: 25, wEG: 25, wIE: 25, wRE: 25, wCE: 50 },
      tagline: "Uniform $4,000 per-system subsidy benchmark (diminishing-returns inflection point in Sigrist et al. 2026)."
    },
    legacy_30: {
      id: "legacy_30",
      name: "Pre-2026 Legacy 30% Credit ($5,250 Flat)",
      shortName: "Pre-2026 30% ($5,250)",
      category: "Untargeted Benchmark",
      isDynamic: false,
      flatFedUsd: 5250,
      weights: { wCO: 25, wEG: 25, wIE: 25, wRE: 25, wCE: 20 },
      tagline: "Historical uniform 30% ($5,250) per-system subsidy across all ZIP codes."
    },
    custom: {
      id: "custom",
      name: "Custom Priority Mix",
      shortName: "Custom Plan",
      category: "Targeted Schedule",
      isDynamic: true,
      isRobust: false,
      weights: { wCO: 70, wEG: 40, wIE: 70, wRE: 70, wCE: 70 },
      tagline: "Analyst-configured priority weights under your chosen fixed budget and schedule rules."
    }
  };

  function computeStateFedShares(data, coordMode, baseFedShare) {
    const base = typeof baseFedShare === "number" ? baseFedShare : 0.70;
    const medNat = data.meta.nationalMedianZipIncome;
    return data.states.map((st) => {
      if (coordMode === "standalone_state") {
        return 0.0;
      }
      if (coordMode === "uncoordinated_dsire") {
        return 1.0;
      }
      if (coordMode === "equal_match") {
        return Math.max(0.20, Math.min(0.95, base));
      }
      // compact_fmap: Need-based Federal-State cost-share
      const incAdj = 0.11 * ((medNat - st.medianIncome) / 38000);
      const fossilIndex = st.coalProp + 0.55 * st.gasProp;
      const carbonAdj = 0.09 * (fossilIndex - 0.42);
      return Math.max(0.48, Math.min(0.92, base + incAdj + carbonAdj));
    });
  }

  /**
   * Default realistic 5-year standalone state/utility budget ($ Millions) when a user switches
   * to Standalone State/Utility mode for a single state (scaled to households & retail rates).
   */
  function getDefaultStateBudgetM(data, stateIdx) {
    if (typeof stateIdx !== "number" || stateIdx < 0 || stateIdx >= data.states.length) return 350;
    const st = data.states[stateIdx];
    if (st.code === "MA") return 420;
    if (st.code === "IL") return 550;
    if (st.code === "WV") return 95;
    if (st.code === "CA") return 1400;
    if (st.code === "NY") return 750;
    let hh = 0;
    for (let i = 0; i < data.zips.length; i++) {
      if (data.zips[i][1] === stateIdx) hh += data.zips[i][9];
    }
    // ~$155 per household over 5 years (~$2.60/mo), snapped cleanly
    const estM = Math.max(25, Math.min(1800, (hh * 155) / 1e6));
    return Math.round(estM / 10) * 10;
  }

  // Multi-entry LRU cache (keeps up to 12 response surfaces so B1..B5 & Robust switches are < 3 ms)
  const _gridCache = new Map();
  const _zeroCache = new Map();

  function ensureCandidateGrid(data, stateFedShares, coordMode, simParams) {
    const beh = global.SunSightBehavior;
    const key = [
      simParams.behaviorId,
      simParams.vehicle,
      coordMode,
      (simParams.baseFedShare || 0.7).toFixed(2),
      simParams.temporalMode,
      simParams.deltaCostUsd || 0
    ].join("|");

    const Z = data.zips.length;
    const M = CANDIDATE_LEVELS.length;

    let buffers = _gridCache.get(key);
    if (!buffers) {
      if (_gridCache.size >= 12) {
        const oldestKey = _gridCache.keys().next().value;
        _gridCache.delete(oldestKey);
      }
      buffers = {
        installs: new Float32Array(Z * M),
        lmiInstalls: new Float32Array(Z * M),
        fedSpend: new Float32Array(Z * M),
        stateSpend: new Float32Array(Z * M)
      };
      beh.evaluateCandidateGrid(data, CANDIDATE_LEVELS, stateFedShares, coordMode, simParams, buffers);
      _gridCache.set(key, buffers);
    }

    const zeroKey = [simParams.behaviorId, simParams.vehicle, simParams.temporalMode, simParams.deltaCostUsd || 0].join("|");
    let zeroBaselineInstalls = _zeroCache.get(zeroKey);
    if (!zeroBaselineInstalls) {
      zeroBaselineInstalls = new Float32Array(Z);
      const stRefs = beh.getStateRefs(data.states);
      for (let i = 0; i < Z; i++) {
        const z = data.zips[i];
        const sim0 = beh.simulateZip5Year(z, data.states[z[1]], 0, 0, simParams, stRefs[z[1]]);
        zeroBaselineInstalls[i] = sim0.newInstalls;
      }
      _zeroCache.set(zeroKey, zeroBaselineInstalls);
    }

    return { buffers, zeroBaselineInstalls };
  }

  // Objective factors cached for National (key = -1) and per-state standalone scope (key = stateIdx)
  const _zipObjFactorCache = new Map();
  function getZipObjectiveFactors(data, scopeStateIdx) {
    const cacheKey = typeof scopeStateIdx === "number" && scopeStateIdx >= 0 ? scopeStateIdx : -1;
    if (_zipObjFactorCache.has(cacheKey)) {
      return _zipObjFactorCache.get(cacheKey);
    }

    const zips = data.zips;
    const Z = zips.length;
    const stThresh = global.SunSightObjectives.getStateEquityThresholds(data);

    let medInc = data.meta.nationalMedianZipIncome;
    let medBlack = data.meta.nationalMedianBlackProp;
    let avgCo2 = 5.6;
    let avgSun = 1200.0;

    if (cacheKey >= 0) {
      medInc = stThresh[cacheKey].medInc;
      medBlack = stThresh[cacheKey].medBlk;
      let sumCo2 = 0, sumSun = 0, cnt = 0;
      for (let i = 0; i < Z; i++) {
        if (zips[i][1] === cacheKey) {
          sumCo2 += zips[i][6];
          sumSun += zips[i][4];
          cnt++;
        }
      }
      if (cnt > 0) {
        avgCo2 = Math.max(1.5, sumCo2 / cnt);
        avgSun = Math.max(700, sumSun / cnt);
      }
    }

    const co = new Float32Array(Z);
    const eg = new Float32Array(Z);
    const ie = new Float32Array(Z);
    const re = new Float32Array(Z);

    for (let i = 0; i < Z; i++) {
      const z = zips[i];
      co[i] = z[6] / avgCo2;
      eg[i] = z[4] / avgSun;

      const inc = z[10];
      if (inc <= medInc) {
        const depth = Math.min(1.0, (medInc - inc) / 36000.0);
        ie[i] = 1.35 + 1.05 * depth;
      } else {
        const excess = Math.min(1.0, (inc - medInc) / 65000.0);
        ie[i] = Math.max(0.06, 0.42 - 0.36 * excess);
      }

      const blk = z[11];
      const hisp = z[12];
      if (blk >= medBlack) {
        const bDepth = Math.min(1.0, (blk - medBlack) / 0.28);
        re[i] = 1.40 + 1.05 * bDepth;
      } else {
        re[i] = 0.22 + 0.38 * Math.min(1.0, hisp / 0.35);
      }
    }

    const res = { co, eg, ie, re };
    _zipObjFactorCache.set(cacheKey, res);
    return res;
  }

  function assignZipDollar(fedSchedule, stateSchedule, i, stIdx, totUsd, coordMode, stateFedShares, data) {
    if (coordMode === "uncoordinated_dsire") {
      fedSchedule[i] = totUsd;
      stateSchedule[i] = data.states[stIdx].stateIncentive;
    } else if (coordMode === "standalone_state") {
      fedSchedule[i] = 0;
      stateSchedule[i] = totUsd;
    } else {
      fedSchedule[i] = Math.round(totUsd * stateFedShares[stIdx]);
      stateSchedule[i] = totUsd - fedSchedule[i];
    }
  }

  /**
   * Solve optimal or benchmark ZIP-level incentive schedule.
   * Supports both National scope and Single-State Standalone scope!
   */
  function solvePolicyPlan(data, config) {
    const planDef = POLICY_PLANS[config.planId] || POLICY_PLANS.balanced_compact;
    const coordMode = config.coordMode || "compact_fmap";
    const baseFedShare = typeof config.baseFedShare === "number" ? config.baseFedShare : 0.70;
    const stateFedShares = computeStateFedShares(data, coordMode, baseFedShare);

    const hasStateFilter = typeof config.filterStateIdx === "number" && config.filterStateIdx >= 0;
    const isStateStandalone = hasStateFilter && coordMode === "standalone_state";

    const simParams = {
      behaviorId: config.behaviorId || "B2",
      vehicle: config.vehicle || "pos_rebate",
      temporalMode: config.temporalMode || "constant",
      deltaCostUsd: config.deltaCostUsd || 0,
      baseFedShare
    };

    const { buffers, zeroBaselineInstalls } = ensureCandidateGrid(data, stateFedShares, coordMode, simParams);
    const Z = data.zips.length;
    const M = CANDIDATE_LEVELS.length;

    const fedSchedule = new Float32Array(Z);
    const stateSchedule = new Float32Array(Z);
    const tierIndexPerZip = new Uint8Array(Z);
    let tierSummary = [];

    // Helper: is ZIP i inside the optimization budget scope?
    const inOptScope = (i) => !isStateStandalone || data.zips[i][1] === config.filterStateIdx;
    let scopeZipCount = 0;
    for (let i = 0; i < Z; i++) {
      if (inOptScope(i)) scopeZipCount++;
    }

    // Case A: Fixed Statutory Benchmark Plans ($0 Status Quo, $4,000 Flat, $5,250 Legacy 30%)
    if (!planDef.isDynamic) {
      const flatNominal = planDef.flatFedUsd || 0;
      for (let i = 0; i < Z; i++) {
        if (!inOptScope(i)) {
          fedSchedule[i] = 0;
          stateSchedule[i] = 0;
          tierIndexPerZip[i] = 0;
          continue;
        }
        const stIdx = data.zips[i][1];
        const dsire = data.states[stIdx].stateIncentive;
        if (flatNominal === 0) {
          // Post-2025 Status Quo: existing state DSIRE incentive remains
          fedSchedule[i] = 0;
          stateSchedule[i] = dsire;
        } else if (coordMode === "standalone_state") {
          fedSchedule[i] = 0;
          stateSchedule[i] = flatNominal;
        } else if (coordMode === "uncoordinated_dsire") {
          fedSchedule[i] = flatNominal;
          stateSchedule[i] = dsire;
        } else {
          fedSchedule[i] = Math.round(flatNominal * stateFedShares[stIdx]);
          stateSchedule[i] = flatNominal - fedSchedule[i];
        }
        tierIndexPerZip[i] = flatNominal > 0 || dsire > 0 ? 1 : 0;
      }
      tierSummary = [
        {
          tier: 1,
          label: flatNominal > 0 ? "Uniform Flat Rate" : "Existing State Programs Only ($0 Fed)",
          nominalUsd: flatNominal,
          zipCount: scopeZipCount
        }
      ];
    } else {
      // Case B: Budget-Constrained Plans (Targeted Multi-Objective, Behavior-Robust, or Equal-Budget Flat)
      const w = config.weights || planDef.weights;
      const wSum = Math.max(1e-6, (w.wCO || 0) + (w.wEG || 0) + (w.wIE || 0) + (w.wRE || 0));
      const nCO = (w.wCO || 0) / wSum;
      const nEG = (w.wEG || 0) / wSum;
      const nIE = (w.wIE || 0) / wSum;
      const nRE = (w.wRE || 0) / wSum;
      const ceStrength = Math.max(0, Math.min(1, (w.wCE !== undefined ? w.wCE : 75) / 100));

      const targetBudgetUsd = isStateStandalone
        ? Math.max(5, config.stateBudgetM || getDefaultStateBudgetM(data, config.filterStateIdx)) * 1e6
        : Math.max(0.5, config.budgetCapB || 15.2) * 1e9;

      const effectiveTierCount = planDef.isFlatBudgetMatched
        ? 1
        : config.tierCount !== undefined
        ? config.tierCount
        : 5;

      const instArr = buffers.installs;
      const lmiArr = buffers.lmiInstalls;
      const fedArr = buffers.fedSpend;
      const stArr = buffers.stateSpend;

      // Subcase B1: K = 1 (Untargeted Flat Subsidy calibrated to exact same fixed budget!)
      if (effectiveTierCount === 1) {
        const levelSpends = new Float64Array(M);
        for (let m = 0; m < M; m++) {
          let sp = 0;
          for (let i = 0; i < Z; i++) {
            if (!inOptScope(i)) continue;
            const idx = i * M + m;
            sp += fedArr[idx] + stArr[idx];
          }
          levelSpends[m] = sp;
        }
        let flatNominal = CANDIDATE_LEVELS[M - 1];
        if (targetBudgetUsd <= levelSpends[0]) {
          flatNominal = 0;
        } else {
          for (let m = 1; m < M; m++) {
            if (levelSpends[m] >= targetBudgetUsd) {
              const frac = (targetBudgetUsd - levelSpends[m - 1]) / Math.max(1, levelSpends[m] - levelSpends[m - 1]);
              flatNominal = Math.round((CANDIDATE_LEVELS[m - 1] + frac * (CANDIDATE_LEVELS[m] - CANDIDATE_LEVELS[m - 1])) / 50) * 50;
              break;
            }
          }
        }
        for (let i = 0; i < Z; i++) {
          if (!inOptScope(i)) {
            fedSchedule[i] = 0;
            stateSchedule[i] = 0;
            tierIndexPerZip[i] = 0;
            continue;
          }
          const stIdx = data.zips[i][1];
          assignZipDollar(fedSchedule, stateSchedule, i, stIdx, flatNominal, coordMode, stateFedShares, data);
          tierIndexPerZip[i] = flatNominal > 0 ? 1 : 0;
        }
        tierSummary = [
          {
            tier: 1,
            label: "Equal-Budget Flat Rate (Untargeted)",
            nominalUsd: flatNominal,
            zipCount: scopeZipCount
          }
        ];
      } else {
        // Subcase B2: Targeted Schedule (Single-Model Optimal OR Behavior-Robust Minimax/Ensemble Hedge)
        const factors = getZipObjectiveFactors(data, isStateStandalone ? config.filterStateIdx : -1);
        const valGrid = new Float32Array(Z * M);
        const costGrid = new Float32Array(Z * M);
        const levelPenalty = CANDIDATE_LEVELS.map((lvl) => 1.0 - 0.16 * ceStrength * Math.pow(lvl / 11250, 1.6));

        let baseFixedSpend = 0;

        if (planDef.isRobust) {
          // Behavior-Robust Synthesis: evaluate normalized societal return across ALL 5 models (B1..B5)
          // and blend average return (55%) + worst-case model return (45%) so no single behavioral blind spot fails!
          const modelGrids = ALL_BEH_IDS.map((bId) => {
            const g = ensureCandidateGrid(data, stateFedShares, coordMode, { ...simParams, behaviorId: bId }).buffers;
            // Compute total max incremental value scale under bId so all 5 models have equal voice
            let totScale = 0;
            for (let i = 0; i < Z; i++) {
              if (!inOptScope(i)) continue;
              const bIdx = i * M;
              totScale += Math.max(0, g.installs[bIdx + (M - 1)] - g.installs[bIdx]);
            }
            return { g, invScale: 1.0 / Math.max(1.0, totScale / 1000.0) };
          });

          for (let i = 0; i < Z; i++) {
            const baseIdx = i * M;
            if (!inOptScope(i)) continue;

            const c0Active = fedArr[baseIdx] + stArr[baseIdx];
            baseFixedSpend += c0Active;

            const zipScoreMult =
              nCO * factors.co[i] +
              nEG * factors.eg[i] +
              nIE * factors.ie[i] +
              nRE * factors.re[i];

            for (let m = 1; m < M; m++) {
              const idx = baseIdx + m;
              let sumNormVal = 0;
              let minNormVal = Infinity;

              for (let k = 0; k < 5; k++) {
                const { g, invScale } = modelGrids[k];
                const n0 = g.installs[baseIdx];
                const lmi0 = g.lmiInstalls[baseIdx];
                const dN = Math.max(0, g.installs[idx] - n0);
                const dLmi = Math.max(0, g.lmiInstalls[idx] - lmi0);
                const lmiBonus = nIE * 0.65 * dLmi;
                const infraLeak = n0 * CANDIDATE_LEVELS[m] * 0.000035 * ceStrength;
                const rawV = Math.max(0, (dN * zipScoreMult + lmiBonus) * levelPenalty[m] - infraLeak) * invScale;
                sumNormVal += rawV;
                if (rawV < minNormVal) minNormVal = rawV;
              }

              valGrid[idx] = 0.55 * (sumNormVal / 5.0) + 0.45 * minNormVal;
              // Budget constraint calibrated to active planning view so budget cap holds cleanly
              costGrid[idx] = Math.max(0, fedArr[idx] + stArr[idx] - c0Active);
            }
          }
        } else {
          // Standard single-model optimization
          for (let i = 0; i < Z; i++) {
            const baseIdx = i * M;
            if (!inOptScope(i)) continue;

            const n0 = instArr[baseIdx];
            const lmi0 = lmiArr[baseIdx];
            const c0 = fedArr[baseIdx] + stArr[baseIdx];
            baseFixedSpend += c0;

            const zipScoreMult =
              nCO * factors.co[i] +
              nEG * factors.eg[i] +
              nIE * factors.ie[i] +
              nRE * factors.re[i];

            for (let m = 1; m < M; m++) {
              const idx = baseIdx + m;
              const dN = Math.max(0, instArr[idx] - n0);
              const dLmi = Math.max(0, lmiArr[idx] - lmi0);
              const dCost = Math.max(0, fedArr[idx] + stArr[idx] - c0);
              const lmiHouseholdBonus = nIE * 0.65 * dLmi;
              const infraLeakCost = n0 * CANDIDATE_LEVELS[m] * 0.000035 * ceStrength;

              valGrid[idx] = Math.max(0, (dN * zipScoreMult + lmiHouseholdBonus) * levelPenalty[m] - infraLeakCost);
              costGrid[idx] = dCost;
            }
          }
        }

        const incrementalBudget = Math.max(0, targetBudgetUsd - baseFixedSpend);
        const chosenIdx = new Uint8Array(Z);

        // Lagrangian shadow-price bisection
        let lo = 0.0;
        let hi = 1e-5;
        for (let expand = 0; expand < 16; expand++) {
          let sp = 0;
          for (let i = 0; i < Z; i++) {
            if (!inOptScope(i)) continue;
            const b = i * M;
            let bestM = 0;
            let bestNet = 0;
            for (let m = 1; m < M; m++) {
              const net = valGrid[b + m] - hi * costGrid[b + m];
              if (net > bestNet) {
                bestNet = net;
                bestM = m;
              }
            }
            sp += costGrid[b + bestM];
          }
          if (sp <= incrementalBudget) break;
          hi *= 4.0;
        }

        for (let iter = 0; iter < 24; iter++) {
          const mid = 0.5 * (lo + hi);
          let sp = 0;
          for (let i = 0; i < Z; i++) {
            if (!inOptScope(i)) continue;
            const b = i * M;
            let bestM = 0;
            let bestNet = 0;
            for (let m = 1; m < M; m++) {
              const net = valGrid[b + m] - mid * costGrid[b + m];
              if (net > bestNet) {
                bestNet = net;
                bestM = m;
              }
            }
            chosenIdx[i] = bestM;
            sp += costGrid[b + bestM];
          }
          if (sp > incrementalBudget) lo = mid;
          else hi = mid;
        }

        // Discretize into K simple statutory tiers (e.g., K = 3 or K = 5) with guaranteed non-empty distinct brackets
        if (effectiveTierCount > 1 && effectiveTierCount < M) {
          const posTiers = effectiveTierCount - 1;
          // Rank all positive-incentive ZIPs by (chosenIdx, marginal societal score) so quantile buckets are balanced
          const posZips = [];
          for (let i = 0; i < Z; i++) {
            if (inOptScope(i) && chosenIdx[i] > 0) {
              const b = i * M;
              const m = chosenIdx[i];
              const tieScore = valGrid[b + m] / Math.max(1.0, costGrid[b + m]);
              posZips.push({ i, rawUsd: CANDIDATE_LEVELS[m], rankKey: m * 1e6 + Math.min(999999, tieScore * 1e7) });
            }
          }
          posZips.sort((a, b) => a.rankKey - b.rankKey);

          const assignedTier = new Uint8Array(Z);
          const rawTierSums = new Float64Array(effectiveTierCount);
          const rawTierCnts = new Int32Array(effectiveTierCount);

          for (let idxPos = 0; idxPos < posZips.length; idxPos++) {
            const item = posZips[idxPos];
            const t = Math.min(posTiers, 1 + Math.floor((idxPos * posTiers) / Math.max(1, posZips.length)));
            assignedTier[item.i] = t;
            rawTierSums[t] += item.rawUsd;
            rawTierCnts[t] += 1;
          }

          const bracketDollars = [0];
          for (let t = 1; t <= posTiers; t++) {
            const meanUsd = rawTierCnts[t] > 0 ? rawTierSums[t] / rawTierCnts[t] : t * (9000 / posTiers);
            bracketDollars.push(Math.max(bracketDollars[t - 1] + 600, meanUsd));
          }

          const estimateBracketSpend = (scale) => {
            let sp = 0;
            for (let i = 0; i < Z; i++) {
              if (!inOptScope(i)) continue;
              const t = assignedTier[i];
              const usd = t === 0 ? 0 : Math.min(11250, Math.max(400, Math.round((bracketDollars[t] * scale) / 100) * 100));
              const b = i * M;
              if (usd <= 0) {
                sp += fedArr[b] + stArr[b];
              } else {
                let mHi = M - 1;
                for (let m = 1; m < M; m++) {
                  if (CANDIDATE_LEVELS[m] >= usd) {
                    mHi = m;
                    break;
                  }
                }
                const mLo = mHi - 1;
                const wFrac = (usd - CANDIDATE_LEVELS[mLo]) / (CANDIDATE_LEVELS[mHi] - CANDIDATE_LEVELS[mLo]);
                const spLo = fedArr[b + mLo] + stArr[b + mLo];
                const spHi = fedArr[b + mHi] + stArr[b + mHi];
                sp += spLo + wFrac * (spHi - spLo);
              }
            }
            return sp;
          };

          let sLo = 0.15, sHi = 2.10;
          for (let it = 0; it < 16; it++) {
            const sMid = 0.5 * (sLo + sHi);
            if (estimateBracketSpend(sMid) > targetBudgetUsd) sHi = sMid;
            else sLo = sMid;
          }
          const finalScale = 0.5 * (sLo + sHi);
          const finalTierUsd = bracketDollars.map((d, idx) =>
            idx === 0 ? 0 : Math.min(11200, Math.max(400, Math.round((d * finalScale) / 100) * 100))
          );
          // Guarantee strictly separated statutory tier amounts
          for (let t = 2; t <= posTiers; t++) {
            if (finalTierUsd[t] <= finalTierUsd[t - 1]) {
              finalTierUsd[t] = Math.min(11400, finalTierUsd[t - 1] + 400);
            }
          }
          for (let t = posTiers - 1; t >= 1; t--) {
            if (finalTierUsd[t] >= finalTierUsd[t + 1]) {
              finalTierUsd[t] = Math.max(300, finalTierUsd[t + 1] - 400);
            }
          }

          const tierCounts = new Int32Array(effectiveTierCount);
          const tierNames =
            effectiveTierCount === 3
              ? ["Tier 0 (None)", "Tier 1 (Standard)", "Tier 2 (Priority)"]
              : effectiveTierCount === 5
              ? ["Tier 0 (None)", "Tier 1 (Entry)", "Tier 2 (Standard)", "Tier 3 (High)", "Tier 4 (Top)"]
              : Array.from({ length: effectiveTierCount }, (_, idx) => (idx === 0 ? "Tier 0 ($0)" : `Tier ${idx}`));

          for (let i = 0; i < Z; i++) {
            if (!inOptScope(i)) {
              fedSchedule[i] = 0;
              stateSchedule[i] = 0;
              tierIndexPerZip[i] = 0;
              continue;
            }
            const t = assignedTier[i];
            const totUsd = finalTierUsd[t];
            const stIdx = data.zips[i][1];
            tierIndexPerZip[i] = t;
            tierCounts[t] += 1;
            assignZipDollar(fedSchedule, stateSchedule, i, stIdx, totUsd, coordMode, stateFedShares, data);
          }

          tierSummary = finalTierUsd.map((usd, t) => ({
            tier: t,
            label: tierNames[t],
            nominalUsd: usd,
            zipCount: tierCounts[t]
          }));
        } else {
          // Fine-Grained 9-Band Schedule
          const levelCounts = new Int32Array(M);
          for (let i = 0; i < Z; i++) {
            if (!inOptScope(i)) {
              fedSchedule[i] = 0;
              stateSchedule[i] = 0;
              tierIndexPerZip[i] = 0;
              continue;
            }
            const m = chosenIdx[i];
            const totUsd = CANDIDATE_LEVELS[m];
            const stIdx = data.zips[i][1];
            tierIndexPerZip[i] = m;
            levelCounts[m] += 1;
            assignZipDollar(fedSchedule, stateSchedule, i, stIdx, totUsd, coordMode, stateFedShares, data);
          }
          tierSummary = CANDIDATE_LEVELS.map((usd, m) => ({
            tier: m,
            label: m === 0 ? "Band 0: Self-Sustaining ($0)" : `Band ${m}: $${usd.toLocaleString()}`,
            nominalUsd: usd,
            zipCount: levelCounts[m]
          })).filter((row) => row.zipCount > 0);
        }
      }
    }

    const evaluation = global.SunSightObjectives.evaluatePolicySchedule(
      data,
      fedSchedule,
      stateSchedule,
      stateFedShares,
      simParams,
      zeroBaselineInstalls,
      hasStateFilter ? config.filterStateIdx : null
    );

    return {
      planDef,
      coordMode,
      isStateStandalone,
      stateFedShares,
      simParams,
      fedSchedule,
      stateSchedule,
      tierIndexPerZip,
      tierSummary,
      zeroBaselineInstalls,
      evaluation
    };
  }

  /**
   * Cross-Behavior 5-Model Stress Test with Optional Annual Re-Pricing from Observed Uptake!
   * Directly implements Sloan Research Question 3 & Aim 3:
   *   - Evaluates the active schedule across all 5 behavioral models (B1..B5).
   *   - When annualReprice = true (and the plan has a fixed budget target), observes Year-1
   *     uptake under true model bId and re-scales Years 2-5 tier rates so total 5-year spend
   *     stays protected within the fixed budget!
   *   - Also reports lockedSpendUsd (what would happen WITHOUT annual re-pricing) to show budget protection.
   */
  function stressTestAcrossBehaviors(data, policyResult, filterStateIdx, annualReprice) {
    const behMod = global.SunSightBehavior;
    const obj = global.SunSightObjectives;
    const hasFilter = typeof filterStateIdx === "number" && filterStateIdx >= 0;
    const targetBudgetUsd = policyResult.evaluation.totalSpendUsd;
    const canReprice = Boolean(annualReprice) && policyResult.planDef.isDynamic && targetBudgetUsd > 1e6;

    return ALL_BEH_IDS.map((bId) => {
      const baseTestParams = {
        behaviorId: bId,
        vehicle: policyResult.simParams.vehicle,
        temporalMode: policyResult.simParams.temporalMode,
        deltaCostUsd: policyResult.simParams.deltaCostUsd,
        baseFedShare: policyResult.simParams.baseFedShare
      };

      const { buffers, zeroBaselineInstalls } = ensureCandidateGrid(
        data,
        policyResult.stateFedShares,
        policyResult.coordMode,
        baseTestParams
      );

      // 1. Evaluate locked 5-year schedule (no annual adjustment)
      const lockedEv = obj.evaluatePolicySchedule(
        data,
        policyResult.fedSchedule,
        policyResult.stateSchedule,
        policyResult.stateFedShares,
        baseTestParams,
        zeroBaselineInstalls,
        hasFilter ? filterStateIdx : null
      );

      if (!canReprice || bId === policyResult.simParams.behaviorId) {
        return {
          behaviorId: bId,
          shortName: behMod.BEHAVIOR_MODELS[bId].shortName,
          analystLabel: behMod.BEHAVIOR_MODELS[bId].analystLabel,
          badge: behMod.BEHAVIOR_MODELS[bId].badge,
          isAssumedModel: bId === policyResult.simParams.behaviorId,
          repriceFactorY2to5: 1.0,
          lockedSpendB: lockedEv.totalSpendB,
          lockedSpendM: lockedEv.totalSpendM,
          newInstalls: lockedEv.newInstalls,
          additionalInstalls: lockedEv.additionalInstalls,
          additionalityPct: lockedEv.additionalityPct,
          windfallDollarPct: lockedEv.windfallDollarPct,
          costPerAddedInstallUsd: lockedEv.costPerAddedInstallUsd,
          ratepayerBillMonthlyUsd: lockedEv.ratepayerBillMonthlyUsd,
          lifetimeCo2Mt: lockedEv.lifetimeCo2Mt,
          additionalLifetimeCo2Mt: lockedEv.additionalLifetimeCo2Mt,
          netCostPerAddTonUsd: lockedEv.netCostPerAddTonUsd,
          incomeParityPct: lockedEv.incomeParityPct,
          racialParityPct: lockedEv.racialParityPct,
          lmiHouseholdSharePct: lockedEv.lmiHouseholdSharePct,
          totalSpendB: lockedEv.totalSpendB,
          totalSpendM: lockedEv.totalSpendM
        };
      }

      // 2. Annual Re-Pricing from Observed Year-1 Uptake:
      // Year 1 spends lockedEv.yearlySpendB[0] * 1e9; Years 2-5 re-scale tiers by factor r in [0.15, 2.50]
      // to target remaining budget = max(0, targetBudgetUsd - y1SpendUsd).
      const y1SpendUsd = lockedEv.yearlySpendB[0] * 1e9;
      const remBudgetUsd = Math.max(0, targetBudgetUsd - y1SpendUsd);
      const lockedY2to5SpendUsd = Math.max(1.0, lockedEv.totalSpendUsd - y1SpendUsd);

      // Fast candidate-grid interpolation over Years 2-5 (~0.80 of 5-yr buffer spend) + 1 exact refinement step
      const fedArr = buffers.fedSpend;
      const stArr = buffers.stateSpend;
      const Z = data.zips.length;
      const M = CANDIDATE_LEVELS.length;

      const estY2to5Spend = (scale) => {
        let sp5 = 0;
        for (let i = 0; i < Z; i++) {
          if (hasFilter && data.zips[i][1] !== filterStateIdx) continue;
          const baseNom =
            policyResult.coordMode === "uncoordinated_dsire"
              ? policyResult.fedSchedule[i]
              : policyResult.fedSchedule[i] + policyResult.stateSchedule[i];
          const usd = Math.min(11250, baseNom * scale);
          const b = i * M;
          if (usd <= 0) {
            sp5 += fedArr[b] + stArr[b];
          } else {
            let mHi = M - 1;
            for (let m = 1; m < M; m++) {
              if (CANDIDATE_LEVELS[m] >= usd) {
                mHi = m;
                break;
              }
            }
            const mLo = mHi - 1;
            const wFrac = (usd - CANDIDATE_LEVELS[mLo]) / (CANDIDATE_LEVELS[mHi] - CANDIDATE_LEVELS[mLo]);
            const spLo = fedArr[b + mLo] + stArr[b + mLo];
            const spHi = fedArr[b + mHi] + stArr[b + mHi];
            sp5 += spLo + wFrac * (spHi - spLo);
          }
        }
        // Years 2-5 account for ~81% of 5-year buffer spend
        return sp5 * (lockedY2to5SpendUsd / Math.max(1.0, lockedEv.totalSpendUsd));
      };

      let rLo = 0.12, rHi = 2.60;
      for (let it = 0; it < 12; it++) {
        const rMid = 0.5 * (rLo + rHi);
        if (estY2to5Spend(rMid) > remBudgetUsd) rHi = rMid;
        else rLo = rMid;
      }
      const rStar = Math.max(0.15, Math.min(2.50, 0.5 * (rLo + rHi)));

      const repricedParams = {
        ...baseTestParams,
        annualMultipliers: [1.0, rStar, rStar, rStar, rStar]
      };
      const ev = obj.evaluatePolicySchedule(
        data,
        policyResult.fedSchedule,
        policyResult.stateSchedule,
        policyResult.stateFedShares,
        repricedParams,
        zeroBaselineInstalls,
        hasFilter ? filterStateIdx : null
      );

      return {
        behaviorId: bId,
        shortName: behMod.BEHAVIOR_MODELS[bId].shortName,
        analystLabel: behMod.BEHAVIOR_MODELS[bId].analystLabel,
        badge: behMod.BEHAVIOR_MODELS[bId].badge,
        isAssumedModel: false,
        repriceFactorY2to5: rStar,
        lockedSpendB: lockedEv.totalSpendB,
        lockedSpendM: lockedEv.totalSpendM,
        newInstalls: ev.newInstalls,
        additionalInstalls: ev.additionalInstalls,
        additionalityPct: ev.additionalityPct,
        windfallDollarPct: ev.windfallDollarPct,
        costPerAddedInstallUsd: ev.costPerAddedInstallUsd,
        ratepayerBillMonthlyUsd: ev.ratepayerBillMonthlyUsd,
        lifetimeCo2Mt: ev.lifetimeCo2Mt,
        additionalLifetimeCo2Mt: ev.additionalLifetimeCo2Mt,
        netCostPerAddTonUsd: ev.netCostPerAddTonUsd,
        incomeParityPct: ev.incomeParityPct,
        racialParityPct: ev.racialParityPct,
        lmiHouseholdSharePct: ev.lmiHouseholdSharePct,
        totalSpendB: ev.totalSpendB,
        totalSpendM: ev.totalSpendM
      };
    });
  }

  // Cache canonical benchmark evaluations so dragging custom weights is <25ms and switching tabs is instant
  const _canonicalCache = new Map();

  function solveCanonicalPlan(data, baseConfig, pid) {
    const pDef = POLICY_PLANS[pid] || POLICY_PLANS.balanced_compact;
    const isStatutoryFixed = !pDef.isDynamic;
    const effectiveCoord =
      isStatutoryFixed && baseConfig.coordMode !== "standalone_state"
        ? "uncoordinated_dsire"
        : baseConfig.coordMode;

    const hasState = typeof baseConfig.filterStateIdx === "number" && baseConfig.filterStateIdx >= 0;
    const isStateStandalone = hasState && effectiveCoord === "standalone_state";
    const budgetKey = isStatutoryFixed
      ? "fixed"
      : isStateStandalone
      ? `M${(baseConfig.stateBudgetM || 350).toFixed(0)}`
      : `B${(baseConfig.budgetCapB || 15.2).toFixed(2)}`;

    const key = [
      pid,
      baseConfig.behaviorId || "B2",
      baseConfig.vehicle || "pos_rebate",
      effectiveCoord,
      (baseConfig.baseFedShare || 0.7).toFixed(2),
      pDef.isFlatBudgetMatched || isStatutoryFixed ? 1 : baseConfig.tierCount ?? 5,
      baseConfig.temporalMode || "constant",
      baseConfig.deltaCostUsd || 0,
      hasState ? baseConfig.filterStateIdx : "ALL",
      budgetKey
    ].join("|");

    if (_canonicalCache.has(key)) {
      return _canonicalCache.get(key);
    }
    if (_canonicalCache.size >= 45) {
      _canonicalCache.delete(_canonicalCache.keys().next().value);
    }
    const res = solvePolicyPlan(data, {
      ...baseConfig,
      planId: pid,
      coordMode: effectiveCoord,
      weights: pDef.weights
    });
    _canonicalCache.set(key, res);
    return res;
  }

  function computeBenchmarkSuite(data, baseConfig) {
    const suiteIds = [
      "status_quo_0",
      "equal_budget_flat",
      "paper3_flat_23",
      "legacy_30",
      "carbon_max",
      "energy_max",
      "equity_first",
      "balanced_compact",
      "behavior_robust"
    ];
    const results = {};
    for (let i = 0; i < suiteIds.length; i++) {
      const pid = suiteIds[i];
      results[pid] = solveCanonicalPlan(data, baseConfig, pid);
    }
    return results;
  }

  global.SunSightOptimizer = {
    CANDIDATE_LEVELS,
    COORDINATION_MODES,
    POLICY_PLANS,
    computeStateFedShares,
    getDefaultStateBudgetM,
    solvePolicyPlan,
    solveCanonicalPlan,
    stressTestAcrossBehaviors,
    computeBenchmarkSuite
  };
})(typeof window !== "undefined" ? window : globalThis);
