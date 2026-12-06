# MedSupply AI

AI-powered medicine supply intelligence: predicts stock-outs, flags expiry waste, proposes inter-facility transfers and purchase orders.

## Day 1 – data + engine
- `lib/generate.ts`: deterministic simulated network (6 facilities × 15 medicines × 180 days) with planted scenarios
- `lib/engine.ts`: forecasting (damped Holt + weekday seasonality), FEFO stock simulation, redistribution matcher, (s,S) procurement
- `node scripts/generate.ts` then `node scripts/analyse.ts [demandMultiplier]` (Node 22.6+ runs `.ts` directly)

## Day 2 – dashboard
- `npm run dev` → http://localhost:3000
- Risk heatmap (facility × medicine), demand what-if slider, simulate +1/+7 days
- Detail drawer: forecast chart with 80% band and projected stock, network view, AI explanation
- Tabs: transfer approvals, procurement orders (arrive after lead time), expiry watch, decision log
- AI explanations: `/api/explain` calls Google Gemini with the engine's computed facts.
  Copy `.env.example` to `.env.local` and set `GEMINI_API_KEY` (free key at https://aistudio.google.com/apikey). Optional `GEMINI_MODEL`. Without a key a template explanation is shown.
