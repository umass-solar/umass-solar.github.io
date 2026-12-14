/**
 * src/models/behavior.js
 * -----------------------------------------------------------------------------
 * Four household solar adoption scenarios with shared calibration inputs
 * (B1-B4) for direct upfront per-system rebates across 10,497 U.S. ZIP codes x
 * 4 ACS income cohorts (41,988 cohorts), implementing Section 3 & Appendix A
 * of the latest e-Energy '27 working draft:
 *
 *   B1: Payback Rule (Across Areas)
 *       NREL dGen; Gillingham & Tsvetanov (2019); Colas & Reynier (2026)
 *   B2: Credit & Discounting (Across Income Cohorts)
 *       Colas & Reynier (2025); Bollinger et al. (2025); O'Shaughnessy & Barbose (2026)
 *   B3: Neighbor Visibility (Along Installed Base)
 *       Bollinger & Gillingham (2012); Rai & Robinson (2015); Zhang et al. (2016)
 *   B4: Intertemporal Timing (Across Years)
 *       Bauner & Crago (2015); Hughes & Podolefsky (2015); Langer & Lemoine (2022); Souyris et al. (2026)
 */

(function (global) {
  "use strict";

  const BASE_SYSTEM_COST_USD = 17500; // Standardized 7 kW PV ($2.50/W)
  const COST_FLOOR_USD = 1200;        // Minimum out-of-pocket floor C_min
  const MIN_SAVINGS_USD = 180;        // Annual savings denominator floor S_min
  const MAX_ANNUAL_PROB = 0.18;       // Annual rooftop turnover ceiling p_max
  const MAX_REBATE_USD = 13500;       // Upper rebate clip I_max under re-pricing

  const BEHAVIOR_MODELS = {
    B1: {
      id: "B1",
      shortName: "Payback Rule",
      axis: "Across areas",
      label: "B1 · Payback Rule",
      fullName: "Payback Period Rule (Across Areas)",
      driver: "Relative payback vs. state baseline (elasticity −0.93)",
      citation: "NREL dGen; Gillingham & Tsvetanov (2019); Colas & Reynier (2026)",
      summary:
        "Maps relative payback P / P_ref through a calibrated logistic S-curve anchored to published national demand elasticity (−0.93; ~28% drop when a 30% credit ends).",
      policyNote:
        "Empirically disciplined spatial baseline; omits income credit gates, peer diffusion, and intertemporal timing."
    },
    B2: {
      id: "B2",
      shortName: "Credit & Discounting",
      axis: "Across income cohorts",
      label: "B2 · Credit & Discounting",
      fullName: "Credit Access & Implicit Discounting (Across Cohorts)",
      driver: "17%→11% wealth discount spread + income credit gate",
      citation: "Colas & Reynier (2025); Bollinger et al. (2025); O'Shaughnessy & Barbose (2026)",
      summary:
        "Pairs an empirically anchored 17%–11% implicit discount spread with a credit-access gate that relaxes as upfront rebates cut financed principal (~28% stronger median-income elasticity).",
      policyNote:
        "Shallow flat rebates pay affluent cohorts; closing equity gaps requires deep upfront rebates in lower-income ZIPs."
    },
    B3: {
      id: "B3",
      shortName: "Neighbor Visibility",
      axis: "Along installed base",
      label: "B3 · Neighbor Visibility",
      fullName: "Neighbor Visibility & Peer Diffusion (Installed Base)",
      driver: "Local rooftop saturation factor normalized at 2025 stock",
      citation: "Bollinger & Gillingham (2012); Rai & Robinson (2015); Zhang et al. (2016)",
      summary:
        "Multiplies the calibrated payback curve by a peer-visibility factor normalized to 1.0 at each ZIP's 2025 saturation u_0 and capped at 15%.",
      policyNote:
        "Early installs compound into Years 3–5 peer adoption waves, rewarding early seeding while requiring yearly re-pricing."
    },
    B4: {
      id: "B4",
      shortName: "Intertemporal Timing",
      axis: "Across years",
      label: "B4 · Intertemporal Timing",
      fullName: "Intertemporal Timing & Expectations (Across Years)",
      driver: "Expected rebate changes based on the latest adjustment",
      citation: "Bauner & Crago (2015); Hughes & Podolefsky (2015); Langer & Lemoine (2022); Souyris et al. (2026)",
      summary: "Households use the most recent rebate change to anticipate next year’s offer. With fixed rebates this gives the same results as payback.",
      policyNote: "An expected cut can bring installations forward. An expected increase can encourage households to wait."
    }
  };

  const BEHAVIOR_ORDER = ["B1", "B2", "B3", "B4"];

  // Four ACS household income cohorts: q in {0, 1, 2, 3}
  const COHORT_LABELS = ["<$35k", "$35k–$75k", "$75k–$150k", "$150k+"];
  const IMPLICIT_DISCOUNT = [0.17, 0.155, 0.13, 0.11]; // Bollinger et al. (2025) wealth spread
  const CREDIT_GATE_BASE = [0.58, 0.74, 0.88, 0.96];  // Income-tiered credit access g^base_q

  // Calibrated Appendix A Table 4 constants
  const C1 = 0.65, K1 = 2.15;
  const C2 = 0.78, K2 = 1.65, THETA2 = 0.85;
  const C3 = 0.65, K3 = 2.15, ETA_PEER = 8.0, U_CAP = 0.15;
  const C4 = 1.0, RHO_EXP = 0.60, PSI_TIM = 0.50, ALPHA_TIM = 4.5;

  function sigmoid(x) {
    if (x > 12) return 0.999994;
    if (x < -12) return 0.000006;
    return 1.0 / (1.0 + Math.exp(-x));
  }

  function pvAnnuityFactor(r) {
    const netR = Math.max(0.005, r - 0.02); // 2%/yr utility escalation
    return (1.0 - Math.pow(1.0 + netR, -25)) / netR;
  }

  const PV_FACTORS_B2 = IMPLICIT_DISCOUNT.map(pvAnnuityFactor);

  // A ZIP receipt may request [stateA] then [stateB]. Cache the calibration
  // by the underlying immutable state record, not by the list length.
  const stateRefs = new WeakMap();
  function getStateRefs(states) {
    return states.map((st) => {
      if (stateRefs.has(st)) return stateRefs.get(st);
      const beta = Math.max(0.0018, Math.min(0.026, st.propYr * 1.65));
      const refSav = Math.max(600, st.avgSunKwhKw * 7.0 * st.elecRate * 0.72);
      const refPayback = Math.max(6.5, Math.min(16.5, BASE_SYSTEM_COST_USD / refSav));
      const b2Base = Math.max(0.06, sigmoid(K2 * ((PV_FACTORS_B2[2] * refSav) / BASE_SYSTEM_COST_USD - THETA2)));
      const ref = { beta, refSav, refPayback, b2Base };
      stateRefs.set(st, ref);
      return ref;
    });
  }

  /**
   * Closed-form annual adoption probability p^{(b)}_{z,q,t} in [0, 0.18].
   * Exact implementation of Appendix A Equations (eq:app_cost)-(eq:app_b4).
   *
   * @param {number} savingsYr     Cohort annual electricity bill savings S_{z,q}
   * @param {number} povertyProp   ZIP poverty fraction pov_z in [0,1]
   * @param {object} stRef         State reference calibration { beta, refPayback, b2Base }
   * @param {number} q             Income cohort index 0..3
   * @param {number} rebateUsd     Current year rebate I_{z,t}
   * @param {number} prevRebateUsd Prior year rebate I_{z,t-1} (equals I_{z,0} at t=0)
   * @param {number} yearIdx       Program year t in {0,1,2,3,4}
   * @param {number} currentUtil   Current rooftop saturation u_{z,t}
   * @param {number} initUtil      Baseline 2025 rooftop saturation u_{z,0}
   * @param {string} behId         "B1" | "B2" | "B3" | "B4"
   */
  function cohortAnnualProbFast(
    savingsYr,
    povertyProp,
    stRef,
    q,
    rebateUsd,
    prevRebateUsd,
    yearIdx,
    currentUtil,
    initUtil,
    behId
  ) {
    const reb = rebateUsd > 0 ? rebateUsd : 0;
    const netCost = Math.max(COST_FLOOR_USD, BASE_SYSTEM_COST_USD - reb);
    const payback = netCost / (savingsYr > MIN_SAVINGS_USD ? savingsYr : MIN_SAVINGS_USD);
    const relPayback = payback / stRef.refPayback;
    const tauRel = 0.82 + 0.03 * yearIdx;
    const timeMaturity = 1.0 + 0.065 * yearIdx;

    let hazard = 0.0;

    if (behId === "B1" || behId === "B4") {
      const resp = sigmoid(K1 * (tauRel - relPayback));
      const baseResp = Math.max(0.05, sigmoid(K1 * (tauRel - 1.0)));
      const hB1 = C1 * stRef.beta * timeMaturity * (resp / baseResp);

      if (behId === "B1") {
        hazard = hB1;
      } else {
        // B4: Intertemporal Timing & Expectations (eq:app_b4)
        const prevReb = prevRebateUsd >= 0 ? prevRebateUsd : reb;
        // Appendix A.4 uses a constant system price. When offers stay fixed,
        // the expected net cost stays unchanged and B4 agrees with B1.
        const expNextReb = Math.max(0, Math.min(MAX_REBATE_USD, reb + RHO_EXP * (reb - prevReb)));
        const expNextNetCost = Math.max(COST_FLOOR_USD, BASE_SYSTEM_COST_USD - expNextReb);
        const deltaWait = (expNextNetCost - netCost) / BASE_SYSTEM_COST_USD;
        const timingMult = 1.0 + PSI_TIM * Math.tanh(ALPHA_TIM * deltaWait);
        hazard = C4 * hB1 * timingMult;
      }
    } else if (behId === "B2") {
      // B2: Credit Access & Implicit Discounting (eq:app_liq & eq:app_b2)
      const deltaC = Math.max(0.0, BASE_SYSTEM_COST_USD - netCost);
      const gq = Math.min(0.98, CREDIT_GATE_BASE[q] + 0.55 * (1.0 - CREDIT_GATE_BASE[q]) * (deltaC / 15000.0));
      const npvRatio = (PV_FACTORS_B2[q] * savingsYr) / netCost;
      const resp = sigmoid(K2 * (npvRatio - THETA2));
      hazard = C2 * stRef.beta * timeMaturity * gq * (resp / stRef.b2Base);
    } else {
      // B3: Neighbor Visibility & Peer Diffusion normalized to 1.0 at u_{z,0} (eq:app_b3)
      const resp = sigmoid(K3 * (tauRel - relPayback));
      const baseResp = Math.max(0.05, sigmoid(K3 * (tauRel - 1.0)));
      const uCur = currentUtil < U_CAP ? (currentUtil > 0 ? currentUtil : 0) : U_CAP;
      const u0 = initUtil < U_CAP ? (initUtil > 0 ? initUtil : 0) : U_CAP;
      const peerFactor = (1.0 + ETA_PEER * uCur) / (1.0 + ETA_PEER * u0);
      hazard = C3 * stRef.beta * (resp / baseResp) * peerFactor;
    }

    const povFriction = Math.max(0.35, 1.0 - 0.36 * povertyProp * (q === 0 ? 1.0 : 0.4));
    const p = hazard * povFriction;
    return p < 0 ? 0 : p > MAX_ANNUAL_PROB ? MAX_ANNUAL_PROB : p;
  }

  function cohortAnnualProb(zipRow, stateObj, q, rebateUsd, yearIdx, currentUtil, behId, prevRebateUsd) {
    const stRef = getStateRefs([stateObj])[0];
    const initUtil = zipRow[7] / Math.max(1, zipRow[8]);
    const prevReb = prevRebateUsd !== undefined ? prevRebateUsd : rebateUsd;
    return cohortAnnualProbFast(
      zipRow[20 + q],
      zipRow[13],
      stRef,
      q,
      rebateUsd,
      prevReb,
      yearIdx,
      currentUtil,
      initUtil,
      behId
    );
  }

  /**
   * Five-year recursive cohort simulation (2027-2031) for a single ZIP code.
   * Tracks I_{z,t-1} cleanly for B4 and u_{z,0} cleanly for B3.
   */
  function simulateZip5Year(zipRow, stateObj, baseRebateUsd, behId, annualMultipliers, stRefOpt) {
    const existing0 = zipRow[7];
    const qualified = zipRow[8];
    const remaining = qualified - existing0;
    if (remaining <= 0) {
      return {
        newInstalls: 0,
        lmiInstalls: 0,
        totalSpend: 0,
        cohortInstalls: [0, 0, 0, 0],
        cohortSpend: [0, 0, 0, 0],
        yearlyInstalls: [0, 0, 0, 0, 0],
        yearlySpend: [0, 0, 0, 0, 0],
        avgPaybackY1: 99
      };
    }

    const stRef = stRefOpt || getStateRefs([stateObj])[0];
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
    const initUtil = existing0 * invQual;

    const netCostY1 = Math.max(COST_FLOOR_USD, BASE_SYSTEM_COST_USD - Math.max(0, baseRebateUsd));
    const avgPaybackY1 =
      zipRow[16] * (netCostY1 / Math.max(MIN_SAVINGS_USD, sav0)) +
      zipRow[17] * (netCostY1 / Math.max(MIN_SAVINGS_USD, sav1)) +
      zipRow[18] * (netCostY1 / Math.max(MIN_SAVINGS_USD, sav2)) +
      zipRow[19] * (netCostY1 / Math.max(MIN_SAVINGS_USD, sav3));

    let totalNew = 0;
    let lmiNew = 0;
    let totalSpend = 0;
    const cohortInstalls = [0, 0, 0, 0];
    const cohortSpend = [0, 0, 0, 0];
    const yearlyInstalls = [0, 0, 0, 0, 0];
    const yearlySpend = [0, 0, 0, 0, 0];

    let prevReb = Math.min(MAX_REBATE_USD, Math.max(0, baseRebateUsd * (annualMultipliers ? annualMultipliers[0] : 1.0)));

    for (let y = 0; y < 5; y++) {
      const mult = annualMultipliers ? annualMultipliers[y] : 1.0;
      const rebY = Math.min(MAX_REBATE_USD, Math.max(0, baseRebateUsd * mult));
      const curUtil = (existing0 + totalNew) * invQual;

      const a0 = rem0 > 0.01 ? rem0 * cohortAnnualProbFast(sav0, pov, stRef, 0, rebY, prevReb, y, curUtil, initUtil, behId) : 0;
      const a1 = rem1 > 0.01 ? rem1 * cohortAnnualProbFast(sav1, pov, stRef, 1, rebY, prevReb, y, curUtil, initUtil, behId) : 0;
      const a2 = rem2 > 0.01 ? rem2 * cohortAnnualProbFast(sav2, pov, stRef, 2, rebY, prevReb, y, curUtil, initUtil, behId) : 0;
      const a3 = rem3 > 0.01 ? rem3 * cohortAnnualProbFast(sav3, pov, stRef, 3, rebY, prevReb, y, curUtil, initUtil, behId) : 0;

      prevReb = rebY;

      rem0 -= a0;
      rem1 -= a1;
      rem2 -= a2;
      rem3 -= a3;

      cohortInstalls[0] += a0;
      cohortInstalls[1] += a1;
      cohortInstalls[2] += a2;
      cohortInstalls[3] += a3;

      cohortSpend[0] += a0 * rebY;
      cohortSpend[1] += a1 * rebY;
      cohortSpend[2] += a2 * rebY;
      cohortSpend[3] += a3 * rebY;

      const yrAdd = a0 + a1 + a2 + a3;
      const yrSp = yrAdd * rebY;
      totalNew += yrAdd;
      lmiNew += a0 + a1;
      totalSpend += yrSp;
      yearlyInstalls[y] = yrAdd;
      yearlySpend[y] = yrSp;
    }

    return {
      newInstalls: totalNew,
      lmiInstalls: lmiNew,
      totalSpend,
      cohortInstalls,
      cohortSpend,
      yearlyInstalls,
      yearlySpend,
      avgPaybackY1
    };
  }

  /**
   * Stage 1 Response-Surface Cache Builder across all 10,497 ZIPs x M levels.
   * Evaluates constant-level five-year trajectories for the specified response model.
   */
  function evaluateCandidateGrid(data, levels, behId, buffers) {
    const zips = data.zips;
    const states = data.states;
    const stRefs = getStateRefs(states);
    const Z = zips.length;
    const M = levels.length;

    const outInstalls = buffers.installs;
    const outSpend = buffers.spend;

    for (let i = 0; i < Z; i++) {
      const z = zips[i];
      const stRef = stRefs[z[1]];
      const existing0 = z[7];
      const qualified = z[8];
      const remaining = qualified - existing0;
      const baseOffset = i * M;

      if (remaining <= 0) {
        for (let m = 0; m < M; m++) {
          outInstalls[baseOffset + m] = 0;
          outSpend[baseOffset + m] = 0;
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
      const initUtil = existing0 * invQual;

      for (let m = 0; m < M; m++) {
        const reb = levels[m];
        let rem0 = r0Init, rem1 = r1Init, rem2 = r2Init, rem3 = r3Init;
        let totNew = 0;

        for (let y = 0; y < 5; y++) {
          const curUtil = (existing0 + totNew) * invQual;
          const a0 = rem0 > 0.01 ? rem0 * cohortAnnualProbFast(sav0, pov, stRef, 0, reb, reb, y, curUtil, initUtil, behId) : 0;
          const a1 = rem1 > 0.01 ? rem1 * cohortAnnualProbFast(sav1, pov, stRef, 1, reb, reb, y, curUtil, initUtil, behId) : 0;
          const a2 = rem2 > 0.01 ? rem2 * cohortAnnualProbFast(sav2, pov, stRef, 2, reb, reb, y, curUtil, initUtil, behId) : 0;
          const a3 = rem3 > 0.01 ? rem3 * cohortAnnualProbFast(sav3, pov, stRef, 3, reb, reb, y, curUtil, initUtil, behId) : 0;

          rem0 -= a0;
          rem1 -= a1;
          rem2 -= a2;
          rem3 -= a3;
          totNew += a0 + a1 + a2 + a3;
        }

        const idx = baseOffset + m;
        outInstalls[idx] = totNew;
        outSpend[idx] = totNew * reb;
      }
    }
  }

  global.SolarBehavior = {
    BASE_SYSTEM_COST_USD,
    COST_FLOOR_USD,
    MIN_SAVINGS_USD,
    MAX_ANNUAL_PROB,
    MAX_REBATE_USD,
    BEHAVIOR_MODELS,
    BEHAVIOR_ORDER,
    COHORT_LABELS,
    getStateRefs,
    cohortAnnualProbFast,
    cohortAnnualProb,
    simulateZip5Year,
    evaluateCandidateGrid
  };
})(typeof window !== "undefined" ? window : globalThis);
