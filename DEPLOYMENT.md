# EV deployment

The repository contains a static frontend and a private Node backend. The intended production split is:

- **Backend:** Render web service created from the repository's `render.yaml` (`ev-pa-backend`, root directory `backend`). Render exposes the service URL used by the frontend, for example `https://ev-pa-backend.onrender.com`.
- **Frontend:** the verified Vercel static deployment at `https://ev-pa-frontend.vercel.app/` (repository homepage). Its root serves the EV assistant; `/frontend/` is not a valid route. The frontend calls the Render backend, not the Vercel frontend URL, for `/api/health`, `/api/command`, and other backend APIs.

## Render (backend)

1. In Render, create a Blueprint from this repository, or create a Node web service with the same settings as `render.yaml`:
   - root directory: `backend`
   - build command: `npm ci`
   - start command: `npm start`
   - health check: `/api/health`
2. Keep `EV_API_TOKEN` secret. The Blueprint generates one; do not copy it into the frontend or GitHub.
3. Set `ALLOWED_ORIGIN` to `https://ev-pa-frontend.vercel.app`.
4. Leave `WPP_BRIDGE_URL`, `WPP_BRIDGE_TOKEN`, and `WPP_SELF_CHAT_ID` blank until a private bridge is deliberately provisioned.
5. Verify the public Render URL returns `ok: true` from `/api/health`.
6. Attach a managed PostgreSQL database to the service and set `DATABASE_URL` to its private connection URL. The backend runs ordered, idempotent agent and conversation migrations at startup. Verify an authenticated `GET /api/agent/status` reports `persistence.durable: true`; without this setting, owner-approved personal memories are not saved and task/device/conversation records remain explicitly temporary.
7. Agent model providers are configured only in the backend's private environment. Gemini remains the default (`GEMINI_API_KEY`, optional `GEMINI_MODEL`). To use Anthropic, set `EV_MODEL_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` (optional `ANTHROPIC_MODEL`). For an OpenAI-compatible endpoint, set `EV_MODEL_PROVIDER=openai`, `OPENAI_BASE_URL`, and `OPENAI_API_KEY` when required by that endpoint (optional `OPENAI_MODEL`). Optional `EV_MODEL_FALLBACKS` is a comma-separated ordered list such as `anthropic,openai`; fallback is automatically disabled after an action with side effects has run. Never put provider credentials in Vercel/client variables. The owner settings can run a minimal live connection check for each configured provider; it sends a short prompt and returns only provider/result/timing.
8. Routines are stored with agent records and require PostgreSQL for persistence across backend restarts. The backend's in-process scheduler must remain running to start due tasks. Consequential actions invoked by a routine still wait for the same owner approval as interactive tasks. Daily/weekly repeats are fixed 24-hour/7-day intervals, not a local-time or daylight-saving schedule.
9. Image analysis is an explicit, owner-authenticated action. A user-selected JPEG/PNG/WebP image is resized in the browser, limited to 1 MB, sent to the configured model provider without tools, and not added to task history. Android screen-capture consent currently does not provide an image to this endpoint.

## Vercel/frontend (last-mile configuration)

The frontend's backend base/health and command URLs are configured to the Render HTTPS URL in `frontend/script.js`. Do not set the backend URL to the Vercel frontend URL and do not expose `EV_API_TOKEN` in Vercel client-side variables. After deployment, check that the frontend loads and that a read-only health request succeeds.

## Launch contract and billing safety

`GET /api/beta/access` and `GET /api/entitlements/status` are safe aliases for the process-memory entitlement scaffolding. `POST /api/beta/access` only records a pending request; it cannot approve access. Approval remains on the protected admin route `POST /api/admin/beta-access`, which requires the server token. No secrets or tokens are returned by these endpoints.

Billing remains disabled: checkout returns `BILLING_DISABLED`, webhook verification is a placeholder, and no provider SDK, charge, entitlement upgrade, or payment state change is enabled. Do not add billing credentials or enable checkout as part of this deployment.

The backend is explicit-command-only. It does not poll chats or auto-reply. Connectors are invoked only through authenticated commands from the EV frontend.
