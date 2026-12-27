# Smart Business Manager release review

**NO-GO for public deployment.** The release branch passes local automated checks and the core shop workflow. Account recovery and a hosted backup and restore rehearsal remain open. PR #1 stays in draft for review. No deployment, production database access or live messages were part of this verification.

## Automated checks

Baseline commit `8a0f064` on `release/secure-admin-setup`. Tested with Node 24, a clean npm install and a disposable loopback PostgreSQL cluster. The production build ran separately with DATABASE_URL empty and reported migrations skipped.

| Check | Before | After |
| --- | --- | --- |
| npm ci | Installed | Passed |
| npm run typecheck | Passed | Passed |
| npm run lint | 2 warnings | 0 errors or warnings |
| npm test, scripts | 182 passed, 15 failed | 198 passed |
| npm test, application | Blocked by script failures | 82 passed |
| Standalone business tests | 22 passed | 23 passed, included in application count |
| npm run check:auth | Sign-in on | Dev and build agree, sign-in on |
| npm run build | Passed | Passed |

### Why the 15 scripts failed

- Six title fallback cases inherited the real shop metadata. They now supply an empty site and retain their expected titles. A separate test verifies the real shop title wins.
- Four checks expected private builder documents excluded from Git. Their marker, timeout, command and staging assertions now validate the tracked [asset guide](docs/branding/SKILL.md) and its recipes. They cannot certify external builder instructions.
- Four auth checks assumed a starter application with sign-in disabled. The wrapper and symlink tests now run against a temporary opt-out project. The build check verifies this app requires sign-in by default and recognizes explicit overrides.
- One migration test assumed no application schema. It now checks the ordered migration list, exclusion of nested sources and no pending files after application. The auth copy equality check remains in place.

Provider hooks moved into a separate module to resolve both Fast Refresh warnings.

## Functional evidence

Chromium ran with synthetic accounts and external requests blocked. Desktop and 390 × 844 mobile checks sampled English and Urdu. The Urdu dashboard and English sales page fit the viewport. External fonts were unavailable. These were manual automation runs against the dev server, separate from the production build.

| Area | Observation |
| --- | --- |
| Identity and shops | Registered two accounts, signed out and back in. The second account started with no shop and saw an empty product list in its own shop. The first owner's data persisted. Ledger tests reject a wrong shop. |
| Admin and plans | An unconfigured operator was denied. The designated account claimed the first role, issued a test code and redeemed it for active Pro. Team view showed the owner. Role and input tests passed. |
| Stock and credit | Created tea at cost Rs. 80, price Rs. 120 and stock 10. One sale left 9 units. Payment of Rs. 50 left Rs. 70 on both the customer statement and Udhaar page. |
| Expense and reporting | Rs. 10 rent produced Rs. 30 net profit in the CSV after Rs. 80 cost of goods. Downloaded and parsed the shop JSON export. |
| Purchase and return | Two units cost Rs. 160 with Rs. 60 paid. Supplier dues were Rs. 100. Returning the sale and refunding Rs. 50 cleared credit, restored stock to 12 and left net profit at minus Rs. 10. |
| Persistence | Applied three migrations and verified repeat runs were current. Restarted the database and confirmed two shops, one sale, one return and one purchase persisted. |

### Defects fixed during QA

- Parent routes hid invoice, customer and supplier detail pages. All three now render nested routes and were opened in Chromium.
- The returned invoice still displayed Rs. 70 outstanding. The receipt separates cash refunds from credit reductions. Retesting showed zero outstanding. A regression test covers mixed credits and refunds.
- A PostgreSQL restart crashed the server on an idle connection error. The pool now handles the event without printing connection details. A repeat restart logged the disconnect and the same server returned the stored product. The health screen identifies PostgreSQL without assuming a hosting provider.
- Offline synchronization now filters pending entries by current shop membership. Existing entries are retained. Shared-device offline replay and changes of staff within one shop still need a dedicated exercise.

## Release prerequisites and limits

1. Provision a separate staging database on the intended PostgreSQL version. The isolated test used embedded PostgreSQL 19 beta. Rehearse [backup and recovery](docs/BACKUP.md) into a new empty database, compare balances and record rollback steps. A restart and JSON export do not verify dump restoration.
2. Set server secrets and public origin through the host, keep authentication enabled and restrict the initial administrator as described in [deployment instructions](docs/DEPLOY.md). Remove the bootstrap ID after use. Never share a production database with preview builds. Builds with DATABASE_URL set run migrations.
3. Provide and verify an account recovery process before public registration. Password reset and verification email are disconnected. Google and X need broker configuration. Card collection, JazzCash and EasyPaisa processing and automated WhatsApp delivery are absent. Manual payment records and user-initiated sharing remain available.
4. Verify the hosted build, real Urdu fonts, paper/PDF output, barcode camera, team invitations, plan expiry and offline retries before relying on those flows. No live providers were contacted. The checks cover selected workflows and validation cases, not a comprehensive authorization audit.
