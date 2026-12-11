# Installation

Requirements: Node.js 22, and a Postgres 15+ database when you leave the built-in preview database.

```bash
npm install
npm run dev
```

The dev server listens on port 8080. On first start the app applies `migrations/0001_auth.sql`, `migrations/0002_sbm.sql`, and `migrations/0003_sbm_postings.sql`.

Without `DATABASE_URL`, data is stored in an embedded Postgres (PGLite) in the server process. That copy is for local preview. It is empty again when the process is recreated. Set `DATABASE_URL` before you put real shop books on it.

Checks:

```bash
npm run typecheck
npm test
npm run build
```

`npm test` includes the money rules and a full posting test against the SQL functions (weighted average cost, udhaar, returns, role and shop isolation).
