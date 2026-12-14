#!/usr/bin/env node
/* Run from the site directory with node scripts/check_models.cjs.
 * These are regression checks against this dataset and implementation.
 * They do not test how well the models predict real program outcomes.
 */
'use strict';
const assert = require('node:assert/strict');
const started = Date.now();
global.window = global;
require('../data/national_solar_data.js');
require('../src/models/behavior.js');
require('../src/models/objectives.js');
require('../src/models/optimizer.js');
const { SUNSIGHT_DATA: data, SolarOptimizer: opt } = global;
const { zips, states, meta } = data;
const sum = xs => xs.reduce((a, b) => a + b, 0);
const counters = { plans: 0, stressRows: 0, assignments: 0 };
const stateIndex = code => code === 'US' ? null : states.findIndex(s => s.code === code);
const zipIndex = new Map();
const groups = states.map(() => []);
function close(actual, expected, label, tolerance = 1e-7 + Math.abs(expected) * 1e-10) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    label + ' expected ' + expected + ', got ' + actual);
}

// Verify the dataset, including ZIPs with leading zeros and rounded cohort shares.
assert.equal(zips.length, 10497);
assert.equal(zips.length, meta.zipCount);
assert.equal(states.length, 51);
assert.equal(states.length, meta.stateCount);
assert.equal(new Set(states.map(s => s.code)).size, 51);
assert.ok(stateIndex('DC') >= 0);
zips.forEach((z, i) => {
  const code = String(z[0]).padStart(5, '0');
  assert.match(code, /^\d{5}$/);
  assert.ok(!zipIndex.has(code), 'Duplicate ZIP ' + code);
  zipIndex.set(code, i);
  assert.equal(z.length, 24);
  assert.ok(z.every((n, j) => j === 15 || Number.isFinite(n)), 'Missing value in ZIP ' + code);
  assert.ok(groups[z[1]] && z[8] >= z[7], 'Invalid state or roof stock in ZIP ' + code);
  groups[z[1]].push(i);
  const shares = z.slice(16, 20);
  assert.ok(shares.every(x => x >= 0 && x <= 1));
  close(sum(shares), 1, 'Cohort shares in ' + code, 0.00101);
});
assert.ok(groups.every(g => g.length));
for (const [key, col] of [['totalExistingInstalls2025', 7], ['totalQualifiedRoofs', 8], ['totalHouseholds', 9]]) {
  assert.equal(sum(zips.map(z => z[col])), meta[key]);
}
console.log('Coverage:', zipIndex.size, 'ZIPs,', zipIndex.size * 4, 'income cohorts,',
  states.length, 'jurisdictions,', meta.totalHouseholds, 'households.');

// Check totals independently by year, income group, state and counterfactual.
function checkAccounts(e, zero) {
  const ledger = e.stateBreakdown.filter(s => e.filterStateIdx === null || s.stateIdx === e.filterStateIdx);
  assert.equal(e.yearlyInstalls.length, 5);
  assert.equal(e.yearlyAdditionalInstalls.length, 5);
  assert.equal(e.yearlySpendUsd.length, 5);
  close(sum(e.yearlySpendUsd), e.totalSpendUsd, 'Annual spend');
  close(sum(e.yearlyInstalls), e.newInstalls, 'Annual installations');
  close(sum(e.yearlyAdditionalInstalls), e.additionalInstalls, 'Annual increment');
  close(sum(e.cohortSpendUsd), e.totalSpendUsd, 'Cohort spend');
  close(sum(e.cohortInstalls), e.newInstalls, 'Cohort installations');
  for (const key of ['totalSpendUsd', 'additionalInstalls', 'newInstalls', 'windfallSpendUsd']) {
    close(sum(ledger.map(r => r[key])), e[key], 'Ledger ' + key);
  }
  close(e.cumulativeYearlyCo2Mt[4] * 23.5, e.additionalLifetimeCo2Mt, 'Lifetime CO2');
  if (zero) {
    for (let y = 0; y < 5; y++) {
      close(e.yearlyAdditionalInstalls[y], e.yearlyInstalls[y] - zero.yearlyInstalls[y], 'Year ' + (2027 + y));
    }
    close(e.additionalInstalls, e.newInstalls - zero.newInstalls, 'Incremental installs');
    close(e.additionalLifetimeEnergyTwh, e.lifetimeEnergyTwh - zero.lifetimeEnergyTwh, 'Incremental TWh');
    close(e.additionalLifetimeCo2Mt, e.lifetimeCo2Mt - zero.lifetimeCo2Mt, 'Incremental CO2');
  }
  if (e.totalSpendUsd > 0) {
    close(sum(e.cohortSpendSharePct), 100, 'Cohort shares');
    close(e.lmiSpendSharePct, 100 * sum(e.cohortSpendUsd.slice(0, 2)) / e.totalSpendUsd, 'Under $75k');
    close(e.additionalityPct + e.windfallDollarPct, 100, 'Spending split');
    close(e.avgPaidRebateUsd * e.paidInstalls, e.totalSpendUsd, 'Mean paid rebate');
    close(e.costPerAddedInstallUsd * e.additionalInstalls, e.totalSpendUsd, 'Cost per added system');
  } else {
    assert.equal(e.additionalInstalls, 0);
    assert.equal(e.additionalLifetimeCo2Mt, 0);
    assert.deepEqual(e.yearlyAdditionalInstalls, [0, 0, 0, 0, 0]);
    assert.deepEqual(e.cohortSpendSharePct, [null, null, null, null]);
    for (const key of ['additionalityPct', 'windfallDollarPct', 'lmiSpendSharePct',
      'costPerAddedInstallUsd', 'netCostPerAddTonUsd', 'avgPaidRebateUsd']) assert.equal(e[key], null, key);
    assert.ok(ledger.every(s => s.windfallDollarPct === null && s.lmiSharePct === null));
  }
}

