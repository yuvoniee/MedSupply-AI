# Security

## Reporting a problem
Open a GitHub issue titled "Security" without exploit details and I will reply with a private way to share them.

## How the app is protected
- **Data:** every table has row-level security; users only see their own workspace. Anonymous reads return no rows. Sandbox accounts cannot reach the main workspace, alerts or logs (tested in `scripts/test-db.mjs`, 57 checks).
- **API routes:** every write route needs a signed-in user and is rate limited per user (30/min, 300/day) in the database, plus in memory.
- **Secrets:** only the Supabase public key is sent to the browser. The service-role, Gemini and Twilio keys exist only on the server.
- **Headers:** CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy and a locked-down permissions policy. CI re-checks them on the live site every 6 hours.
- **Dependencies:** `npm audit --omit=dev --audit-level=high` runs on every push.

## Known limits
- The CSP allows inline scripts because Next.js static pages need them; moving to per-request nonces would make every page dynamic.
- The free Supabase tier pauses after a week of inactivity.
