# Payment test matrix

| Scenario | Automated | Required integration check |
|---|---:|---|
| Repeated initialize/idempotency | Pending DB integration test | Same active transaction is returned |
| Duplicate webhook | Pending DB integration test | One booking and one final transition |
| HyperPay PA success/failure | Unit request/result tests | Verify against TEST credentials |
| HyperPay CP success/failure | Unit request/result tests | Booking only after CP success |
| HyperPay RF success/failure | Unit request/result tests | Local refund only after provider success |
| HyperPay RV success/failure | Unit request/result tests | Local cancel only after provider success |
| Bank approve/reject | Pending DB integration test | Timeline, audit, reviewer fields |
| Booking conversion failure | Pending DB integration test | `paid_pending_booking` retained |
| Booking summary after refund | Pending DB integration test | Paid and remaining totals recalculated |
| Secret/raw payload exclusion | Pending audit integration test | No credentials, metadata, or raw response |

Unit tests mock the HyperPay HTTP boundary. Tests marked pending require an isolated MongoDB test database and must not target production data.

## Cross-module regression update — 2026-10-23

The command below uses `MongoMemoryServer`, a database name matching `travel_e2e_<timestamp>`, loopback-only dynamic ports, a generated administrator, and a local HTTP HyperPay mock. The runner checks the database identity before any write and always stops the processes and temporary MongoDB in `finally`.

| Scenario | Test | Latest evidence | Status |
|---|---|---|---|
| Parallel holds for the last inventory unit | `backend/tests/integration/cross-module-regression.test.js` | One hold succeeds, one is rejected; persisted `reserved` total is one | Passed |
| Capture to booking conversion, one booking, one capture event, committed hold | Same isolated MongoDB integration | Persisted Booking count is one, Capture event count is one, and hold is `COMMITTED` | Passed |
| Duplicate capture webhook | Same isolated MongoDB integration | One duplicate webhook result; no second booking | Passed |
| Failed conversion and `PAID_PENDING_BOOKING` recovery | Same isolated MongoDB integration | Failed conversion retains `PAID_PENDING_BOOKING`; repaired draft recovers to `SUCCESS` and commits its hold | Passed |
| Extra Service fulfillment after recovery | Same isolated MongoDB integration | Recovered booking advances through `IN_PROGRESS`, `SERVICE_READY`, and `DELIVERED`, then persists `COMPLETED` | Passed |
| Historical cancellation-policy snapshot after a new policy version | Same isolated MongoDB integration | Stored entitlement reports `CROSS_EXTRA@v1` after `v2` is created | Passed |
| Customer cancellation request then operations approval | Same isolated MongoDB integration | Customer request returns `202`; operations approval starts a local pending RF | Passed |
| Concurrent duplicate capture completion | Same isolated MongoDB integration | Both calls complete; persisted result has one Booking, one Capture event, and one committed hold | Passed |
| HyperPay pending RF then webhook finalization | HyperPay unit + isolated MongoDB integration with local mock `000.200.*` | RF becomes `REFUND_PENDING` / `PROVIDER_PENDING` without a Refund event; CP/RV still reject pending | Passed |
| Duplicate refund webhook and one-time inventory release | Same isolated MongoDB integration | One Refund financial event, original payment reference retained, and the hold is released only after confirmation | Passed |
| CalendarField smoke in Admin Operations and Public Flights, LTR/RTL | `frontend/e2e/cross-module-regression.spec.mjs` | Playwright completed in the unified runner | Passed |

Latest unified command: `npm run test:cross-module` exited **0** (`travel_e2e_1792752355478`). The temporary database and spawned services were cleaned by the runner; no shared MongoDB, staging, production, or real payment provider was used. The runner allows 120 seconds for the local disposable MongoDB process to start on this constrained workstation.

## Phase 4 remediation — 2026-10-24

| Scenario | Test | Latest evidence | Status |
|---|---|---|---|
| Frontend availability-hook syntax recovery | ESLint, `useAvailableProducts.test.js`, production build | ESLint passed; 7/7 hook tests passed; build exited 0 | Passed |
| HyperPay encrypted webhook protocol | `backend/tests/payment/hyperpay-webhook-security.test.js` | AES-256-GCM plain/JSON wrapper, 64-hex key, IV/tag validation, and tamper rejection | Passed |
| HyperPay environment isolation | Same unit test + provider validation test | TEST endpoint enforced; TEST endpoint cannot be used as LIVE; malformed webhook secret rejected | Passed |
| CP webhook processing and duplicate acknowledgement | Same unit test | Existing idempotency path is used and S2S completion is the only completion path | Passed |
| Pending RF webhook finalization | Same unit test + payment reconciliation tests | S2S verification precedes finalization; pending result does not add final financial evidence | Passed |
| Full isolated cross-module regression | `npm run test:cross-module` | Exited 0 on `travel_e2e_1792819421049`; runner stopped spawned services and disposable MongoDB | Passed |

The local payment/inventory suite completed 181/181. No external HyperPay request, TEST card, Staging, or Production data was used. A live HyperPay TEST smoke remains blocked until an authorized TEST webhook secret, TEST credentials, reachable HTTPS endpoint, and approved test cases are supplied.
