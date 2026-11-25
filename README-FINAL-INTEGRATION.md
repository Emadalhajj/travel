# Payment integration

The payment flow uses server-resolved `PaymentConfiguration` records. Provider checkout creates a HyperPay pre-authorization (`PA`). A booking is not created until a successful capture (`CP`). Refund and reversal operations use `RF` and `RV` respectively and update local state only after a successful provider response.

## Administrative routes

- `GET /api/payment-transactions`
- `GET /api/payment-transactions/:id`
- `PATCH /api/payment-transactions/:id/bank-transfer/approve`
- `PATCH /api/payment-transactions/:id/bank-transfer/reject`
- `PATCH /api/payment-transactions/:id/capture`
- `PATCH /api/payment-transactions/:id/refund`
- `PATCH /api/payment-transactions/:id/cancel`

## Legacy migration

Run the migration without `APPLY_PAYMENT_TX_MIGRATION` first. Review the count and the `paymenttransaction_legacy_backups` collection. Set `APPLY_PAYMENT_TX_MIGRATION=true` only after a database backup and maintenance approval. Remove the compatibility fields from the Mongoose model only after validating migrated production data.

## Verification

Run `npm test` inside `backend`, then run `npm run build` at the repository root. A real HyperPay TEST-environment smoke test remains required before production.

## Final Release Readiness — Phase 5 (2026-10-24)

### Decision: NO-GO

Local regression and isolation gates passed, but production release is not authorized until the dependency-security findings, authorized HyperPay TEST smoke, and the external deployment safeguards below are closed and evidenced. No Production, Staging, shared database, real card, or real HyperPay request was used in this review.

### Findings

| ID | Severity | Finding and root cause | Status and evidence |
|---|---|---|---|
| P5-01 | HIGH — fixed | A HyperPay webhook remediation added `AppError` codes that were not registered in the centralized localized error catalogue. This made the full Backend quality gate fail. | Added localized Arabic/English messages in `backend/constants/errors/error-messages.js`; localized-code and HyperPay tests passed, and final Backend regression is 1110/1110. |
| P5-02 | HIGH — fixed | Booking notification code imported `ADMIN_ROLES`, while `backend/constants/auth/roles.js` only exported `USER_ROLES` and `USER_ROLE_VALUES`. Cancellation acceptance could not load two test files. | Exported the immutable `ADMIN_ROLES` list from the authoritative role constants. Cancellation acceptance passed three consecutive complete runs. |
| P5-03 | HIGH — fixed | Application Mongo startup had one connection attempt and an implicit fallback database name. A temporary `querySrv`/network failure exited before the API could become ready. | `backend/DB/mongoose.js` now requires `DB_URL` and `DB_NAME`, has 1–5 bounded transient retries with bounded backoff, reuses an in-progress/connected client, and reports readiness only after connection. Focused runtime tests: 18/18 PASS. It intentionally cannot repair an external Atlas DNS outage. |
| P5-04 | BLOCKER | `npm audit` does not match the previous zero-vulnerability baseline. No dependency upgrade was made in this phase by design. | Root full: 2 critical (production-only: 0). Frontend full: 65 (4 critical, 37 high, 13 moderate, 11 low); production-only: 64 (3 critical, 37 high, 13 moderate, 11 low). Backend full: 4 (2 high, 2 moderate); production-only: 3 (1 high, 2 moderate). Remediation and a fresh audit are required before GO. |
| P5-05 | BLOCKER | HyperPay TEST smoke requires external authorization and safely provisioned TEST-only inputs. | Still unverified: explicit TEST authorization, TEST credentials/entity ID and webhook secret, reachable HTTPS callback, approved test cases, and verified no-LIVE-credential boundary. Local mock/provider security tests are not a production approval. |
| P5-06 | HIGH | Deployment/runtime safeguards need environment evidence that cannot be obtained from the local workspace. | See the deployment checklist below; no deployment was attempted. |

### Gate 1 — Public Products After Logout

The public catalogue uses `GET /availability/public/products` and `skipAuth: true`; the protected admin availability endpoint remains separately guarded. The Axios response interceptor does not try refresh for public/guest requests, and logout clears in-memory auth before its best-effort session request. Focused tests for API interceptors, auth slice, and public-products hook passed **29/29**. This resolves the prior class of `401 → refresh/CSRF` request for the old protected endpoint. The local evidence is code and isolated tests; a production browser session was not performed.

