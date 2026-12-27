# Deployment

The production build is a Vercel-style Nitro output.

```bash
npm run build
```

The platform injects `DATABASE_URL` and the auth secrets at deploy time. Do not commit a `.env` file and do not put those secrets in frontend code.

After deploy:

1. Confirm migrations ran (`npm run db:migrate` is part of `npm run build`, and it no-ops when `DATABASE_URL` is missing).
2. Register the operator account. In the trusted Postgres console, look up the account with `SELECT id, email FROM "user" WHERE email = 'operator@example.com';` using your operator email. Confirm you control that account. Set the server variable `SBM_INITIAL_ADMIN_ID` to its exact ID and restart or redeploy. Sign in as that user, open **Platform admin**, and claim the role. Remove the variable and restart after setup. Existing admins keep their access.
3. Leave the seeded plans “open” so shops can try every feature, or apply the stricter recommended matrix from the admin screen. That matrix is stored in `plan_config` and enforced on the server.
4. Collect subscription fees yourself (bank transfer or cash). Then either set the user’s plan in admin or generate an upgrade code for them to redeem. There is no card gateway in the app.

Publishing from the Grok app builder uses the same build. If a publish error mentions a vulnerable TanStack Start package, the app must be on `@tanstack/react-start` 1.168.60 or newer.

The embedded database is not used once `DATABASE_URL` is set. Preview-only files for that embedded engine are copied beside the server bundle so a build can still boot with no database URL.
