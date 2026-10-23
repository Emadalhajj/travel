# Cancellation policy acceptance matrix

The matrix covers 38 scenarios. 35 are exercised automatically by backend, frontend, and real-browser E2E tests; the three RTL/LTR visual scenarios have also been reviewed and accepted. Browser tests use the guarded disposable MongoDB runner in `backend/scripts/e2e/run-cancellation-policy-e2e.js`; they never use a shared environment.

| Area | Scenario | Coverage | Status |
|---|---|---|---|
| Create | Accommodation, Trip, Ziyarat, Visa, and Extra Service policies | Playwright E2E (5) | Passed |
| Create | Valid section/service pairs and enforced service anchors | Backend + frontend unit | Passed |
| Create | Product scope loading, country scope, unavailable supplier lookup | Frontend unit | Passed / supplier is intentionally unavailable |
| Windows | Add, persist, edit, delete, and descending sort of multiple windows | Playwright E2E + backend | Passed |
| Windows | Percentage boundaries 0%, 50%, 100%, exact-hour boundaries | Backend unit | Passed |
| Windows | One-night accommodation penalty | Backend unit | Passed |
| Windows | Missing/invalid windows and values | Backend validation | Passed |
| Visa | No windows; `VISA_ISSUED` before/after rules | Frontend + backend | Passed |
| Visa | Before issuance deducts confirmed external fees | Backend unit | Passed |
| Visa | After issuance uses frozen configured percentage | Backend regression | Passed |
| Versions | Independent copy, generated code, new version keeps source immutable | Playwright E2E + backend | Passed |
| Versions | Overlap and same-specificity conflict fail closed | Backend unit | Passed |
| Versions | Activation/deactivation persistence | Playwright E2E + backend route/service | Passed |
| Switching | Changing section/service clears stale incompatible rules | Frontend unit | Passed |
| Switching | Filter products by service and clear product selection | Frontend unit | Passed |
| Entitlement | Trip/Ziyarat policies, snapshot retention, policy specificity | Backend unit | Passed |
| Entitlement | No-show honors configured percentage | Backend regression | Passed |
| Entitlement | Extra Service start rule and irreversible supplier-cost flag | Backend regression | Passed |
| Entitlement | Company/Supplier full refund and alternative resolution | Backend unit | Passed |
| Entitlement | Paid cap, partial refund, duplicate settlement, frozen decision | Backend unit | Passed |
| Entitlement | Currency consistency and no confirmed capture | Backend unit | Passed |
| UX | Validation, localized labels, RTL/LTR rendering, API-error field retention | Frontend unit + Playwright visual review | Passed |
| UX | Repeated Save cannot issue duplicate requests | Frontend guard + Playwright E2E | Passed |
| E2E safety | No shared environment writes; traces/screenshots on failure | Disposable runner + Playwright | Enforced and exercised |

## Re-run

```powershell
npm run test:acceptance:cancellation
```

This single command starts an isolated in-memory MongoDB, creates a random E2E administrator and fixtures, starts backend and frontend on test ports, installs Chromium when needed, runs Playwright with failure traces/screenshots, and always stops services and removes the temporary database. It then runs the focused backend/frontend regression suites and the production build.

## Final closure evidence — 2026-10-23

- Unified command: `npm run test:acceptance:cancellation` — **PASS**, exit code `0`, completed in 472.1 seconds after the shared-calendar correction.
- Backend: **64/64** passed. Frontend: **18/18** passed. Playwright: **10/10** passed (the tenth test captures closure-review evidence). Production build: **PASS**.
- The E2E runner now selects free loopback ports dynamically, so a developer service already using `3100` or `3101` cannot receive E2E traffic. Database identity and write guards remain unchanged.
- The initial date-picker screenshots exposed a real shared-component defect, not a capture-scroll artifact: the popup was absolutely positioned below its trigger inside an `overflow-y-auto` page container, so it could be clipped and could not flip above the field. `CalendarField` now places its existing popup in the viewport, clamps it horizontally, uses `z-index: 100`, constrains internal height, and flips above the trigger when lower space is insufficient.
- Visual review at **1280×781** passed in both directions. New evidence is `cancellation-policy-ltr-top.png`, `cancellation-policy-ltr-bottom.png`, `cancellation-policy-rtl-top.png`, and `cancellation-policy-rtl-bottom.png`; each shows the complete calendar, with the upper case opening below the field and the lower case opening above it. `cancellation-policy-visa-validation-rtl.png` remains passed. No overflow, overlap, or clipping was observed.
- Keyboard checks passed in RTL and LTR: Enter opens and closes the calendar, ArrowDown changes the focused month selector, and Enter selects Today.
- Commit containing the cancellation-policy implementation and tests: `538dfc108891712230854f51b76dfd4a98efbea7` (`test(cancellation): add isolated acceptance coverage`, 28 files).
- Date-picker correction commit: `4ae01be` (`fix(calendar): keep date picker within viewport`, 2 files).

### Remaining closure items

None.

**Closure decision: CLOSED** — all 38 scenarios have passing automated or completed visual evidence; no business or cancellation-policy rule changed.
