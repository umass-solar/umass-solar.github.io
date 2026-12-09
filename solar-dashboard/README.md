# Solar Incentive Policy Planner (Simplified Paper Edition)

A zero-server, interactive policy dashboard scoped strictly to the working paper draft **"Beyond Flat Credits: Behavior-Aware Dynamic Incentive Design for Residential Solar"** (e-Energy '27).

## Quick Start

- **Zero-Setup Standalone:** Open `index.html` directly in any modern browser (works 100% offline with all 10,497 U.S. ZIP codes, 41,988 income cohorts, and millisecond solvers bundled in one file).
- **Developer Mode:** Edit modular files under `src/` and recompile `index.html` and `dev.html` via:
  ```bash
  python3 scripts/build_standalone.py
  ```

## Scope Aligned with the Paper Draft

- **Upfront Per-System Rebates Only:** Models direct upfront rebates on a standardized 7 kW ($17,500) residential PV system (deferring alternative delivery vehicles such as tax credits, per-kWh tariffs, and zero-down loans to future work).
- **Single-Agency Planning (National or Single-State):** Supports a single fixed 5-year budget $B$ across either all 10,497 U.S. ZIP codes (\$3B–\$35B) or any individual state (e.g., MA \$420M, IL \$550M, WV \$95M), with automatic regional normalization (deferring intergovernmental federal–state cost-sharing formulas to future work).
- **Four Empirically Calibrated, Orthogonal Household Behavior Models (`B1`–`B4`):**
  - `B1` — Payback Rule (*Across areas*; relative payback pinned to $-0.93$ national elasticity)
  - `B2` — Credit & Discounting (*Across income cohorts*; $17\%\to 11\%$ wealth discount spread + income credit gate)
  - `B3` — Neighbor Visibility (*Along installed base*; local saturation factor normalized to $1.0$ at 2025 stock $u_{z,0}$)
  - `B4` — Intertemporal Timing (*Across years*; waiting under 2.5%/yr PV cost decline + pull-forward before rebate cuts & Year-4 sunset)
- **Pure MCKP Lagrangian Solver & $K$-Tier Compression:** Maximizes program-caused multi-objective value $V_{z,m} = \Delta E^{\text{add}}_{z,m} s_z$ over the four societal objectives (carbon, energy, income equity, racial equity) with no ad-hoc windfall penalty parameters, reports Proposition 1 dual gap certificates, and compresses schedules into $K \in \{1, 3, 5, 9\}$ tiers.
- **Ex-Ante & Ex-Post Uncertainty Defenses:** Pairs the 4-model **Behavior-Robust** hedge ($\theta = 0.55$) with **Damped Closed-Loop Annual Re-Pricing** (Algorithm 2, $\pm 20\%$/yr ramp bound) updating tier multipliers $r_t$ yearly from observed uptake, plus Spatial Targeting Regret $\mathcal{R}(I, b_{\text{true}})$.
- **Four Synchronized Workspaces:**
  1. **Map & ZIP Receipt** (5 layers, color-coded interactive tier pinning, and auditable 7 kW local ZIP Policy Receipts).
  2. **Trade-Offs & Equity** (4 normalized priority weights, *Who Gets Paid?* bars, interactive click-to-switch Pareto frontier, and 5-year trajectories).
  3. **Behavior Stress Lab** (clickable `B1`–`B4` cards, paired Locked vs. Re-Priced Budget Protection Audit, selected-ZIP cohort S-curves, and stress matrix).
  4. **State Ledger & Export** (sortable 51-jurisdiction table and one-click Policy Brief `.md`, State `.csv`, and ZIP Schedule `.csv` exports).
