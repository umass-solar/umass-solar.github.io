/**
 * src/models/behavior.js
 * -----------------------------------------------------------------------------
 * Five literature-grounded Household Solar Adoption Behavior Models (B1-B5)
 * and four policy delivery instruments operating across all 10,497 real U.S.
 * ZIP codes x 4 ACS income cohorts (41,988 cohorts).
 *
 * Grounded in the UMass SOLAR Lab SunSight series & Sloan Energy & Environment
 * framework:
 *   B1: Payback Period Rule (Sigrist et al. BuildSys '26; NREL dGen)
 *   B2: Cash, Credit & Tax-Liability Limits (Borenstein & Davis 2016; Matisoff & Johnson 2017)
 *   B3: Neighbor & Peer Visibility (Bollinger & Gillingham 2012; Zhang et al. 2016)
 *   B4: Upfront Cost Caution / Option Hurdle (Kahneman & Tversky 1979; Bauner & Crago 2015)
 *   B5: Local Norms & Fast-Payback ROI (Sigrist et al. e-Energy '25 & BuildSys '25)
 *
 * Delivery Instruments:
 *   - pos_rebate: Upfront Point-of-Sale Rebate at Purchase
 *   - pos_lmi_finance: Upfront Rebate + Zero-Down Low-Income Financing
 *   - perf_tariff: Ongoing Per-kWh Bill Credit / Production Tariff (e.g., MA SMART; De Groote & Verboven 2019)
 *   - tax_credit: Non-Refundable Tax Credit (Pre-2026 Section 25D Benchmark)
 */

