/**
 * Read a subset of a regional plan without changing the offer in any ZIP.
 * Always use global ZIP indices. Each input code contributes at most once.
 */
(function (global) {
  "use strict";

  const number = (n, digits = 0) => n.toLocaleString("en-US", {
    minimumFractionDigits: digits, maximumFractionDigits: digits
  });
  const money = (n, digits = 0) => n == null ? "—" : "$" + number(n, digits);
  const count = n => n > 0 && n < 0.05 ? "&lt;0.1" : number(n, n > 0 && n < 100 ? 1 : 0);
  const html = value => String(value).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));

  function parse(data, indices, input) {
    const byCode = new Map(data.zips.map((z, i) => [String(z[0]).padStart(5, "0"), i]));
    const allowed = new Set(indices);
    const inputs = String(input ?? "").split(/[\s,]+/).filter(Boolean);
    const unique = new Set(inputs);
    const result = {
      indices: [], invalid: [], uncovered: [], outOfScope: [],
      duplicates: inputs.length - unique.size, requested: unique.size
    };
    for (const token of unique) {
      if (!/^\d{5}$/.test(token)) result.invalid.push(token);
      else if (!byCode.has(token)) result.uncovered.push(token);
      else if (!allowed.has(byCode.get(token))) result.outOfScope.push(token);
      else result.indices.push(byCode.get(token));
    }
    return result;
  }

  function summarize(data, result, indices) {
    const behavior = global.SolarBehavior;
    const refs = behavior.getStateRefs(data.states);
    const life = global.SolarObjectives.EFFECTIVE_LIFETIME_YRS;
    const state = result.evaluation.filterStateIdx;
    const a = {
      zipCount: 0, subsidizedZipCount: 0, totalHouseholds: 0, nonSolarHouseholds: 0,
      totalSpendUsd: 0, lmiSpendUsd: 0, newInstalls: 0, noRebateInstalls: 0,
      additionalInstalls: 0, paidInstalls: 0, additionalLifetimeCo2Tons: 0
    };
    for (const i of new Set(indices)) {
      const z = data.zips[i];
      if (!z || (state != null && state >= 0 && z[1] !== state)) continue;
      const offer = result.rebateSchedule[i];
      const simulate = amount => behavior.simulateZip5Year(
        z, data.states[z[1]], amount, result.behaviorId, null, refs[z[1]]
      );
      // Use the same unrounded cohort projections as the regional evaluator.
      const sim = simulate(offer);
      const without = offer > 0 ? simulate(0).newInstalls : sim.newInstalls;
      const added = Math.max(0, sim.newInstalls - without);
      a.zipCount++;
      if (offer > 0) {
        a.subsidizedZipCount++;
        a.paidInstalls += sim.newInstalls;
      }
      a.totalHouseholds += z[9];
      a.nonSolarHouseholds += Math.max(1, z[9] - z[7] - sim.newInstalls);
      a.totalSpendUsd += sim.totalSpend;
      a.lmiSpendUsd += sim.cohortSpend[0] + sim.cohortSpend[1];
      a.newInstalls += sim.newInstalls;
      a.noRebateInstalls += without;
      a.additionalInstalls += added;
      a.additionalLifetimeCo2Tons += added * z[6] * life;
    }
    a.additionalLifetimeCo2Mt = a.additionalLifetimeCo2Tons / 1e6;
    a.costPerAddedInstallUsd = a.additionalInstalls > 0 ? a.totalSpendUsd / a.additionalInstalls : null;
    a.lmiSpendSharePct = a.totalSpendUsd > 0 ? 100 * a.lmiSpendUsd / a.totalSpendUsd : null;
    a.ratepayerBillMonthlyUsd = a.nonSolarHouseholds > 0 ? a.totalSpendUsd / (60 * a.nonSolarHouseholds) : null;
    return a;
  }

  function render({ data, result, base, indices }, input) {
    const found = parse(data, indices, input);
    if (found.requested === 0) return "<p>Enter five-digit ZIP codes, separated by commas or spaces. Keep any leading zeros.</p>";
    const list = (label, items) => {
      if (!items.length) return "";
      const shown = items.slice(0, 8).map(item => html(item.length > 18 ? item.slice(0, 17) + "…" : item));
      const more = items.length > shown.length ? " and " + number(items.length - shown.length) + " more" : "";
      return '<p><strong>' + label + ' (' + number(items.length) + ')</strong> ' + shown.join(", ") + more + '.</p>';
    };
    const scope = html(result.evaluation.scopeLabel);
    const summary = [
      '<p><strong>' + number(found.indices.length) + ' of ' + number(found.requested) +
        ' unique entries matched</strong> in the ' + scope + ' plan.' +
        (found.duplicates ? ' Repeated entries ignored (' + number(found.duplicates) + ').' : '') + '</p>',
      list("Check for missing digits or extra characters", found.invalid),
      list("Missing from the sample", found.uncovered),
      list("Outside this plan", found.outOfScope),
      found.uncovered.length ? '<p>Missing ZIP codes have no estimate. Check them against local records before reporting totals.</p>' : '',
      found.outOfScope.length ? '<p>Choose the national plan to include ZIP codes from several states. Changing the planning region recalculates the rebates.</p>' : ''
    ].join("");
    if (!found.indices.length) return summary;
    const active = summarize(data, result, found.indices);
    const comparison = summarize(data, base, found.indices);
    const rows = [
      ["ZIP codes with a rebate", a => number(a.subsidizedZipCount)],
      ["Rebate spending", a => money(a.totalSpendUsd)],
      ["New systems without rebates", a => count(a.noRebateInstalls)],
      ["New systems under the plan", a => count(a.newInstalls)],
      ["Additional systems", a => count(a.additionalInstalls)],
      ["Spending per additional system", a => money(a.costPerAddedInstallUsd)],
      ["Share paid to households earning under $75,000", a => a.lmiSpendSharePct == null ? "—" : number(a.lmiSpendSharePct, 1) + "%"],
      ["Lifetime CO₂e avoided by additional systems (metric tons)", a => count(a.additionalLifetimeCo2Tons)],
      ["Monthly cost per household without solar if recovered locally", a => money(a.ratepayerBillMonthlyUsd, 2)]
    ];
    return summary +
      '<p>These estimates cover whole ZIP codes under the existing offers. Utility service boundaries can split ZIP codes.</p>' +
      '<div class="scroll" tabindex="0" role="region" aria-label="Results for matched ZIP codes"><table>' +
      '<thead><tr><th scope="col">Matched ZIP codes · 2027–2031</th><th scope="col">This plan</th><th scope="col">Comparison</th></tr></thead>' +
      '<tbody>' + rows.map(([label, format]) =>
        '<tr><th scope="row">' + label + '</th><td>' + format(active) + '</td><td>' + format(comparison) + '</td></tr>'
      ).join("") + '</tbody></table></div>' +
      '<p>The monthly estimate divides local spending equally over 60 months among households without solar in the matched ZIP codes. Actual bills depend on rate design.' +
      (active.totalSpendUsd === 0 || comparison.totalSpendUsd === 0 || !active.additionalInstalls || !comparison.additionalInstalls ?
        ' A dash marks a share or cost that cannot be calculated because the plan makes no payments or adds no systems.' : '') + '</p>';
  }

  global.SolarArea = { parse, summarize, render };
})(typeof window !== "undefined" ? window : globalThis);
