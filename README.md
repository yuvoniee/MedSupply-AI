# MedSupply AI

AI-powered medicine supply intelligence: predicts stock-outs, flags expiry waste, proposes inter-facility transfers and purchase orders.

## Day 1 – data + engine
- `lib/generate.ts`: deterministic simulated network (6 facilities × 15 medicines × 180 days) with planted scenarios
- `lib/engine.ts`: forecasting (damped Holt + weekday seasonality), FEFO stock simulation, redistribution matcher, (s,S) procurement
- `node scripts/generate.ts` then `node scripts/analyse.ts [demandMultiplier]` (Node 22.6+ runs `.ts` directly)
