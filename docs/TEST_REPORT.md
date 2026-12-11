# Test report

Executed in this workspace on 9 December 2026. Nothing below is marked passed unless that command exited 0.

## Automated

Command:

```bash
node --experimental-strip-types --test \
  src/lib/sbm/finance.test.ts \
  src/lib/sbm/permissions.test.ts \
  src/lib/sbm/ledger.test.ts
```

Result: **21 passed, 0 failed.**

| Area | What ran | Result |
| --- | --- | --- |
| Weighted average | Two receipts 10@100 then 10@200 → average 150. Sale does not move the average. Empty stock replacement. Sale return at original cost. Purchase return at receipt cost. Refuse to sell more than is on hand. | Pass |
| Quote and profit | Ahmed bill 5,000 with 2,000 paid. Discount larger than the bill rejected. Last-line paisa remainder. Sales are not labelled profit. Purchases stay out of the profit formula. | Pass |
| Currency | Customer and supplier outstanding. `Rs. 5,000` in en-PK. | Pass |
| SQL ledger (PGLite, migrations 0002+0003) | Invoice INV-0001. Credit sale total 5,000, paid 2,000, outstanding 3,000. Same `client_uuid` does not post twice. Other shop’s user gets ERR_FORBIDDEN. Walk-in partial payment ERR_CUSTOMER. Plan without credit ERR_PLAN. Overpay ERR_PAID. Negative stock rolls back. Cashier expense ERR_FORBIDDEN. Duplicate expense ERR_DUPLICATE. Return restocks and drops balance 2,000 → 1,500. Cashier cannot override a credit limit. Net profit is not equal to sales or to cash. | Pass |
| Roles | Cashier may sell, not the books. Inventory may buy, not sell. Owner can do every action. A stranger can do none. | Pass |
| Plans | A live trial uses Pro limits. After the trial date the account is free. An active paid plan lasts until its end date. | Pass |
| Input | Oversized or non-image data URLs rejected. Raw database errors are not shown as-is. | Pass |

`npm run typecheck` passed after the routes were wired.

`npm run build` passed. The production preview of the home page returned HTTP 200 on desktop and mobile, with no console errors and no horizontal overflow, and did not diverge from the dev home page.

## Tried in the browser

| Step | Result |
| --- | --- |
| Create account (email and password) and land in the app | Pass |
| Create shop “Bilal Kiryana”, Lahore, PKR | Pass |
| Add product Sugar, purchase 100, sell 130, opening stock 20 | Pass |
| Walk-in sale, invoice INV-0001, Rs. 130, stock 20 → 19 | Pass |
| Dashboard after that sale: today’s sales Rs. 130, net profit Rs. 30 (cost 100) | Pass |
| Urdu toggle: RTL, Nastaliq labels, روپے | Pass |
| Phone width 390: dashboard cards and bottom navigation, no sideways scroll | Pass |

## Not executed

- Google and X popup sign-in against the live broker (buttons are the real broker buttons; no test user completed that popup here).
- Password-reset email (no mail transport exists; the screen says so).
- A real card or wallet charge (no gateway).
- Camera barcode detection (needs a device with `BarcodeDetector`; typed barcodes are what the product search uses).
- A second browser signed in as cashier to click the UI. The cashier blocks were executed in the SQL test, not by clicking.

## Known limitations

See `docs/ARCHITECTURE.md`. The important ones: no email delivery, no payment gateway, WhatsApp is a share link, print is the PDF path, and shop isolation is enforced in the application and in the posting functions rather than with session-variable row level security.
