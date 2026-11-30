# Civic Lens AI — Making Every Civic Voice Count

Civic Lens AI is an end-to-end AI civic issue reporting, spatial deduplication, departmental SLA routing, audit tracking, and repair verification platform.

## 2-Minute Quickstart (Prototype Mode — Zero Cloud Accounts Required)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Optional: configure `ANTHROPIC_API_KEY` (and `MODEL`, e.g. `claude-3-5-sonnet-latest`) in `.env` for live vision triage and before/after verification. Without any API key, the platform runs completely end-to-end and falls back gracefully to manual category selection.
3. Start the full application on port `3000`:
   ```bash
   make dev
   ```
   The prototype automatically initializes SQLite (`civic_lens.db`), seeds `Ward 7 - Central Delhi` (4 departments, 7 role accounts, 25 realistic tickets across varied ages and SLA states), mounts all REST APIs, and serves the PWA frontend on `http://localhost:3000`.

## Architecture

```
+-------------------------------------------------------------------------+
|                        PWA Frontend (React + Vite)                      |
|  1. Overview   2. Citizen Dashboard   3. AI Studio   4. Complaint/SLA   |
|  5. Civic Map  6. Complaint Tracking  7. Verification 8. Authority Ops  |
+-----------------------------------+-------------------------------------+
                                    | REST + SSE + HttpOnly JWT Cookie
                                    v
+-------------------------------------------------------------------------+
|                  Prototype Runtime (Port 3000) / Pilot API              |
|  - Node/Express + SQLite (or Python 3.12 FastAPI in apps/api)           |
|  - Vision Adapter: Claude SDK (1 JSON retry) -> Manual fallback         |
|  - Deduplication: 50m Haversine (or PostGIS ST_DWithin in Pilot)        |
|  - Priority Score: severity*10 + reports*3 + sensitive*15 + overdue*20  |
|  - Lifecycle: submitted -> assigned -> in_progress -> fixed ->          |
|               citizen_verified | reopened (never auto-closed on AI)     |
|  - Providers: Storage (Local/S3), OTP (Console/Twilio), Notify, WhatsApp|
+-----------------------------------+-------------------------------------+
                                    |
          +-------------------------+-------------------------+
          v                                                   v
+-------------------+                               +-------------------+
| SQLite / PostGIS  |                               | Celery + Redis    |
| (civic_lens.db)   |                               | L1->L2->L3 Beat   |
+-------------------+                               +-------------------+
```

## Pilot Layer (`docker-compose --profile pilot up`)

Switch `STORAGE_PROVIDER=s3`, `OTP_PROVIDER=twilio`, `NOTIFY_PROVIDER=sms|whatsapp`, and `DATABASE_URL=postgresql+psycopg://...` via `.env` and run:

```bash
make pilot
```

This launches:
- `api`: FastAPI + SQLAlchemy 2.0 + Alembic (`apps/api`)
- `postgres`: PostgreSQL 16 + PostGIS (`Geography(POINT, 4326)` for `ST_DWithin` 50m clustering)
- `redis` + `worker` + `beat`: Celery periodic tasks (5-min overdue L1->L2->L3 escalation, deadline warnings, nightly scoreboard snapshot)
- `web`: PWA shell & interactive Leaflet + Recharts views

## Demo Phone OTP Accounts

- Citizen (Aarav Sharma): `+919811010402`
- Field Officer (Rajesh Kumar): `+919811020001`
- Senior Officer (Meera Deshmukh): `+919811030001`
- Admin / Commissioner (Siddharth Rao): `+919811090001`

In console mode (`OTP_PROVIDER=console`), the 6-digit OTP code is printed to server logs and returned as a dev hint in the login dialog.

## Deploy to Vercel (Single Repository — Frontend + API Connected)

You do **not** need a second GitHub repository to deploy on Vercel. The root `vercel.json` connects both the built Vite PWA frontend (`dist/`) and the `/api/*` backend (`/api/index.ts`) in a single Vercel project:

1. Push this repository to GitHub and import the **repository root** in Vercel.
2. Ensure **Node.js Version** is set to `22.x` in Vercel Project Settings (also specified via `package.json` `engines.node`).
3. Add optional environment variables in Vercel (`JWT_SECRET`, `ANTHROPIC_API_KEY`, `MODEL`, or `GEMINI_API_KEY`).
4. Deploy — `vercel.json` routes `/api/*` and `/uploads/*` to `/api/index.ts` and serves the PWA frontend from `dist/`.

