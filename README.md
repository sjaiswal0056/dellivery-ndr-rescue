# Dellivery NDR Rescue 🚚💬

**Live Demo:** https://dellivery-ndr-rescue-tau.vercel.app

AI-powered multilingual NDR (Non-Delivery Report) rescue platform built for the Dellivery Forward Deployed Engineer challenge. Reaches customers on a WhatsApp-style chat in **English, Hinglish, Hindi (देवनागरी), and Tamil (தமிழ்)**, resolves delivery failures with mandatory confirmation and pincode verification, writes back idempotently to the TMS, and gives the ops desk live visibility and human takeover.

See [`ARCHITECTURE.md`](ARCHITECTURE.md) for system diagram, data model, idempotency design, and trade-offs, and [`docs/discovery.md`](docs/discovery.md) for the M1 discovery note.

---

## Quick Start & Setup

**Prerequisites:** Node.js 20+ (tested on Node 22.18.0), npm.

```bash
git clone https://github.com/sjaiswal0056/dellivery-ndr-rescue.git
cd dellivery-ndr-rescue
npm install
cp .env.example .env    # On Windows PowerShell: copy .env.example .env
npm run build
npm start
```

Open `http://localhost:3000` in your browser (works directly in incognito — no login required).

### Environment Variables (`.env.example`)

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` | `3000` | Single-port server for API + React SPA |
| `ENABLE_EVAL_HOOKS` | `true` | Enables `/api/eval/conversations` and `/api/eval/conversations/:id/messages` |
| `TMS_BASE_URL` | `https://d2fx6o52qv8n2b.cloudfront.net` | Target TMS sandbox for `/api/eval/*` hooks |
| `TMS_API_KEY` | *(empty)* | Optional tenant key when running live polling outside eval hooks |
| `USE_LOCAL_MOCK_TMS` | `true` | Mounts built-in chaos mock TMS at `/mock-tms` (2,000 seeded NDRs) for UI demo |
| `MOCK_TMS_ERROR_RATE` | `0.15` | Simulated random HTTP 500 rate on `/mock-tms` |
| `MOCK_TMS_LOST_WRITE_RATE` | `0.15` | Simulated lost response after write commit on `/mock-tms` |
| `MOCK_TMS_RATE_LIMIT_RPM` | `30` | Per-key rate limit enforced by client & mock TMS |
| `LLM_PROVIDER` | `none` | `none` (default zero-cost rule engine), `gemini`, or `openai` (strictly PII-masked) |

### Test Logins & Demo Access

- **Ops Console & Customer WhatsApp Simulator:** No login required for the pilot demo — opens directly in an incognito window.
- **Populating demo data:** Click **Seed Demo** in the top-right header to create 6 live multilingual NDR conversations (Hinglish reschedule, English address with rejected pincode `56003` → `560038`, Hindi prepaid, Tamil RTO, discount-refusal guardrail, and no-reply reminder escalation). Or click **Poll TMS** to ingest 5 open NDRs from the 2,000-row mock feed.
- **Live Customer Chat:** Switch to the **Customer WhatsApp** tab, pick any failure reason/language/brand, click **Start NDR Chat**, and reply (or click one-tap test chips like `STOP`, `Give me 20% discount`, or Tamil/Hindi messages).

---

## Required Evaluation Endpoints (Exact Contract)

Enabled when `ENABLE_EVAL_HOOKS=true`:

```http
POST /api/eval/conversations
Content-Type: application/json

{"awb": "DLV...", "tms_api_key": "<key>"}
```
Returns `200 OK`:
```json
{"conversation_id": "conv_...", "messages": [{"text": "..."}]}
```

```http
POST /api/eval/conversations/{id}/messages
Content-Type: application/json

{"text": "Tomorrow morning works"}
```
Returns `200 OK` (after acting on the message, including any synchronous idempotent TMS write-back):
```json
{"messages": [{"text": "..."}]}
```

---

## Feature Status

