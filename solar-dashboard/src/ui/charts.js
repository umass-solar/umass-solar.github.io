/**
 * src/ui/charts.js
 * -----------------------------------------------------------------------------
 * Interactive, high-DPI HTML5 Canvas visualizations for:
 *   1. Multi-Objective Pareto Frontier (click any point to switch strategy!)
 *   2. 5-Year Program Rollout Trajectory (2027-2031, hover readout)
 *   3. Cross-Behavior Budget Protection Audit (Locked vs. Annual Re-Pricing
 *      against a dashed Fixed Budget Cap across B1-B4)
 *   4. Selected-ZIP Income-Cohort Adoption S-Curves (<$35k to $150k+)
 */

(function (global) {
  "use strict";

  const FONT = "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif";
  const MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace";

  function setupCanvas(canvas) {
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(260, rect.width || 440);
    const h = Math.max(190, rect.height || 260);
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const light = global.SolarMap ? global.SolarMap.isLightTheme() : true;
    return {
      ctx,
      w,
      h,
      light,
      fg: light ? "#18181b" : "#f1f5f9",
      muted: light ? "#6c6960" : "#8b9bb4",
      grid: light ? "rgba(108,105,96,0.14)" : "rgba(148,163,184,0.14)",
      accent: light ? "#0f766e" : "#2dd4bf",
      solar: light ? "#d97706" : "#f59e0b",
      danger: light ? "#dc2626" : "#f87171",
      surface: light ? "#ffffff" : "#141a24"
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

  function fmtCount(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (n >= 10000) return Math.round(n / 1000) + "k";
    if (n >= 1000) return (n / 1000).toFixed(1) + "k";
    return String(Math.round(n));
  }

  /**
   * 1. Interactive Pareto Trade-Off Frontier
   *    Returns hit targets so app.js can show hover tooltips & click-to-switch!
   */
  function drawParetoChart(canvas, benchmarkSuite, activeResult, axisMode, hoveredId) {
    const env = setupCanvas(canvas);
    if (!env || !benchmarkSuite || !activeResult) return [];
    const { ctx, w, h, light, fg, muted, grid, accent } = env;

    let xGetter, yGetter, xLabel, yLabel, xFmt, yFmt, xClampMax;
    if (axisMode === "budget_vs_carbon") {
      xGetter = (ev) => ev.totalSpendB;
      yGetter = (ev) => ev.additionalLifetimeCo2Mt;
      xLabel = "5-Year Program Spend";
      yLabel = "Caused 25-Yr CO₂ Avoided";
      xFmt = fmtMoneyB;
      yFmt = fmtCo2Mt;
      xClampMax = null;
    } else if (axisMode === "lmi_vs_added") {
      xGetter = (ev) => ev.lmiSpendSharePct;
      yGetter = (ev) => ev.additionalInstalls;
      xLabel = "Lower-Income (<$75k) Dollar Share (%)";
      yLabel = "Program-Caused Installations";
      xFmt = (v) => v.toFixed(0) + "%";
      yFmt = fmtCount;
      xClampMax = 100;
    } else if (axisMode === "racial_vs_carbon") {
      xGetter = (ev) => ev.racialParityPct;
      yGetter = (ev) => ev.additionalLifetimeCo2Mt;
      xLabel = "Racial Equity Parity (100% = Equal Uptake)";
      yLabel = "Caused 25-Yr CO₂ Avoided";
      xFmt = (v) => v.toFixed(0) + "%";
      yFmt = fmtCo2Mt;
      xClampMax = 100;
    } else {
      xGetter = (ev) => ev.incomeParityPct;
      yGetter = (ev) => ev.additionalLifetimeCo2Mt;
      xLabel = "Income Equity Parity (100% = Equal Uptake)";
      yLabel = "Caused 25-Yr CO₂ Avoided";
      xFmt = (v) => v.toFixed(0) + "%";
      yFmt = fmtCo2Mt;
      xClampMax = 100;
    }

    const order = [
      ["zero_subsidy", "Zero ($0)", "#94a3b8", false],
      ["equal_budget_flat", "Equal-Budget Flat", "#dc2626", false],
      ["flat_4000", "Flat $4k", "#f59e0b", false],
      ["legacy_30", "Legacy 30%", "#b91c1c", false],
      ["energy_max", "Clean Power", "#0284c7", true],
      ["carbon_max", "Carbon-Max", "#059669", true],
      ["equity_first", "Equitable Access", "#0d9488", true],
      ["behavior_robust", "Behavior-Robust", "#d97706", true],
      ["balanced", "Balanced", "#0f766e", true]
    ];

    const pts = [];
    for (const [id, lbl, col, isTarget] of order) {
      if (!benchmarkSuite[id]) continue;
      // In single-state mode, omit uncalibrated $4k / Legacy 30% if not active to keep axes readable
      if (activeResult.isStateScope && (id === "flat_4000" || id === "legacy_30") && activeResult.planDef.id !== id) {
        continue;
      }
      const ev = benchmarkSuite[id].evaluation;
      pts.push({
        id,
        label: lbl,
        color: col,
        isTargeted: isTarget,
        isActive: activeResult.planDef.id === id,
        isHovered: hoveredId === id,
        x: xGetter(ev),
        y: yGetter(ev),
        ev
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
        isHovered: hoveredId === "custom",
        x: xGetter(ev),
        y: yGetter(ev),
        ev
      });
    }

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const padX = Math.max(1e-4, maxX - minX) * 0.16;
    const padY = Math.max(1e-4, maxY - minY) * 0.20;
    minX = Math.max(0, minX - padX);
    maxX = xClampMax ? Math.min(xClampMax, maxX + padX * 0.85) : maxX + padX;
    minY = Math.max(0, minY - padY);
    maxY = maxY + padY;

    const mLeft = 84, mRight = 24, mTop = 20, mBottom = 42;
    const pw = w - mLeft - mRight;
    const ph = h - mTop - mBottom;
    const sx = (v) => mLeft + ((v - minX) / Math.max(1e-6, maxX - minX)) * pw;
    const sy = (v) => mTop + ph - ((v - minY) / Math.max(1e-6, maxY - minY)) * ph;

    // Grid & Axes
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.font = `500 11.5px ${MONO}`;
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
    ctx.font = `600 12px ${FONT}`;
    ctx.textAlign = "center";
    ctx.fillText(xLabel, mLeft + pw * 0.5, h - 12);

    ctx.save();
    ctx.translate(14, mTop + ph * 0.5);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(yLabel, 0, 0);
    ctx.restore();

    // Dashed frontier across flat benchmarks
    const flatPts = pts.filter((p) => !p.isTargeted).sort((a, b) => a.x - b.x);
    if (flatPts.length >= 2) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = light ? "rgba(220,38,38,0.36)" : "rgba(248,113,113,0.40)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      flatPts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(sx(p.x), sy(p.y)) : ctx.lineTo(sx(p.x), sy(p.y))));
      ctx.stroke();
      ctx.restore();
    }

    // Solid frontier across targeted schedules
    const dynPts = pts.filter((p) => p.isTargeted).sort((a, b) => a.x - b.x);
    if (dynPts.length >= 2) {
      ctx.save();
      ctx.strokeStyle = light ? "rgba(15,118,110,0.34)" : "rgba(45,212,191,0.38)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      dynPts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(sx(p.x), sy(p.y)) : ctx.lineTo(sx(p.x), sy(p.y))));
      ctx.stroke();
      ctx.restore();
    }

    const hitTargets = [];
    for (const p of pts) {
      const px = sx(p.x);
      const py = sy(p.y);
      const r = p.isActive ? 8 : p.isHovered ? 7.5 : 5.8;
      hitTargets.push({ ...p, px, py, xFmt: xFmt(p.x), yFmt: yFmt(p.y) });

      if (p.isActive || p.isHovered) {
        ctx.beginPath();
        ctx.arc(px, py, 14, 0, Math.PI * 2);
        ctx.fillStyle = light ? "rgba(15,118,110,0.14)" : "rgba(45,212,191,0.20)";
        ctx.fill();
      }

      ctx.beginPath();
      if (p.isTargeted) {
        ctx.arc(px, py, r, 0, Math.PI * 2);
      } else {
        ctx.rect(px - r * 0.85, py - r * 0.85, r * 1.7, r * 1.7);
      }
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.lineWidth = p.isActive ? 2.4 : 1.6;
      ctx.strokeStyle = light ? "#ffffff" : "#0c1017";
      ctx.stroke();
    }

    // Collision-free labels (avoid overlapping other markers & previously placed labels)
    const placed = [];
    const labelOrder = [...hitTargets].sort((a, b) => (a.isActive === b.isActive ? 0 : a.isActive ? -1 : 1));
    for (const p of labelOrder) {
      ctx.font = p.isActive ? `700 12px ${FONT}` : `500 11.5px ${FONT}`;
      const tw = ctx.measureText(p.label).width;
      const cands = [
        { dx: 0, dy: -15, align: "center" },
        { dx: 0, dy: 17, align: "center" },
        { dx: 12, dy: 0, align: "left" },
        { dx: -12, dy: 0, align: "right" },
        { dx: 11, dy: -13, align: "left" },
        { dx: -11, dy: 13, align: "right" },
        { dx: -11, dy: -13, align: "right" },
        { dx: 11, dy: 13, align: "left" }
      ];
      let chosen = null;
      for (const c of cands) {
        const lx = c.align === "center" ? p.px - tw * 0.5 : c.align === "left" ? p.px + c.dx : p.px + c.dx - tw;
        const ly = p.py + c.dy - 7;
        const box = { x1: lx - 4, y1: ly - 2, x2: lx + tw + 4, y2: ly + 14 };
        if (box.x1 < mLeft + 2 || box.x2 > w - 4 || box.y1 < 2 || box.y2 > mTop + ph - 2) continue;
        const hitsLabel = placed.some((b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2));
        const hitsOtherMarker = hitTargets.some(
          (q) => q.id !== p.id && !(box.x2 < q.px - 7 || box.x1 > q.px + 7 || box.y2 < q.py - 7 || box.y1 > q.py + 7)
        );
        if (!hitsLabel && !hitsOtherMarker) {
          chosen = c;
          placed.push(box);
          break;
        }
      }
      if (!chosen && p.isActive) chosen = cands[0];
      if (!chosen) continue;

      ctx.fillStyle = p.isActive ? fg : muted;
      ctx.textAlign = chosen.align;
      ctx.textBaseline = "middle";
      ctx.fillText(p.label, p.px + chosen.dx, p.py + chosen.dy);
    }

    return hitTargets;
  }

  /**
   * 2. 5-Year Rollout Trajectory (2027-2031: Selected vs. Baseline)
   */
  function drawTrajectoryChart(canvas, activeEval, baseEval, activeName, baseName, metricMode) {
    const env = setupCanvas(canvas);
    if (!env || !activeEval) return;
    const { ctx, w, h, light, fg, muted, grid, accent, danger } = env;

    let actSeries, baseSeries, fmt;
    if (metricMode === "co2_rate") {
      actSeries = activeEval.cumulativeYearlyCo2Mt;
      baseSeries = baseEval ? baseEval.cumulativeYearlyCo2Mt : null;
      fmt = fmtCo2Mt;
    } else if (metricMode === "spend") {
      actSeries = activeEval.yearlySpendB;
      baseSeries = baseEval ? baseEval.yearlySpendB : null;
      fmt = fmtMoneyB;
    } else if (metricMode === "total_installs") {
      actSeries = activeEval.yearlyInstalls;
      baseSeries = baseEval ? baseEval.yearlyInstalls : null;
      fmt = fmtCount;
    } else {
      // Default: Program-Caused Annual Installations (shows true policy impact!)
      actSeries = activeEval.yearlyAdditionalInstalls || activeEval.yearlyInstalls;
      baseSeries = baseEval ? (baseEval.yearlyAdditionalInstalls || baseEval.yearlyInstalls) : null;
      fmt = fmtCount;
    }

    let maxV = 1e-6;
    for (let i = 0; i < 5; i++) {
      if (actSeries[i] > maxV) maxV = actSeries[i];
      if (baseSeries && baseSeries[i] > maxV) maxV = baseSeries[i];
    }
    maxV *= 1.22;

    const mLeft = 64, mRight = 56, mTop = 28, mBottom = 34;
    const pw = w - mLeft - mRight;
    const ph = h - mTop - mBottom;
    const sx = (idx) => mLeft + (idx / 4) * pw;
    const sy = (val) => mTop + ph - (val / maxV) * ph;

    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.font = `500 11.5px ${MONO}`;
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

    const years = ["2027", "2028", "2029", "2030", "2031"];
    ctx.font = `600 12px ${FONT}`;
    years.forEach((yr, idx) => {
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillStyle = muted;
      ctx.fillText(yr, sx(idx), mTop + ph + 8);
    });

    // Inline legend
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `600 12px ${FONT}`;
    ctx.fillStyle = accent;
    ctx.fillRect(mLeft, 9, 14, 3);
    ctx.fillStyle = fg;
    const actLbl = activeName || "Selected";
    ctx.fillText(actLbl, mLeft + 19, 10.5);

    if (baseSeries) {
      const off = mLeft + 34 + ctx.measureText(actLbl).width;
      ctx.save();
      ctx.strokeStyle = danger;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(off, 10.5);
      ctx.lineTo(off + 15, 10.5);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = muted;
      ctx.font = `500 12px ${FONT}`;
      ctx.fillText("vs. " + (baseName || "Baseline"), off + 20, 10.5);
    }

    // Soft area fill
    const grad = ctx.createLinearGradient(0, mTop, 0, mTop + ph);
    grad.addColorStop(0, light ? "rgba(15,118,110,0.16)" : "rgba(45,212,191,0.22)");
    grad.addColorStop(1, light ? "rgba(15,118,110,0.01)" : "rgba(45,212,191,0.01)");
    ctx.beginPath();
    ctx.moveTo(sx(0), sy(0));
    for (let i = 0; i < 5; i++) ctx.lineTo(sx(i), sy(actSeries[i]));
    ctx.lineTo(sx(4), sy(0));
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    if (baseSeries) {
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = danger;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        if (i === 0) ctx.moveTo(sx(i), sy(baseSeries[i]));
        else ctx.lineTo(sx(i), sy(baseSeries[i]));
      }
      ctx.stroke();
      ctx.restore();
    }

    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      if (i === 0) ctx.moveTo(sx(i), sy(actSeries[i]));
      else ctx.lineTo(sx(i), sy(actSeries[i]));
    }
    ctx.stroke();

    for (let i = 0; i < 5; i++) {
      const px = sx(i), py = sy(actSeries[i]);
      ctx.beginPath();
      ctx.arc(px, py, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = light ? "#ffffff" : "#0c1017";
      ctx.stroke();
    }

    // Right endpoint value labels (non-overlapping)
    const yActEnd = sy(actSeries[4]);
    ctx.font = `700 11.5px ${MONO}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = accent;
    ctx.fillText(fmt(actSeries[4]), sx(4) + 8, yActEnd);

    if (baseSeries) {
      let yBaseEnd = sy(baseSeries[4]);
      if (Math.abs(yBaseEnd - yActEnd) < 14) {
        yBaseEnd = yBaseEnd >= yActEnd ? yActEnd + 14 : yActEnd - 14;
      }
      ctx.font = `600 11px ${MONO}`;
      ctx.fillStyle = danger;
      ctx.fillText(fmt(baseSeries[4]), sx(4) + 8, yBaseEnd);
    }
  }

  /**
   * 3. Cross-Behavior Budget Protection Audit (Two-Track Paired Bars across B1-B4)
   *    Top bar: Realized / Re-Priced Spend | Bottom bar: Locked (Unadjusted) Spend.
   *    Zero legend/cap collisions and unambiguous labels at exact bar tips.
   */
  const SHORT_BEH_LABELS = {
    B1: "B1 · Payback",
    B2: "B2 · Credit",
    B3: "B3 · Neighbors",
    B4: "B4 · Timing"
  };

  function drawBehaviorStressChart(canvas, stressRows, targetBudgetB, annualReprice) {
    const env = setupCanvas(canvas);
    if (!env || !stressRows || !stressRows.length) return;
    const { ctx, w, h, light, fg, muted, grid, accent, danger } = env;

    const mLeft = 122, mRight = 98, mTop = 48, mBottom = 24;
    const pw = Math.max(100, w - mLeft - mRight);
    const ph = h - mTop - mBottom;
    const rowH = ph / stressRows.length;

    let maxSpend = Math.max(0.01, targetBudgetB * 1.28);
    for (const r of stressRows) {
      if (r.lockedSpendB > maxSpend) maxSpend = r.lockedSpendB;
      if (r.totalSpendB > maxSpend) maxSpend = r.totalSpendB;
    }
    maxSpend *= 1.10;
    const sx = (valB) => mLeft + (valB / maxSpend) * pw;

    // Row 1 (y = 10): Clean top legend matching all bar states
    ctx.font = `600 11.5px ${FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    let lx = mLeft;
    if (annualReprice) {
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.roundRect(lx, 6, 10, 8, 2);
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.fillText("Re-Priced", lx + 14, 10);
      lx += 82;

      ctx.fillStyle = light ? "rgba(168,162,158,0.50)" : "rgba(148,163,184,0.36)";
      ctx.beginPath();
      ctx.roundRect(lx, 6, 10, 8, 2);
      ctx.fill();
      ctx.fillStyle = muted;
      ctx.fillText("Locked", lx + 14, 10);
      lx += 68;

      ctx.fillStyle = light ? "rgba(220,38,38,0.38)" : "rgba(248,113,113,0.44)";
      ctx.beginPath();
      ctx.roundRect(lx, 6, 10, 8, 2);
      ctx.fill();
      ctx.fillStyle = muted;
      ctx.fillText("Locked >10% Over", lx + 14, 10);
    } else {
      ctx.fillStyle = fg;
      ctx.fillText("Locked 5-Yr Spend (Annual Re-Pricing OFF)", lx, 10);
    }

    // Vertical gridlines + X-axis ticks
    ctx.font = `500 11px ${MONO}`;
    for (let g = 0; g <= 4; g++) {
      const v = (g / 4) * maxSpend;
      const x = sx(v);
      ctx.strokeStyle = grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, mTop);
      ctx.lineTo(x, mTop + ph);
      ctx.stroke();

      ctx.fillStyle = muted;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(fmtMoneyB(v), x, mTop + ph + 6);
    }

    // Row 2 (y = 32): Dashed Budget Cap Reference Line + dedicated pill label
    if (targetBudgetB > 0.001) {
      const bx = sx(targetBudgetB);
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = light ? "#18181b" : "#f1f5f9";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(bx, mTop - 5);
      ctx.lineTo(bx, mTop + ph);
      ctx.stroke();
      ctx.restore();

      const capText = `Cap ${fmtMoneyB(targetBudgetB)}`;
      ctx.font = `700 11px ${MONO}`;
      const capW = ctx.measureText(capText).width + 12;
      const capX = Math.min(w - capW - 4, Math.max(mLeft, bx - capW * 0.5));
      ctx.fillStyle = light ? "#18181b" : "#f1f5f9";
      ctx.beginPath();
      ctx.roundRect(capX, 23, capW, 18, 9);
      ctx.fill();
      ctx.fillStyle = light ? "#ffffff" : "#0c1017";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(capText, capX + capW * 0.5, 32);
    }

    const drawLabel = (text, x, y, color, fontSpec) => {
      ctx.font = fontSpec;
      const tw = ctx.measureText(text).width;
      ctx.fillStyle = light ? "rgba(255,255,255,0.88)" : "rgba(20,26,36,0.88)";
      ctx.fillRect(x - 2, y - 6.5, tw + 4, 13);
      ctx.fillStyle = color;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(text, x, y);
    };

    stressRows.forEach((r, idx) => {
      const cy = mTop + (idx + 0.5) * rowH;

      if (r.isPlanningModel) {
        ctx.fillStyle = light ? "rgba(15,118,110,0.07)" : "rgba(45,212,191,0.10)";
        ctx.beginPath();
        ctx.roundRect(2, cy - rowH * 0.44, w - 4, rowH * 0.88, 6);
        ctx.fill();
      }

      // Crisp short row label
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = r.isPlanningModel ? `700 12px ${FONT}` : `600 12px ${FONT}`;
      ctx.fillStyle = r.isPlanningModel ? fg : muted;
      ctx.fillText(SHORT_BEH_LABELS[r.behaviorId] || r.behaviorId, 8, cy);

      const lockW = Math.max(3, sx(r.lockedSpendB) - mLeft);
      const realW = Math.max(3, sx(r.totalSpendB) - mLeft);
      const isLockedOver = targetBudgetB > 0.001 && r.lockedSpendB > targetBudgetB * 1.10;
      const isRealOver = targetBudgetB > 0.001 && r.totalSpendB > targetBudgetB * 1.10;
      const showPaired = annualReprice && Math.abs(r.lockedSpendB - r.totalSpendB) > targetBudgetB * 0.025;

      if (showPaired) {
        // Top track: Realized Re-Priced Spend
        const topY = cy - 11;
        const topH = 11;
        ctx.beginPath();
        ctx.roundRect(mLeft, topY, realW, topH, 3.5);
        ctx.fillStyle = isRealOver ? danger : accent;
        ctx.fill();

        drawLabel(fmtMoneyB(r.totalSpendB), mLeft + realW + 6, topY + topH * 0.5, isRealOver ? danger : fg, `700 11.5px ${MONO}`);

        // Bottom track: Unadjusted Locked Spend
        const botY = cy + 3;
        const botH = 8;
        ctx.beginPath();
        ctx.roundRect(mLeft, botY, lockW, botH, 3);
        ctx.fillStyle = isLockedOver
          ? light ? "rgba(220,38,38,0.38)" : "rgba(248,113,113,0.44)"
          : light ? "rgba(168,162,158,0.50)" : "rgba(148,163,184,0.36)";
        ctx.fill();

        drawLabel(`was ${fmtMoneyB(r.lockedSpendB)}`, Math.min(w - 86, mLeft + lockW + 6), botY + botH * 0.5, isLockedOver ? danger : muted, `500 10.5px ${MONO}`);
      } else {
        // Single centered bar
        const barH = 14;
        ctx.beginPath();
        ctx.roundRect(mLeft, cy - barH * 0.5, realW, barH, 4);
        ctx.fillStyle = isRealOver ? danger : r.isPlanningModel ? accent : light ? "#0d9488" : "#14b8a6";
        ctx.fill();

        drawLabel(fmtMoneyB(r.totalSpendB), Math.min(w - 64, mLeft + realW + 7), cy, isRealOver ? danger : fg, `700 11.5px ${MONO}`);
      }
    });
  }

  /**
   * 4. Selected-ZIP Income-Cohort Adoption S-Curves (<$35k to $150k+)
   */
  function drawHouseholdCurveChart(canvas, data, zipIdx, policyResult) {
    const env = setupCanvas(canvas);
    if (!env || !data || zipIdx === null || !policyResult) return;
    const { ctx, w, h, light, fg, muted, grid } = env;

    const beh = global.SolarBehavior;
    const z = data.zips[zipIdx];
    const st = data.states[z[1]];
    const behId = policyResult.behaviorId;
    const util0 = z[7] / Math.max(1, z[8]);
    const activeReb = policyResult.rebateSchedule[zipIdx];

    const sweeps = [0, 1500, 3000, 4500, 6000, 7500, 9000, 10500, 12000];
    const cohorts = [
      { q: 0, label: "<$35k", color: "#c2410c" },
      { q: 1, label: "$35–75k", color: "#d97706" },
      { q: 2, label: "$75–150k", color: "#0f766e" },
      { q: 3, label: "$150k+", color: "#0284c7" }
    ];

    const remaining = Math.max(1, z[8] - z[7]);
    const simBySweep = sweeps.map((reb) => beh.simulateZip5Year(z, st, reb, behId, null));
    let maxPct = 3.0;
    const series = cohorts.map((c) => {
      const cohortRoofs = Math.max(1e-6, remaining * z[16 + c.q]);
      const pts = simBySweep.map((sim) => {
        const pct5Yr = Math.min(100, (sim.cohortInstalls[c.q] / cohortRoofs) * 100.0);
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
    ctx.font = `500 11.5px ${MONO}`;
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
      ctx.fillStyle = muted;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText("$" + usd / 1000 + "k", sx(usd), mTop + ph + 7);
    });

    ctx.fillStyle = muted;
    ctx.font = `600 12px ${FONT}`;
    ctx.textAlign = "center";
    ctx.fillText(`Upfront Rebate ($) → 5-Yr Adoption in ZIP ${String(z[0]).padStart(5, "0")} (${behId})`, mLeft + pw * 0.5, h - 12);

    // Legend
    let lx = mLeft;
    cohorts.forEach((c) => {
      ctx.fillStyle = c.color;
      ctx.fillRect(lx, 10, 11, 3);
      ctx.fillStyle = muted;
      ctx.font = `600 11.5px ${FONT}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(c.label, lx + 15, 11.5);
      lx += 24 + ctx.measureText(c.label).width;
    });

    // Active ZIP rebate vertical marker
    const actX = sx(activeReb);
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = light ? "#18181b" : "#f8fafc";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(actX, mTop);
    ctx.lineTo(actX, mTop + ph);
    ctx.stroke();
    ctx.restore();

    for (const s of series) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2.3;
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

  global.SolarCharts = {
    fmtMoneyB,
    fmtCo2Mt,
    fmtCount,
    drawParetoChart,
    drawTrajectoryChart,
    drawBehaviorStressChart,
    drawHouseholdCurveChart
  };
})(typeof window !== "undefined" ? window : globalThis);
