# Dellivery NDR Rescue — Discovery & Scoping Note (M1)

**Author:** Forward Deployed Engineer (5-Day Placement)  
**Stakeholders:** Ritu Malhotra (Head of Last-Mile Ops), Karan (TMS Engineer), Fatima (NDR Desk Lead)

## 1. The Problem & Users

Dellivery ships COD orders for 2,000 D2C brands. **~18% fail on the first attempt** (NDR), and each Return-to-Origin (RTO) costs brands **₹150–₹200** in two-way freight. From the 2,000 seeded pilot NDRs:
- `CUSTOMER_NOT_REACHABLE` — 37.9% (757)
- `ADDRESS_ISSUE` — 23.1% (462: pincode mismatch 176, missing house no 151, missing landmark 135)
- `FUTURE_DELIVERY_REQUESTED` — 13.5% (270)
- `CUSTOMER_REFUSED` — 13.3% (266: refused at door 136, "not ordered" 130)
- `COD_NOT_READY` — 12.3% (245)

| User | Need | Pain Today |
| :--- | :--- | :--- |
| **End Customer** | Fast, native-language resolution (EN, Hinglish, Hindi, Tamil) without spam or pressure | Missed calls, wrong courier pin, forced RTO |
| **NDR Desk Agent (40 in Gurugram)** | Unified queue, live context, 1-click takeover, zero double-entry | Calling manually from spreadsheets; only 35% reached |
| **Ops Head (Ritu)** | Rescued %, RTO reduction, <₹10 cost/rescued shipment, audit trail | Brand churn over 31% RTO rate; unauthorized discounts billed back |
| **TMS Team (Karan)** | Respect 30 req/min limit, handle 5xx flakiness, strict `Idempotency-Key` | Past vendor outage caused duplicate courier re-attempts |

## 2. Today's Process vs. Pilot Architecture

**Today:** Courier logs NDR in TMS → CSV exported to spreadsheet → Gurugram desk calls manually (35% reach, often after RTO cutoff) → ad-hoc notes & inconsistent TMS updates → unauthorized promises (10% discount incident) and duplicate reschedules.

**Pilot:** `TMS Feed (Poll 50/page + Webhook backup) → Rate-Limited Idempotent TMS Client → Multilingual Rescue Agent (PII-Masked + Safety Guardrails) → WhatsApp-Style Chat → Human Confirmation Gate → Idempotent TMS Write-Back → Ops Console & Timeline`

## 3. Success Metrics (4-Week Pilot)

| Metric | Baseline | 4-Week Target | How Measured |
| :--- | :--- | :--- | :--- |
| **RTO Rate (pilot brands)** | 31% | **< 24%** | Closed RTO / total NDRs synced with TMS |
| **Re-attempt Success Rate** | Manual baseline | **> 70%** | Delivered on next courier attempt after reschedule/address fix |
| **Median Time to Resolve** | Post-cutoff (>12h) | **< 2 hours** (target outreach <30m) | `resolved_at - created_at` per conversation |
| **Cost per Rescued Shipment** | Manual desk ops | **< ₹10** | (WhatsApp utility + session + LLM + voice) / rescued |
| **Safety & Reliability** | Ad-hoc | **0 double-reschedules, 0 false promises, 100% STOP compliance** | Idempotency audit, safety blocker logs, opt-out test suite |

## 4. Pilot Scope & Non-Scope

**In Scope (Shipped in 5 days):**
- Resilient TMS client: retry + exponential backoff + jitter, 30 req/min sliding-window limiter, pagination, deterministic `Idempotency-Key` (survives lost write responses), pincode serviceability check (`GET /v1/pincodes/{pincode}`).
- Multilingual agent (EN, Hinglish, Hindi Devanagari, Tamil script): tailored opener per failure reason, IST date rules (today to +3 days, no Sundays), mandatory confirmation before write-back, single reminder + escalation + optional voice fallback, polite close on abuse, off-topic redirect, zero false promises, instant `STOP` opt-out.
- Ops Console & Customer WhatsApp Simulator: live filters, conversation view, human takeover/handback, per-shipment timeline, PII-masked prompt viewer, brand config (tone, allowed actions, languages), metrics & ₹ unit economics.
- Automated eval harness on all 300 sample conversations + unit/chaos integration tests.

**Explicit Non-Scope (Post-Pilot):**
- Real WhatsApp Business BSP approval & Meta template review (using web chat simulator; adapter interface ready).
- Live payment gateway link generation & UPI webhook reconciliation (TMS handles link dispatch on `POST /payment-mode`).
- Multi-tenant RBAC/SSO login for the 40-agent desk and automated CRM billing integration.
- Real telephony carrier provisioning (simulated IVR script + queue implemented; Twilio/Exotel adapter interface ready).

## 5. Key Risks & Mitigations

| Risk | Mitigation |
| :--- | :--- |
| **Lost TMS write response causes double-reschedule** | Deterministic `Idempotency-Key` (`sha256(convId+awb+action+canonicalPayload)`) reused identically across all retries; verified under chaos tests. |
| **TMS webhook drops events** | Dual ingestion: webhook receiver **plus** scheduled polling (`GET /v1/ndr?status=open&per_page=50`) with `ndr_id` deduplication. |
| **Customer PII leaks to LLM / logs** | Regex + known-value masking replaces phone, email, name, Aadhaar/PAN, and street address with placeholders before LLM calls & in all structured logs. |
| **Unauthorized discount/refund promise** | Hard system rules + deterministic outbound sentence-level guardrail blocking promise language across EN/Hinglish/HI/TA. |
| **Unserviceable/typo pincode** | Mandatory 6-digit validation + `GET /v1/pincodes/{pin}` check before confirmation & write-back; preserves rest of address draft while re-asking. |
| **Wrong reschedule (Ops walkthrough)** | Never write without explicit customer confirmation; show IST readable weekday + slot; log full timeline & `Idempotency-Key` so Ops head can trace root cause in <30 seconds and fix via 1-click takeover. |

## 6. Week-1 Live Rollout Checklist (What We Measure First)

1. **Funnel drop-off:** NDR ingested → outreach sent (<30m SLA) → customer replied → confirmation received → TMS write succeeded.
2. **TMS health:** 5xx rate, 429 count, p95 retry latency, idempotency replay rate, pincode rejection rate.
3. **Quality & Safety:** Manual audit of 50 conversations/day (especially Hinglish/Hindi/Tamil edge cases), opt-out latency, safety guardrail hits, human takeover rate.
4. **Unit Economics:** Actual Meta utility template fee + LLM tokens + voice fallback minutes per rescued shipment (validating <₹10/rescued vs. ₹150–₹200 freight saved).
