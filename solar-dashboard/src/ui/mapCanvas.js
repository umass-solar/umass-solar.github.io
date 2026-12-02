/**
 * src/ui/mapCanvas.js
 * -----------------------------------------------------------------------------
 * High-DPI HTML5 Canvas spatial renderer for all 10,497 U.S. ZIP codes across
 * 50 states + D.C. (with Alaska & Hawaii insets, Albers-approximated aspect
 * projection, instant state-level zoom, 6 analyst color layers including
 * Windfall Risk & Program-Caused Adoption, 60fps hover, and click-to-inspect).
 */

(function (global) {
  "use strict";

  const MAP_MODES = {
    total_incentive: {
      id: "total_incentive",
      label: "Total Rebate / Incentive ($)",
      unit: "$",
      domain: [0, 10500],
      palette: "incentive",
      legendStops: ["$0 (None)", "$2.5k", "$5.2k", "$8k", "$10.5k+"]
    },
    state_match: {
      id: "state_match",
      label: "State / Utility Share ($/System)",
      unit: "$",
      domain: [0, 6000],
      palette: "teal",
      legendStops: ["$0", "$1.5k", "$3k", "$4.5k", "$6k+"]
    },
    added_adoption: {
      id: "added_adoption",
      label: "Program-Caused New Solar (% Roofs)",
      unit: "%",
      domain: [0, 6.0],
      palette: "viridis",
      legendStops: ["0%", "1.5%", "3%", "4.5%", "6%+"]
    },
    windfall_share: {
      id: "windfall_share",
      label: "Windfall Share (% Would Install Anyway)",
      unit: "%",
      domain: [20, 95],
      palette: "windfall",
      legendStops: ["20% (High Impact)", "40%", "60%", "80%", "95% (Pure Windfall)"]
    },
    co2_intensity: {
      id: "co2_intensity",
      label: "Grid Carbon Avoided / System (tCO2/yr)",
      unit: "t/yr",
      domain: [2.0, 9.5],
      palette: "carbon",
      legendStops: ["2 t/yr", "4 t", "6 t", "8 t", "9.5+ t/yr"]
    },
    median_income: {
      id: "median_income",
      label: "ZIP Median Household Income ($k)",
      unit: "$k",
      domain: [30, 160],
      palette: "diverging_inc",
      legendStops: ["$30k (Lower)", "$65k", "$95k", "$125k", "$160k+"]
    }
  };

  function isLightTheme() {
    if (document.documentElement.classList.contains("light")) return true;
    if (document.documentElement.classList.contains("dark")) return false;
    const bg = getComputedStyle(document.body).backgroundColor || "";
    const m = bg.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (m) {
      const lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
      return lum > 140;
    }
    return true;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function sampleStopGradient(stops, tRaw, alpha) {
    const t = tRaw < 0 ? 0 : tRaw > 1 ? 1 : tRaw;
    const scaled = t * (stops.length - 1);
    const idx = Math.min(stops.length - 2, Math.floor(scaled));
    const frac = scaled - idx;
    const c0 = stops[idx];
    const c1 = stops[idx + 1];
    const r = Math.round(lerp(c0[0], c1[0], frac));
    const g = Math.round(lerp(c0[1], c1[1], frac));
    const b = Math.round(lerp(c0[2], c1[2], frac));
    return alpha !== undefined ? `rgba(${r},${g},${b},${alpha})` : `rgb(${r},${g},${b})`;
  }

  // Colorblind-safe, zero-purple civic/scientific palettes
  const PALETTES_LIGHT = {
    incentive: [
      [196, 203, 214], // $0 muted slate
      [56, 189, 248],  // entry sky
      [37, 99, 235],   // standard cobalt
      [13, 148, 136],  // high priority teal
      [217, 119, 6]    // top priority warm amber
    ],
    viridis: [
      [203, 213, 225],
      [56, 189, 248],
      [16, 185, 129],
      [234, 179, 8],
      [217, 70, 38]
    ],
    windfall: [
      [5, 150, 105],   // low windfall (high additionality) emerald
      [20, 184, 166],
      [148, 163, 184],
      [245, 158, 11],
      [220, 38, 38]    // high windfall crimson
    ],
    carbon: [
      [148, 163, 184],
      [59, 130, 246],
      [245, 158, 11],
      [234, 88, 12],
      [185, 28, 28]
    ],
    teal: [
      [203, 213, 225],
      [94, 234, 212],
      [20, 184, 166],
      [13, 148, 136],
      [17, 94, 89]
    ],
    diverging_inc: [
      [217, 119, 6],
      [245, 158, 11],
      [148, 163, 184],
      [59, 130, 246],
      [29, 78, 216]
    ]
  };

  const PALETTES_DARK = {
    incentive: [
      [71, 85, 105],
      [56, 189, 248],
      [59, 130, 246],
      [45, 212, 191],
      [251, 191, 36]
    ],
    viridis: [
      [71, 85, 105],
      [56, 189, 248],
      [52, 211, 153],
      [250, 204, 21],
      [251, 146, 60]
    ],
    windfall: [
      [52, 211, 153],
      [45, 212, 191],
      [148, 163, 184],
      [251, 191, 36],
      [248, 113, 113]
    ],
    carbon: [
      [100, 116, 139],
      [96, 165, 250],
      [251, 191, 36],
      [251, 146, 60],
      [248, 113, 113]
    ],
    teal: [
      [71, 85, 105],
      [94, 234, 212],
      [45, 212, 191],
      [20, 184, 166],
      [15, 118, 110]
    ],
    diverging_inc: [
      [251, 146, 60],
      [251, 191, 36],
      [148, 163, 184],
      [96, 165, 250],
      [59, 130, 246]
    ]
  };

  function createZipMap(canvasEl, tooltipEl, callbacks) {
    const ctx = canvasEl.getContext("2d");
    let data = null;
    let policyResult = null;
    let colorMode = "total_incentive";
    let filterStateIdx = null;
    let selectedZipIdx = null;
    let hoveredZipIdx = null;

    let screenX = new Float32Array(0);
    let screenY = new Float32Array(0);
    let visibleMask = new Uint8Array(0);
    let widthCss = 800;
    let heightCss = 440;

    function projectAll() {
      if (!data) return;
      const zips = data.zips;
      const states = data.states;
      const Z = zips.length;
      if (screenX.length !== Z) {
        screenX = new Float32Array(Z);
        screenY = new Float32Array(Z);
        visibleMask = new Uint8Array(Z);
      }

      const pad = 22;
      const w = Math.max(200, widthCss);
      const h = Math.max(200, heightCss);

      if (typeof filterStateIdx === "number" && filterStateIdx >= 0) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        let sumLat = 0, count = 0;
        for (let i = 0; i < Z; i++) {
          if (zips[i][1] === filterStateIdx) {
            sumLat += zips[i][2];
            count++;
          }
        }
        const cosLat = Math.cos(((count > 0 ? sumLat / count : 39) * Math.PI) / 180);
        for (let i = 0; i < Z; i++) {
          if (zips[i][1] !== filterStateIdx) {
            visibleMask[i] = 0;
            continue;
          }
          visibleMask[i] = 1;
          const px = zips[i][3] * cosLat;
          const py = -zips[i][2];
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
        }
        const spanX = Math.max(0.35, maxX - minX);
        const spanY = Math.max(0.35, maxY - minY);
        const scale = Math.min((w - 2 * pad) / spanX, (h - 2 * pad) / spanY);
        const offX = (w - spanX * scale) * 0.5;
        const offY = (h - spanY * scale) * 0.5;

        for (let i = 0; i < Z; i++) {
          if (!visibleMask[i]) continue;
          const px = zips[i][3] * cosLat;
          const py = -zips[i][2];
          screenX[i] = offX + (px - minX) * scale;
          screenY[i] = offY + (py - minY) * scale;
        }
        return;
      }

      const cos38 = 0.788;
      const cMinX = -124.8 * cos38;
      const cMaxX = -66.8 * cos38;
      const cMinY = -49.4;
      const cMaxY = -24.4;
      const spanX = cMaxX - cMinX;
      const spanY = cMaxY - cMinY;

      const usableH = h - 2 * pad;
      const usableW = w - 2 * pad;
      const scale = Math.min(usableW / spanX, usableH / spanY);
      const offX = (w - spanX * scale) * 0.5;
      const offY = (h - spanY * scale) * 0.46;

      const akBox = { x: 14, y: h - 96, w: 108, h: 80 };
      const hiBox = { x: 130, y: h - 76, w: 86, h: 60 };

      for (let i = 0; i < Z; i++) {
        visibleMask[i] = 1;
        const z = zips[i];
        const stCode = states[z[1]].code;
        const lat = z[2];
        const lon = z[3];

        if (stCode === "AK") {
          const nx = (lon - -170) / (-130 - -170);
          const ny = (71.5 - lat) / (71.5 - 54.0);
          screenX[i] = akBox.x + 10 + Math.max(0, Math.min(1, nx)) * (akBox.w - 20);
          screenY[i] = akBox.y + 10 + Math.max(0, Math.min(1, ny)) * (akBox.h - 20);
        } else if (stCode === "HI") {
          const nx = (lon - -160.3) / (-154.7 - -160.3);
          const ny = (22.3 - lat) / (22.3 - 18.9);
          screenX[i] = hiBox.x + 10 + Math.max(0, Math.min(1, nx)) * (hiBox.w - 20);
          screenY[i] = hiBox.y + 10 + Math.max(0, Math.min(1, ny)) * (hiBox.h - 20);
        } else {
          const px = lon * cos38;
          const py = -lat;
          screenX[i] = offX + (px - cMinX) * scale;
          screenY[i] = offY + (py - cMinY) * scale;
        }
      }
    }

    function getZipMetricValue(i) {
      const z = data.zips[i];
      if (!policyResult) return 0;
      if (colorMode === "total_incentive") {
        return policyResult.fedSchedule[i] + policyResult.stateSchedule[i];
      }
      if (colorMode === "state_match") {
        return policyResult.stateSchedule[i];
      }
      if (colorMode === "added_adoption") {
        const roofs = Math.max(1, z[8]);
        return (100.0 * policyResult.evaluation.zipAdditionalInstalls[i]) / roofs;
      }
      if (colorMode === "windfall_share") {
        return policyResult.evaluation.zipWindfallPct[i];
      }
      if (colorMode === "co2_intensity") {
        return z[6];
      }
      if (colorMode === "median_income") {
        return z[10] / 1000.0;
      }
      return 0;
    }

    function render() {
      if (!data || !policyResult) return;
      const dpr = Math.min(2.5, window.devicePixelRatio || 1);
      const rect = canvasEl.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        if (Math.abs(rect.width - widthCss) > 1 || Math.abs(rect.height - heightCss) > 1) {
          widthCss = rect.width;
          heightCss = rect.height;
          canvasEl.width = Math.round(widthCss * dpr);
          canvasEl.height = Math.round(heightCss * dpr);
          projectAll();
        } else if (canvasEl.width !== Math.round(widthCss * dpr)) {
          canvasEl.width = Math.round(widthCss * dpr);
          canvasEl.height = Math.round(heightCss * dpr);
        }
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, widthCss, heightCss);

      const light = isLightTheme();
      const pals = light ? PALETTES_LIGHT : PALETTES_DARK;
      const modeCfg = MAP_MODES[colorMode] || MAP_MODES.total_incentive;
      const stops = pals[modeCfg.palette];
      const [dMin, dMax] = modeCfg.domain;
      const invSpan = 1.0 / Math.max(1e-6, dMax - dMin);

      if (filterStateIdx === null) {
        ctx.strokeStyle = light ? "rgba(148,163,184,0.38)" : "rgba(148,163,184,0.22)";
        ctx.fillStyle = light ? "rgba(241,245,249,0.55)" : "rgba(30,41,59,0.45)";
        ctx.lineWidth = 1;

        const akBox = { x: 14, y: heightCss - 96, w: 108, h: 80 };
        const hiBox = { x: 130, y: heightCss - 76, w: 86, h: 60 };
        ctx.beginPath();
        ctx.roundRect(akBox.x, akBox.y, akBox.w, akBox.h, 6);
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.roundRect(hiBox.x, hiBox.y, hiBox.w, hiBox.h, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = light ? "#64748b" : "#94a3b8";
        ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.fillText("AK", akBox.x + 8, akBox.y + 16);
        ctx.fillText("HI", hiBox.x + 8, hiBox.y + 16);
      }

      const Z = data.zips.length;
      const isZoomed = filterStateIdx !== null;
      const baseRadius = isZoomed ? 4.5 : widthCss > 720 ? 2.15 : 1.75;
      const alpha = isZoomed ? 0.88 : 0.78;

      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < Z; i++) {
          if (!visibleMask[i]) continue;
          const val = getZipMetricValue(i);
          const isZero =
            (colorMode === "total_incentive" || colorMode === "state_match" || colorMode === "added_adoption") &&
            val <= 0.05;
          if ((pass === 0 && !isZero) || (pass === 1 && isZero)) continue;

          const t = isZero ? 0 : (val - dMin) * invSpan;
          ctx.fillStyle = sampleStopGradient(stops, t, isZero ? (light ? 0.40 : 0.34) : alpha);
          const r = isZero && !isZoomed ? baseRadius * 0.82 : baseRadius;

          ctx.beginPath();
          ctx.arc(screenX[i], screenY[i], r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      const highlightIndices = [];
      if (selectedZipIdx !== null && visibleMask[selectedZipIdx]) highlightIndices.push({ idx: selectedZipIdx, selected: true });
      if (hoveredZipIdx !== null && hoveredZipIdx !== selectedZipIdx && visibleMask[hoveredZipIdx]) {
        highlightIndices.push({ idx: hoveredZipIdx, selected: false });
      }

      for (const item of highlightIndices) {
        const x = screenX[item.idx];
        const y = screenY[item.idx];
        ctx.beginPath();
        ctx.arc(x, y, item.selected ? 7.5 : 6.0, 0, Math.PI * 2);
        ctx.fillStyle = item.selected ? (light ? "#0f172a" : "#f8fafc") : "rgba(59,130,246,0.25)";
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = item.selected ? (light ? "#ffffff" : "#0f172a") : "#3b82f6";
        ctx.stroke();

        if (item.selected) {
          ctx.beginPath();
          ctx.arc(x, y, 3.2, 0, Math.PI * 2);
          ctx.fillStyle = "#f97316";
          ctx.fill();
        }
      }

      ctx.restore();
    }

    function findNearestZip(mx, my) {
      if (!data) return null;
      const Z = data.zips.length;
      const maxDistSq = filterStateIdx !== null ? 240 : 100;
      let bestIdx = null;
      let bestD2 = maxDistSq;
      for (let i = 0; i < Z; i++) {
        if (!visibleMask[i]) continue;
        const dx = screenX[i] - mx;
        const dy = screenY[i] - my;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
        }
      }
      return bestIdx;
    }

    canvasEl.addEventListener("mousemove", (ev) => {
      if (!data || !policyResult) return;
      const rect = canvasEl.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      const nearest = findNearestZip(mx, my);

      if (nearest !== hoveredZipIdx) {
        hoveredZipIdx = nearest;
        canvasEl.style.cursor = nearest !== null ? "pointer" : "default";
        render();
      }

      if (nearest !== null && tooltipEl) {
        const z = data.zips[nearest];
        const st = data.states[z[1]];
        const fed = Math.round(policyResult.fedSchedule[nearest]);
        const stSub = Math.round(policyResult.stateSchedule[nearest]);
        const tot = fed + stSub;
        const nInst = policyResult.evaluation.zipInstalls[nearest];
        const nAdd = policyResult.evaluation.zipAdditionalInstalls[nearest];
        const wfPct = policyResult.evaluation.zipWindfallPct[nearest];
        const pb = policyResult.evaluation.zipPaybackY1[nearest];

        tooltipEl.innerHTML = `
          <div class="font-semibold text-xs flex items-center justify-between gap-2">
            <span>ZIP ${String(z[0]).padStart(5, "0")} · ${st.name}</span>
            <span class="px-1.5 py-0.5 rounded bg-[var(--secondary)] font-mono">$${tot.toLocaleString()}</span>
          </div>
          <div class="mt-1 grid grid-cols-2 gap-x-2.5 gap-y-0.5 text-xs text-[var(--muted-foreground)]">
            <span>Fed / State:</span><span class="text-right text-[var(--foreground)] font-medium">$${fed.toLocaleString()} / $${stSub.toLocaleString()}</span>
            <span>5-Yr Installs:</span><span class="text-right text-[var(--foreground)] font-medium">${Math.round(nInst).toLocaleString()} (+${Math.round(nAdd).toLocaleString()} caused)</span>
            <span>Windfall Share:</span><span class="text-right text-[var(--foreground)] font-medium">${tot > 0 ? wfPct.toFixed(0) + "% would adopt" : "$0 public spend"}</span>
            <span>Simple Payback:</span><span class="text-right text-[var(--foreground)] font-medium">${pb < 45 ? pb.toFixed(1) + " yrs" : "N/A"}</span>
            <span>Carbon & Income:</span><span class="text-right text-[var(--foreground)] font-medium">${z[6]} t/yr · $${Math.round(z[10] / 1000)}k</span>
          </div>
        `;
        tooltipEl.classList.remove("hidden");
        const left = Math.min(rect.width - 252, Math.max(8, mx + 14));
        const top = Math.min(rect.height - 135, Math.max(8, my - 18));
        tooltipEl.style.left = `${left}px`;
        tooltipEl.style.top = `${top}px`;
      } else if (tooltipEl) {
        tooltipEl.classList.add("hidden");
      }
    });

    canvasEl.addEventListener("mouseleave", () => {
      hoveredZipIdx = null;
      if (tooltipEl) tooltipEl.classList.add("hidden");
      render();
    });

    canvasEl.addEventListener("click", (ev) => {
      const rect = canvasEl.getBoundingClientRect();
      const nearest = findNearestZip(ev.clientX - rect.left, ev.clientY - rect.top);
      if (nearest !== null && callbacks && callbacks.onSelectZip) {
        callbacks.onSelectZip(nearest);
      }
    });

    window.addEventListener("resize", () => {
      projectAll();
      render();
    });
    window.addEventListener("themechange", render);

    return {
      update(nextData, nextPolicyResult, opts) {
        const stateChanged = opts && opts.filterStateIdx !== filterStateIdx;
        data = nextData;
        policyResult = nextPolicyResult;
        if (opts) {
          if (opts.colorMode) colorMode = opts.colorMode;
          if (opts.filterStateIdx !== undefined) filterStateIdx = opts.filterStateIdx;
          if (opts.selectedZipIdx !== undefined) selectedZipIdx = opts.selectedZipIdx;
        }
        if (stateChanged || screenX.length !== data.zips.length) {
          projectAll();
        }
        render();
      },
      setColorMode(mode) {
        colorMode = mode;
        render();
      },
      setSelectedZip(idx) {
        selectedZipIdx = idx;
        render();
      },
      repaint: render
    };
  }

  global.SunSightMap = {
    MAP_MODES,
    isLightTheme,
    sampleStopGradient,
    PALETTES_LIGHT,
    PALETTES_DARK,
    createZipMap
  };
})(typeof window !== "undefined" ? window : globalThis);
