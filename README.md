<p align="center"><img src="docs/banner.svg" alt="MedSupply AI: stop medicine stock-outs before they happen" width="100%"></p>

# MedSupply AI

**Predict medicine shortages before they happen, rescue stock before it expires, and move it to where patients need it, with a person approving every move.**

**Live demo: https://medsupply-ai-nine.vercel.app** → press **Try the demo, no account needed**.

MedSupply AI is a supply-intelligence platform for a network of healthcare facilities. It forecasts demand for every medicine at every site, turns that into stock-out *probabilities*, plans transfers and purchases across the whole network, explains each decision in plain English, and measures its own impact against business as usual.

## Screenshots

| | |
|---|---|
| ![Dashboard](docs/screenshots/dashboard.png) **Dashboard**: risk across every clinic, most urgent first | ![Focus view](docs/screenshots/focus.png) **Focus view**: only what needs a decision today |
| ![Transfers, dark mode](docs/screenshots/transfers-dark.png) **Transfers** (dark mode): surplus moved before it expires | ![Forecast accuracy](docs/screenshots/accuracy.png) **Forecast accuracy**, tested on real sales data |
| ![Ask AI](docs/screenshots/assistant.png) **Ask AI**: what-if questions, works without a key | ![Welcome](docs/screenshots/welcome.png) **Welcome**: a 30-second tour for first-time users |

<p align="center"><img src="docs/screenshots/pharmacist-hindi.png" alt="Pharmacist view in Hindi on a phone" width="300"><br><b>Pharmacist view on a phone, in Hindi</b></p>

## Run it (2 minutes, no accounts or keys needed)

Requires **Node.js 22.18 or newer** (24 recommended).

```bash
npm install
npm run dev        # open http://localhost:3000
npm test           # 10 sync + 9 logic + 109 unit and screen tests + 5 API + 57 database security checks, no cloud needed
npm run coverage   # the same unit and screen tests with a coverage report (about 87 % of lines)
```

With no `.env.local` the app runs in **demo mode**: the full dashboard, forecasts, transfers, orders, Focus view, Hindi, dark mode and exports all work on a simulated 6-facility network, saved in your browser.

| Feature | Without keys | With keys |
|---|---|---|
| Forecasts, risk, transfers, orders, expiry, exports | ✅ full | ✅ full |
| **Ask AI** assistant | ✅ answers from the forecasting engine (what-if, why, outbreaks, orders) | Gemini reasons over the same engine tools |
| “Explain” in the medicine drawer | ✅ template explanation | Gemini explanation |
| Scan a stock-card photo | ❌ needs `GEMINI_API_KEY` (use Import CSV instead) | ✅ |
| Shared live database, sign-in, roles | ❌ (local demo) | ✅ with Supabase keys, see below |
| Real SMS | ❌ preview only | ✅ with Twilio keys |