function solve(code, planId, zero, options = {}) {
  const filterStateIdx = stateIndex(code);
  assert.ok(filterStateIdx === null || filterStateIdx >= 0, code);
  const config = { filterStateIdx, behaviorId: 'B2', budgetCapB: 15.2, tierCount: 5, ...options };
  const p = opt.solveCanonicalPlan(data, config, planId);
  const e = p.evaluation;
  assert.equal(e.scopeCode, code);
  checkAccounts(e, zero);
  const tiers = new Map(p.tierSummary.map(t => [t.tier, t]));
  const counts = new Map();
  let spend = 0, adds = 0;
  for (let i = 0; i < zips.length; i++) {
    const offer = p.rebateSchedule[i];
    if (filterStateIdx !== null && zips[i][1] !== filterStateIdx) {
      assert.equal(offer, 0, 'Out-of-scope offer');
      continue;
    }
    counters.assignments++;
    const tier = p.tierIndexPerZip[i];
    assert.equal(tiers.get(tier)?.nominalUsd, offer, 'ZIP ' + zips[i][0]);
    counts.set(tier, (counts.get(tier) || 0) + 1);
    if (offer === 0) {
      assert.equal(e.zipAdditionalInstalls[i], 0);
      assert.equal(e.zipWindfallPct[i], null);
    }
    spend += offer * e.zipInstalls[i];
    adds += e.zipAdditionalInstalls[i];
  }
  for (const t of tiers.values()) assert.equal(counts.get(t.tier) || 0, t.zipCount);
  // ZIP arrays use Float32. Aggregate metrics are computed at double precision.
  close(spend, e.totalSpendUsd, 'ZIP spend', 0.01 + e.totalSpendUsd * 1e-7);
  close(adds, e.additionalInstalls, 'ZIP increment', 1e-6 + e.additionalInstalls * 1e-7);
  counters.plans++;
  return p;
}

