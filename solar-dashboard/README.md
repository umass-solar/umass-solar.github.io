# Solar Incentive Planner

Download **index.html** from Drive and open the downloaded file in a modern browser. The entire planner runs offline. Drive’s file preview does not run the dashboard.

Choose **Quick start** to try the Massachusetts exercise, or change the planning region and budget in **Plan settings**. On a narrow screen, select **Edit** first. The opening national scenario uses $15.2 billion over 2027–2031, balanced priorities, five tiers, the financing response model and a uniform rebate fitted to the same target.

## Working files

| File | Purpose |
| --- | --- |
| index.html | Complete offline dashboard, tutorial, methods and exports |
| design-review.html | Design plan, decisions from both paper drafts and three review passes |
| dev.html | Same planner with separate local scripts and styles |
| src/template.html and src/styles.css | Page structure and responsive layout |
| src/models | Household behavior, program accounting, allocation and annual adjustments |
| src/ui | View logic, interactive map, utility ZIP summaries and exports |
| data/national_solar_data.js | Unchanged SunSight input data from the simplified dashboard |
| scripts | Build script and regression checks |

## Interpret the results

The 10,497 sampled ZIP codes cover about 76% of the U.S. population. Missing ZIP codes have no estimate. The model estimates five years of residential adoption and applies upfront rebates to 7 kW systems. It does not model a particular utility's service boundaries or actual tariff.

The **Overview** uses fixed offers. **Budget risk** simulates changes after each year and shows the remaining balance. **State results** under a national plan reports the national allocation across states. Selecting a state as the planning region solves a separate problem. **ZIP explorer** can total either plan for a pasted list of ZIP codes without changing the schedule.

Use **Export** for the policy brief, a print layout, or CSV files. The area tool also offers a CSV restricted to matched ZIP codes. Import ZIPs as text in spreadsheet software to keep leading zeros. A blank financial ratio means no payments or no additional systems. Monetary columns ending in `_usd` are dollars. Annual differences can be negative when the timing of installations shifts.

## Rebuild and check

From the folder containing this file, run the following commands to reproduce both HTML entry points and run the checks. Only Python 3 and Node.js 20 or newer are needed for development. The standalone planner needs neither.

```sh
python3 scripts/build_standalone.py
node scripts/check_models.cjs
node scripts/check_views.cjs
```

The second check exercises the bundled scripts against a small stand-in for document controls. It checks generated results and interactions, without rendering a browser. See the review page for verification scope.

## Sources

The design draws on both project drafts of *Beyond Flat Credits*, especially sections 3–6 and appendices A–B of *Targeting Residential Solar Rebates under a Fixed Budget*. Section 7 describes planned evaluation. No hypothesis in that section is presented as a measured result. All views use the revised paper’s timing and hedging rules. The four household response models remain available. With fixed offers, purchase timing matches simple payback. Hedging counts the three distinct fixed-offer responses once each. CSV exports identify the method as `v2`.

The supplied SunSight dataset combines Project Sunroof, American Community Survey, EPA eGRID, retail electricity prices and Residential Energy Consumption Survey inputs. Generalized Census TIGER outlines provide geographic context. ZIP assignments and calculations use the underlying records.