To add AI: `cp .env.example .env.local` and set `GEMINI_API_KEY` (free at https://aistudio.google.com/apikey).

**Try first:** click **Focus** to see the 3 things that need a decision today → approve one → open **Reports → Forecast accuracy** for the real-data results → switch **⋯ → हिन्दी** and pick a pharmacist in the top dropdown.

### Live multi-user mode (Supabase)

With Supabase configured, MedSupply AI becomes a shared system. It has sign-in, manager and pharmacist roles, one Postgres database, and live sync: a transfer approved on a pharmacist's phone appears on the manager's screen moments later. Every change passes through one database function that checks the user's role, rejects conflicting edits, and writes an audit entry that cannot be altered.

1. Create a free project at [supabase.com](https://supabase.com). Open the **SQL Editor**, paste [`supabase/schema.sql`](supabase/schema.sql) and click **Run**.
2. Copy the project URL, the anon key and the service-role key (Project Settings → API) into `.env.local`. See `.env.example`.
3. `npm run seed:cloud` loads the starting network.
4. `npm run seed:cloud`, then `npm run dev`. Sign up: the first account manages the main network (approve staff and assign facilities under **⋯ → Team**). **Every other sign-up gets a private sandbox**: its own copy of the network, with the owner as its manager, instantly and with no approval. Nobody can see or change anyone else's sandbox (row-level security, 20 automated checks). Sandboxes are capped at 80 to stay inside the free database; `npm run purge:sandboxes -- 14` removes ones older than 14 days.

`npm test` runs the sync, logic, unit and screen tests (the whole dashboard is rendered and clicked through in a simulated browser) and 57 database security checks against the real schema in an in-process Postgres. No cloud project is needed.

**Full architecture, tech stack, security model and scaling plan:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

## The brief's example, on this app's data

The brief describes Facility A running out of a medicine in four days, Facility B holding more than it can use before expiry, and a transfer proposal for authorised personnel. The demo network contains exactly that case (Amoxicillin 500mg):

| | Facility A: City General Hospital | Facility B: Northside Medical Centre |
|---|---|---|
| Stock | 85 units | 1,168 units |
| Days of stock | **3 days: critical** | 59 days |
| Expiring unused | none | **284 units will expire** |

1. **Predict:** City General is flagged *critical* with a near-100 % chance of running out this week.
2. **Find surplus:** Northside's extra stock would partly expire before it is used.
3. **Check constraints:** the planner picks the batch that expires soonest, checks the donor keeps its own safety stock, the distance (10.1 km), the transit time (1 day) and that no cold chain is needed.
4. **Propose:** transfer **T001**, 359 units, lifts City General from 3 to 21 days of cover and saves 284 units from expiring (about ₹2,572).
5. **Authorise:** nothing moves until an authorised person approves it; a printable transfer order and a log entry follow.

Open it yourself: press **Try the demo**, then click the red Amoxicillin cell for City General.

## What it does

| Brief | How MedSupply AI does it |
|---|---|
| **Predictive stock-out intelligence** | 4 forecasting models compete per facility × medicine; the winner is chosen by back-test. 300 Monte Carlo futures per item give *P(stock-out within 7 days)* and *P(stock-out before a new order could arrive)*. |
| **Expiry intelligence** | Day-by-day earliest-expiry-first simulation finds exactly which units will expire unused, and recommends transfer, dispense-first or supplier return. |
| **Smart redistribution** | A linear-programming optimiser matches surplus to shortage network-wide: priority-weighted (life-saving medicines first), near-expiry stock first, only what the receiver can use before expiry, donor keeps lead time + 30 days. **Cold chain**: fridge at both ends, ≤ 60 km. Transfers are grouped into **delivery runs** by vehicle capacity (van 40 crates, refrigerated van 8). |
| **Procurement planning** | Reorder point = lead-time demand + safety stock sized from measured forecast error; order-up-to lead time + 30 days; counts stock already in transit. |
| **AI decision intelligence** | Gemini explains each risk from the engine's computed facts (it never invents numbers). A tool-using **assistant** answers questions and runs what-if scenarios on the live dashboard. |
| **Authorised personnel** | Nothing moves without approval. Printable transfer orders with batch numbers, cold-chain instructions and signature lines. Full decision log. |

### Beyond the brief
- **Outbreak early warning**: flags medicines whose use jumps > 35 % and > 3σ above normal; two nearby facilities rising together = possible local outbreak (e.g. influenza → Oseltamivir).
- **Paper stock cards**: photograph a handwritten stock card; Gemini vision reads and matches it to the catalogue; a person reviews and confirms. Works for clinics with no digital system.
- **SMS alerts** (simulated) to pharmacists in charge and the district health officer.
- **Measured impact**: replays 30 days twice with identical demand: reorder-when-empty versus following MedSupply AI.
- **What-if scenarios** network-wide or per facility/medicine, and a day-by-day simulator.

## Built for real use

- **A person approves every AI action.** When the assistant proposes a transfer, a confirmation card appears and nothing moves until someone clicks Approve. Every action can be undone (↶ Undo, last 15 steps).
- **Import from a spreadsheet.** Upload a stock count saved from Excel as CSV. Column names are flexible and dates can be DD/MM/YYYY or MM/YYYY. Unknown names and cold-chain items at a facility with no fridge are flagged before import. A template and a current-stock export are included.
- **A view for each pharmacist, built for a phone.** Choose a facility under "View as" to see a plain-language list of what to do today, stock on the way, and every medicine at a glance.
- **Keeps working when Gemini fails.** Each successful Gemini answer is saved in the browser. If Gemini fails (rate limit, no Wi-Fi), the same question gets the saved answer. Run through the demo once on the presenting machine to fill the cache.

## Measured on the simulated network (seed 42)

| Next 30 days | Business as usual | MedSupply AI |
|---|---|---|
| Facility-days in stock-out | 110 | **15** (−86 %) |
| Doses not available to patients | 572 | **22** (−96 %) |
| Value of medicine expired | ₹2,882 | **₹1,662** (−42 %) |
| Emergency orders after stock-out | 20 | **0** |

Forecast error (WAPE) on 4 unseen weeks: **19.6 %** vs **25.7 %** for a naive "same as last week" forecast (**24 % more accurate**). The model is *selected* on an earlier window and *scored* on a later one, so the figure is not flattered by the selection.

> These figures come from simulated data, as the brief allows. Re-run them in the **Impact** and **Forecast accuracy** tabs; they change with what-if scenarios and the simulated date.

## Architecture

```
lib/forecast.ts   4 forecasting models + honest two-stage back-test
lib/engine.ts     runs the whole analysis: status, risk, summary
lib/simulation.ts FEFO stock simulation with arrivals and Monte Carlo
lib/planner.ts    transfer planning (LP optimiser and greedy) and procurement
lib/rules.ts      the calibrated numbers and the risk rule
lib/routes.ts     delivery-run grouping (vehicle capacity, nearest-neighbour)
lib/outbreak.ts   early-warning detector
lib/impact.ts     counterfactual 30-day comparison
lib/actions.ts    simulator, transfers, purchase orders, stock counts
lib/agentTools.ts tools the Gemini assistant calls (executed against live dashboard state)
app/api/explain   Gemini: plain-English explanation from computed facts
app/api/agent     Gemini: function-calling assistant
app/api/scan      Gemini vision: stock card → structured rows (JSON schema)
lib/cloud/        Supabase client, Dataset ⇄ table mapping, live sync hook, API auth guard
supabase/schema.sql  tables, row-level security, commit_change() write path, audit log, realtime
```

All maths runs in TypeScript in the browser (about 200 ms for a full analysis with Monte Carlo); Gemini only reads and writes language. `npm run check` prints the engine's output in the terminal.

## 3-minute demo script

Open the bottom-left **controls → Guided demo** for a walkthrough, or follow these steps:
1. **Risk** tab: red cells; flu cluster pulsing on the map. Or press **Focus** for just today's 3 decisions.
2. Click a red cell: the chance of running out this week, forecast band, model chosen by back-test.
3. **Explain this risk**: a plain-English recommendation.
4. **Transfers**: optimiser, cold-chain van to Hilltop, delivery runs on the map. **Approve run**, then **Transfer order** (printable) or **Download transfer list**.
5. **Alerts**: SMS to the pharmacist and the district health officer about the flu cluster, in English or Hindi.
6. **Ask AI**: "What happens if flu cases double at Greenfield next week?" The dashboard updates live.
7. **Scan stock card**: use the sample handwritten card and confirm (needs a Gemini key).
8. **Reports → Impact**: run the 30-day comparison (the headline slide).
9. **Reports → Forecast accuracy**: proof it beats the baseline, including on real pharmacy sales.

## Data

Simulated, deterministic (seed 42): 6 facilities, 15 medicines, 180 days of daily consumption with weekday patterns, drift and seasonality, plus planted scenarios (the brief's A/B example, a rural insulin shortage, a flu wave, a maternal-health shortage with no surplus anywhere, slow-moving stock about to expire). Medicines are common essential medicines; one health centre has no fridge and does not stock cold-chain items.

## Tested on real data

`npm run backtest:real` replays the forecaster on public pharmacy sales (Kaggle "Pharma sales data": 2,106 days, 8 drug groups, 2014–2019). Over 52 forecast dates, each predicting 28 unseen days:

| | Result |
|---|---|
| Forecast error (WAPE) | **48.9%** vs 58.8% seasonal-naive (16.8% lower) |
| 80% forecast range contained the real value | 79.7% of days (well calibrated) |
| Stock-out days at equal stock vs a fixed rule of thumb | 21–48% fewer |

Full numbers: `data/real/backtest-results.json`.

## SMS alerts (English / Hindi)

Stock-out and outbreak alerts go by SMS through Twilio to each facility's pharmacists and to managers, in each person's chosen language. Staff set their number in **Alerts → ⚙**. Phone numbers are only read on the server. Each alert is sent once per day even with many dashboards open. Add `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM` to `.env.local`; without them the panel shows a preview only.

## Works offline

The app installs as a PWA. With no connection, pharmacists keep working on the last synced copy; changes wait in a queue ("Offline · 1 change waiting") and are merged with other people's changes when the connection returns.

## Code quality

- **One check for everything:** `npm run typecheck`, `npm run lint` (ESLint with the Next.js and React Hooks rules, zero warnings), `npm run format:check` (Prettier) and `npm test` all run on every push in GitHub Actions.
- **Small, single-purpose modules.** The dashboard page only holds state and actions. Display logic lives in components (`Header`, `KpiStrip`, `TabBar`, `DemoControls`, `GuidedDemo`), and the rest in hooks and plain functions (`usePreferences`, `useUndoStack`, `useAlerts`, `lib/alerts.ts`, `lib/demoScript.ts`) that are tested without a browser.
- **No `any` and no hidden state.** Database rows are typed, refs are updated in effects, and derived values are computed instead of copied into state.
- **Security rules are tested, not assumed:** the 57 database checks run the real `schema.sql` in an in-process Postgres.

## Operations

| Command | What it does |
|---|---|
| `npm run sms:test` | Checks the SMS setup; `npm run sms:test -- +91XXXXXXXXXX hi` sends one test alert |
| `npm run backup` | Copies every table to `backups/YYYY-MM-DD.json` (gitignored). `-- --restore <file>` restores stock and usage |
| `npm run import:pilot` | Checks a real facility's CSVs in `pilot/data/` (templates in `pilot/templates/`); `-- --apply` loads them |
| `GET /api/health` | For uptime monitors: 200 when app and database are up; shows which features are configured, never keys |

Browser errors are reported to `/api/log` and stored in `client_errors` (managers can read them).

**Exports for district systems:** Orders → *Download indent (Excel)*, Transfers → *Download transfer list*, ⋯ → *Download stock report*. CSV with the usual indent / stock-return columns (facility and drug codes, DD-MM-YYYY dates), ready for Excel or an eAushadhi/DVDMS-style upload.

**Languages and accessibility:** English and Hindi interface (⋯ → हिन्दी), Hindi SMS, high-contrast mode, Focus view, keyboard focus outlines, screen-reader labels on the map and stock grid, reduced motion respected.

**Safety stock:** the safety factor is calibrated on the real pharmacy data (2.5, or 3 for essential medicines). The textbook 1.65 under-protects because real demand errors have heavier tails.
