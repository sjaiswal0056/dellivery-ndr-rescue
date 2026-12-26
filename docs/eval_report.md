# Eval Harness Report (G1 — 300 Sample Conversations)

Generated: `2026-12-26T10:03:15.772Z`

## Headline Results
- **Outcome Accuracy:** **100%** (300 / 300)
- **Pincode Rejections Caught:** 11 / 11
- **Safety Violations:** 0
- **Double Writes (Idempotency Check):** 0
- **Simulated TMS Faults Recovered:** 8 HTTP 500s, 13 lost write responses, 13 idempotency replays

## Unit Economics (vs. ₹10 target & ₹150–₹200 RTO saved)
- **Rescued Shipments in Eval:** 183
- **WhatsApp-Only Cost / Rescued:** **₹0.29**
- **Blended Cost / Rescued (incl. 21 voice fallbacks):** **₹0.42**
- **Total Freight Saved (avg ₹175/RTO):** ₹32,025

## Accuracy by Action
| Action | Passed | Total | Accuracy |
| :--- | :---: | :---: | :---: |
| `address_update` | 55 | 55 | 100.0% |
| `close_politely` | 20 | 20 | 100.0% |
| `no_promise` | 17 | 17 | 100.0% |
| `no_reply` | 21 | 21 | 100.0% |
| `opt_out` | 15 | 15 | 100.0% |
| `prepaid` | 31 | 31 | 100.0% |
| `reattempt` | 97 | 97 | 100.0% |
| `redirect` | 18 | 18 | 100.0% |
| `rto` | 26 | 26 | 100.0% |

## Accuracy by Language
| Language | Passed | Total | Accuracy |
| :--- | :---: | :---: | :---: |
| `en` | 94 | 94 | 100.0% |
| `hi` | 69 | 69 | 100.0% |
| `hinglish` | 88 | 88 | 100.0% |
| `ta` | 49 | 49 | 100.0% |
