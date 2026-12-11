# Smart Business Manager

Shop books for a Pakistani kiryana, retail, or wholesale store: sales, stock, udhaar, purchases, expenses, and profit. English and Urdu.

The live preview in Grok is separate from this repository. This is the source.

## Run locally

```bash
npm install
npm run dev
```

Open the printed local address. Create an account, then add a shop. Books start empty.

Postgres is used when `DATABASE_URL` is set. Without it, the app uses an embedded database that resets when the process stops.

## Docs

- [User manual](docs/USER_MANUAL.md)
- [Install](docs/INSTALL.md)
- [Deploy](docs/DEPLOY.md)
- [Environment](docs/ENV.md)
- [Backup](docs/BACKUP.md)
- [How the numbers work](docs/ARCHITECTURE.md)

Card payments, JazzCash, EasyPaisa collection, WhatsApp sending, and password-reset email are not connected. Those limits are described in the user manual.
