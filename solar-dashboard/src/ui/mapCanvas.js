/**
 * src/ui/mapCanvas.js
 * -----------------------------------------------------------------------------
 * High-DPI HTML5 Canvas Albers map renderer for all 10,497 U.S. ZIP codes
 * (50 states + D.C., AK/HI insets, instant single-state zoom, 5 in-scope
 * spatial layers, interactive tier highlighting, and crisp floating tooltips).
 */

(function (global) {
  "use strict";

  const MAP_MODES = {
    rebate: {
      id: "rebate",
      label: "Upfront Rebate ($)",
      domain: [0, 11200],
      palette: "rebate",
      legendStops: ["$0 (Tier 0)", "$2.8k", "$5.6k", "$8.4k", "$11.2k"]
    },
    added_adoption: {
      id: "added_adoption",
      label: "Caused Solar (% Roofs)",
      domain: [0, 6.0],
      palette: "adoption",
      legendStops: ["0%", "1.5%", "3.0%", "4.5%", "6%+"]
    },
    windfall_share: {
      id: "windfall_share",
      label: "Windfall Share (%)",
      domain: [15, 95],
      palette: "windfall",
      legendStops: ["15% (Efficient)", "35%", "55%", "75%", "95% (Windfall)"]
    },
    co2_intensity: {
      id: "co2_intensity",
      label: "Grid Carbon (tCO₂/yr)",
      domain: [2.0, 9.0],
      palette: "carbon",
      legendStops: ["2 t/yr", "3.8 t", "5.5 t", "7.2 t", "9+ t/yr"]
    },
    median_income: {
      id: "median_income",
      label: "Median Income ($k)",
      domain: [30, 160],
      palette: "income",
      legendStops: ["$30k", "$62k", "$95k", "$128k", "$160k+"]
    }
  };

  function isLightTheme() {
    return !document.documentElement.classList.contains("dark");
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

  // Colorblind-safe, warm civic solar palettes (zero purple)
  const PALETTES_LIGHT = {
    rebate: [
      [196, 194, 186], // $0 warm stone
      [56, 189, 248],  // Entry sky
      [15, 118, 110],  // Standard deep teal
      [217, 119, 6],   // High solar amber
      [194, 65, 12]    // Top burnt sienna
    ],
    adoption: [
      [203, 209, 214],
      [56, 189, 248],
      [13, 148, 136],
      [234, 179, 8],
      [194, 65, 12]
    ],
    windfall: [
      [5, 150, 105],   // Low windfall emerald
      [20, 184, 166],
      [148, 163, 184],
      [245, 158, 11],
      [220, 38, 38]    // High windfall crimson
    ],
    carbon: [
      [148, 163, 184],
      [56, 189, 248],
      [245, 158, 11],
      [234, 88, 12],
      [185, 28, 28]
    ],
    income: [
      [217, 119, 6],
      [245, 158, 11],
      [148, 163, 184],
      [13, 148, 136],
      [15, 118, 110]
    ]
  };

  const PALETTES_DARK = {
    rebate: [
      [75, 85, 102],
      [56, 189, 248],
      [45, 212, 191],
      [251, 191, 36],
      [249, 115, 22]
    ],
    adoption: [
      [75, 85, 102],
      [56, 189, 248],
      [45, 212, 191],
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
    income: [
      [251, 146, 60],
      [251, 191, 36],
      [148, 163, 184],
      [45, 212, 191],
      [56, 189, 248]
    ]
  };

  function getRebateColor(usd) {
    const stops = (isLightTheme() ? PALETTES_LIGHT : PALETTES_DARK).rebate;
    if (usd <= 1) return sampleStopGradient(stops, 0);
    const t = Math.max(0.18, Math.min(1.0, usd / 11200));
    return sampleStopGradient(stops, t);
  }

  function createZipMap(canvasEl, tooltipEl, callbacks) {
    const ctx = canvasEl.getContext("2d");
    let data = null;
    let policyResult = null;
    let colorMode = "rebate";
    let filterStateIdx = null;
    let selectedZipIdx = null;
    let hoveredZipIdx = null;
    let highlightTier = null; // Optional tier index highlight from tier cards

    let screenX = new Float32Array(0);
    let screenY = new Float32Array(0);
    let visibleMask = new Uint8Array(0);
    let widthCss = 800;
    let heightCss = 450;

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

      const pad = 24;
      const w = Math.max(220, widthCss);
      const h = Math.max(220, heightCss);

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
          screenX[i] = offX + (zips[i][3] * cosLat - minX) * scale;
          screenY[i] = offY + (-zips[i][2] - minY) * scale;
        }
        return;
      }

      // Contiguous US Albers-like projection + AK/HI insets
      const cos38 = 0.788;
      const cMinX = -124.8 * cos38;
      const cMaxX = -66.8 * cos38;
      const cMinY = -49.4;
      const cMaxY = -24.4;
      const spanX = cMaxX - cMinX;
      const spanY = cMaxY - cMinY;

      const scale = Math.min((w - 2 * pad) / spanX, (h - 2 * pad) / spanY);
      const offX = (w - spanX * scale) * 0.5;
      const offY = (h - spanY * scale) * 0.45;

      const akBox = { x: 14, y: h - 92, w: 102, h: 76 };
      const hiBox = { x: 124, y: h - 72, w: 80, h: 56 };

      for (let i = 0; i < Z; i++) {
        visibleMask[i] = 1;
        const z = zips[i];
        const stCode = states[z[1]].code;
        const lat = z[2];
        const lon = z[3];

        if (stCode === "AK") {
          const nx = (lon - -170) / 40;
          const ny = (71.5 - lat) / 17.5;
          screenX[i] = akBox.x + 10 + Math.max(0, Math.min(1, nx)) * (akBox.w - 20);
          screenY[i] = akBox.y + 10 + Math.max(0, Math.min(1, ny)) * (akBox.h - 20);
        } else if (stCode === "HI") {
          const nx = (lon - -160.3) / 5.6;
          const ny = (22.3 - lat) / 3.4;
          screenX[i] = hiBox.x + 10 + Math.max(0, Math.min(1, nx)) * (hiBox.w - 20);
          screenY[i] = hiBox.y + 10 + Math.max(0, Math.min(1, ny)) * (hiBox.h - 20);
        } else {
          screenX[i] = offX + (lon * cos38 - cMinX) * scale;
          screenY[i] = offY + (-lat - cMinY) * scale;
        }
      }
    }

    function getZipMetricValue(i) {
      const z = data.zips[i];
      if (!policyResult) return 0;
      if (colorMode === "rebate") return policyResult.rebateSchedule[i];
      if (colorMode === "added_adoption") return (100.0 * policyResult.evaluation.zipAdditionalInstalls[i]) / Math.max(1, z[8]);
      if (colorMode === "windfall_share") return policyResult.evaluation.zipWindfallPct[i];
      if (colorMode === "co2_intensity") return z[6];
      if (colorMode === "median_income") return z[10] / 1000.0;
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
      const modeCfg = MAP_MODES[colorMode] || MAP_MODES.rebate;
      const stops = pals[modeCfg.palette];
      const [dMin, dMax] = modeCfg.domain;
      const invSpan = 1.0 / Math.max(1e-6, dMax - dMin);

      // AK / HI inset frames in national view
      if (filterStateIdx === null) {
        ctx.strokeStyle = light ? "rgba(108,105,96,0.28)" : "rgba(148,163,184,0.20)";
        ctx.fillStyle = light ? "rgba(255,255,255,0.65)" : "rgba(20,26,36,0.55)";
        ctx.lineWidth = 1;

        const akBox = { x: 14, y: heightCss - 92, w: 102, h: 76 };
        const hiBox = { x: 124, y: heightCss - 72, w: 80, h: 56 };
        ctx.beginPath();
        ctx.roundRect(akBox.x, akBox.y, akBox.w, akBox.h, 8);
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.roundRect(hiBox.x, hiBox.y, hiBox.w, hiBox.h, 8);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = light ? "#6c6960" : "#8b9bb4";
        ctx.font = "600 12px 'Plus Jakarta Sans', -apple-system, sans-serif";
        ctx.fillText("AK", akBox.x + 8, akBox.y + 16);
        ctx.fillText("HI", hiBox.x + 8, hiBox.y + 16);
      }

      const Z = data.zips.length;
      const isZoomed = filterStateIdx !== null;
      const baseR = isZoomed ? 4.6 : widthCss > 720 ? 2.25 : 1.85;
      const hasTierPin = highlightTier !== null;

      // Two-pass painter: dim/zero ZIPs underneath, highlighted/active ZIPs on top
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < Z; i++) {
          if (!visibleMask[i]) continue;
          const val = getZipMetricValue(i);
          const isZero = (colorMode === "rebate" || colorMode === "added_adoption") && val <= 0.05;
          const matchesPin = !hasTierPin || policyResult.tierIndexPerZip[i] === highlightTier;
          const isForeground = hasTierPin ? matchesPin : !isZero;

          if ((pass === 0 && isForeground) || (pass === 1 && !isForeground)) continue;

          let t = isZero ? 0 : (val - dMin) * invSpan;
          if (colorMode === "rebate" && !isZero) {
            t = Math.max(0.18, Math.min(1.0, t));
          }

          let alpha = isZoomed ? 0.90 : 0.82;
          let r = baseR;
          if (hasTierPin) {
            if (!matchesPin) {
              alpha = light ? 0.14 : 0.12;
              r = baseR * 0.78;
            } else {
              alpha = 0.95;
              r = isZoomed ? baseR * 1.15 : baseR * 1.25;
            }
          } else if (isZero) {
            alpha = light ? 0.42 : 0.32;
            r = isZoomed ? baseR * 0.88 : baseR * 0.82;
          }

          ctx.fillStyle = sampleStopGradient(stops, t, alpha);
          ctx.beginPath();
          ctx.arc(screenX[i], screenY[i], r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Selected & hovered markers
      const markers = [];
      if (selectedZipIdx !== null && visibleMask[selectedZipIdx]) markers.push({ idx: selectedZipIdx, selected: true });
      if (hoveredZipIdx !== null && hoveredZipIdx !== selectedZipIdx && visibleMask[hoveredZipIdx]) {
        markers.push({ idx: hoveredZipIdx, selected: false });
      }

      for (const m of markers) {
        const x = screenX[m.idx];
        const y = screenY[m.idx];
        if (m.selected) {
          ctx.beginPath();
          ctx.arc(x, y, 12, 0, Math.PI * 2);
          ctx.fillStyle = light ? "rgba(15,118,110,0.18)" : "rgba(45,212,191,0.22)";
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(x, y, m.selected ? 7 : 5.8, 0, Math.PI * 2);
        ctx.fillStyle = m.selected ? (light ? "#18181b" : "#f8fafc") : "rgba(15,118,110,0.28)";
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = m.selected ? (light ? "#ffffff" : "#0c1017") : light ? "#0f766e" : "#2dd4bf";
        ctx.stroke();

        if (m.selected) {
          ctx.beginPath();
          ctx.arc(x, y, 2.8, 0, Math.PI * 2);
          ctx.fillStyle = "#f59e0b";
          ctx.fill();
        }
      }

      ctx.restore();
    }

    function findNearestZip(mx, my) {
      if (!data) return null;
      const Z = data.zips.length;
      const maxD2 = filterStateIdx !== null ? 260 : 110;
      let bestIdx = null;
      let bestD2 = maxD2;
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
        const reb = Math.round(policyResult.rebateSchedule[nearest]);
        const nInst = policyResult.evaluation.zipInstalls[nearest];
        const nAdd = policyResult.evaluation.zipAdditionalInstalls[nearest];
        const wfPct = policyResult.evaluation.zipWindfallPct[nearest];
        const pb = policyResult.evaluation.zipPaybackY1[nearest];

        tooltipEl.innerHTML = `
          <div class="tt-head">
            <span>ZIP ${String(z[0]).padStart(5, "0")} · ${st.code}</span>
            <span class="tt-badge">$${reb.toLocaleString()}</span>
          </div>
          <div class="tt-grid">
            <span>5-Yr Installs</span><span class="tt-val">${Math.round(nInst).toLocaleString()} (+${Math.round(nAdd).toLocaleString()} caused)</span>
            <span>Windfall</span><span class="tt-val">${reb > 0 ? wfPct.toFixed(0) + "% would adopt" : "$0 spend"}</span>
            <span>Simple Payback</span><span class="tt-val">${pb < 45 ? pb.toFixed(1) + " yrs" : "N/A"}</span>
            <span>Carbon · Income</span><span class="tt-val">${z[6]} t/yr · $${Math.round(z[10] / 1000)}k</span>
          </div>
        `;
        tooltipEl.classList.remove("hidden");
        const left = Math.min(rect.width - 258, Math.max(8, mx + 14));
        const top = Math.min(rect.height - 130, Math.max(8, my - 18));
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

    return {
      update(nextData, nextPolicyResult, opts) {
        const stateChanged = opts && opts.filterStateIdx !== filterStateIdx;
        data = nextData;
        policyResult = nextPolicyResult;
        if (opts) {
          if (opts.colorMode) colorMode = opts.colorMode;
          if (opts.filterStateIdx !== undefined) filterStateIdx = opts.filterStateIdx;
          if (opts.selectedZipIdx !== undefined) selectedZipIdx = opts.selectedZipIdx;
          if (opts.highlightTier !== undefined) highlightTier = opts.highlightTier;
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
      setHighlightTier(tierIdx) {
        highlightTier = tierIdx;
        render();
      },
      repaint: render
    };
  }

  global.SolarMap = {
    MAP_MODES,
    PALETTES_LIGHT,
    PALETTES_DARK,
    isLightTheme,
    getRebateColor,
    createZipMap
  };
})(typeof window !== "undefined" ? window : globalThis);