### Gate 2 — MongoDB Reliability

The server awaits database connection before `listen`, `/ready` returns 503 when disconnected or shutting down, and the recovery worker validates startup configuration before connecting. Simulated temporary DNS/connection failures retry and then connect; persistent/credential errors fail boundedly; an existing connection is not duplicated. Runtime disconnect/reconnect behavior is guarded by readiness-state tests. Actual Atlas DNS/network availability remains an infrastructure responsibility.

### Regression matrix

| Test / command | Scope | Result | Exit code | Isolation |
|---|---|---:|---:|---|
| `backend npm test` | Complete Backend regression | 1110/1110 PASS | 0 | Unit/integration suite; cross-module intentionally has its own disposable runner |
| `frontend CI=true npm test -- --runInBand --watchAll=false` | Complete Frontend regression | 96 suites, 426/426 PASS | 0 | Browser/jsdom only |
| `npm run test:cross-module` | Draft → payment → booking → fulfillment → cancellation/refund plus CalendarField smoke | PASS | 0 | `travel_e2e_1792821652045`, loopback services, local HyperPay mock, disposable MongoDB cleaned by runner |
| `npm run test:payment` | Provider operations, capture/refund, idempotency/reconciliation | 160/160 PASS | 0 | Isolated tests/mocks |
| `npm run test:inventory-hold` | Atomic holds, oversell prevention, one-time commit/release | 21/21 PASS | 0 | Isolated tests |
| `npm run test:payment-recovery` | Recovery, concurrent conversion, safe hold cleanup | 14/14 PASS | 0 | Isolated tests |
| `npm run test:acceptance:cancellation` — run 1 | E2E + Backend + Frontend + production build | E2E PASS; 65/65 Backend; 18/18 Frontend; build PASS | 0 | `travel_e2e_1792822042533`, disposable MongoDB cleaned by runner |
| Same — run 2 | Same | E2E PASS; 65/65 Backend; 18/18 Frontend; build PASS | 0 | `travel_e2e_1792822395734`, disposable MongoDB cleaned by runner |
| Same — run 3 | Same | E2E PASS; 65/65 Backend; 18/18 Frontend; build PASS | 0 | `travel_e2e_1792822795337`, disposable MongoDB cleaned by runner |
| `npm run build` | Frontend production build | PASS (also executed in each acceptance run) | 0 | No external service |
| `npm audit` (Root/Frontend/Backend; full and `--omit=dev`) | Dependency security | FAIL — see P5-04 | 1 where vulnerabilities exist | Read-only |

One earlier cross-module attempt timed out while Playwright was setting up its `page` fixture before any user or financial operation. A fresh isolated repeat passed with all persisted cross-module checks; no reproducible business-logic defect was found. Keep this as a CI resource/stability observation, not as evidence that financial flow was skipped.

### Deployment checklist

| Item | Status |
|---|---|
| Required environment variables fail closed; explicit DB name; TEST/LIVE HyperPay code boundary | VERIFIED locally |
| JWT/cookie/CSRF, RBAC, upload validation, rate limiting, CORS, error/log redaction, encrypted HyperPay webhook handling | VERIFIED by local code/tests |
| MongoDB connectivity, IP/access controls, TLS certificates, reverse proxy, real CORS/cookie headers | NOT VERIFIED externally |
| Process supervision/restart policy, health/readiness probe wiring, logging/monitoring/alerting | NOT VERIFIED in target runtime |
| Database backup/restore rehearsal, deployment rollback, CI/CD enforcement, migration execution approval | NOT VERIFIED; do not run against shared data |
| HyperPay TEST authorization and complete authorized smoke matrix | BLOCKED — see P5-05 |

### Required next actions before GO

1. Remediate the production dependency advisories with a separately reviewed dependency plan; rerun all six audits to zero approved risk.
2. Provide written authorization and TEST-only HyperPay credentials, webhook secret, entity ID, HTTPS callback, and approved non-real-card scenarios; execute the documented TEST smoke without using LIVE credentials.
3. Supply target-runtime evidence for the unchecked deployment checklist, including backup/restore and rollback approval.
4. Re-run the regression matrix after those changes. Do not treat local mocks as production payment approval.
