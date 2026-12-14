/**
 * src/models/objectives.js
 * -----------------------------------------------------------------------------
 * Multi-objective and windfall-accounting evaluator across 10,497 U.S. ZIP
 * codes and 51 jurisdictions (50 states + D.C.), implementing Section 4.1 of
 * the e-Energy '27 working draft:
 *   - Program-Caused (Additional) Installations & Windfall Dollar Share
 *   - Program Cost per Caused System & Non-Solar Monthly Bill Impact
 *   - 25-Year Induced Carbon Offset (F_CO) & rebate dollars/additional tCO2
 *   - 25-Year Clean Energy Generation (F_EG), both total and incremental
 *   - ZIP-group adoption parity by income and Black population share, and
 *     the share of spending allocated to household incomes below $75k
 *
 * Undefined rates/shares are null. A $0 program has no spending distribution.
 */

(function (global) {
  "use strict";

  const EFFECTIVE_LIFETIME_YRS = 23.5; // 25-yr life with 0.5%/yr degradation

  function computeEquityPair(installsA, roofsA, installsB, roofsB) {
    const totInst = installsA + installsB;
    const totRoofs = roofsA + roofsB;
    if (totInst <= 0 || roofsA <= 0 || roofsB <= 0) {
      return {
        raw: null, pct: null,
        rateA: roofsA > 0 ? installsA / roofsA : null,
        rateB: roofsB > 0 ? installsB / roofsB : null
      };
    }
    const uAll = totInst / totRoofs;
    const uA = installsA / roofsA;
    const uB = installsB / roofsB;
    const raw = Math.max(0.0, Math.min(2.0, 2.0 - Math.abs(uA - uB) / Math.max(1e-9, uAll)));
    return { raw, pct: raw * 50.0, rateA: uA, rateB: uB };
  }

  let _stateEquityThresholds = null;
  function getStateEquityThresholds(data) {
    if (_stateEquityThresholds && _stateEquityThresholds.length === data.states.length) {
      return _stateEquityThresholds;
    }
    const S = data.states.length;
    const incLists = Array.from({ length: S }, () => []);
    const blkLists = Array.from({ length: S }, () => []);
    for (let i = 0; i < data.zips.length; i++) {
      const z = data.zips[i];
      incLists[z[1]].push(z[10]);
      blkLists[z[1]].push(z[11]);
    }
    _stateEquityThresholds = data.states.map((st, s) => {
      const incs = incLists[s].sort((a, b) => a - b);
      const blks = blkLists[s].sort((a, b) => a - b);
      const medInc = incs.length > 0 ? incs[Math.floor(incs.length * 0.5)] : st.medianIncome;
      const medBlk = blks.length > 0 ? Math.max(0.015, blks[Math.floor(blks.length * 0.5)]) : 0.052;
      return { medInc, medBlk };
    });
    return _stateEquityThresholds;
  }

  // The solver uses single-precision candidate totals. For reporting, keep the
  // corresponding double-precision $0 trajectory for each ZIP and model. The
  // annual difference can be negative if some installations move to earlier
  // years. Allocating a constant fraction of total adoption to each year
  // would obscure that timing effect.
  const _baselineCache = new WeakMap();
  function baselineFor(data, behId, stRefs) {
    let byModel = _baselineCache.get(data);
    if (!byModel) {
      byModel = new Map();
      _baselineCache.set(data, byModel);
    }
    if (byModel.has(behId)) return byModel.get(behId);
    const totals = new Float64Array(data.zips.length);
    const annual = new Float64Array(5 * data.zips.length);
    data.zips.forEach((z, i) => {
      const sim = global.SolarBehavior.simulateZip5Year(
        z, data.states[z[1]], 0, behId, null, stRefs[z[1]]
      );
      totals[i] = sim.newInstalls;
      annual.set(sim.yearlyInstalls, i * 5);
    });
    const result = { totals, annual };
    byModel.set(behId, result);
    return result;
  }

  /**
   * Evaluate a ZIP-level upfront rebate schedule `rebateSchedule[z]` under
   * behavior model `behId` (with optional `annualMultipliers[0..4]`).
   */
  function evaluateSchedule(data, rebateSchedule, behId, zeroBaselineInstalls, filterStateIdx, annualMultipliers) {
    const beh = global.SolarBehavior;
    const zips = data.zips;
    const states = data.states;
    const stRefs = beh.getStateRefs(states);
    // zeroBaselineInstalls remains in the call signature for the optimizer.
    // Use the same simulation for both sides, including for $0 ZIPs.
    const baseline = baselineFor(data, behId, stRefs);
    const stThresh = getStateEquityThresholds(data);
    const Z = zips.length;
    const S = states.length;

    const hasFilter = typeof filterStateIdx === "number" && filterStateIdx >= 0;
    const medIncThreshold = hasFilter ? stThresh[filterStateIdx].medInc : data.meta.nationalMedianZipIncome;
    const medBlackThreshold = hasFilter ? stThresh[filterStateIdx].medBlk : data.meta.nationalMedianBlackProp;

    const zipInstalls = new Float32Array(Z);
    const zipAdditionalInstalls = new Float32Array(Z);
    const zipWindfallPct = Array(Z).fill(null);
    const zipPaybackY1 = new Float32Array(Z);
    const zipCo2TonsYr = new Float32Array(Z);

    const stateBreakdown = states.map((st, idx) => ({
      stateIdx: idx,
      code: st.code,
      name: st.name,
      zipCount: 0,
      households: 0,
      nonSolarHouseholds: 0,
      qualifiedRoofs: 0,
      existingInstalls: 0,
      newInstalls: 0,
      additionalInstalls: 0,
      lmiInstalls: 0,
      lmiSpendUsd: 0,
      annualCo2Tons: 0,
      additionalLifetimeCo2Tons: 0,
      totalSpendUsd: 0,
      windfallSpendUsd: 0,
      paidInstalls: 0,
      weightedRebateNum: 0
    }));

    let totalHouseholds = 0;
    let nonSolarHouseholds = 0;
    let newInstalls = 0;
    let additionalInstalls = 0;
    let lmiInstalls = 0;
    let annualCo2Tons = 0;
    let additionalAnnualCo2Tons = 0;
    let annualEnergyKwh = 0;
    let additionalAnnualEnergyKwh = 0;
    let paidInstalls = 0;
    let totalSpendUsd = 0;
    let windfallSpendUsd = 0;
    let subsidizedZipCount = 0;
    let weightedRebateNum = 0;

    const cohortInstalls = [0, 0, 0, 0];
    const cohortSpendUsd = [0, 0, 0, 0];

    let lowIncNew = 0, lowIncRoofs = 0;
    let highIncNew = 0, highIncRoofs = 0;
    let highBlackNew = 0, highBlackRoofs = 0;
    let lowBlackNew = 0, lowBlackRoofs = 0;

    const yearlyInstalls = [0, 0, 0, 0, 0];
    const yearlyAdditionalInstalls = [0, 0, 0, 0, 0];
    const yearlySpendUsd = [0, 0, 0, 0, 0];
    const yearlyCo2TonsRate = [0, 0, 0, 0, 0];

    for (let i = 0; i < Z; i++) {
      const z = zips[i];
      const stIdx = z[1];
      const st = states[stIdx];
      const rebateUsd = rebateSchedule[i];

      const sim = beh.simulateZip5Year(z, st, rebateUsd, behId, annualMultipliers || null, stRefs[stIdx]);
      const nNew = sim.newInstalls;
      const nBase = baseline.totals[i];
      const nAdd = rebateUsd > 0 ? Math.max(0, nNew - nBase) : 0;
      const wfShare = nNew > 0 ? Math.max(0, Math.min(1, (nNew - nAdd) / nNew)) : 0;
      const nPaid = rebateUsd <= 0 ? 0 : !annualMultipliers ? nNew :
        sim.yearlyInstalls.reduce((sum, n, y) => sum + (annualMultipliers[y] > 0 ? n : 0), 0);

      const zipSpend = sim.totalSpend;
      const zipWindfall = zipSpend * wfShare;
      const co2PerSystemYr = z[6];
      const zipCo2Yr = nNew * co2PerSystemYr;
      const zipAddCo2Yr = nAdd * co2PerSystemYr;
      const zipEnergyKwhYr = nNew * 7.0 * z[4];

      zipInstalls[i] = nNew;
      zipAdditionalInstalls[i] = nAdd;
      zipWindfallPct[i] = sim.totalSpend > 0 ? wfShare * 100.0 : null;
      zipPaybackY1[i] = sim.avgPaybackY1;
      zipCo2TonsYr[i] = zipCo2Yr;

      const zipNonSolarHH = Math.max(1, z[9] - z[7] - nNew);

      // Accumulate 51-jurisdiction ledger
      const sb = stateBreakdown[stIdx];
      sb.zipCount += 1;
      sb.households += z[9];
      sb.nonSolarHouseholds += zipNonSolarHH;
      sb.qualifiedRoofs += z[8];
      sb.existingInstalls += z[7];
      sb.newInstalls += nNew;
      sb.additionalInstalls += nAdd;
      sb.lmiInstalls += sim.lmiInstalls;
      sb.lmiSpendUsd += sim.cohortSpend[0] + sim.cohortSpend[1];
      sb.annualCo2Tons += zipCo2Yr;
      sb.additionalLifetimeCo2Tons += zipAddCo2Yr * EFFECTIVE_LIFETIME_YRS;
      sb.totalSpendUsd += zipSpend;
      sb.windfallSpendUsd += zipWindfall;
      sb.paidInstalls += nPaid;
      sb.weightedRebateNum += zipSpend;

      if (!hasFilter || stIdx === filterStateIdx) {
        totalHouseholds += z[9];
        nonSolarHouseholds += zipNonSolarHH;
        newInstalls += nNew;
        additionalInstalls += nAdd;
        lmiInstalls += sim.lmiInstalls;

        for (let q = 0; q < 4; q++) {
          cohortInstalls[q] += sim.cohortInstalls[q];
          cohortSpendUsd[q] += sim.cohortSpend[q];
        }

        if (rebateUsd > 1) subsidizedZipCount += 1;
        annualCo2Tons += zipCo2Yr;
        additionalAnnualCo2Tons += zipAddCo2Yr;
        annualEnergyKwh += zipEnergyKwhYr;
        additionalAnnualEnergyKwh += nAdd * 7.0 * z[4];
        paidInstalls += nPaid;
        totalSpendUsd += zipSpend;
        windfallSpendUsd += zipWindfall;
        weightedRebateNum += zipSpend;

        for (let y = 0; y < 5; y++) {
          const yInst = sim.yearlyInstalls[y];
          yearlyInstalls[y] += yInst;
          const yDelta = yInst - baseline.annual[i * 5 + y];
          yearlyAdditionalInstalls[y] += yDelta;
          yearlySpendUsd[y] += sim.yearlySpend[y];
          yearlyCo2TonsRate[y] += yDelta * co2PerSystemYr;
        }

        const roofs = z[8];
        if (z[10] <= medIncThreshold) {
          lowIncNew += nNew;
          lowIncRoofs += roofs;
        } else {
          highIncNew += nNew;
          highIncRoofs += roofs;
        }

        if (z[11] >= medBlackThreshold) {
          highBlackNew += nNew;
          highBlackRoofs += roofs;
        } else {
          lowBlackNew += nNew;
          lowBlackRoofs += roofs;
        }
      }
    }

    for (let s = 0; s < S; s++) {
      const sb = stateBreakdown[s];
      sb.totalSpendM = sb.totalSpendUsd / 1e6;
      sb.additionalLifetimeCo2Mt = sb.additionalLifetimeCo2Tons / 1e6;
      sb.lmiSharePct = sb.totalSpendUsd > 0 ? (100 * sb.lmiSpendUsd) / sb.totalSpendUsd : null;
      sb.windfallDollarPct = sb.totalSpendUsd > 0 ? (100 * sb.windfallSpendUsd) / sb.totalSpendUsd : null;
      // avgRebateUsd includes $0 ZIPs. avgPaidRebateUsd counts only paid installations.
      sb.avgRebateUsd = sb.newInstalls > 0 ? sb.weightedRebateNum / sb.newInstalls : null;
      sb.avgPaidRebateUsd = sb.paidInstalls > 0 ? sb.totalSpendUsd / sb.paidInstalls : null;
      sb.costPerAddedUsd = sb.additionalInstalls > 0 ? sb.totalSpendUsd / sb.additionalInstalls : null;
      sb.ratepayerBillMonthlyUsd = sb.nonSolarHouseholds > 0 ? sb.totalSpendUsd / (sb.nonSolarHouseholds * 60.0) : null;
      sb.netCostPerTonUsd = sb.additionalLifetimeCo2Tons > 0 ? sb.totalSpendUsd / sb.additionalLifetimeCo2Tons : null;
    }

    const inducedSpendUsd = Math.max(0, totalSpendUsd - windfallSpendUsd);
    const lifetimeCo2Tons = annualCo2Tons * EFFECTIVE_LIFETIME_YRS;
    const additionalLifetimeCo2Tons = additionalAnnualCo2Tons * EFFECTIVE_LIFETIME_YRS;

    const incEq = computeEquityPair(lowIncNew, lowIncRoofs, highIncNew, highIncRoofs);
    const racEq = computeEquityPair(highBlackNew, highBlackRoofs, lowBlackNew, lowBlackRoofs);

    const windfallDollarPct =
      totalSpendUsd > 0 ? Math.max(0.0, Math.min(100.0, (100.0 * windfallSpendUsd) / totalSpendUsd)) : null;
    const additionalityPct = totalSpendUsd > 0 ? Math.max(0.0, 100.0 - windfallDollarPct) : null;

    const costPerAddedInstallUsd = additionalInstalls > 0 ? totalSpendUsd / additionalInstalls : null;
    const ratepayerBillMonthlyUsd = nonSolarHouseholds > 0 ? totalSpendUsd / (nonSolarHouseholds * 60.0) : null;

    const totCohortInst = cohortInstalls.reduce((sum, n) => sum + n, 0);
    const totCohortSp = cohortSpendUsd[0] + cohortSpendUsd[1] + cohortSpendUsd[2] + cohortSpendUsd[3];
    const cohortInstallSharePct = cohortInstalls.map((v) => totCohortInst > 0 ? (100.0 * v) / totCohortInst : null);
    const cohortSpendSharePct =
      cohortSpendUsd.map((v) => totCohortSp > 0 ? (100.0 * v) / totCohortSp : null);

    const cumulativeYearlyCo2Mt = [0, 0, 0, 0, 0];
    let runningCo2 = 0;
    for (let y = 0; y < 5; y++) {
      runningCo2 += yearlyCo2TonsRate[y] / 1e6;
      cumulativeYearlyCo2Mt[y] = runningCo2;
    }

    return {
      scopeLabel: hasFilter ? states[filterStateIdx].name : "United States (All 50 + D.C.)",
      scopeCode: hasFilter ? states[filterStateIdx].code : "US",
      filterStateIdx: hasFilter ? filterStateIdx : null,
      totalHouseholds,
      nonSolarHouseholds,

      // Deployment & Windfall Accounting
      newInstalls,
      additionalInstalls,
      additionalityPct,
      windfallDollarPct,
      costPerAddedInstallUsd,
      addedCapacityGw: (newInstalls * 7.0) / 1e6,
      additionalCapacityGw: (additionalInstalls * 7.0) / 1e6,
      additionalLifetimeEnergyTwh: (additionalAnnualEnergyKwh * EFFECTIVE_LIFETIME_YRS) / 1e9,
      lifetimeEnergyTwh: (annualEnergyKwh * EFFECTIVE_LIFETIME_YRS) / 1e9,

      // Carbon Offset
      lifetimeCo2Mt: lifetimeCo2Tons / 1e6,
      additionalLifetimeCo2Mt: additionalLifetimeCo2Tons / 1e6,
      netCostPerAddTonUsd: additionalLifetimeCo2Tons > 0 ? totalSpendUsd / additionalLifetimeCo2Tons : null,

      // Equity & Distributional Split
      // A is ZIP income <= threshold or ZIP Black share >= threshold.
      // Denominators are all qualified roofs. Rates are fractions, not percentages.
      incomePair: incEq,
      racePair: racEq,
      medIncThreshold,
      medBlackThreshold,
      incomeParityPct: incEq.pct,
      racialParityPct: racEq.pct,
      lmiHouseholdSharePct: newInstalls > 0 ? (100.0 * lmiInstalls) / newInstalls : null,
      lmiSpendSharePct: totCohortSp > 0 ? cohortSpendSharePct[0] + cohortSpendSharePct[1] : null,
      cohortInstalls,
      cohortSpendUsd,
      cohortInstallSharePct,
      cohortSpendSharePct,

      // Fixed-Budget Outlay & Bill Equivalent
      totalSpendUsd,
      totalSpendB: totalSpendUsd / 1e9,
      totalSpendM: totalSpendUsd / 1e6,
      windfallSpendUsd,
      inducedSpendUsd,
      ratepayerBillMonthlyUsd,
      avgRebateUsd: newInstalls > 0 ? weightedRebateNum / newInstalls : null,
      avgPaidRebateUsd: paidInstalls > 0 ? totalSpendUsd / paidInstalls : null,
      paidInstalls,
      subsidizedZipCount,

      // Trajectories & Per-ZIP Arrays
      yearlyInstalls,
      yearlyAdditionalInstalls,
      yearlySpendUsd,
      yearlySpendB: yearlySpendUsd.map((v) => v / 1e9),
      cumulativeYearlyCo2Mt,
      zipInstalls,
      zipAdditionalInstalls,
      zipWindfallPct,
      zipPaybackY1,
      zipCo2TonsYr,
      stateBreakdown
    };
  }

  global.SolarObjectives = {
    EFFECTIVE_LIFETIME_YRS,
    computeEquityPair,
    getStateEquityThresholds,
    evaluateSchedule
  };
})(typeof window !== "undefined" ? window : globalThis);
