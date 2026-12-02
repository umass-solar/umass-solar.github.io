# Solar Incentive Policy Planner (Sloan Proposal Edition)

An open, non-partisan decision-support workspace built for **utility program planners, state energy regulators, and federal policy analysts** to evaluate residential solar incentive schedules on fixed budgets after the expiration of the federal Section 25D homeowner tax credit (2027–2031 planning window).

## Quick Start (Zero Setup)

- **Open Standalone:** Download and open `index.html` directly in any modern browser (Chrome, Safari, Edge, Firefox). All 10,497 U.S. ZIP codes (50 states + D.C., 41,988 ZIP-income cohorts) and solvers run locally in milliseconds with zero server setup.
- **Developer Mode:** Edit modular files under `src/` and recompile `index.html` and `dev.html` via:
  ```bash
  python3 scripts/build_standalone.py
  ```

## Key Revisions Aligned with the Sloan Foundation Proposal

1. **Analyst-Ready Plain Language & Zero-Training Workflow**
   - Replaced academic/paper-internal jargon with clear utility and regulatory terminology (*Program-Caused Installations*, *Windfall Share (Would Install Anyway)*, *Cost per Added System*, *Non-Solar Ratepayer Bill Impact*, and *Lower-Income Dollar Share*).
   - Added **5 One-Click Quick-Start Scenarios** (*National Fed–State Cost-Share*, *Massachusetts Ratepayer Redesign (MA)*, *Illinois Fixed-Budget Grid (IL)*, *High-Carbon & LMI Access (WV)*, and *Uncertain Behavior Hedge*) plus a collapsible **Quick Guide & Glossary**.
   - Consolidated all key design levers (Jurisdiction, Strategy, Delivery Instrument, Fixed Budget, Funding Mode, Simple Tiers, Behavioral Model, Baseline Comparison, and Annual Re-Pricing) into a single clean top deck.

2. **Ratepayer Affordability, Windfall Accounting & Distributional Incidence**
   - Directly computes **Cost per Caused Installation (`$/added solar home`)**, **Windfall Dollar Share (`%` paid to households who would install anyway)**, and **Estimated Non-Solar Ratepayer Electricity Bill Impact (`$/month` across non-solar households)**.
   - Adds a **"Who Gets Paid?" Distributional Panel** (Tab 2) comparing net-new vs. windfall spending and the share of program dollars reaching each household income bracket (`<$35k`, `$35k–$75k`, `$75k–$150k`, `$150k+`).

3. **Standalone State / Utility Programs & Per-kWh Tariff Comparison**
   - Adds **Standalone State / Utility Program (`$0 Federal`)** mode with automatic state-scale `$M` budget controls and state-relative demographic normalization (so analysts in states like Massachusetts or Illinois can optimize their own ratepayer budgets across their own ZIP codes).
   - Adds **Per-kWh Production Tariff / Bill Credit (e.g., SMART)** alongside Upfront Point-of-Sale Rebates, Upfront Rebate + Zero-Down Low-Income Loans, and Non-Refundable Tax Credits, capturing household discounting of delayed tariff streams (*De Groote & Verboven 2019*).
   - Adds **Equal-Budget Flat Subsidy** as the default comparison baseline to isolate what targeted tiers achieve at identical public/ratepayer cost.

4. **Post-2025 Behavioral Uncertainty, Annual Re-Pricing & Robust Schedules**
   - Implements the **Behavior-Robust Schedule** (synthesizing a minimax/ensemble hedge across all five household adoption models `B1`–`B5`).
   - Implements **Annual Re-Pricing from Observed Uptake** (adjusting simple tiers after Year 1 to protect fixed public/ratepayer budgets when real household behavior diverges from planning assumptions).

5. **Regulator-Ready Exports**
   - One-click export of a formatted **Policy Brief (`.md`)**, **50-State Ratepayer & Additionality Ledger (`.csv`)**, and **ZIP-Level Statutory Schedule (`.csv`)**.
