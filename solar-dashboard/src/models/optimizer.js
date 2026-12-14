/**
 * src/models/optimizer.js
 * -----------------------------------------------------------------------------
 * Dynamic Multi-Objective Solar Incentive Optimizer implementing Sections 4 & 5
 * of the e-Energy '27 working draft:
 *   - Stage 1: Cached 10,497-ZIP x 9-level Float32Array response surfaces
 *   - Stage 2: Millisecond Lagrangian dual MCKP solver + Proposition 1 gap bound
 *   - Stage 3: K-tier statutory bracket compression (K in {1, 3, 5, 9})
 *   - Ex-Ante: Hedge over distinct fixed-offer models (theta = 0.55)
 *   - Ex-Post: Closed-Loop Annual Re-Pricing (Algorithm 2) + spatial regret R
 */

(function (global) {
  "use strict";

  const CANDIDATE_LEVELS = [0, 1250, 2500, 4000, 5250, 6750, 8250, 9750, 11250];
  const BEH_IDS = ["B1", "B2", "B3", "B4"];
  const ROBUST_THETA = 0.55; // 55% average return + 45% worst-case protection

  const POLICY_PLANS = {
    balanced: {
      id: "balanced",
      name: "Balanced Targeted",
      dropdownLabel: "Balanced Targeted",
      category: "targeted",
      isDynamic: true,
      isRobust: false,
      weights: { wCO: 85, wEG: 35, wIE: 80, wRE: 80 },
      tagline: "Co-optimizes avoided carbon, clean energy, and income/racial equity on a fixed budget."
    },
    behavior_robust: {
      id: "behavior_robust",
      name: "Behavior-Robust",
      dropdownLabel: "Behavior-Robust (Hedged B1–B3)",
      category: "targeted",
      isDynamic: true,
      isRobust: true,
      weights: { wCO: 85, wEG: 35, wIE: 80, wRE: 80 },
      tagline: "For each offer, gives 55% weight to average value across distinct models and 45% to the lowest value."
    },
    carbon_max: {
      id: "carbon_max",
      name: "Carbon-Efficient",
      dropdownLabel: "Carbon-Efficient (Max CO₂/$)",
      category: "targeted",
      isDynamic: true,
      isRobust: false,
      weights: { wCO: 100, wEG: 0, wIE: 0, wRE: 0 },
      tagline: "Concentrates rebates in high-emissions grids to maximize induced lifetime carbon offset."
    },
    equity_first: {
      id: "equity_first",
      name: "Equitable Access",
      dropdownLabel: "Equitable Access (LMI & Parity)",
      category: "targeted",
      isDynamic: true,
      isRobust: false,
      weights: { wCO: 15, wEG: 5, wIE: 100, wRE: 100 },
      tagline: "Prioritizes lower-income and underserved neighborhoods to close solar adoption gaps."
    },
    energy_max: {
      id: "energy_max",
      name: "Clean Power Max",
      dropdownLabel: "Clean Power Max (Max kWh/$)",
      category: "targeted",
      isDynamic: true,
      isRobust: false,
      weights: { wCO: 0, wEG: 100, wIE: 0, wRE: 0 },
      tagline: "Targets high-sunlight, price-responsive neighborhoods for maximum clean electricity."
    },
    custom: {
      id: "custom",
      name: "Custom Priorities",
      dropdownLabel: "Custom Priority Weights",
      category: "targeted",
      isDynamic: true,
      isRobust: false,
      weights: { wCO: 85, wEG: 35, wIE: 80, wRE: 80 },
      tagline: "User-configured four-objective weights on your chosen fixed budget."
    },
    equal_budget_flat: {
      id: "equal_budget_flat",
      name: "Equal-Budget Flat",
      dropdownLabel: "Equal-Budget Flat (Same Cap, K=1)",
      category: "benchmark",
      isDynamic: true,
      isFlatBudgetMatched: true,
      weights: { wCO: 25, wEG: 25, wIE: 25, wRE: 25 },
      tagline: "One rebate fitted to the same budget. Rounding and estimated uptake can change projected spending."
    },
    flat_4000: {
      id: "flat_4000",
      name: "Moderate Flat ($4,000)",
      dropdownLabel: "Moderate Flat ($4,000 / 22.9%)",
      category: "benchmark",
      isDynamic: false,
      flatUsd: 4000,
      weights: { wCO: 25, wEG: 25, wIE: 25, wRE: 25 },
      tagline: "Uniform $4,000 upfront rebate (diminishing-returns inflection point from prior work)."
    },
    legacy_30: {
      id: "legacy_30",
      name: "Legacy 30% ($5,250)",
      dropdownLabel: "Legacy 30% Flat ($5,250)",
      category: "benchmark",
      isDynamic: false,
      flatUsd: 5250,
      weights: { wCO: 25, wEG: 25, wIE: 25, wRE: 25 },
      tagline: "Uniform 30% ($5,250) upfront rebate nationwide, matching pre-2026 federal rate."
    },
    zero_subsidy: {
      id: "zero_subsidy",
      name: "Zero Subsidy ($0)",
      dropdownLabel: "Zero Subsidy ($0 Counterfactual)",
      category: "benchmark",
      isDynamic: false,
      flatUsd: 0,
      weights: { wCO: 25, wEG: 25, wIE: 25, wRE: 25 },
      tagline: "No-rebate counterfactual showing homes that adopt rooftop solar without support."
    }
  };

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
    const estM = Math.max(25, Math.min(1800, (hh * 155) / 1e6));
    return Math.round(estM / 10) * 10;
  }

  // Stage 1: Cached response surfaces keyed by behavior model (4 entries max)
  const _surfaceCache = new Map();

  function ensureSurface(data, behId) {
    if (_surfaceCache.has(behId)) {
      return _surfaceCache.get(behId);
    }
    const beh = global.SolarBehavior;
    const Z = data.zips.length;
    const M = CANDIDATE_LEVELS.length;
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
    const buffers = {
      installs: new Float32Array(Z * M),
      spend: new Float32Array(Z * M)
    };
    beh.evaluateCandidateGrid(data, CANDIDATE_LEVELS, behId, buffers);

    const zeroBaselineInstalls = new Float32Array(Z);
    for (let i = 0; i < Z; i++) {
      zeroBaselineInstalls[i] = buffers.installs[i * M];
    }

    const surfaceMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
    const entry = { buffers, zeroBaselineInstalls, surfaceMs };
    _surfaceCache.set(behId, entry);
    return entry;
  }

  // Region-normalized indicators (c_tilde, g_tilde, i_tilde, r_tilde) for National (-1) or State (stateIdx)
  const _zipFactorCache = new Map();

  function getZipObjectiveFactors(data, scopeStateIdx) {
    const cacheKey = typeof scopeStateIdx === "number" && scopeStateIdx >= 0 ? scopeStateIdx : -1;
    if (_zipFactorCache.has(cacheKey)) {
      return _zipFactorCache.get(cacheKey);
    }

    const zips = data.zips;
    const Z = zips.length;
    const stThresh = global.SolarObjectives.getStateEquityThresholds(data);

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
    _zipFactorCache.set(cacheKey, res);
    return res;
  }

  function computeZipScores(data, weights, scopeStateIdx) {
    const factors = getZipObjectiveFactors(data, scopeStateIdx);
    const Z = data.zips.length;
    const wSum = Math.max(1e-6, (weights.wCO || 0) + (weights.wEG || 0) + (weights.wIE || 0) + (weights.wRE || 0));
    const nCO = (weights.wCO || 0) / wSum;
    const nEG = (weights.wEG || 0) / wSum;
    const nIE = (weights.wIE || 0) / wSum;
    const nRE = (weights.wRE || 0) / wSum;

    const scores = new Float32Array(Z);
    for (let i = 0; i < Z; i++) {
      scores[i] =
        nCO * factors.co[i] +
        nEG * factors.eg[i] +
        nIE * factors.ie[i] +
        nRE * factors.re[i];
    }
    return scores;
  }

  /**
   * Pure Section 4.2-4.3 MCKP Lagrangian Dual Solver + K-Tier Compressor.
   * Returns schedule, tier summary, dual gap certificate, solve timing, and evaluation.
   */
  function solvePolicyPlan(data, config) {
    const planDef = POLICY_PLANS[config.planId] || POLICY_PLANS.balanced;
    const behId = config.behaviorId || "B2";
    const hasState = typeof config.filterStateIdx === "number" && config.filterStateIdx >= 0;
    const scopeStateIdx = hasState ? config.filterStateIdx : -1;

    const { buffers, zeroBaselineInstalls } = ensureSurface(data, behId);
    const Z = data.zips.length;
    const M = CANDIDATE_LEVELS.length;

    const rebateSchedule = new Float32Array(Z);
    const tierIndexPerZip = new Uint8Array(Z);
    let tierSummary = [];
    let dualGapPct = 0;
    let solveMs = 0;

    const inScope = (i) => !hasState || data.zips[i][1] === scopeStateIdx;
    let scopeZipCount = 0;
    for (let i = 0; i < Z; i++) {
      if (inScope(i)) scopeZipCount++;
    }

    const weights = config.weights || planDef.weights;
    const targetBudgetUsd = hasState
      ? Math.max(10, config.stateBudgetM || getDefaultStateBudgetM(data, scopeStateIdx)) * 1e6
      : Math.max(1.0, config.budgetCapB || 15.2) * 1e9;

    const tSolveStart = typeof performance !== "undefined" ? performance.now() : Date.now();

    if (!planDef.isDynamic) {
      // Fixed flat benchmarks: Zero ($0), Moderate Flat ($4,000), Legacy 30% ($5,250)
      const flatUsd = planDef.flatUsd || 0;
      for (let i = 0; i < Z; i++) {
        if (!inScope(i)) continue;
        rebateSchedule[i] = flatUsd;
        tierIndexPerZip[i] = flatUsd > 0 ? 1 : 0;
      }
      tierSummary = [
        {
          tier: flatUsd > 0 ? 1 : 0,
          label: flatUsd > 0 ? "Uniform Flat Rate" : "No Rebate ($0)",
          nominalUsd: flatUsd,
          zipCount: scopeZipCount
        }
      ];
    } else {
      const effectiveK = planDef.isFlatBudgetMatched
        ? 1
        : config.tierCount !== undefined
        ? config.tierCount
        : 5;

      const instArr = buffers.installs;
      const spendArr = buffers.spend;

      if (effectiveK === 1) {
        // Equal-Budget Flat (K = 1): calibrate single uniform rebate to hit budget B
        const levelSpends = new Float64Array(M);
        for (let m = 0; m < M; m++) {
          let sp = 0;
          for (let i = 0; i < Z; i++) {
            if (!inScope(i)) continue;
            sp += spendArr[i * M + m];
          }
          levelSpends[m] = sp;
        }
        let flatUsd = CANDIDATE_LEVELS[M - 1];
        if (targetBudgetUsd <= 0) {
          flatUsd = 0;
        } else {
          for (let m = 1; m < M; m++) {
            if (levelSpends[m] >= targetBudgetUsd) {
              const frac = (targetBudgetUsd - levelSpends[m - 1]) / Math.max(1, levelSpends[m] - levelSpends[m - 1]);
              flatUsd = Math.round((CANDIDATE_LEVELS[m - 1] + frac * (CANDIDATE_LEVELS[m] - CANDIDATE_LEVELS[m - 1])) / 50) * 50;
              break;
            }
          }
        }
        for (let i = 0; i < Z; i++) {
          if (!inScope(i)) continue;
          rebateSchedule[i] = flatUsd;
          tierIndexPerZip[i] = flatUsd > 0 ? 1 : 0;
        }
        tierSummary = [
          {
            tier: flatUsd > 0 ? 1 : 0,
            label: "Equal-Budget Flat (K=1)",
            nominalUsd: flatUsd,
            zipCount: scopeZipCount
          }
        ];
      } else {
        // Stage 2: Pure MCKP Value Surface V_{z,m} = Delta E^add_{z,m} * s_z (or Behavior-Robust V^rob)
        const scores = computeZipScores(data, weights, scopeStateIdx);
        const valGrid = new Float32Array(Z * M);
        const costGrid = spendArr;

        if (planDef.isRobust) {
          // Section 5.1, Eq. (11). Fixed offers give B1 and B4 the same
          // response. Include that response only once in the hedge.
          const distinctModels = ["B1", "B2", "B3"];
          const modelSurfs = distinctModels.map((b) => {
            const s = ensureSurface(data, b).buffers;
            let nBar = 0;
            for (let i = 0; i < Z; i++) {
              if (!inScope(i)) continue;
              const base = i * M;
              nBar += Math.max(0, s.installs[base + (M - 1)] - s.installs[base]);
            }
            return { s, invNBar: 1.0 / Math.max(1.0, nBar) };
          });

          for (let i = 0; i < Z; i++) {
            if (!inScope(i)) continue;
            const base = i * M;
            const sz = scores[i];
            for (let m = 1; m < M; m++) {
              const idx = base + m;
              let sumNorm = 0;
              let minNorm = Infinity;
              for (let k = 0; k < modelSurfs.length; k++) {
                const { s, invNBar } = modelSurfs[k];
                const dN = Math.max(0, s.installs[idx] - s.installs[base]);
                const vNorm = dN * sz * invNBar;
                sumNorm += vNorm;
                if (vNorm < minNorm) minNorm = vNorm;
              }
              valGrid[idx] = ROBUST_THETA * (sumNorm / modelSurfs.length) + (1.0 - ROBUST_THETA) * minNorm;
            }
          }
        } else {
          // Standard single-model MCKP objective: V_{z,m} = Delta E^add_{z,m} * s_z
          for (let i = 0; i < Z; i++) {
            if (!inScope(i)) continue;
            const base = i * M;
            const n0 = instArr[base];
            const sz = scores[i];
            for (let m = 1; m < M; m++) {
              const idx = base + m;
              const dN = Math.max(0, instArr[idx] - n0);
              valGrid[idx] = dN * sz;
            }
          }
        }

        // Dual Bisection (Algorithm 1, Stage 2)
        let lo = 0.0;
        let hi = 1e-9;
        for (let expand = 0; expand < 26; expand++) {
          let sp = 0;
          for (let i = 0; i < Z; i++) {
            if (!inScope(i)) continue;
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
          if (sp <= targetBudgetUsd) break;
          hi *= 4.0;
        }

        for (let iter = 0; iter < 24; iter++) {
          const mid = 0.5 * (lo + hi);
          let sp = 0;
          for (let i = 0; i < Z; i++) {
            if (!inScope(i)) continue;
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
            sp += costGrid[b + bestM];
          }
          if (sp > targetBudgetUsd) lo = mid;
          else hi = mid;
        }

        // Recover highest-spend feasible dual allocation at lambda* = hi
        const chosenIdx = new Uint8Array(Z);
        let feasibleSpend = 0;
        let feasibleVal = 0;
        for (let i = 0; i < Z; i++) {
          if (!inScope(i)) continue;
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
          chosenIdx[i] = bestM;
          feasibleSpend += costGrid[b + bestM];
          feasibleVal += valGrid[b + bestM];
        }

        // Proposition 1 certificate: V* - V(m_hat) <= lambda* (B - C_hat)
        dualGapPct =
          feasibleVal > 1e-12
            ? Math.max(0, (hi * Math.max(0, targetBudgetUsd - feasibleSpend)) / feasibleVal) * 100.0
            : 0;

        // Stage 3: K-Tier Statutory Compression (K = 3 or K = 5)
        if (effectiveK > 1 && effectiveK < M) {
          const posTiers = effectiveK - 1;
          const posZips = [];
          for (let i = 0; i < Z; i++) {
            if (inScope(i) && chosenIdx[i] > 0) {
              const b = i * M;
              const m = chosenIdx[i];
              const ratio = valGrid[b + m] / Math.max(1.0, costGrid[b + m]);
              posZips.push({ i, rawUsd: CANDIDATE_LEVELS[m], m, ratio });
            }
          }
          posZips.sort((a, b) => (a.m !== b.m ? a.m - b.m : a.ratio - b.ratio));

          const assignedTier = new Uint8Array(Z);
          const rawTierSums = new Float64Array(effectiveK);
          const rawTierCnts = new Int32Array(effectiveK);

          for (let pos = 0; pos < posZips.length; pos++) {
            const item = posZips[pos];
            const t = Math.min(posTiers, 1 + Math.floor((pos * posTiers) / Math.max(1, posZips.length)));
            assignedTier[item.i] = t;
            rawTierSums[t] += item.rawUsd;
            rawTierCnts[t] += 1;
          }

          const bracketDollars = [0];
          for (let t = 1; t <= posTiers; t++) {
            const meanUsd = rawTierCnts[t] > 0 ? rawTierSums[t] / rawTierCnts[t] : t * (9000 / posTiers);
            bracketDollars.push(Math.max(bracketDollars[t - 1] + 500, meanUsd));
          }

          const tierDollarsForScale = (scale) => {
            const arr = bracketDollars.map((d, idx) =>
              idx === 0 ? 0 : Math.min(11200, Math.max(400, Math.round((d * scale) / 100) * 100))
            );
            for (let t = 2; t <= posTiers; t++) {
              if (arr[t] <= arr[t - 1]) arr[t] = Math.min(11200, arr[t - 1] + 300);
            }
            for (let t = posTiers - 1; t >= 1; t--) {
              if (arr[t] >= arr[t + 1]) arr[t] = Math.max(300, arr[t + 1] - 300);
            }
            return arr;
          };

          const estimateBracketSpend = (scale) => {
            const tUsd = tierDollarsForScale(scale);
            let sp = 0;
            for (let i = 0; i < Z; i++) {
              if (!inScope(i)) continue;
              const t = assignedTier[i];
              if (t === 0) continue;
              const usd = tUsd[t];
              const b = i * M;
              let mHi = M - 1;
              for (let m = 1; m < M; m++) {
                if (CANDIDATE_LEVELS[m] >= usd) {
                  mHi = m;
                  break;
                }
              }
              const mLo = mHi - 1;
              const frac = (usd - CANDIDATE_LEVELS[mLo]) / (CANDIDATE_LEVELS[mHi] - CANDIDATE_LEVELS[mLo]);
              sp += costGrid[b + mLo] + frac * (costGrid[b + mHi] - costGrid[b + mLo]);
            }
            return sp;
          };

          let sLo = 0.15, sHi = 2.40;
          for (let it = 0; it < 16; it++) {
            const sMid = 0.5 * (sLo + sHi);
            if (estimateBracketSpend(sMid) > targetBudgetUsd) sHi = sMid;
            else sLo = sMid;
          }
          const finalTierUsd = tierDollarsForScale(0.5 * (sLo + sHi));

          const tierCounts = new Int32Array(effectiveK);
          const tierNames =
            effectiveK === 3
              ? ["Tier 0 · None", "Tier 1 · Standard", "Tier 2 · Priority"]
              : ["Tier 0 · None", "Tier 1 · Entry", "Tier 2 · Standard", "Tier 3 · High", "Tier 4 · Top"];

          for (let i = 0; i < Z; i++) {
            if (!inScope(i)) continue;
            const t = assignedTier[i];
            tierIndexPerZip[i] = t;
            tierCounts[t] += 1;
            rebateSchedule[i] = finalTierUsd[t];
          }

          tierSummary = finalTierUsd.map((usd, t) => ({
            tier: t,
            label: tierNames[t],
            nominalUsd: usd,
            zipCount: tierCounts[t]
          }));
        } else {
          // Fine-grained 9-level schedule (K = 9)
          const levelCounts = new Int32Array(M);
          for (let i = 0; i < Z; i++) {
            if (!inScope(i)) continue;
            const m = chosenIdx[i];
            tierIndexPerZip[i] = m;
            levelCounts[m] += 1;
            rebateSchedule[i] = CANDIDATE_LEVELS[m];
          }
          tierSummary = CANDIDATE_LEVELS.map((usd, m) => ({
            tier: m,
            label: m === 0 ? "Tier 0 · None" : `Band ${m}`,
            nominalUsd: usd,
            zipCount: levelCounts[m]
          })).filter((r) => r.zipCount > 0);
        }
      }
    }

    solveMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - tSolveStart;

    const evaluation = global.SolarObjectives.evaluateSchedule(
      data,
      rebateSchedule,
      behId,
      zeroBaselineInstalls,
      hasState ? scopeStateIdx : null,
      null
    );

    return {
      planDef,
      behaviorId: behId,
      weights: { ...weights },
      tierCount: config.tierCount !== undefined ? config.tierCount : 5,
      targetBudgetUsd,
      isStateScope: hasState,
      rebateSchedule,
      tierIndexPerZip,
      tierSummary,
      zeroBaselineInstalls,
      dualGapPct,
      solveMs,
      evaluation
    };
  }

  /**
   * Fast surface-only oracle V*(b_true) at equal budget B (no full 5-yr re-simulation).
   */
  function solveOracleValueFast(data, bTrue, scores, targetBudgetUsd, filterStateIdx) {
    const { buffers } = ensureSurface(data, bTrue);
    const instArr = buffers.installs;
    const costArr = buffers.spend;
    const Z = data.zips.length;
    const M = CANDIDATE_LEVELS.length;
    const hasFilter = typeof filterStateIdx === "number" && filterStateIdx >= 0;

    const valGrid = new Float32Array(Z * M);
    for (let i = 0; i < Z; i++) {
      if (hasFilter && data.zips[i][1] !== filterStateIdx) continue;
      const b = i * M;
      const n0 = instArr[b];
      const sz = scores[i];
      for (let m = 1; m < M; m++) {
        valGrid[b + m] = Math.max(0, instArr[b + m] - n0) * sz;
      }
    }

    let lo = 0.0, hi = 1e-9;
    for (let e = 0; e < 26; e++) {
      let sp = 0;
      for (let i = 0; i < Z; i++) {
        if (hasFilter && data.zips[i][1] !== filterStateIdx) continue;
        const b = i * M;
        let bestM = 0, bestNet = 0;
        for (let m = 1; m < M; m++) {
          const net = valGrid[b + m] - hi * costArr[b + m];
          if (net > bestNet) { bestNet = net; bestM = m; }
        }
        sp += costArr[b + bestM];
      }
      if (sp <= targetBudgetUsd) break;
      hi *= 4.0;
    }

    for (let it = 0; it < 20; it++) {
      const mid = 0.5 * (lo + hi);
      let sp = 0;
      for (let i = 0; i < Z; i++) {
        if (hasFilter && data.zips[i][1] !== filterStateIdx) continue;
        const b = i * M;
        let bestM = 0, bestNet = 0;
        for (let m = 1; m < M; m++) {
          const net = valGrid[b + m] - mid * costArr[b + m];
          if (net > bestNet) { bestNet = net; bestM = m; }
        }
        sp += costArr[b + bestM];
      }
      if (sp > targetBudgetUsd) lo = mid;
      else hi = mid;
    }

    let vStar = 0;
    for (let i = 0; i < Z; i++) {
      if (hasFilter && data.zips[i][1] !== filterStateIdx) continue;
      const b = i * M;
      let bestM = 0, bestNet = 0;
      for (let m = 1; m < M; m++) {
        const net = valGrid[b + m] - hi * costArr[b + m];
        if (net > bestNet) { bestNet = net; bestM = m; }
      }
      vStar += valGrid[b + bestM];
    }
    return vStar;
  }

  function computeObjectiveValue(data, zipAdditionalInstalls, scores, filterStateIdx) {
    const hasFilter = typeof filterStateIdx === "number" && filterStateIdx >= 0;
    const zips = data.zips;
    let sum = 0;
    for (let i = 0; i < zips.length; i++) {
      if (hasFilter && zips[i][1] !== filterStateIdx) continue;
      sum += zipAdditionalInstalls[i] * scores[i];
    }
    return sum;
  }

  /**
   * Algorithm 2: Annual adjustments under uncertain behavior (v2 §5.2).
   * Observes realized uptake at the end of EVERY year t = 0..3 under b_true,
   * updates damped level correction alpha_{t+1}, and bisects tier multiplier r_{t+1}
   * (with ramp bound |r_{t+1} - r_t| <= 0.20) to target the remaining budget.
   */
  function simulateClosedLoopMultipliers(data, baseSchedule, bPlan, bTrue, targetBudgetUsd, filterStateIdx) {
    const beh = global.SolarBehavior;
    const zips = data.zips;
    const stRefs = beh.getStateRefs(data.states);
    const Z = zips.length;
    const hasFilter = typeof filterStateIdx === "number" && filterStateIdx >= 0;

    // Collect indices of active in-scope ZIPs with positive base rebate
    const activeZips = [];
    for (let i = 0; i < Z; i++) {
      if (hasFilter && zips[i][1] !== filterStateIdx) continue;
      if (baseSchedule[i] > 0) activeZips.push(i);
    }
    const A = activeZips.length;
    if (A === 0) return [1.0, 1.0, 1.0, 1.0, 1.0];

    const rem0 = new Float32Array(A);
    const rem1 = new Float32Array(A);
    const rem2 = new Float32Array(A);
    const rem3 = new Float32Array(A);
    const cumInst = new Float32Array(A);

    for (let k = 0; k < A; k++) {
      const z = zips[activeZips[k]];
      const rem = Math.max(0, z[8] - z[7]);
      rem0[k] = rem * z[16];
      rem1[k] = rem * z[17];
      rem2[k] = rem * z[18];
      rem3[k] = rem * z[19];
    }

    const mults = [1.0, 1.0, 1.0, 1.0, 1.0];
    let bRem = targetBudgetUsd;
    const RAMP_BOUND = 0.20; // |r_{t+1} - r_t| <= Delta_r (mutes B4 timing swings while tracking B3 waves)
    let rT = 1.0;
    let prevR = 1.0;
    let alpha = 1.0;

    for (let y = 0; y < 5; y++) {
      mults[y] = rT;
      let obsInst = 0;
      let predInst = 0;
      let yrSpend = 0;

      // Realized year-y step across 100% of active ZIPs under true behavior bTrue
      for (let k = 0; k < A; k++) {
        const i = activeZips[k];
        const z = zips[i];
        const stRef = stRefs[z[1]];
        const invQ = 1.0 / (z[8] > 1 ? z[8] : 1);
        const initUtil = z[7] * invQ;
        const reb = Math.min(beh.MAX_REBATE_USD, Math.max(0, baseSchedule[i] * rT));
        const prevReb = Math.min(beh.MAX_REBATE_USD, Math.max(0, baseSchedule[i] * prevR));
        const u = (z[7] + cumInst[k]) * invQ;
        const pov = z[13];

        const a0 = rem0[k] > 0.01 ? rem0[k] * beh.cohortAnnualProbFast(z[20], pov, stRef, 0, reb, prevReb, y, u, initUtil, bTrue) : 0;
        const a1 = rem1[k] > 0.01 ? rem1[k] * beh.cohortAnnualProbFast(z[21], pov, stRef, 1, reb, prevReb, y, u, initUtil, bTrue) : 0;
        const a2 = rem2[k] > 0.01 ? rem2[k] * beh.cohortAnnualProbFast(z[22], pov, stRef, 2, reb, prevReb, y, u, initUtil, bTrue) : 0;
        const a3 = rem3[k] > 0.01 ? rem3[k] * beh.cohortAnnualProbFast(z[23], pov, stRef, 3, reb, prevReb, y, u, initUtil, bTrue) : 0;
        const aTot = a0 + a1 + a2 + a3;

        if (y < 4) {
          const f0 = rem0[k] > 0.01 ? rem0[k] * beh.cohortAnnualProbFast(z[20], pov, stRef, 0, reb, prevReb, y, u, initUtil, bPlan) : 0;
          const f1 = rem1[k] > 0.01 ? rem1[k] * beh.cohortAnnualProbFast(z[21], pov, stRef, 1, reb, prevReb, y, u, initUtil, bPlan) : 0;
          const f2 = rem2[k] > 0.01 ? rem2[k] * beh.cohortAnnualProbFast(z[22], pov, stRef, 2, reb, prevReb, y, u, initUtil, bPlan) : 0;
          const f3 = rem3[k] > 0.01 ? rem3[k] * beh.cohortAnnualProbFast(z[23], pov, stRef, 3, reb, prevReb, y, u, initUtil, bPlan) : 0;
          predInst += f0 + f1 + f2 + f3;
          obsInst += aTot;
        }

        rem0[k] -= a0;
        rem1[k] -= a1;
        rem2[k] -= a2;
        rem3[k] -= a3;
        cumInst[k] += aTot;
        yrSpend += aTot * reb;
      }

      bRem = Math.max(0, bRem - yrSpend);
      prevR = rT;

      if (y < 4) {
        if (bRem <= 1e-3) {
          rT = 0.0;
          continue;
        }
        const rawRatio = predInst > 1.0 ? obsInst / predInst : 1.0;
        // Damped level correction (protects against noise & step-driven overreaction)
        alpha = Math.max(0.35, Math.min(3.00, 0.40 * alpha + 0.60 * rawRatio));

        const forecastRemainingSpend = (rCand) => {
          let sp = 0;
          for (let k = 0; k < A; k++) {
            const i = activeZips[k];
            const z = zips[i];
            const stRef = stRefs[z[1]];
            const invQ = 1.0 / (z[8] > 1 ? z[8] : 1);
            const initUtil = z[7] * invQ;
            const pov = z[13];
            const reb = Math.min(beh.MAX_REBATE_USD, Math.max(0, baseSchedule[i] * rCand));
            let fPrevReb = Math.min(beh.MAX_REBATE_USD, Math.max(0, baseSchedule[i] * prevR));
            let q0 = rem0[k], q1 = rem1[k], q2 = rem2[k], q3 = rem3[k];
            let c = cumInst[k];
            for (let yy = y + 1; yy < 5; yy++) {
              const u = (z[7] + c) * invQ;
              const p0 = Math.min(beh.MAX_ANNUAL_PROB, alpha * beh.cohortAnnualProbFast(z[20], pov, stRef, 0, reb, fPrevReb, yy, u, initUtil, bPlan));
              const p1 = Math.min(beh.MAX_ANNUAL_PROB, alpha * beh.cohortAnnualProbFast(z[21], pov, stRef, 1, reb, fPrevReb, yy, u, initUtil, bPlan));
              const p2 = Math.min(beh.MAX_ANNUAL_PROB, alpha * beh.cohortAnnualProbFast(z[22], pov, stRef, 2, reb, fPrevReb, yy, u, initUtil, bPlan));
              const p3 = Math.min(beh.MAX_ANNUAL_PROB, alpha * beh.cohortAnnualProbFast(z[23], pov, stRef, 3, reb, fPrevReb, yy, u, initUtil, bPlan));
              fPrevReb = reb;
              const d0 = q0 * p0, d1 = q1 * p1, d2 = q2 * p2, d3 = q3 * p3;
              q0 -= d0; q1 -= d1; q2 -= d2; q3 -= d3;
              const dt = d0 + d1 + d2 + d3;
              c += dt;
              sp += dt * reb;
            }
          }
          return sp;
        };

        let rLo = Math.max(0.15, rT - RAMP_BOUND);
        let rHi = Math.min(2.10, rT + RAMP_BOUND);
        for (let it = 0; it < 12; it++) {
          const mid = 0.5 * (rLo + rHi);
          if (forecastRemainingSpend(mid) > bRem) rHi = mid;
          else rLo = mid;
        }
        rT = Math.max(0.15, Math.min(2.10, 0.5 * (rLo + rHi)));
      }
    }

    return mults;
  }

  /**
   * Cross-Behavior 4-Model Stress Test (Section 5):
   * Evaluates active schedule across B1-B4 (both Locked and Closed-Loop Re-Priced)
   * and computes Spatial Targeting Regret R(I, b_true) against each model's oracle.
   */
  function stressTestAcrossBehaviors(data, policyResult, filterStateIdx, annualReprice) {
    const behMod = global.SolarBehavior;
    const objMod = global.SolarObjectives;
    const hasFilter = typeof filterStateIdx === "number" && filterStateIdx >= 0;
    const scopeStateIdx = hasFilter ? filterStateIdx : -1;
    // Grouping and rounding can miss the target even if the household
    // response matches expectations. Correct toward the entered budget.
    const targetBudgetUsd = policyResult.targetBudgetUsd;
    const canReprice = Boolean(annualReprice) && policyResult.planDef.isDynamic && targetBudgetUsd > 0;

    const scores = computeZipScores(data, policyResult.weights, scopeStateIdx);

    return BEH_IDS.map((bTrue) => {
      const { zeroBaselineInstalls } = ensureSurface(data, bTrue);

      // 1. Locked 5-year evaluation (no annual adjustment)
      const lockedEv = objMod.evaluateSchedule(
        data,
        policyResult.rebateSchedule,
        bTrue,
        zeroBaselineInstalls,
        hasFilter ? scopeStateIdx : null,
        null
      );

      let activeEv = lockedEv;
      let mults = [1.0, 1.0, 1.0, 1.0, 1.0];

      if (canReprice) {
        mults = simulateClosedLoopMultipliers(
          data,
          policyResult.rebateSchedule,
          policyResult.behaviorId,
          bTrue,
          targetBudgetUsd,
          filterStateIdx
        );
        activeEv = objMod.evaluateSchedule(
          data,
          policyResult.rebateSchedule,
          bTrue,
          zeroBaselineInstalls,
          hasFilter ? scopeStateIdx : null,
          mults
        );
      }

      // 2. Approximate regret against the nine-level fixed-offer solution at
      // realized spending. A missing comparison is distinct from zero loss.
      let regretPct = null;
      if (policyResult.planDef.isDynamic && activeEv.totalSpendUsd > 0) {
        const oracleVal = solveOracleValueFast(
          data,
          bTrue,
          scores,
          activeEv.totalSpendUsd,
          hasFilter ? scopeStateIdx : null
        );
        const realizedVal = computeObjectiveValue(data, activeEv.zipAdditionalInstalls, scores, filterStateIdx);
        regretPct =
          oracleVal > 1e-6
            ? Math.max(0.0, Math.min(100.0, ((oracleVal - realizedVal) / oracleVal) * 100.0))
            : null;
      }

      return {
        behaviorId: bTrue,
        shortName: behMod.BEHAVIOR_MODELS[bTrue].shortName,
        label: behMod.BEHAVIOR_MODELS[bTrue].label,
        citation: behMod.BEHAVIOR_MODELS[bTrue].citation,
        isPlanningModel: bTrue === policyResult.behaviorId,
        annualMultipliers: mults,
        lockedEv,
        activeEv,
        lockedSpendUsd: lockedEv.totalSpendUsd,
        lockedSpendB: lockedEv.totalSpendB,
        lockedSpendM: lockedEv.totalSpendM,
        totalSpendUsd: activeEv.totalSpendUsd,
        totalSpendB: activeEv.totalSpendB,
        totalSpendM: activeEv.totalSpendM,
        newInstalls: activeEv.newInstalls,
        additionalInstalls: activeEv.additionalInstalls,
        costPerAddedInstallUsd: activeEv.costPerAddedInstallUsd,
        windfallDollarPct: activeEv.windfallDollarPct,
        lmiSpendSharePct: activeEv.lmiSpendSharePct,
        additionalLifetimeCo2Mt: activeEv.additionalLifetimeCo2Mt,
        netCostPerAddTonUsd: activeEv.netCostPerAddTonUsd,
        incomeParityPct: activeEv.incomeParityPct,
        racialParityPct: activeEv.racialParityPct,
        regretPct
      };
    });
  }

  // Canonical benchmark cache for fast Pareto frontier updates
  const _canonicalCache = new Map();

  function solveCanonicalPlan(data, baseConfig, pid) {
    const pDef = POLICY_PLANS[pid] || POLICY_PLANS.balanced;
    const isFixed = !pDef.isDynamic;
    const hasState = typeof baseConfig.filterStateIdx === "number" && baseConfig.filterStateIdx >= 0;
    // Fixed offers also carry targetBudgetUsd into comparison and export.
    // Keep the precise user input in the cache key for every plan type.
    const budgetKey = hasState ? baseConfig.stateBudgetM : baseConfig.budgetCapB;

    const key = [
      pid,
      baseConfig.behaviorId || "B2",
      pDef.isFlatBudgetMatched || isFixed ? 1 : baseConfig.tierCount ?? 5,
      hasState ? baseConfig.filterStateIdx : "US",
      budgetKey
    ].join("|");

    if (_canonicalCache.has(key)) return _canonicalCache.get(key);
    if (_canonicalCache.size >= 48) {
      _canonicalCache.delete(_canonicalCache.keys().next().value);
    }

    const res = solvePolicyPlan(data, {
      ...baseConfig,
      planId: pid,
      weights: pDef.weights
    });
    _canonicalCache.set(key, res);
    return res;
  }

  function computeBenchmarkSuite(data, baseConfig) {
    const ids = [
      "zero_subsidy",
      "equal_budget_flat",
      "flat_4000",
      "legacy_30",
      "energy_max",
      "carbon_max",
      "equity_first",
      "behavior_robust",
      "balanced"
    ];
    const results = {};
    for (let i = 0; i < ids.length; i++) {
      results[ids[i]] = solveCanonicalPlan(data, baseConfig, ids[i]);
    }
    return results;
  }

  global.SolarOptimizer = {
    CANDIDATE_LEVELS,
    BEH_IDS,
    POLICY_PLANS,
    getDefaultStateBudgetM,
    ensureSurface,
    solvePolicyPlan,
    solveCanonicalPlan,
    stressTestAcrossBehaviors,
    computeBenchmarkSuite
  };
})(typeof window !== "undefined" ? window : globalThis);
