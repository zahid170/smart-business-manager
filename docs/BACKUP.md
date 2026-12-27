# Backup and restore

## Hosted Postgres

This is the backup that matters.

```bash
pg_dump --format=custom --no-owner --file shop.dump "$DATABASE_URL"
pg_restore --exit-on-error --no-owner --dbname "${RESTORE_DATABASE_URL:?Set a new empty restore database}" shop.dump
```

Take a dump before applying a migration. Restore onto a new database, point `DATABASE_URL` at it, and run the app. Migrations are recorded in `_migrations` and are not re-applied if that table is in the dump.

Auth sessions live in the same database (`user`, `session`, `account` from `migrations/0001_auth.sql`).

## In the app

An owner or manager can download a JSON copy from **Settings → Backup**. It contains lists and totals for that shop. It does **not** replace `pg_dump`. It cannot rebuild stock movements or re-post invoices.

## Preview database

The embedded database used when `DATABASE_URL` is unset lives in the server process. Stopping that process drops it. Do not keep real customer balances there.
