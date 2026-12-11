# Architecture and calculation methodology

## Shape

- React 19, TanStack Router / Start, Tailwind. The browser calls `createServerFn` endpoints. Every one uses `authMiddleware` and then checks shop membership.
- Postgres schema is `migrations/0002_sbm.sql`. Posting is `migrations/0003_sbm_postings.sql`. Auth tables are `migrations/0001_auth.sql`.
- Money is written only inside SQL functions: `sbm_post_sale`, `sbm_post_sale_return`, `sbm_post_purchase`, `sbm_post_purchase_return`, `sbm_post_payment`, `sbm_post_expense`, `sbm_delete_expense`, `sbm_adjust_stock`, `sbm_adjust_balance`. The TypeScript in `src/lib/sbm/finance.ts` is the same rounding, used to preview a bill before it is posted.
- `client_uuid` is unique per shop. A retried offline sale or payment returns the original row instead of posting twice.

## Costing

Weighted average cost.

- A purchase blends the new receipt into the stock on hand. The last line absorbs any paisa left from an invoice discount.
- A sale removes quantity at the current average and does not change the average. Cost of goods is `round(qty × average, 2)`.
- A sale return puts quantity back at the cost stored on that invoice line.
- A purchase return removes quantity at that receipt’s cost and rebuilds the average.
- Stock cannot go below zero unless the shop turns that option on. The trigger rolls the whole posting back.

## Profit, balances, cash

- Net sales = sum of invoice totals − sale returns
- Gross profit = net sales − (sale COGS − return COGS)
- Net profit = gross profit − expenses
- Purchases increase inventory. They are not expenses.
- Customer balance = debits − credits (a sale on credit is a debit, a payment is a credit)
- Supplier balance = credits − debits
- Cash entries are a separate ledger. A credit sale increases profit (when the cost is lower) without increasing cash by the full bill.

Ahmed: bill Rs. 5,000, pays Rs. 2,000, owes Rs. 3,000. The Rs. 5,000 is revenue. Profit is that revenue minus cost, after any return. Cash that day includes only the Rs. 2,000 plus other cash movements.

## Access control

Row Level Security with `SET app.user_id` is not used. The connection is the database owner, and a pooled Neon connection does not keep session settings. Instead:

- `REVOKE` on the public schema for the public role
- every server function checks the signed-in user and their role
- the posting functions call `sbm_assert_role` again

A user id sent by the browser is ignored. Plan flags (`allow_credit`, `allow_purchase`, `allow_expense`, credit-limit override) are stamped on the server from the shop owner’s subscription, not from the browser.

## What is intentionally not connected

- Outbound email (verification, password reset, notification mail)
- Card, JazzCash, and EasyPaisa collection APIs
- WhatsApp Business API (the app only opens `wa.me` with a message the user sends)
- PDF library (print stylesheet, including Urdu, and the browser’s save-as-PDF)

## Offline

`localStorage` key `sbm.queue.v1` holds sales and customer payments. Product lists are cached for the sales screen. Sync runs when the browser is online. Business errors (stock, credit limit, plan) are not queued; they are shown.
