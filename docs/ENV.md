# Environment variables

Never create a `.env` in this project for deploy. The host injects server variables. Only `VITE_` names are visible to the browser.

| Variable | Where | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | server | Postgres connection string. When it is unset, the server uses embedded PGLite. |
| `SBM_INITIAL_ADMIN_ID` | server | Only this authenticated user ID can claim the first platform admin role. Leave unset to disable claims. |
| `VITE_AUTH_ENABLED` | build | Omit it, or set anything other than `false`, to require real sign-in. `false` is only a local dev bypass. |
| `BETTER_AUTH_SECRET` | server | Session signing secret. Injected on deploy. |
| `BETTER_AUTH_URL` | server | Public origin of this app. Injected on deploy. |
| `GROK_AUTH_CLIENT_ID` / `GROK_AUTH_CLIENT_SECRET` | server | This app’s broker credentials for Google and X. Injected on deploy. |
| `GROK_AUTH_ISSUER` | server | Auth broker. Injected on deploy. |

Google and X secrets stay on the broker. This app never sees them.

There is no email-provider variable because reset and verification mail are not wired. There is no payment-provider secret because card collection is not wired. JazzCash and EasyPaisa appear only as payment method labels on a bill.