(function (global) {
  "use strict";

  const BEHAVIOR_MODELS = {
    B1: {
      id: "B1",
      shortName: "Payback Period Rule",
      analystLabel: "Payback Period Rule (Standard Planning Baseline)",
      badge: "Standard Baseline",
      citation: "Sigrist et al. (BuildSys '26); NREL dGen",
      summary:
        "Households adopt when simple payback (net upfront cost divided by annual bill savings) falls below their state's historical payback cutoff. Assumes $1 of delayed credit works almost like $1 of upfront cash.",
      blindSpot:
        "Overstates low-income adoption under tax credits or delayed tariffs and misses neighborhood peer effects."
    },
    B2: {
      id: "B2",
      shortName: "Cash & Tax-Liability Limits",
      analystLabel: "Cash, Credit & Tax Limits (Real-World Budget)",
      badge: "Recommended Empirical",
      citation: "Borenstein & Davis (2016); Matisoff & Johnson (2017)",
      summary:
        "Accounts for upfront cash/credit barriers, higher household discounting of delayed bill credits, and federal income-tax limits that prevent lower-income (<$50k) families from monetizing non-refundable tax credits.",
      blindSpot:
        "Highlights why upfront rebates and zero-down financing outperform tax credits and delayed per-kWh tariffs for lower-income homes."
    },
    B3: {
      id: "B3",
      shortName: "Neighbor & Peer Visibility",
      analystLabel: "Neighbor & Peer Influence (Rooftop Diffusion)",
      badge: "Peer Diffusion",
      citation: "Bollinger & Gillingham (2012); Zhang et al. (2016)",
      summary:
        "Installed panels act as visible neighborhood proof: low-adoption 'solar deserts' (<3% rooftop saturation) start slowly unless jump-started, while higher-adoption areas benefit from neighbor imitation.",
      blindSpot:
        "Underserved communities with few existing panels lag behind unless early-year rebates build local visibility."
    },
    B4: {
      id: "B4",
      shortName: "Upfront Cost Caution",
      analystLabel: "Upfront Cost Caution (High Financial Hurdle)",
      badge: "Loss Aversion",
      citation: "Kahneman & Tversky (1979); Bauner & Crago (2015)",
      summary:
        "Households treat solar as an irreversible major expense under rate and tariff uncertainty, requiring discounted 25-year bill savings of ~1.6x out-of-pocket cost before committing.",
      blindSpot:
        "Produces threshold effects: small rebates in high-hurdle areas buy very few added installs, while right-sized upfront rebates unlock strong uptake."
    },
    B5: {
      id: "B5",
      shortName: "Local Norms & Fast ROI",
      analystLabel: "Local Market Norms & Fast-Payback (<6.5 Yr ROI)",
      badge: "Regional Norms",
      citation: "Sigrist et al. (e-Energy '25 & BuildSys '25)",
      summary:
        "Early-adopter markets tolerate 10-13 year paybacks, whereas households in skeptical or fossil-heavy states wait for clear kitchen-table economics (<6.5 year payback) and then adopt rapidly.",
      blindSpot:
        "Explains why high-carbon grids stay untapped under small flat subsidies yet respond strongly to targeted upfront rebates."
    }
  };

  const DELIVERY_VEHICLES = {
    pos_rebate: {
      id: "pos_rebate",
      name: "Upfront Rebate at Purchase (Point-of-Sale)",
      shortName: "Upfront Cash Rebate",
      desc: "Instant discount off the customer's installation invoice; 100% accessible regardless of income-tax liability."
    },
    pos_lmi_finance: {
      id: "pos_lmi_finance",
      name: "Upfront Rebate + Zero-Down Low-Income Loan",
      shortName: "Upfront + 0%-Down LMI",
      desc: "Instant invoice rebate paired with zero-down on-bill or green-bank financing for lower- and moderate-income (<$75k) homes."
    },
    perf_tariff: {
      id: "perf_tariff",
      name: "Per-kWh Production Tariff / Bill Credit (e.g., SMART)",
      shortName: "Per-kWh Bill Tariff",
      desc: "Paid over time per kWh generated on electricity bills. Households discount delayed payments vs. upfront rebates (De Groote & Verboven 2019)."
    },
    tax_credit: {
      id: "tax_credit",
      name: "Non-Refundable Tax Credit (Legacy Sec. 25D)",
      shortName: "Tax Credit (Sec. 25D)",
      desc: "Claimed at tax filing and capped by federal income-tax liability, missing most low-income (<$35k) households."
    }
  };

  // Cohort definitions: Q1 (<$35k), Q2 ($35k-$75k), Q3 ($75k-$150k), Q4 ($150k+)
  const COHORT_LABELS = [
    "Low-Income (<$35k)",
    "Moderate ($35k-$75k)",
    "Middle ($75k-$150k)",
    "Upper ($150k+)"
  ];
  const TAX_CAP_USD = [350, 2650, 7800, 16000];
  const TAX_DELAY_FACTOR = [0.72, 0.82, 0.92, 0.97];
  // Present-value perception of multi-year per-kWh tariff stream relative to $1 upfront rebate (De Groote & Verboven 2019)
  const TARIFF_PV_DISCOUNT = [0.52, 0.64, 0.78, 0.88];
  const IMPLICIT_DISCOUNT = [0.20, 0.135, 0.085, 0.055];
  const LIQUIDITY_BASE_STD = [0.26, 0.56, 0.88, 0.99];
  const LIQUIDITY_BASE_LMI_FIN = [0.88, 0.94, 0.96, 0.99];

  function sigmoid(x) {
    if (x > 12) return 0.999994;
    if (x < -12) return 0.000006;
    return 1.0 / (1.0 + Math.exp(-x));
  }

  function pvAnnuityFactor(r) {
    const netR = Math.max(0.005, r - 0.02);
    return (1.0 - Math.pow(1.0 + netR, -25)) / netR;
  }

  const PV_FACTORS_B2 = IMPLICIT_DISCOUNT.map(pvAnnuityFactor);
  const PV_FACTOR_B4 = pvAnnuityFactor(0.075);

  /**
   * Compute effective perceived upfront-equivalent dollar value for income cohort q (0..3).
   */
  function effectiveSubsidy(fedUsd, stateUsd, q, vehicle, behaviorId) {
    if (fedUsd <= 0 && stateUsd <= 0) return 0;
    const f = fedUsd > 0 ? fedUsd : 0;
    const s = stateUsd > 0 ? stateUsd : 0;
    if (behaviorId === "B1") {
      return vehicle === "perf_tariff" ? 0.94 * (f + s) : f + s;
    }
    if (vehicle === "tax_credit") {
      const cap = TAX_CAP_USD[q];
      const effFed = (f < cap ? f : cap) * TAX_DELAY_FACTOR[q];
      const effState = s * (0.85 + 0.04 * q);
      return effFed + effState;
    }
    if (vehicle === "perf_tariff") {
      return (f + s) * TARIFF_PV_DISCOUNT[q];
    }
    if (vehicle === "pos_rebate") {
      return f * 1.06 + s * 1.04;
    }
    // pos_lmi_finance
    const lmiBoost = q <= 1 ? 1.14 : 1.05;
    return (f + s) * lmiBoost;
  }

  let _cachedStateRefs = null;
  function getStateRefs(states) {
    if (_cachedStateRefs && _cachedStateRefs.length === states.length) {
      return _cachedStateRefs;
    }
    _cachedStateRefs = states.map((st) => {
      const stateAnnualBase = Math.max(0.0018, Math.min(0.026, st.propYr * 1.65));
      const refSav = Math.max(600, st.avgSunKwhKw * 7.0 * st.elecRate * 0.72);
      const refPayback = Math.max(6.5, Math.min(16.5, 17500 / refSav));
      const normShift = (0.48 - st.repProp) * 6.8;
      const b2Base = Math.max(0.06, sigmoid(((refSav * PV_FACTORS_B2[2]) / 17500 - 0.92) * 3.0));
      const b4Base = Math.max(0.05, sigmoid(((refSav * PV_FACTOR_B4) / (1.58 * 17500) - 0.92) * 4.6));
      return {
        stateAnnualBase,
        refPayback,
        normShift,
        b2Base,
        b4Base
      };
    });
    return _cachedStateRefs;
  }

  /**
   * Core annual cohort adoption probability p_{z,q,t} in [0, 0.18].
   */
  function cohortAnnualAdoptionProbFast(
    savingsYr,
    povertyProp,
    stRef,
    q,
    fedUsd,
    stateUsd,
    yearIdx,
    currentUtil,
    behId,
    vehicle,
    baseCost
  ) {
    const effSub = effectiveSubsidy(fedUsd, stateUsd, q, vehicle, behId);
    const netCost = Math.max(1200, baseCost - effSub);
    const payback = netCost / (savingsYr > 180 ? savingsYr : 180);
    const timeMaturity = 1.0 + 0.065 * yearIdx;

    let hazard = 0.0;

    if (behId === "B1") {
      const threshold = Math.min(15.5, stRef.refPayback - 2.0 + 0.50 * yearIdx);
      const resp = sigmoid((threshold - payback) / 1.85);
      const baseResp = Math.max(0.05, sigmoid((threshold - stRef.refPayback) / 1.85));
      hazard = stRef.stateAnnualBase * timeMaturity * (resp / baseResp) * 0.56;
    } else if (behId === "B2") {
      const pvSavings = savingsYr * PV_FACTORS_B2[q];
      const npvRatio = pvSavings / netCost;
      let liqGate;
      if (vehicle === "pos_lmi_finance") {
        liqGate = LIQUIDITY_BASE_LMI_FIN[q];
      } else {
        // Delayed tax credits give 0 upfront invoice relief; ongoing per-kWh tariffs give only partial financing relief
        const reliefFactor = vehicle === "tax_credit" ? 0.0 : vehicle === "perf_tariff" ? 0.22 : 1.0;
        const costRelief = reliefFactor * Math.max(0, (17500 - netCost) / 15000);
        liqGate = Math.min(0.96, LIQUIDITY_BASE_STD[q] + (1.0 - LIQUIDITY_BASE_STD[q]) * 0.58 * costRelief);
      }
      const resp = sigmoid((npvRatio - 0.92) * 3.0);
      hazard = stRef.stateAnnualBase * timeMaturity * liqGate * (resp / stRef.b2Base) * 0.72;
    } else if (behId === "B3") {
      const threshold = Math.min(15.2, stRef.refPayback - 1.9 + 0.45 * yearIdx);
      const finAttractive = sigmoid((threshold - payback) / 1.9);
      const baseFin = Math.max(0.05, sigmoid((threshold - stRef.refPayback) / 1.9));
      const peerBoost = 0.42 + 11.5 * (currentUtil < 0.15 ? currentUtil : 0.15);
      const seedKick = netCost < 10200 && currentUtil < 0.03 ? 1.42 : 1.0;
      hazard = stRef.stateAnnualBase * (finAttractive / baseFin) * peerBoost * seedKick * 0.54;
    } else if (behId === "B4") {
      const delayDisc = vehicle === "tax_credit" ? 0.78 : vehicle === "perf_tariff" ? 0.84 : 1.0;
      const ptSub = effSub * delayDisc;
      const ptNetCost = Math.max(1200, baseCost - ptSub);
      const pv25 = savingsYr * PV_FACTOR_B4;
      const optionRatio = pv25 / (1.58 * ptNetCost);
      const resp = sigmoid((optionRatio - 0.92) * 4.6);
      hazard = stRef.stateAnnualBase * timeMaturity * (resp / stRef.b4Base) * 0.44;
    } else {
      const threshold = Math.max(5.4, Math.min(15.2, stRef.refPayback - 1.8 + stRef.normShift * 0.55 + 0.40 * yearIdx));
      const baseThresh = Math.max(5.4, Math.min(15.2, stRef.refPayback - 1.8 + stRef.normShift * 0.55));
      const baseResp = Math.max(0.05, sigmoid((baseThresh - stRef.refPayback) / 1.80));
      const kitchenBonus = payback < 6.6 && stRef.normShift < 0 ? 1.38 : 1.0;
      const resp = sigmoid((threshold - payback) / 1.80) * kitchenBonus;
      hazard = stRef.stateAnnualBase * timeMaturity * (resp / baseResp) * 0.54;
    }

    const povFriction =
      vehicle === "pos_lmi_finance"
        ? 1.0 - 0.14 * povertyProp
        : 1.0 - 0.36 * povertyProp * (q === 0 ? 1.0 : 0.4);

    const out = hazard * (povFriction > 0.35 ? povFriction : 0.35);
    return out < 0 ? 0 : out > 0.18 ? 0.18 : out;
  }

  function cohortAnnualAdoptionProb(zipRow, stateObj, q, fedUsd, stateUsd, yearIdx, currentUtil, params) {
    const refs = getStateRefs([stateObj]);
    const baseCost = 17500 + (params.deltaCostUsd || 0);
    return cohortAnnualAdoptionProbFast(
      zipRow[20 + q],
      zipRow[13],
      refs[0],
      q,
      fedUsd,
      stateUsd,
      yearIdx,
      currentUtil,
      params.behaviorId,
      params.vehicle,
      baseCost
    );
  }

  const SEED_DESERT_SCHED = [1.36, 1.20, 1.00, 0.80, 0.64];
  const SEED_SAT_SCHED = [0.90, 0.78, 0.65, 0.52, 0.40];

  /**
   * Detailed 5-year simulation for a single ZIP (supports optional annualRepriceMultipliers[0..4]).
   */
  function simulateZip5Year(zipRow, stateObj, fedBaseUsd, stateBaseUsd, params, stRefOpt) {
    const existing0 = zipRow[7];
    const qualified = zipRow[8];
    const remaining = qualified - existing0;
    if (remaining <= 0) {
      return {
        newInstalls: 0,
        lmiInstalls: 0,
        fedSpend: 0,
        stateSpend: 0,
        cohortInstalls: [0, 0, 0, 0],
        cohortSpend: [0, 0, 0, 0],
        yearlyInstalls: [0, 0, 0, 0, 0],
        yearlySpend: [0, 0, 0, 0, 0],
        avgPaybackY1: 99
      };
    }

    const stRef = stRefOpt || getStateRefs([stateObj])[0];
    const behId = params.behaviorId;
    const vehicle = params.vehicle;
    const baseCost = 17500 + (params.deltaCostUsd || 0);
    const isSeedTaper = params.temporalMode === "seed_taper";
    const repriceMults = params.annualMultipliers || null;

    let rem0 = remaining * zipRow[16];
    let rem1 = remaining * zipRow[17];
    let rem2 = remaining * zipRow[18];
    let rem3 = remaining * zipRow[19];

    const sav0 = zipRow[20];
    const sav1 = zipRow[21];
    const sav2 = zipRow[22];
    const sav3 = zipRow[23];
    const pov = zipRow[13];

    const invQual = 1.0 / (qualified > 1 ? qualified : 1);
    const util0 = existing0 * invQual;
    const isDesert = util0 < 0.03;
    const isSat = util0 > 0.09;

    const avgPaybackY1 =
      zipRow[16] * (Math.max(1200, baseCost - effectiveSubsidy(fedBaseUsd, stateBaseUsd, 0, vehicle, behId)) / Math.max(180, sav0)) +
      zipRow[17] * (Math.max(1200, baseCost - effectiveSubsidy(fedBaseUsd, stateBaseUsd, 1, vehicle, behId)) / Math.max(180, sav1)) +
      zipRow[18] * (Math.max(1200, baseCost - effectiveSubsidy(fedBaseUsd, stateBaseUsd, 2, vehicle, behId)) / Math.max(180, sav2)) +
      zipRow[19] * (Math.max(1200, baseCost - effectiveSubsidy(fedBaseUsd, stateBaseUsd, 3, vehicle, behId)) / Math.max(180, sav3));

    let totalNew = 0;
    let lmiNew = 0;
    let fedSpend = 0;
    let stateSpend = 0;
    const cohortInstalls = [0, 0, 0, 0];
    const cohortSpend = [0, 0, 0, 0];
    const yearlyInstalls = [0, 0, 0, 0, 0];
    const yearlySpend = [0, 0, 0, 0, 0];
    const taxCreditCapActive = vehicle === "tax_credit" && behId !== "B1";

    for (let y = 0; y < 5; y++) {
      let tMult = 1.0;
      if (isSeedTaper) {
        if (isDesert) tMult = SEED_DESERT_SCHED[y];
        else if (isSat) tMult = SEED_SAT_SCHED[y];
      }
      if (repriceMults) {
        tMult *= repriceMults[y];
      }
      const fedY = Math.min(13500, Math.max(0, fedBaseUsd * tMult));
      const stateY = Math.min(11500, Math.max(0, stateBaseUsd * tMult));
      const currentUtil = (existing0 + totalNew) * invQual;

      const p0 = rem0 > 0.01 ? cohortAnnualAdoptionProbFast(sav0, pov, stRef, 0, fedY, stateY, y, currentUtil, behId, vehicle, baseCost) : 0;
      const p1 = rem1 > 0.01 ? cohortAnnualAdoptionProbFast(sav1, pov, stRef, 1, fedY, stateY, y, currentUtil, behId, vehicle, baseCost) : 0;
      const p2 = rem2 > 0.01 ? cohortAnnualAdoptionProbFast(sav2, pov, stRef, 2, fedY, stateY, y, currentUtil, behId, vehicle, baseCost) : 0;
      const p3 = rem3 > 0.01 ? cohortAnnualAdoptionProbFast(sav3, pov, stRef, 3, fedY, stateY, y, currentUtil, behId, vehicle, baseCost) : 0;

      const a0 = rem0 * p0;
      const a1 = rem1 * p1;
      const a2 = rem2 * p2;
      const a3 = rem3 * p3;

      rem0 -= a0;
      rem1 -= a1;
      rem2 -= a2;
      rem3 -= a3;

      cohortInstalls[0] += a0;
      cohortInstalls[1] += a1;
      cohortInstalls[2] += a2;
      cohortInstalls[3] += a3;

      const yearAdd = a0 + a1 + a2 + a3;
      lmiNew += a0 + a1;

      const f0 = taxCreditCapActive ? (fedY < TAX_CAP_USD[0] ? fedY : TAX_CAP_USD[0]) : fedY;
      const f1 = taxCreditCapActive ? (fedY < TAX_CAP_USD[1] ? fedY : TAX_CAP_USD[1]) : fedY;
      const f2 = taxCreditCapActive ? (fedY < TAX_CAP_USD[2] ? fedY : TAX_CAP_USD[2]) : fedY;
      const f3 = taxCreditCapActive ? (fedY < TAX_CAP_USD[3] ? fedY : TAX_CAP_USD[3]) : fedY;

      const yearFed = a0 * f0 + a1 * f1 + a2 * f2 + a3 * f3;
      const yearSt = yearAdd * stateY;

      cohortSpend[0] += a0 * (f0 + stateY);
      cohortSpend[1] += a1 * (f1 + stateY);
      cohortSpend[2] += a2 * (f2 + stateY);
      cohortSpend[3] += a3 * (f3 + stateY);

      totalNew += yearAdd;
      fedSpend += yearFed;
      stateSpend += yearSt;
      yearlyInstalls[y] = yearAdd;
      yearlySpend[y] = yearFed + yearSt;
    }

    return {
      newInstalls: totalNew,
      lmiInstalls: lmiNew,
      fedSpend,
      stateSpend,
      cohortInstalls,
      cohortSpend,
      yearlyInstalls,
      yearlySpend,
      avgPaybackY1
    };
  }

  /**
   * Batch candidate grid evaluator across all 10,497 ZIPs x M candidate levels (~20 ms).
   */
  function evaluateCandidateGrid(data, levels, stateFedShares, coordMode, params, buffers) {
    const zips = data.zips;
    const states = data.states;
    const stRefs = getStateRefs(states);
    const Z = zips.length;
    const M = levels.length;

    const behId = params.behaviorId;
    const vehicle = params.vehicle;
    const baseCost = 17500 + (params.deltaCostUsd || 0);
    const isSeedTaper = params.temporalMode === "seed_taper";
    const taxCreditCapActive = vehicle === "tax_credit" && behId !== "B1";

    const outInstalls = buffers.installs;
    const outLmi = buffers.lmiInstalls;
    const outFed = buffers.fedSpend;
    const outState = buffers.stateSpend;

    for (let i = 0; i < Z; i++) {
      const z = zips[i];
      const stIdx = z[1];
      const st = states[stIdx];
      const stRef = stRefs[stIdx];
      const fmap = stateFedShares[stIdx];
      const dsireState = st.stateIncentive;

      const existing0 = z[7];
      const qualified = z[8];
      const remaining = qualified - existing0;
      const baseOffset = i * M;

      if (remaining <= 0) {
        for (let m = 0; m < M; m++) {
          const idx = baseOffset + m;
          outInstalls[idx] = 0;
          outLmi[idx] = 0;
          outFed[idx] = 0;
          outState[idx] = 0;
        }
        continue;
      }

      const r0Init = remaining * z[16];
      const r1Init = remaining * z[17];
      const r2Init = remaining * z[18];
      const r3Init = remaining * z[19];
      const sav0 = z[20];
      const sav1 = z[21];
      const sav2 = z[22];
      const sav3 = z[23];
      const pov = z[13];

      const invQual = 1.0 / (qualified > 1 ? qualified : 1);
      const util0 = existing0 * invQual;
      const isDesert = util0 < 0.03;
      const isSat = util0 > 0.09;

      for (let m = 0; m < M; m++) {
        const lvl = levels[m];
        let fedBase, stateBase;
        if (coordMode === "uncoordinated_dsire") {
          fedBase = lvl;
          stateBase = dsireState;
        } else if (coordMode === "standalone_state") {
          fedBase = 0;
          stateBase = lvl;
        } else {
          fedBase = Math.round(lvl * fmap);
          stateBase = lvl - fedBase;
        }

        let rem0 = r0Init, rem1 = r1Init, rem2 = r2Init, rem3 = r3Init;
        let totNew = 0, lmiNew = 0, fSpend = 0, sSpend = 0;

        for (let y = 0; y < 5; y++) {
          let tMult = 1.0;
          if (isSeedTaper) {
            if (isDesert) tMult = SEED_DESERT_SCHED[y];
            else if (isSat) tMult = SEED_SAT_SCHED[y];
          }
          const fedY = fedBase * tMult;
          const stateY = stateBase * tMult;
          const curUtil = (existing0 + totNew) * invQual;

          const a0 = rem0 > 0.01 ? rem0 * cohortAnnualAdoptionProbFast(sav0, pov, stRef, 0, fedY, stateY, y, curUtil, behId, vehicle, baseCost) : 0;
          const a1 = rem1 > 0.01 ? rem1 * cohortAnnualAdoptionProbFast(sav1, pov, stRef, 1, fedY, stateY, y, curUtil, behId, vehicle, baseCost) : 0;
          const a2 = rem2 > 0.01 ? rem2 * cohortAnnualAdoptionProbFast(sav2, pov, stRef, 2, fedY, stateY, y, curUtil, behId, vehicle, baseCost) : 0;
          const a3 = rem3 > 0.01 ? rem3 * cohortAnnualAdoptionProbFast(sav3, pov, stRef, 3, fedY, stateY, y, curUtil, behId, vehicle, baseCost) : 0;

          rem0 -= a0;
          rem1 -= a1;
          rem2 -= a2;
          rem3 -= a3;

          const yrAdd = a0 + a1 + a2 + a3;
          totNew += yrAdd;
          lmiNew += a0 + a1;

          if (taxCreditCapActive) {
            fSpend +=
              a0 * (fedY < 350 ? fedY : 350) +
              a1 * (fedY < 2650 ? fedY : 2650) +
              a2 * (fedY < 7800 ? fedY : 7800) +
              a3 * (fedY < 16000 ? fedY : 16000);
          } else {
            fSpend += yrAdd * fedY;
          }
          sSpend += yrAdd * stateY;
        }

        const idx = baseOffset + m;
        outInstalls[idx] = totNew;
        outLmi[idx] = lmiNew;
        outFed[idx] = fSpend;
        outState[idx] = sSpend;
      }
    }
  }

  global.SunSightBehavior = {
    BEHAVIOR_MODELS,
    DELIVERY_VEHICLES,
    COHORT_LABELS,
    TAX_CAP_USD,
    TARIFF_PV_DISCOUNT,
    getStateRefs,
    effectiveSubsidy,
    cohortAnnualAdoptionProb,
    simulateZip5Year,
    evaluateCandidateGrid
  };
})(typeof window !== "undefined" ? window : globalThis);
