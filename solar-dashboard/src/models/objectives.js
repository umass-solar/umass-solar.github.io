/**
 * src/models/objectives.js
 * -----------------------------------------------------------------------------
 * Multi-objective & ratepayer-accounting evaluation engine across 10,497 ZIPs
 * and 51 jurisdictions (50 states + D.C.).
 *
 * Computes:
 *   - Total vs. Program-Caused (Additional) Installations & Windfall Share
 *   - Program Cost per Caused Installation ($/added system) & Net $/tCO2e
 *   - Non-Solar Ratepayer Electricity Bill Impact ($/month & $/year)
 *   - Distributional Share of Dollars & Installs across Income Brackets (Q1..Q4)
 *   - 25-Year Avoided Carbon, Clean Generation, and Income/Community Equity Parity
 */

(function (global) {
  "use strict";

  const EFFECTIVE_LIFETIME_YRS = 23.5; // 25-yr panel life with 0.5%/yr degradation

  function computeEquityPair(installsA, roofsA, installsB, roofsB) {
    const totInst = installsA + installsB;
    const totRoofs = roofsA + roofsB;
    if (totInst <= 1e-6 || roofsA <= 0 || roofsB <= 0) {
      return { raw: 1.0, pct: 50.0, rateA: 0, rateB: 0 };
    }
    const uAll = totInst / totRoofs;
    const uA = installsA / roofsA;
    const uB = installsB / roofsB;
    const raw = Math.max(0.0, Math.min(2.0, 2.0 - Math.abs(uA - uB) / Math.max(1e-9, uAll)));
    return {
      raw,
      pct: raw * 50.0,
      rateA: uA,
      rateB: uB
    };
  }

  // Precompute per-state median ZIP income & minority share so state-scoped equity is meaningful in every state
  let _stateEquityThresholds = null;
  function getStateEquityThresholds(data) {
    if (_stateEquityThresholds && _stateEquityThresholds.length === data.states.length) {
      return _stateEquityThresholds;
    }
    const S = data.states.length;
    const incLists = Array.from({ length: S }, () => []);
    const minLists = Array.from({ length: S }, () => []);
    for (let i = 0; i < data.zips.length; i++) {
      const z = data.zips[i];
      incLists[z[1]].push(z[10]);
      minLists[z[1]].push(z[11]);
    }
    _stateEquityThresholds = data.states.map((st, s) => {
      const incs = incLists[s].sort((a, b) => a - b);
      const mins = minLists[s].sort((a, b) => a - b);
      const medInc = incs.length > 0 ? incs[Math.floor(incs.length * 0.5)] : st.medianIncome;
      const medBlk = mins.length > 0 ? Math.max(0.015, mins[Math.floor(mins.length * 0.5)]) : 0.052;
      return { medInc, medBlk };
    });
    return _stateEquityThresholds;
  }

  /**
   * Evaluate a ZIP-level incentive schedule (fedSchedule[z], stateSchedule[z])
   * against zero-subsidy counterfactual (zeroBaselineInstalls[z]).
   */
  function evaluatePolicySchedule(data, fedSchedule, stateSchedule, stateFedShares, params, zeroBaselineInstalls, filterStateIdx) {
    const beh = global.SunSightBehavior;
    const zips = data.zips;
    const states = data.states;
    const stRefs = beh.getStateRefs(states);
    const stThresh = getStateEquityThresholds(data);
    const Z = zips.length;
    const S = states.length;

    const hasFilter = typeof filterStateIdx === "number" && filterStateIdx >= 0;
    const medIncThreshold = hasFilter ? stThresh[filterStateIdx].medInc : data.meta.nationalMedianZipIncome;
    const medBlackThreshold = hasFilter ? stThresh[filterStateIdx].medBlk : data.meta.nationalMedianBlackProp;

    const zipInstalls = new Float32Array(Z);
    const zipAdditionalInstalls = new Float32Array(Z);
    const zipWindfallPct = new Float32Array(Z);
    const zipLmiInstalls = new Float32Array(Z);
    const zipCo2TonsYr = new Float32Array(Z);
    const zipPaybackY1 = new Float32Array(Z);

    const stateBreakdown = states.map((st, idx) => ({
      stateIdx: idx,
      code: st.code,
      name: st.name,
      coalProp: st.coalProp,
      cleanProp: st.cleanProp,
      existingDsireUsd: st.stateIncentive,
      fmapSharePct: (stateFedShares ? stateFedShares[idx] : 0.7) * 100,
      zipCount: 0,
      households: 0,
      nonSolarHouseholds: 0,
      qualifiedRoofs: 0,
      existingInstalls: 0,
      newInstalls: 0,
      additionalInstalls: 0,
      lmiInstalls: 0,
      annualCo2Tons: 0,
      lifetimeCo2Mt: 0,
      additionalLifetimeCo2Tons: 0,
      annualEnergyMwh: 0,
      fedSpendUsd: 0,
      stateSpendUsd: 0,
      totalSpendUsd: 0,
      windfallSpendUsd: 0,
      weightedIncentiveNum: 0
    }));

    let totalHouseholds = 0;
    let nonSolarHouseholds = 0;
    let newInstalls = 0;
    let additionalInstalls = 0;
    let subsidizedInstalls = 0;
    let subsidizedAdditional = 0;
    let lmiInstalls = 0;
    let coalGridInstalls = 0;
    let annualCo2Tons = 0;
    let additionalAnnualCo2Tons = 0;
    let program5YrCo2Tons = 0;
    let annualEnergyKwh = 0;
    let fedSpendUsd = 0;
    let stateSpendUsd = 0;
    let windfallSpendUsd = 0;
    let subsidizedZipCount = 0;
    let weightedSubsidyNum = 0;

    const cohortInstalls = [0, 0, 0, 0];
    const cohortSpendUsd = [0, 0, 0, 0];

    let lowIncNew = 0, lowIncStock = 0, lowIncRoofs = 0;
    let highIncNew = 0, highIncStock = 0, highIncRoofs = 0;
    let highBlackNew = 0, highBlackStock = 0, highBlackRoofs = 0;
    let lowBlackNew = 0, lowBlackStock = 0, lowBlackRoofs = 0;

    const yearlyInstalls = [0, 0, 0, 0, 0];
    const yearlySpendUsd = [0, 0, 0, 0, 0];
    const yearlyCo2TonsRate = [0, 0, 0, 0, 0];

    for (let i = 0; i < Z; i++) {
      const z = zips[i];
      const stIdx = z[1];
      const st = states[stIdx];
      const fedUsd = fedSchedule[i];
      const stUsd = stateSchedule[i];
      const totNominal = fedUsd + stUsd;

      const sim = beh.simulateZip5Year(z, st, fedUsd, stUsd, params, stRefs[stIdx]);
      const nNew = sim.newInstalls;
      const nBase = zeroBaselineInstalls ? zeroBaselineInstalls[i] : 0;
      const nAdd = nNew > nBase ? nNew - nBase : 0;
      const wfShare = nNew > 1e-5 ? Math.max(0, Math.min(1, (nNew - nAdd) / nNew)) : 1.0;

      const zipTotSpend = sim.fedSpend + sim.stateSpend;
      const zipWindfallSpend = zipTotSpend * wfShare;

      const co2PerInstallYr = z[6];
      const zipCo2Yr = nNew * co2PerInstallYr;
      const zipAddCo2Yr = nAdd * co2PerInstallYr;
      const zipEnergyKwhYr = nNew * 7.0 * z[4];

      zipInstalls[i] = nNew;
      zipAdditionalInstalls[i] = nAdd;
      zipWindfallPct[i] = wfShare * 100.0;
      zipLmiInstalls[i] = sim.lmiInstalls;
      zipCo2TonsYr[i] = zipCo2Yr;
      zipPaybackY1[i] = sim.avgPaybackY1;

      const zipNonSolarHH = Math.max(1, z[9] - z[7] - nNew);

      // Populate 51-state ledger
      const sb = stateBreakdown[stIdx];
      sb.zipCount += 1;
      sb.households += z[9];
      sb.nonSolarHouseholds += zipNonSolarHH;
      sb.qualifiedRoofs += z[8];
      sb.existingInstalls += z[7];
      sb.newInstalls += nNew;
      sb.additionalInstalls += nAdd;
      sb.lmiInstalls += sim.lmiInstalls;
      sb.annualCo2Tons += zipCo2Yr;
      sb.additionalLifetimeCo2Tons += zipAddCo2Yr * EFFECTIVE_LIFETIME_YRS;
      sb.annualEnergyMwh += zipEnergyKwhYr / 1000.0;
      sb.fedSpendUsd += sim.fedSpend;
      sb.stateSpendUsd += sim.stateSpend;
      sb.totalSpendUsd += zipTotSpend;
      sb.windfallSpendUsd += zipWindfallSpend;
      sb.weightedIncentiveNum += nNew * totNominal;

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

        if (totNominal > 1) {
          subsidizedZipCount += 1;
          subsidizedInstalls += nNew;
          subsidizedAdditional += nAdd;
        }
        if (z[5] >= 500) {
          coalGridInstalls += nNew;
        }
        annualCo2Tons += zipCo2Yr;
        additionalAnnualCo2Tons += zipAddCo2Yr;
        annualEnergyKwh += zipEnergyKwhYr;
        fedSpendUsd += sim.fedSpend;
        stateSpendUsd += sim.stateSpend;
        windfallSpendUsd += zipWindfallSpend;
        weightedSubsidyNum += nNew * totNominal;

        for (let y = 0; y < 5; y++) {
          const yInst = sim.yearlyInstalls[y];
          yearlyInstalls[y] += yInst;
          yearlySpendUsd[y] += sim.yearlySpend[y];
          yearlyCo2TonsRate[y] += yInst * co2PerInstallYr;
          program5YrCo2Tons += yInst * co2PerInstallYr * (5 - y);
        }

        const roofs = z[8];
        const stock = z[7] + nNew;
        if (z[10] <= medIncThreshold) {
          lowIncNew += nNew;
          lowIncStock += stock;
          lowIncRoofs += roofs;
        } else {
          highIncNew += nNew;
          highIncStock += stock;
          highIncRoofs += roofs;
        }

        if (z[11] >= medBlackThreshold) {
          highBlackNew += nNew;
          highBlackStock += stock;
          highBlackRoofs += roofs;
        } else {
          lowBlackNew += nNew;
          lowBlackStock += stock;
          lowBlackRoofs += roofs;
        }
      }
    }

    for (let s = 0; s < S; s++) {
      const sb = stateBreakdown[s];
      sb.lifetimeCo2Mt = (sb.annualCo2Tons * EFFECTIVE_LIFETIME_YRS) / 1e6;
      sb.additionalLifetimeCo2Mt = sb.additionalLifetimeCo2Tons / 1e6;
      sb.fedSpendM = sb.fedSpendUsd / 1e6;
      sb.stateSpendM = sb.stateSpendUsd / 1e6;
      sb.totalSpendM = sb.totalSpendUsd / 1e6;
      sb.lmiSharePct = sb.newInstalls > 0 ? (100.0 * sb.lmiInstalls) / sb.newInstalls : 0;
      sb.additionalityPct = sb.newInstalls > 0 ? (100.0 * sb.additionalInstalls) / sb.newInstalls : 0;
      sb.windfallDollarPct = sb.totalSpendUsd > 1 ? (100.0 * sb.windfallSpendUsd) / sb.totalSpendUsd : 0;
      sb.avgIncentiveUsd = sb.newInstalls > 0 ? sb.weightedIncentiveNum / sb.newInstalls : 0;
      sb.costPerAddedUsd = sb.additionalInstalls > 1 ? sb.totalSpendUsd / sb.additionalInstalls : 0;
      sb.ratepayerBillMonthlyUsd = sb.nonSolarHouseholds > 0 ? sb.stateSpendUsd / (sb.nonSolarHouseholds * 60.0) : 0;
      sb.netCostPerTonUsd =
        sb.additionalLifetimeCo2Tons > 100
          ? sb.totalSpendUsd / sb.additionalLifetimeCo2Tons
          : sb.totalSpendUsd > 0 && sb.annualCo2Tons > 0
          ? sb.totalSpendUsd / (sb.annualCo2Tons * EFFECTIVE_LIFETIME_YRS)
          : 0;
    }

    const totalSpendUsd = fedSpendUsd + stateSpendUsd;
    const inducedSpendUsd = Math.max(0, totalSpendUsd - windfallSpendUsd);
    const lifetimeCo2Tons = annualCo2Tons * EFFECTIVE_LIFETIME_YRS;
    const additionalLifetimeCo2Tons = additionalAnnualCo2Tons * EFFECTIVE_LIFETIME_YRS;

    const incEqNew = computeEquityPair(lowIncNew, lowIncRoofs, highIncNew, highIncRoofs);
    const incEqStock = computeEquityPair(lowIncStock, lowIncRoofs, highIncStock, highIncRoofs);
    const racEqNew = computeEquityPair(highBlackNew, highBlackRoofs, lowBlackNew, lowBlackRoofs);
    const racEqStock = computeEquityPair(highBlackStock, highBlackRoofs, lowBlackStock, lowBlackRoofs);

    const windfallDollarPct =
      totalSpendUsd > 1
        ? Math.max(0.0, Math.min(100.0, (100.0 * windfallSpendUsd) / totalSpendUsd))
        : 0.0;

    const additionalityPct =
      totalSpendUsd > 1
        ? Math.max(0.0, 100.0 - windfallDollarPct)
        : subsidizedInstalls > 1
        ? Math.min(100.0, (100.0 * subsidizedAdditional) / subsidizedInstalls)
        : 0.0;

    const inframarginalPct = totalSpendUsd > 1 ? windfallDollarPct : 0.0;

    const costPerAddedInstallUsd = additionalInstalls > 1 ? totalSpendUsd / additionalInstalls : 0;
    const stateCostPerAddedInstallUsd = additionalInstalls > 1 ? stateSpendUsd / additionalInstalls : 0;
    const avgRecipientSubsidyUsd = subsidizedInstalls > 1 ? totalSpendUsd / subsidizedInstalls : 0;

    // Ratepayer monthly & annual electricity bill recovery across non-solar households (60 months = 5 years)
    const ratepayerBillMonthlyUsd = nonSolarHouseholds > 0 ? stateSpendUsd / (nonSolarHouseholds * 60.0) : 0;
    const ratepayerBillAnnualUsd = ratepayerBillMonthlyUsd * 12.0;

    const totCohortInst = Math.max(1e-6, cohortInstalls[0] + cohortInstalls[1] + cohortInstalls[2] + cohortInstalls[3]);
    const totCohortSp = cohortSpendUsd[0] + cohortSpendUsd[1] + cohortSpendUsd[2] + cohortSpendUsd[3];
    const cohortInstallSharePct = cohortInstalls.map((v) => (100.0 * v) / totCohortInst);
    const cohortSpendSharePct =
      totCohortSp > 1 ? cohortSpendUsd.map((v) => (100.0 * v) / totCohortSp) : cohortInstallSharePct.slice();

    const cumulativeYearlyCo2Mt = [0, 0, 0, 0, 0];
    let runningCo2 = 0;
    for (let y = 0; y < 5; y++) {
      runningCo2 += yearlyCo2TonsRate[y] / 1e6;
      cumulativeYearlyCo2Mt[y] = runningCo2;
    }

    return {
      scopeLabel: hasFilter ? states[filterStateIdx].name : "United States (All 50 States + D.C.)",
      scopeCode: hasFilter ? states[filterStateIdx].code : "US",
      filterStateIdx: hasFilter ? filterStateIdx : null,
      totalHouseholds,
      nonSolarHouseholds,

      // Deployment & Additionality
      newInstalls,
      additionalInstalls,
      subsidizedInstalls,
      additionalityPct,
      inframarginalPct,
      windfallDollarPct,
      costPerAddedInstallUsd,
      stateCostPerAddedInstallUsd,
      avgRecipientSubsidyUsd,
      addedCapacityGw: (newInstalls * 7.0) / 1e6,
      annualEnergyTwh: annualEnergyKwh / 1e9,
      lifetimeEnergyTwh: (annualEnergyKwh * EFFECTIVE_LIFETIME_YRS) / 1e9,

      // Carbon Abatement
      annualCo2Mt: annualCo2Tons / 1e6,
      lifetimeCo2Mt: lifetimeCo2Tons / 1e6,
      additionalLifetimeCo2Mt: additionalLifetimeCo2Tons / 1e6,
      program5YrCo2Mt: program5YrCo2Tons / 1e6,
      grossCostPerTonUsd: lifetimeCo2Tons > 1 ? totalSpendUsd / lifetimeCo2Tons : 0,
      netCostPerAddTonUsd: additionalLifetimeCo2Tons > 1 ? totalSpendUsd / additionalLifetimeCo2Tons : 0,

      // Equity & Distributional Breakdown
      incomeParityPct: incEqNew.pct,
      rawIncomeEquity: incEqNew.raw,
      stockIncomeParityPct: incEqStock.pct,
      lowIncInstallRatePct: incEqNew.rateA * 100,
      highIncInstallRatePct: incEqNew.rateB * 100,

      racialParityPct: racEqNew.pct,
      rawRacialEquity: racEqNew.raw,
      stockRacialParityPct: racEqStock.pct,
      highBlackInstallRatePct: racEqNew.rateA * 100,
      lowBlackInstallRatePct: racEqNew.rateB * 100,

      lmiHouseholdSharePct: newInstalls > 0 ? (100.0 * lmiInstalls) / newInstalls : 0,
      lmiSpendSharePct: cohortSpendSharePct[0] + cohortSpendSharePct[1],
      lowInc35kSpendSharePct: cohortSpendSharePct[0],
      cohortInstalls,
      cohortSpendUsd,
      cohortInstallSharePct,
      cohortSpendSharePct,
      lowIncZipSharePct: newInstalls > 0 ? (100.0 * lowIncNew) / newInstalls : 0,
      highMinorityZipSharePct: newInstalls > 0 ? (100.0 * highBlackNew) / newInstalls : 0,
      coalGridSharePct: newInstalls > 0 ? (100.0 * coalGridInstalls) / newInstalls : 0,

      // Fiscal Outlays & Ratepayer Bills
      fedSpendUsd,
      stateSpendUsd,
      totalSpendUsd,
      windfallSpendUsd,
      inducedSpendUsd,
      fedSpendB: fedSpendUsd / 1e9,
      stateSpendB: stateSpendUsd / 1e9,
      totalSpendB: totalSpendUsd / 1e9,
      fedSpendM: fedSpendUsd / 1e6,
      stateSpendM: stateSpendUsd / 1e6,
      totalSpendM: totalSpendUsd / 1e6,
      ratepayerBillMonthlyUsd,
      ratepayerBillAnnualUsd,
      avgNominalSubsidyUsd: newInstalls > 0 ? weightedSubsidyNum / newInstalls : 0,
      subsidizedZipCount,

      // Trajectories & Spatial Arrays
      yearlyInstalls,
      yearlySpendB: yearlySpendUsd.map((v) => v / 1e9),
      yearlySpendM: yearlySpendUsd.map((v) => v / 1e6),
      cumulativeYearlyCo2Mt,
      zipInstalls,
      zipAdditionalInstalls,
      zipWindfallPct,
      zipLmiInstalls,
      zipCo2TonsYr,
      zipPaybackY1,
      stateBreakdown
    };
  }

  global.SunSightObjectives = {
    EFFECTIVE_LIFETIME_YRS,
    computeEquityPair,
    getStateEquityThresholds,
    evaluatePolicySchedule
  };
})(typeof window !== "undefined" ? window : globalThis);