// Frozen B2 reference outputs for the bundled data. Grouping and rounding
// produce slightly different spending even at the same target budget.
const references = {
  US: [[14954711850.90, 681600.417575, 49.81210849, 74.20915780],
       [15055401508.31, 636236.418092, 34.51333275, 66.89558683]],
  MA: [[417194927.56, 19015.063730, 43.77997273, 1.23052954],
       [417358370.84, 19328.105761, 28.48844472, 1.25006301]]
};
// The revised model has no selectable parameter set. Check fixed-offer
// equivalence at all nine levels for every ZIP, including the final year.
assert.equal(typeof opt.setVersion, 'undefined');
assert.equal(typeof opt.getVersion, 'undefined');
const b1 = opt.ensureSurface(data, 'B1').buffers;
const b4 = opt.ensureSurface(data, 'B4').buffers;
assert.deepEqual(b1.installs, b4.installs);
assert.deepEqual(b1.spend, b4.spend);
const hedgeReference = {
  US: [15130831283.60, 690780.445705],
  MA: [417340088.23, 19377.107108]
};
for (const code of ['US', ...states.map(s => s.code)]) {
  const zero = solve(code, 'zero_subsidy').evaluation;
  const plan = solve(code, 'balanced', zero);
  if (code === 'WV') assert.ok(plan.evaluation.totalSpendUsd < plan.targetBudgetUsd / 2);
  if (!references[code]) continue;
  const flat = solve(code, 'equal_budget_flat', zero);
  assert.equal(plan.targetBudgetUsd, code === 'US' ? 15200000000 : 420000000);
  for (const [i, p] of [plan, flat].entries()) {
    const e = p.evaluation;
    const [spend, systems, share, carbon] = references[code][i];
    close(e.totalSpendUsd, spend, code + ' spend', 0.02);
    close(e.additionalInstalls, systems, code + ' additional systems', 0.00001);
    close(e.lmiSpendSharePct, share, code + ' income share');
    close(e.additionalLifetimeCo2Mt, carbon, code + ' lifetime CO2');
    console.log(code, p.planDef.id, '$' + Math.round(e.totalSpendUsd), Math.round(e.additionalInstalls), 'additional systems');
  }
  if (code === 'MA') {
    const i = zipIndex.get('01104');
    assert.equal(plan.rebateSchedule[i], 11200);
    assert.equal(plan.tierIndexPerZip[i], 4);
    close(plan.evaluation.zipAdditionalInstalls[i], 240.21353, '01104 increment', 0.0001);
  }
  for (const tierCount of [1, 3, 9]) {
    const p = solve(code, 'balanced', zero, { tierCount });
    assert.ok(p.tierSummary.length <= tierCount);
    if (tierCount === 1) assert.deepEqual(p.rebateSchedule, flat.rebateSchedule);
  }
  for (const id of ['flat_4000', 'legacy_30', 'energy_max', 'carbon_max', 'equity_first', 'behavior_robust']) {
    const e = solve(code, id, zero).evaluation;
    if (id === 'behavior_robust') {
      const [spend, added] = hedgeReference[code];
      close(e.totalSpendUsd, spend, code + ' hedge spending', 0.02);
      close(e.additionalInstalls, added, code + ' hedge increment', 0.00001);
    }
  }
}

// Fixed B4 agrees with B1. With annual updates, anticipated rebate
// changes alter B4 uptake. Verify the same spending as the revised paper
// implementation before the settings control was removed.
const adjustedTiming = {
  balanced: 400594361.1257462,
  behavior_robust: 403169115.8765513,
  carbon_max: 411191961.7880596
};
for (const [planId, timingSpend] of Object.entries(adjustedTiming)) {
  const ma = stateIndex('MA');
  const plan = solve('MA', planId);
  const rows = opt.stressTestAcrossBehaviors(data, plan, ma, true);
  assert.deepEqual(rows.map(r => r.behaviorId), ['B1', 'B2', 'B3', 'B4']);
  for (const r of rows) {
    const zero = solve('MA', 'zero_subsidy', null, { behaviorId: r.behaviorId }).evaluation;
    checkAccounts(r.lockedEv, zero);
    checkAccounts(r.activeEv, zero);
    assert.equal(r.annualMultipliers[0], 1);
    assert.equal(r.annualMultipliers.length, 5);
    for (let i = 1; i < 5; i++) {
      assert.ok(Math.abs(r.annualMultipliers[i] - r.annualMultipliers[i - 1]) <= 0.200001);
    }
    counters.stressRows++;
  }
  close(rows[1].lockedSpendUsd, plan.evaluation.totalSpendUsd, 'B2 locked');
  assert.ok(Math.abs(rows[1].totalSpendUsd - plan.targetBudgetUsd) < 20000, 'MA B2 repricing target');
  close(rows[0].lockedSpendUsd, rows[3].lockedSpendUsd, 'Fixed B1 and B4');
  assert.deepEqual(rows[0].lockedEv.yearlyInstalls, rows[3].lockedEv.yearlyInstalls);
  assert.ok(Math.abs(rows[0].totalSpendUsd - rows[3].totalSpendUsd) > 100000);
  close(rows[3].totalSpendUsd, timingSpend, 'Adjusted timing response for ' + planId, 0.02);
}
console.log('PASS:', counters.plans, 'plans,', counters.assignments, 'ZIP assignments,',
  counters.stressRows, 'stress rows, revised paper model in', ((Date.now() - started) / 1000).toFixed(2), 'seconds.');