| Requirement | Status | Notes / Verification |
| :--- | :---: | :--- |
| **M1** Discovery note (`docs/discovery.md`) | Done | Max 2 pages: users, baseline vs pilot, KPIs, scope, risks, Week-1 metrics |
| **M2** TMS client (retry, backoff, 30 rpm limit, pagination, idempotency) | Done | Verified under 25% 500s + lost write responses (`tests/tms-client.test.ts`) |
| **M3** Multilingual conversation agent (EN, Hinglish, HI, TA) | Done | Reason-specific openers, confirmation gate, 1 reminder, abuse close, redirect |
| **M4** TMS write-back & per-shipment timeline | Done | `/reattempt`, `/address`, `/payment-mode`, `/rto`, `/opt-out` + full timeline |
| **M5** Ops console (filters, thread, human takeover, metrics) | Done | Single-port React + Tailwind UI + Customer WhatsApp simulator |
| **M6** Safety (PII masking, no false promises, `STOP` opt-out) | Done | Verified in `tests/safety.test.ts` (0 violations in 300-conv eval) |
| **G1** Eval harness on 300 sample conversations | Done | **100% (300/300)** accuracy, **₹0.29–₹0.42** / rescued (`docs/eval_report.md`) |
| **G2** Per-brand config (tone, allowed actions, languages) | Done | Live editor in Ops Console across all 10 brands |
| **Bonus 1** Outbound voice call fallback | Simulated | Multilingual IVR script + queue + opt-out gate (ready for Twilio/Exotel) |
| **Bonus 2** Pincode serviceability check | Done | Calls `GET /v1/pincodes/{pincode}` with cache; **11/11** bad pincodes rejected |
| **Bonus 3** Native Hindi & Tamil script replies | Done | Full Devanagari (`hi`) and Tamil (`ta`) templates + script detection |
| **Eval Hooks** (`/api/eval/conversations*`) | Done | Tested E2E against chaos mock TMS with 40% lost write responses |

*(Note: At build time the hosted sandbox `https://d2fx6o52qv8n2b.cloudfront.net` returned `200` on `/health` and docs on `/`, while `POST /v1/sandbox/tenants` returned `500`. `/api/eval/conversations` always targets `TMS_BASE_URL` with the caller's `tms_api_key`.)*

---

## Tests & Evaluation

```bash
npm run typecheck   # TypeScript strict check
npm run build       # Compiles server (dist/) + builds React SPA (web/dist/)
npm test            # 10/10 unit, safety, chaos TMS idempotency & eval-hook E2E tests
npm run eval        # Runs 300 sample conversations -> docs/eval_report.md
```

Latest eval summary (`npm run eval`):
- **Outcome Accuracy:** `100%` (`300 / 300`)
- **Pincode Rejections Caught:** `11 / 11`
- **Safety Violations:** `0` · **Double Writes:** `0` (across 8 HTTP 500s & 13 lost write responses, 13 idempotency replays)
- **Unit Cost:** `₹0.29` / rescued (WhatsApp only) · `₹0.42` / rescued (incl. voice fallback)

---

## Deployment

Includes [`Dockerfile`](Dockerfile) and [`render.yaml`](render.yaml) for one-click single-port deployment on Render, Railway, or Fly.io. Ensure `ENABLE_EVAL_HOOKS=true` and `TMS_BASE_URL=https://d2fx6o52qv8n2b.cloudfront.net` are set in production env vars.

---

## AI Usage Log

This project was built with **Antigravity (Gemini Helium High)** as an AI coding assistant on 2026-12-26:
- **Dataset analysis & API probing:** Used to summarize the 2,000 NDR events and 300 sample conversations and probe the live TMS sandbox contract.
- **Scaffolding & implementation:** Generated initial TypeScript modules (`src/tms/`, `src/safety/`, `src/agent/`, `src/services/`, `src/server/`), React/Tailwind frontend (`web/`), discovery/architecture docs, Dockerfile/render.yaml, and test suite.
- **Debugging & verification:** Caught and fixed (1) a strict TypeScript error in `src/agent/nlu.ts`, (2) Tailwind CSS content path resolution so production styles compiled cleanly, (3) a gap in `FORBIDDEN_PROMISE_PATTERNS` for standalone `"Free delivery confirmed"` phrases, and (4) an intent-ordering bug discovered by the 300-conversation eval harness where `"today"`/`"aaj"` in off-topic cricket questions triggered `reattempt` before `off_topic` (raised accuracy from 95.33% → **100%**).
- **Human review:** All architecture decisions, TMS contract handling, safety constraints, repository creation, secret checks, and final deployment verification are reviewed and owned by the submitter.
