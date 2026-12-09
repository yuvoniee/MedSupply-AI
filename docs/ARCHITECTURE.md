# MedSupply AI: architecture and tech stack

MedSupply AI runs in two modes from the same code:

| Mode | When | Data | Users |
|---|---|---|---|
| **Live network** | Supabase keys are set | Shared Postgres database, synced to every screen in real time | Sign-in, roles, approval by a manager |
| **Offline demo** | No Supabase keys | Simulated network kept in the browser | One person, no sign-in |

## System overview

```mermaid
flowchart LR
  subgraph Browser["Browser (phone or desktop)"]
    UI["Next.js + React UI<br/>dashboard · pharmacist view"]
    ENG["Decision engine (TypeScript)<br/>forecasts · Monte Carlo · LP optimiser<br/>routes · outbreak detection"]
    SYNC["Sync layer<br/>diff → commit · realtime pull · presence"]
    CACHE["AI answer cache<br/>(demo-safe fallback)"]
    UI <--> ENG
    UI <--> SYNC
    UI --> CACHE
  end
  subgraph Vercel["Next.js server (Vercel)"]
    API["/api/explain · /api/agent · /api/scan<br/>auth check · rate limit"]
  end
  subgraph Supabase
    AUTH["Auth<br/>email + password"]
    PG[("Postgres<br/>row-level security")]
    RPC["commit_change()<br/>role check · locking · audit"]
    RT["Realtime<br/>change feed + presence"]
  end
  GEM["Google Gemini<br/>language · function calling · vision"]

  SYNC -- "read (RLS)" --> PG
  SYNC -- "write (only path)" --> RPC --> PG
  PG -- "version bump / audit insert" --> RT -- "push" --> SYNC
  UI -- "sign in" --> AUTH
  CACHE -- "JWT" --> API --> GEM
  API -- "verify user" --> AUTH
```

**Who does what:** the maths runs in the browser, so it is instant and works offline after load. Gemini handles language only. Every figure Gemini writes comes from the engine. The database is the single source of truth and the only path for writes.

## Tech stack and the reason for each choice

| Layer | Technology | Why |
|---|---|---|
| UI framework | **Next.js 16** (App Router, Turbopack), **React 19** | One codebase for the UI and server API routes. Deploys to Vercel with zero config. |
| Styling | **Tailwind CSS 4** | A consistent, responsive design system (the pharmacist view is built for phones first) with no CSS to maintain. |
| Charts | **Recharts 3**, hand-built SVG network map | Forecast bands and accuracy charts, plus an animated map with no map-tile dependency. |
| Language | **TypeScript** (Node 24 runs it directly) | Shared types between engine, UI, API and database mapping. Scripts run with no build step. |
| Forecasting | Own implementation: seasonal naive, weekday moving average, damped Holt, Holt-Winters | Small, explainable models picked per series by a two-stage back-test. No black box, and it runs in about 200 ms in the browser. |
| Uncertainty | Monte Carlo (300 futures per item) | Gives the *chance* of a stock-out, not just a date. |
| Optimisation | **javascript-lp-solver** (linear programming) | Network-wide redistribution with cold-chain, distance and expiry constraints. Compared live against a greedy planner. |
| AI | **Google Gemini** via `@google/genai` | Plain-English explanations, a function-calling assistant that runs the engine's tools, and vision to read handwritten stock cards into a JSON schema. |
| Database | **Supabase Postgres** | Relational data with real constraints (foreign keys, checks), row-level security, and SQL functions for atomic writes. |
| Auth | **Supabase Auth** | Email and password sign-in. The first account manages the main network; every later account gets a private sandbox (a copy of the template network) and manages only that. Past 80 sandboxes, new accounts wait for a manager. |
| Real time | **Supabase Realtime** (Postgres change feed + presence) | Every screen updates moments after any change, and shows who is online. |
| Hosting | **Vercel** (app) + **Supabase** (data) | Managed, free tiers, HTTPS, global CDN. |
| Testing | Node `assert` + **PGlite** (Postgres compiled to WebAssembly) | The real schema and security rules are tested in-process. No Docker or cloud project is needed. |

## Data model

```mermaid
erDiagram
  facilities ||--o{ batches : holds
  medicines  ||--o{ batches : "is stocked as"
  facilities ||--o{ daily_usage : records
  medicines  ||--o{ daily_usage : "is used as"
  facilities ||--o{ profiles : "pharmacist works at"
  profiles   ||--o{ audit_log : "made change"
  facilities { text id PK  text name  text type  float lat  float lng  bool cold_storage }
  medicines  { text id PK  text name  numeric unit_cost  int lead_time_days  bool essential  bool cold_chain  int units_per_crate }
  batches    { text batch_id PK  text facility_id FK  text medicine_id FK  int quantity  date expiry_date  date available_from  text source }
  daily_usage { text facility_id PK  text medicine_id PK  date day PK  int units }
  network_meta { int id PK  date today  int history_days  bigint version }
  profiles   { uuid id PK  text email  text role  text facility_id FK  bool approved  uuid workspace_id FK  bool sandbox }
  workspaces { uuid id PK  text kind (main | template | sandbox)  uuid owner }   -- batches, daily_usage, network_meta, audit_log are keyed by workspace_id
  audit_log  { bigint id PK  timestamptz at  uuid user_id  text kind  text message  text_array facility_ids  bigint version }
```

- A **batch** with a future `available_from` date is stock in transit, from a transfer or a purchase order.
- **daily_usage** stores true demand (served plus unmet), so forecasts learn from shortages too.
- **network_meta.version** goes up by one with every change. It drives both sync and conflict detection.

## How a change flows

