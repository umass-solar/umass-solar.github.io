/**
 * src/ui/charts.js
 * -----------------------------------------------------------------------------
 * High-DPI, theme-adaptive HTML5 Canvas charts for Policy Design Space
 * Trade-Offs, 5-Year Rollout Trajectories (2027-2031), 5-Model Behavioral
 * Stress Testing (with Annual Re-Pricing visualization), and Local Household
 * Income-Cohort Response Curves.
 *
 * Automatically scales units between National ($B / Millions) and Single-State
 * ($M / Thousands) views and strictly enforces >=12px typography.
 */

(function (global) {
  "use strict";

  function setupCanvas(canvas) {
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(240, rect.width || 420);
    const h = Math.max(185, rect.height || 250);
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const light = global.SunSightMap ? global.SunSightMap.isLightTheme() : true;
    return {
      ctx,
      w,
      h,
      light,
      fg: light ? "#0f172a" : "#f1f5f9",
      muted: light ? "#64748b" : "#94a3b8",
      grid: light ? "rgba(148,163,184,0.22)" : "rgba(148,163,184,0.16)",
      cardBg: light ? "#ffffff" : "#1e293b"
    };
  }

  function fmtMoneyB(valB) {
    if (Math.abs(valB) < 0.0005) return "$0";
    if (Math.abs(valB) < 1.2) {
      const m = valB * 1000;
      return "$" + (m >= 100 ? Math.round(m) : m.toFixed(0)) + "M";
    }
    return "$" + (valB >= 10 ? valB.toFixed(1) : valB.toFixed(2)) + "B";
  }

  function fmtCo2Mt(mt) {
    if (Math.abs(mt) < 0.005) return "0 Mt";
    if (Math.abs(mt) < 2.0) return mt.toFixed(2) + " Mt";
    if (Math.abs(mt) < 20.0) return mt.toFixed(1) + " Mt";
    return Math.round(mt) + " Mt";
  }

  function fmtInstallsCount(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (n >= 10000) return Math.round(n / 1000) + "k";
    if (n >= 1000) return (n / 1000).toFixed(1) + "k";
    return String(Math.round(n));
  }

  /**
   * 1. Design Space Trade-Off Frontier Scatter Plot
   * Circles = Targeted Schedules | Squares = Untargeted Flat Subsidies
   */
  function drawParetoChart(canvas, benchmarkSuite, activeResult, axisMode) {
    const env = setupCanvas(canvas);
    if (!env || !benchmarkSuite || !activeResult) return;
    const { ctx, w, h, light, fg, muted, grid } = env;

    let xGetter, yGetter, xLabel, yLabel, xFmt, yFmt;
    if (axisMode === "budget_vs_add_carbon") {
      xGetter = (ev) => ev.totalSpendB;
      yGetter = (ev) => ev.additionalLifetimeCo2Mt;
      xLabel = "5-Year Total Program Cost";
      yLabel = "Program-Caused 25-Yr CO2 Avoided";
      xFmt = fmtMoneyB;
      yFmt = fmtCo2Mt;
    } else if (axisMode === "lmi_vs_added") {
      xGetter = (ev) => ev.lmiHouseholdSharePct;
      yGetter = (ev) => ev.additionalInstalls;
      xLabel = "Lower- & Moderate-Income (<$75k) Share of Installs (%)";
      yLabel = "Program-Caused Installations";
      xFmt = (v) => v.toFixed(0) + "%";
      yFmt = fmtInstallsCount;
    } else {
      xGetter = (ev) => ev.incomeParityPct;
      yGetter = (ev) => ev.additionalLifetimeCo2Mt;
      xLabel = "Income Equity Parity Index (100% = Equal Uptake)";
      yLabel = "Program-Caused 25-Yr CO2 Avoided";
      xFmt = (v) => v.toFixed(0) + "%";
      yFmt = fmtCo2Mt;
    }

    const pts = [];
    const order = [
      ["status_quo_0", "Status Quo ($0)", "#94a3b8", false],
      ["equal_budget_flat", "Equal-Budget Flat", "#ef4444", false],
      ["paper3_flat_23", "Flat $4k", "#f59e0b", false],
      ["legacy_30", "Legacy 30%", "#dc2626", false],
      ["energy_max", "Power-Max", "#0284c7", true],
      ["carbon_max", "Carbon-Max", "#059669", true],
      ["equity_first", "Equitable Access", "#0d9488", true],
      ["behavior_robust", "Behavior-Robust", "#0f766e", true],
      ["balanced_compact", "Balanced", "#2563eb", true]
    ];

    for (const [id, lbl, col, isTarget] of order) {
      if (!benchmarkSuite[id]) continue;
      // In single-state standalone mode, omit $4k/Legacy 30% if way outside state budget scale to keep axes crisp
      if (
        activeResult.isStateStandalone &&
        (id === "paper3_flat_23" || id === "legacy_30") &&
        activeResult.planDef.id !== id
      ) {
        continue;
      }
      const ev = benchmarkSuite[id].evaluation;
      pts.push({
        id,
        label: lbl,
        color: col,
        isTargeted: isTarget,
        isActive: activeResult.planDef.id === id,
        x: xGetter(ev),
        y: yGetter(ev)
      });
    }

    if (activeResult.planDef.id === "custom") {
      const ev = activeResult.evaluation;
      pts.push({
        id: "custom",
        label: "Custom Mix",
        color: "#ea580c",
        isTargeted: true,
        isActive: true,
        x: xGetter(ev),
        y: yGetter(ev)
      });
    }

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const spanRawX = Math.max(1e-4, maxX - minX);
    const spanRawY = Math.max(1e-4, maxY - minY);
    const padX = spanRawX * 0.18;
    const padY = spanRawY * 0.20;
    minX = Math.max(0, minX - padX);
    maxX = axisMode === "budget_vs_add_carbon" ? maxX + padX : Math.min(100, maxX + padX * 0.85);
    minY = Math.max(0, minY - padY);
    maxY = maxY + padY;

    const mLeft = 74, mRight = 28, mTop = 18, mBottom = 42;
    const pw = w - mLeft - mRight;
    const ph = h - mTop - mBottom;
    const sx = (v) => mLeft + ((v - minX) / Math.max(1e-6, maxX - minX)) * pw;
    const sy = (v) => mTop + ph - ((v - minY) / Math.max(1e-6, maxY - minY)) * ph;

    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.font = "500 12px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillStyle = muted;

    for (let i = 0; i <= 4; i++) {
      const yVal = minY + (i / 4) * (maxY - minY);
      const py = sy(yVal);
      ctx.beginPath();
      ctx.moveTo(mLeft, py);
      ctx.lineTo(w - mRight, py);
      ctx.stroke();
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(yFmt(yVal), mLeft - 8, py);
    }

    for (let i = 0; i <= 4; i++) {
      const xVal = minX + (i / 4) * (maxX - minX);
      const px = sx(xVal);
      ctx.beginPath();
      ctx.moveTo(px, mTop);
      ctx.lineTo(px, mTop + ph);
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(xFmt(xVal), px, mTop + ph + 7);
    }

    ctx.fillStyle = muted;
    ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(xLabel, mLeft + pw * 0.5, h - 13);

    ctx.save();
    ctx.translate(14, mTop + ph * 0.5);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(yLabel, 0, 0);
    ctx.restore();

    // Dashed line across untargeted flat subsidies
    const flatPts = pts.filter((p) => !p.isTargeted).sort((a, b) => a.x - b.x);
    if (flatPts.length >= 2) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = light ? "rgba(239,68,68,0.42)" : "rgba(248,113,113,0.42)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      flatPts.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(sx(p.x), sy(p.y));
        else ctx.lineTo(sx(p.x), sy(p.y));
      });
      ctx.stroke();
      ctx.restore();
    }

    // Solid curve across targeted schedules
    const dynPts = pts.filter((p) => p.isTargeted).sort((a, b) => a.x - b.x);
    if (dynPts.length >= 2) {
      ctx.save();
      ctx.strokeStyle = light ? "rgba(37,99,235,0.38)" : "rgba(96,165,250,0.42)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      dynPts.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(sx(p.x), sy(p.y));
        else ctx.lineTo(sx(p.x), sy(p.y));
      });
      ctx.stroke();
      ctx.restore();
    }

    const placedBoxes = [];
    // Prioritize labeling active point first so its label never gets bumped
    const drawOrder = [...pts].sort((a, b) => (a.isActive === b.isActive ? 0 : a.isActive ? -1 : 1));
    // Draw shapes first in normal order
    for (const p of pts) {
      const px = sx(p.x);
      const py = sy(p.y);
      const r = p.isActive ? 7.5 : 5.5;

      if (p.isActive) {
        ctx.beginPath();
        ctx.arc(px, py, 12.5, 0, Math.PI * 2);
        ctx.fillStyle = light ? "rgba(37,99,235,0.14)" : "rgba(96,165,250,0.22)";
        ctx.fill();
      }

      ctx.beginPath();
      if (p.isTargeted) {
        ctx.arc(px, py, r, 0, Math.PI * 2);
      } else {
        ctx.rect(px - r * 0.88, py - r * 0.88, r * 1.76, r * 1.76);
      }
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.lineWidth = p.isActive ? 2.4 : 1.5;
      ctx.strokeStyle = light ? "#ffffff" : "#0f172a";
      ctx.stroke();
    }

    // Place collision-free labels
    for (const p of drawOrder) {
      const px = sx(p.x);
      const py = sy(p.y);
      ctx.font = p.isActive ? "700 12px -apple-system, BlinkMacSystemFont, sans-serif" : "500 12px -apple-system, BlinkMacSystemFont, sans-serif";
      const tw = ctx.measureText(p.label).width;
      const candidates = [
        { dx: 0, dy: -14, align: "center" },
        { dx: 0, dy: 16, align: "center" },
        { dx: 11, dy: 0, align: "left" },
        { dx: -11, dy: 0, align: "right" },
        { dx: 10, dy: -13, align: "left" },
        { dx: -10, dy: 13, align: "right" },
        { dx: -10, dy: -13, align: "right" },
        { dx: 10, dy: 13, align: "left" }
      ];
      let chosen = null;
      for (const c of candidates) {
        const lx = c.align === "center" ? px - tw * 0.5 : c.align === "left" ? px + c.dx : px + c.dx - tw;
        const ly = py + c.dy - 7;
        const box = { x1: lx - 5, y1: ly - 3, x2: lx + tw + 5, y2: ly + 15 };
        if (box.x1 < mLeft + 2 || box.x2 > w - 4 || box.y1 < 2 || box.y2 > mTop + ph - 2) continue;
        const overlaps = placedBoxes.some(
          (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)
        );
        if (!overlaps) {
          chosen = c;
          placedBoxes.push(box);
          break;
        }
      }
      if (!chosen && p.isActive) {
        chosen = candidates[0];
        placedBoxes.push({ x1: px - tw * 0.5 - 5, y1: py - 24, x2: px + tw * 0.5 + 5, y2: py - 6 });
      }
      if (!chosen) continue;

      ctx.fillStyle = p.isActive ? fg : muted;
      ctx.textAlign = chosen.align;
      ctx.textBaseline = "middle";
      ctx.fillText(p.label, px + chosen.dx, py + chosen.dy);
    }
  }

  /**
   * 2. 5-Year Trajectory Comparison (2027-2031: Active Plan vs. Baseline)
   */
  function drawTrajectoryChart(canvas, activeEval, baseEval, activeName, baseName, metricMode) {
    const env = setupCanvas(canvas);
    if (!env || !activeEval) return;
    const { ctx, w, h, light, fg, muted, grid } = env;

    let actSeries, baseSeries, fmt;
    if (metricMode === "co2_rate") {
      actSeries = activeEval.cumulativeYearlyCo2Mt;
      baseSeries = baseEval ? baseEval.cumulativeYearlyCo2Mt : null;
      fmt = fmtCo2Mt;
    } else if (metricMode === "spend") {
      actSeries = activeEval.yearlySpendB;
      baseSeries = baseEval ? baseEval.yearlySpendB : null;
      fmt = fmtMoneyB;
    } else {
      actSeries = activeEval.yearlyInstalls;
      baseSeries = baseEval ? baseEval.yearlyInstalls : null;
      fmt = fmtInstallsCount;
    }

    let maxV = 1e-6;
    for (let i = 0; i < 5; i++) {
      if (actSeries[i] > maxV) maxV = actSeries[i];
      if (baseSeries && baseSeries[i] > maxV) maxV = baseSeries[i];
    }
    maxV *= 1.18;

    const mLeft = 62, mRight = 40, mTop = 28, mBottom = 36;
    const pw = w - mLeft - mRight;
    const ph = h - mTop - mBottom;
    const sx = (idx) => mLeft + (idx / 4) * pw;
    const sy = (val) => mTop + ph - (val / maxV) * ph;

    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.font = "500 12px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillStyle = muted;

    for (let g = 0; g <= 4; g++) {
      const v = (g / 4) * maxV;
      const py = sy(v);
      ctx.beginPath();
      ctx.moveTo(mLeft, py);
      ctx.lineTo(w - mRight, py);
      ctx.stroke();
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(fmt(v), mLeft - 8, py);
    }

    const years = ["Yr 1 (2027)", "2028", "2029", "2030", "Yr 5 (2031)"];
    years.forEach((lbl, idx) => {
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillStyle = muted;
      ctx.fillText(lbl, sx(idx), mTop + ph + 8);
    });

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillStyle = "#2563eb";
    ctx.fillRect(mLeft, 8, 12, 3);
    ctx.fillStyle = fg;
    ctx.fillText(activeName || "Selected Plan", mLeft + 17, 10);

    if (baseSeries) {
      const off = mLeft + 28 + ctx.measureText(activeName || "Selected Plan").width;
      ctx.save();
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(off, 10);
      ctx.lineTo(off + 14, 10);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = muted;
      ctx.font = "500 12px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText("vs. " + (baseName || "Baseline"), off + 19, 10);
    }

    ctx.beginPath();
    ctx.moveTo(sx(0), sy(0));
    for (let i = 0; i < 5; i++) ctx.lineTo(sx(i), sy(actSeries[i]));
    ctx.lineTo(sx(4), sy(0));
    ctx.closePath();
    ctx.fillStyle = light ? "rgba(37,99,235,0.10)" : "rgba(59,130,246,0.16)";
    ctx.fill();

    if (baseSeries) {
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = light ? "#ef4444" : "#f87171";
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        if (i === 0) ctx.moveTo(sx(i), sy(baseSeries[i]));
        else ctx.lineTo(sx(i), sy(baseSeries[i]));
      }
      ctx.stroke();
      ctx.restore();
    }

    ctx.strokeStyle = light ? "#2563eb" : "#60a5fa";
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      if (i === 0) ctx.moveTo(sx(i), sy(actSeries[i]));
      else ctx.lineTo(sx(i), sy(actSeries[i]));
    }
    ctx.stroke();

    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.arc(sx(i), sy(actSeries[i]), 4, 0, Math.PI * 2);
      ctx.fillStyle = light ? "#2563eb" : "#60a5fa";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = light ? "#ffffff" : "#0f172a";
      ctx.stroke();
    }
  }

  /**
   * 3. Cross-Behavior 5-Model Stress-Test Comparison Bar Chart
   */
  function drawBehaviorStressChart(canvas, stressRows, targetSpendB) {
    const env = setupCanvas(canvas);
    if (!env || !stressRows || !stressRows.length) return;
    const { ctx, w, h, light, fg, muted, grid } = env;

    const mLeft = 206, mRight = 132, mTop = 26, mBottom = 20;
    const pw = Math.max(70, w - mLeft - mRight);
    const ph = h - mTop - mBottom;
    const rowH = ph / stressRows.length;

    let maxCo2 = 1e-4;
    for (const r of stressRows) {
      if (r.additionalLifetimeCo2Mt > maxCo2) maxCo2 = r.additionalLifetimeCo2Mt;
    }
    maxCo2 *= 1.15;

    ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillStyle = muted;
    ctx.textAlign = "left";
    ctx.fillText("If Households Follow...", 8, 14);
    ctx.fillText("Caused CO2 Avoided & Realized Spend", mLeft, 14);

    for (let g = 0; g <= 4; g++) {
      const x = mLeft + (g / 4) * pw;
      ctx.strokeStyle = grid;
      ctx.beginPath();
      ctx.moveTo(x, mTop);
      ctx.lineTo(x, mTop + ph);
      ctx.stroke();
    }

    stressRows.forEach((r, idx) => {
      const cy = mTop + (idx + 0.5) * rowH;
      const barH = Math.min(20, rowH * 0.52);
      const barW = Math.max(4, (r.additionalLifetimeCo2Mt / maxCo2) * pw);

      if (r.isAssumedModel) {
        ctx.fillStyle = light ? "rgba(37,99,235,0.07)" : "rgba(59,130,246,0.12)";
        ctx.fillRect(4, cy - rowH * 0.44, w - 8, rowH * 0.88);
      }

      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = r.isAssumedModel ? "700 12px -apple-system, BlinkMacSystemFont, sans-serif" : "500 12px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillStyle = r.isAssumedModel ? fg : muted;
      ctx.fillText(`${r.shortName} (${r.behaviorId})`, 10, cy);

      const isOverBudget = targetSpendB > 0.01 && r.totalSpendB > targetSpendB * 1.12;
      ctx.beginPath();
      ctx.roundRect(mLeft, cy - barH * 0.5, barW, barH, 4);
      ctx.fillStyle = isOverBudget
        ? light ? "#d97706" : "#fbbf24"
        : r.isAssumedModel
        ? "#2563eb"
        : light
        ? "#0d9488"
        : "#2dd4bf";
      ctx.fill();

      ctx.fillStyle = isOverBudget ? (light ? "#b45309" : "#fcd34d") : fg;
      ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(`${fmtCo2Mt(r.additionalLifetimeCo2Mt)} · ${fmtMoneyB(r.totalSpendB)}`, mLeft + barW + 7, cy);
    });
  }

  /**
   * 4. Single-ZIP Household Adoption Response Curve by Income Bracket (Q1..Q4)
   */
  function drawHouseholdCurveChart(canvas, data, zipIdx, policyResult) {
    const env = setupCanvas(canvas);
    if (!env || !data || zipIdx === null || !policyResult) return;
    const { ctx, w, h, light, fg, muted, grid } = env;

    const beh = global.SunSightBehavior;
    const z = data.zips[zipIdx];
    const st = data.states[z[1]];
    const params = policyResult.simParams;
    const util0 = z[7] / Math.max(1, z[8]);
    const activeTot = policyResult.fedSchedule[zipIdx] + policyResult.stateSchedule[zipIdx];
    const fmap =
      policyResult.coordMode === "uncoordinated_dsire"
        ? 1.0
        : policyResult.coordMode === "standalone_state"
        ? 0.0
        : policyResult.stateFedShares[z[1]];

    const sweeps = [0, 1500, 3000, 4500, 6000, 7500, 9000, 10500, 12000];
    const cohorts = [
      { q: 0, label: "<$35k", color: "#ea580c" },
      { q: 1, label: "$35-75k", color: "#d97706" },
      { q: 2, label: "$75-150k", color: "#059669" },
      { q: 3, label: "$150k+", color: "#2563eb" }
    ];

    let maxPct = 2.0;
    const series = cohorts.map((c) => {
      const pts = sweeps.map((tot) => {
        const fed =
          policyResult.coordMode === "uncoordinated_dsire"
            ? tot
            : policyResult.coordMode === "standalone_state"
            ? 0
            : tot * fmap;
        const stSub =
          policyResult.coordMode === "uncoordinated_dsire"
            ? st.stateIncentive
            : tot - fed;
        let rem = 1.0;
        for (let y = 0; y < 5; y++) {
          const p = beh.cohortAnnualAdoptionProb(z, st, c.q, fed, stSub, y, util0, params);
          rem *= 1.0 - p;
        }
        const pct5Yr = (1.0 - rem) * 100.0;
        if (pct5Yr > maxPct) maxPct = pct5Yr;
        return pct5Yr;
      });
      return { ...c, pts };
    });
    maxPct = Math.min(80, maxPct * 1.18);

    const mLeft = 48, mRight = 18, mTop = 28, mBottom = 38;
    const pw = w - mLeft - mRight;
    const ph = h - mTop - mBottom;
    const sx = (usd) => mLeft + (Math.min(12000, usd) / 12000) * pw;
    const sy = (pct) => mTop + ph - (pct / maxPct) * ph;

    ctx.strokeStyle = grid;
    ctx.font = "500 12px -apple-system, BlinkMacSystemFont, sans-serif";
    for (let g = 0; g <= 3; g++) {
      const v = (g / 3) * maxPct;
      const py = sy(v);
      ctx.beginPath();
      ctx.moveTo(mLeft, py);
      ctx.lineTo(w - mRight, py);
      ctx.stroke();
      ctx.fillStyle = muted;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(v.toFixed(0) + "%", mLeft - 6, py);
    }

    [0, 3000, 6000, 9000, 12000].forEach((usd) => {
      const px = sx(usd);
      ctx.fillStyle = muted;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText("$" + usd / 1000 + "k", px, mTop + ph + 7);
    });

    ctx.fillStyle = muted;
    ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`Incentive Level ($) -> 5-Yr Adoption % in ZIP ${String(z[0]).padStart(5, "0")}`, mLeft + pw * 0.5, h - 13);

    let lx = mLeft;
    cohorts.forEach((c) => {
      ctx.fillStyle = c.color;
      ctx.fillRect(lx, 9, 10, 3);
      ctx.fillStyle = muted;
      ctx.font = "500 12px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(c.label, lx + 14, 11);
      lx += 20 + ctx.measureText(c.label).width;
    });

    const actX = sx(activeTot);
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = light ? "#0f172a" : "#f8fafc";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(actX, mTop);
    ctx.lineTo(actX, mTop + ph);
    ctx.stroke();
    ctx.restore();

    for (const s of series) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      s.pts.forEach((pct, idx) => {
        const px = sx(sweeps[idx]);
        const py = sy(pct);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }
  }

  global.SunSightCharts = {
    fmtMoneyB,
    fmtCo2Mt,
    fmtInstallsCount,
    drawParetoChart,
    drawTrajectoryChart,
    drawBehaviorStressChart,
    drawHouseholdCurveChart
  };
})(typeof window !== "undefined" ? window : globalThis);
