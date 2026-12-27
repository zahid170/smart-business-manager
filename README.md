# Smart Business Manager

English and Urdu shop books for Pakistani retailers and wholesalers. Track sales, inventory, udhaar, purchases, expenses and profit. See the [user manual](docs/USER_MANUAL.md) and [accounting rules](docs/ARCHITECTURE.md).

## Install and run

Use Node.js 24 and npm. From the repository root, run

```sh
npm ci
npm run dev
```

Open http://localhost:8080, register and add a shop. Without `DATABASE_URL`, the embedded database resets when the process stops. Use sample data only in this mode.

## Configure

Use [.env.example](.env.example) as a reference. Supply variables through your shell or host's secret settings. Never commit credentials. Values prefixed with `VITE_` are public.

- For persistent books, set `DATABASE_URL` to a PostgreSQL 15+ database. Use separate databases for development and production.
- Set `BETTER_AUTH_URL` to the app origin and generate a unique `BETTER_AUTH_SECRET` with a secure random generator. Keep `VITE_AUTH_ENABLED=true`.
- Leave `SBM_INITIAL_ADMIN_ID` empty until you have registered and confirmed the operator account. Follow the [first admin instructions](docs/DEPLOY.md) to enable one claim and then remove the setting.
- For broker credentials and optional sign-in providers, see [environment settings](docs/ENV.md).

## Verify

Run these checks independently from the repository root.

```sh
npm run typecheck
npm run lint
npm test
node --experimental-strip-types --test src/lib/sbm/*.test.ts
DATABASE_URL='' npm run build
```

The last command uses POSIX shell syntax to skip database migrations. With the development server running, use `npm run check:auth` to compare sign-in settings. The full suite runs script tests first and stops on failure. Run the business tests separately to verify finance, permissions and ledger behavior. The branding checks use the [local asset guide](docs/branding/SKILL.md). See the [release report](RELEASE_READINESS_REPORT.md) for verification scope.

## Deploy after approval

1. Provision PostgreSQL, take a [backup](docs/BACKUP.md) and configure the server and build environment. Keep preview builds isolated from production data.
2. Configure the Vercel project with the repository root and `npm run build`. The build creates Nitro output and **applies pending migrations** when `DATABASE_URL` is set.
3. Check migration logs, complete [operator setup](docs/DEPLOY.md), and verify sign-in, shop creation and persistence before accepting real transactions.

Card payments, JazzCash and EasyPaisa collection, automated WhatsApp sending and password-reset email are not connected.