```mermaid
sequenceDiagram
  participant P as Pharmacist (phone)
  participant DB as Supabase (commit_change)
  participant RT as Realtime
  participant M as Manager (desktop)
  P->>P: Approve transfer (engine updates batches locally)
  P->>DB: commit_change(expected version 41, diff, "Approved T003 …")
  DB->>DB: check role and facility · lock row · version 41 = 41 ✓
  DB->>DB: apply diff · version → 42 · insert audit row (one transaction)
  DB-->>P: ok, version 42
  DB-->>RT: network_meta updated, audit_log inserted
  RT-->>M: version 42
  M->>DB: pull changed batches (and only the new usage days)
  M->>M: engine re-runs: risks, transfers and KPIs update
```

**Conflicts.** Suppose two people change stock at the same moment. The second write still carries the old version number, so the database rejects it with code `40001`. That person's screen reloads the latest data and tells them to try again. Nobody's change is overwritten without them knowing.

**Undo** sends the earlier snapshot back as a new, audited change. The undo history is cleared whenever other people's changes arrive, so an undo can never revert someone else's work.

## Security

| Threat | Protection |
|---|---|
| A stranger reads stock data | Row-level security: only signed-in, **approved** users can read anything. |
| A pharmacist edits another facility | `commit_change` checks every facility a change touches. Pharmacists may change only their own facility. A transfer is allowed if one end is their facility. |
| A user writes directly to tables, bypassing checks | No insert, update or delete policies exist on data tables. The only write path is `commit_change` (`security definer`). |
| A change leaves no trace | The audit row is written in the **same transaction** as the change. `audit_log` has no update or delete policy. |
| Someone gives themselves the manager role | Only managers can update profiles. Managers cannot demote themselves (enforced in the UI). |
| The Gemini key is drained by anonymous calls | AI routes require a valid Supabase token and an approved account, with a limit of 30 requests per minute per user. The key never leaves the server. |
| The service-role key leaks | It is used only by the seed script on a developer's machine. It is never bundled into the app or sent to the browser. |
| The AI acts on its own | Assistant actions only open a confirmation card. A person must click Approve. |

Every rule in this table that the database enforces is tested by `npm run test:db`: 21 checks against the real `schema.sql` in an in-process Postgres.

## Reliability

- **Gemini down or rate-limited:** explanations fall back to a template. Earlier Gemini answers are served from the browser cache.
- **Connection lost:** the header shows *Offline*. When the window regains focus, the app pulls the latest data.
- **Correctness of sync:** `npm run test:sync` checks that converting the dataset to database rows and back is lossless. It also checks that a transfer, a 3-day simulation and an undo each produce exactly the right database diff.

## Scaling

| Today (demo) | Path to a state-wide network |
|---|---|
| 6 facilities × 15 medicines; the engine runs in the browser in about 200 ms | Engine cost grows with facilities × medicines. At about 500 facilities, move `analyse()` to a scheduled server job that writes results to a table. The code is plain TypeScript with no browser APIs, so it moves unchanged. |
| One sync channel for the whole network | One channel per district, with pharmacists subscribing only to their own district. |
| Full batch list pulled on each change | Pull only batches whose `updated_at` is newer than the last sync (the column already exists). |
| Simulated clock (`network_meta.today`) for demos | In production, `today` is the real date, and `daily_usage` is filled from dispensing records or a nightly import (the CSV import already exists). |

## Running it

```bash
npm install
cp .env.example .env.local        # add GEMINI_API_KEY (+ Supabase keys for live mode)
npm run dev                       # offline demo if no Supabase keys
npm test                          # sync mapping + database security tests
```

Live mode setup:

1. Create a free project at supabase.com.
2. Open the SQL Editor, paste `supabase/schema.sql`, and run it.
3. Put the project URL, the anon key and the service-role key in `.env.local`.
4. Run `npm run seed:cloud`.
5. Run `npm run dev`. Sign up: the first account becomes the district manager. Further sign-ups appear under **👥 Team**, where the manager approves them and assigns a facility.

## Additions: SMS, offline, real-data validation

- **SMS:** `app/api/sms/route.ts` → `claim_alert` (one sender per alert per day) → `alert_recipients` (service_role only) → Twilio → `finish_alert` writes `sms_log`. Texts in `lib/sms.ts`; Hindi kept within 3 Unicode parts.
- **Offline:** `public/sw.js` caches the app shell. `lib/cloud/useCloudSync.ts` keeps the last state and a pending change in localStorage; on reconnect, `rebase()` in `lib/cloud/mapping.ts` replays local batch changes on top of the server's when they don't overlap, otherwise the server wins and the user is told.
- **Validation:** `scripts/backtest-real.ts` on public pharmacy sales; results in `data/real/backtest-results.json`, shown in the Forecast accuracy tab.
- **Code layout:** `app/page.tsx` holds state and actions; each tab is in `components/tabs/`, sharing a `DashCtx`.

## Hardening (scaling, security, operations)

- **Scaling:** `usage_series()` returns one row per facility × medicine with daily units as arrays (~90 rows instead of ~16,000). The client falls back to paged per-facility queries if the function is missing.
- **Security:** per-address rate limit on every API route (also in demo mode) plus the per-user limit; body size limits (64 KB, scans 6 MB); AI chat history capped; SMS alerts must match catalogue names and sane numbers; CSP, frame-blocking, nosniff, HSTS and Permissions-Policy headers; `npm audit` clean.
- **Monitoring:** `/api/health`, `/api/log` → `client_errors`, server logs. **Backups:** `npm run backup` (schedule daily).
- **Pilot data:** `scripts/import-pilot.mjs` validates and loads real CSV records; monthly totals are spread over days.
- **Limits that remain:** rate limits are per server instance (use a shared store such as Upstash Redis on multi-instance hosting); no external penetration test yet.
