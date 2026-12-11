import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const OID_INT8 = 20;
const OID_DATE = 1082;

function num(value: unknown): number {
  return Number(value);
}

describe("ledger postings", () => {
  it("posts sales, stock, udhaar, returns, purchases and blocks the wrong shop", async () => {
    const db = new PGlite({
      parsers: { [OID_INT8]: Number, [OID_DATE]: (v: string) => v },
    });
    const q = async (text: string, params?: unknown[]) => {
      const res = await db["query"](text, params);
      return { rows: (res as { rows: Array<Record<string, any>> }).rows };
    };
    await db.exec(readFileSync("migrations/0002_sbm.sql", "utf8"));
    await db.exec(readFileSync("migrations/0003_sbm_postings.sql", "utf8"));

    const biz = crypto.randomUUID();
    const other = crypto.randomUUID();
    const product = crypto.randomUUID();
    const customer = crypto.randomUUID();
    const supplier = crypto.randomUUID();
    await q(
      `insert into businesses (id, owner_user_id, name, invoice_prefix) values ($1, 'user-a', 'Ahmed Store', 'INV')`,
      [biz],
    );
    await q(
      `insert into businesses (id, owner_user_id, name) values ($1, 'user-b', 'Other Shop')`,
      [other],
    );
    await q(
      `insert into business_members (business_id, user_id, role) values ($1, 'user-a', 'owner'), ($2, 'user-b', 'owner'), ($1, 'cashier-1', 'cashier')`,
      [biz, other],
    );
    await q(
      `insert into products (id, business_id, name, unit, purchase_price, selling_price, stock_qty, min_stock, avg_cost)
       values ($1, $2, 'Sugar', 'kg', 300, 500, 0, 5, 0)`,
      [product, biz],
    );
    await q(
      `insert into customers (id, business_id, name, phone, credit_limit) values ($1, $2, 'Ahmed', '03001234567', 10000)`,
      [customer, biz],
    );
    await q(
      `insert into suppliers (id, business_id, name, phone) values ($1, $2, 'Mill', '03007654321')`,
      [supplier, biz],
    );

    const purchase = async (qty: number, cost: number) => {
      const res = await q(
        `select sbm_post_purchase($1, $2, $3::jsonb) as result`,
        [
          "user-a",
          biz,
          JSON.stringify({
            supplier_id: supplier,
            purchased_on: "2026-12-01",
            discount: 0,
            paid: qty * cost,
            payment_method: "cash",
            allow_purchase: true,
            items: [{ product_id: product, qty, unit_cost: cost }],
          }),
        ],
      );
      return res.rows[0].result;
    };

    await purchase(10, 100);
    await purchase(10, 200);
    const stock = await q(`select stock_qty, avg_cost from products where id = $1`, [product]);
    assert.equal(num(stock.rows[0].stock_qty), 20);
    assert.equal(num(stock.rows[0].avg_cost), 150);

    const sold = await q(`select sbm_post_sale($1, $2, $3::jsonb) as result`, [
      "user-a",
      biz,
      JSON.stringify({
        sold_on: "2026-12-02",
        discount: 0,
        paid: 1000,
        payment_method: "cash",
        allow_credit: true,
        items: [{ product_id: product, qty: 4, unit_price: 250, line_discount: 0 }],
      }),
    ]);
    const saleRow = sold.rows[0].result;
    assert.equal(saleRow.invoice_no, "INV-0001");
    assert.equal(num(saleRow.total), 1000);
    assert.equal(num(saleRow.cogs), 600);
    const afterSale = await q(`select stock_qty, avg_cost from products where id = $1`, [product]);
    assert.equal(num(afterSale.rows[0].stock_qty), 16);
    assert.equal(num(afterSale.rows[0].avg_cost), 150);

    const clientId = crypto.randomUUID();
    const creditPayload = {
      customer_id: customer,
      sold_on: "2026-12-09",
      discount: 0,
      paid: 2000,
      payment_method: "cash",
      allow_credit: true,
      client_uuid: clientId,
      items: [{ product_id: product, qty: 10, unit_price: 500, line_discount: 0 }],
    };
    const credit = await q(`select sbm_post_sale($1, $2, $3::jsonb) as result`, [
      "user-a",
      biz,
      JSON.stringify(creditPayload),
    ]);
    assert.equal(num(credit.rows[0].result.total), 5000);
    assert.equal(num(credit.rows[0].result.outstanding), 3000);
    assert.equal(credit.rows[0].result.invoice_no, "INV-0002");
    const again = await q(`select sbm_post_sale($1, $2, $3::jsonb) as result`, [
      "user-a",
      biz,
      JSON.stringify(creditPayload),
    ]);
    assert.equal(again.rows[0].result.duplicate, true);
    assert.equal(again.rows[0].result.sale_id, credit.rows[0].result.sale_id);
    const stockOnce = await q(`select stock_qty from products where id = $1`, [product]);
    assert.equal(num(stockOnce.rows[0].stock_qty), 6);

    let balance = await q(`select sbm_party_balance($1, 'customer', $2) as balance`, [biz, customer]);
    assert.equal(num(balance.rows[0].balance), 3000);

    await q(`select sbm_post_payment($1, $2, $3::jsonb)`, [
      "user-a",
      biz,
      JSON.stringify({
        party_type: "customer",
        party_id: customer,
        amount: 1000,
        method: "jazzcash",
        paid_on: "2026-12-09",
        allow_credit: true,
        note: "part",
      }),
    ]);
    balance = await q(`select sbm_party_balance($1, 'customer', $2) as balance`, [biz, customer]);
    assert.equal(num(balance.rows[0].balance), 2000);

    await assert.rejects(
      q(`select sbm_post_payment($1, $2, $3::jsonb)`, [
        "user-a",
        biz,
        JSON.stringify({
          party_type: "customer",
          party_id: customer,
          amount: 9000,
          method: "cash",
          paid_on: "2026-12-09",
          allow_credit: true,
        }),
      ]),
      /ERR_PAID/,
    );

    await assert.rejects(
      q(`select sbm_post_sale($1, $2, $3::jsonb)`, [
        "user-b",
        biz,
        JSON.stringify({
          sold_on: "2026-12-09",
          paid: 500,
          allow_credit: true,
          items: [{ product_id: product, qty: 1, unit_price: 500, line_discount: 0 }],
        }),
      ]),
      /ERR_FORBIDDEN/,
    );
    const isolated = await q(
      `select id from businesses b where b.id = $1 and exists (
         select 1 from business_members m where m.business_id = b.id and m.user_id = 'user-a'
       )`,
      [other],
    );
    assert.equal(isolated.rows.length, 0);

    await assert.rejects(
      q(`select sbm_post_sale($1, $2, $3::jsonb)`, [
        "user-a",
        biz,
        JSON.stringify({
          sold_on: "2026-12-09",
          paid: 100,
          allow_credit: true,
          items: [{ product_id: product, qty: 1, unit_price: 500, line_discount: 0 }],
        }),
      ]),
      /ERR_CUSTOMER/,
    );

    await assert.rejects(
      q(`select sbm_post_sale($1, $2, $3::jsonb)`, [
        "user-a",
        biz,
        JSON.stringify({
          customer_id: customer,
          sold_on: "2026-12-09",
          paid: 0,
          allow_credit: false,
          items: [{ product_id: product, qty: 1, unit_price: 500, line_discount: 0 }],
        }),
      ]),
      /ERR_PLAN/,
    );

    const low = crypto.randomUUID();
    await q(
      `insert into products (id, business_id, name, selling_price, stock_qty, avg_cost, min_stock)
       values ($1, $2, 'Matchbox', 20, 1, 5, 1)`,
      [low, biz],
    );
    await assert.rejects(
      q(`select sbm_post_sale($1, $2, $3::jsonb)`, [
        "user-a",
        biz,
        JSON.stringify({
          sold_on: "2026-12-09",
          paid: 40,
          allow_credit: true,
          items: [{ product_id: low, qty: 2, unit_price: 20, line_discount: 0 }],
        }),
      ]),
      /ERR_STOCK/,
    );
    const lowStock = await q(`select stock_qty from products where id = $1`, [low]);
    assert.equal(num(lowStock.rows[0].stock_qty), 1);

    await assert.rejects(
      q(`select sbm_post_expense($1, $2, $3::jsonb)`, [
        "cashier-1",
        biz,
        JSON.stringify({ category: "Rent", amount: 500, spent_on: "2026-12-09", allow_expense: true, description: "shop" }),
      ]),
      /ERR_FORBIDDEN/,
    );

    await q(`select sbm_post_expense($1, $2, $3::jsonb)`, [
      "user-a",
      biz,
      JSON.stringify({ category: "Rent", amount: 800, spent_on: "2026-12-09", allow_expense: true, description: "December" }),
    ]);
    await assert.rejects(
      q(`select sbm_post_expense($1, $2, $3::jsonb)`, [
        "user-a",
        biz,
        JSON.stringify({ category: "Rent", amount: 800, spent_on: "2026-12-09", allow_expense: true, description: "December" }),
      ]),
      /ERR_DUPLICATE/,
    );

    const saleItems = await q(
      `select id, qty from sale_items where sale_id = $1`,
      [credit.rows[0].result.sale_id],
    );
    const returned = await q(`select sbm_post_sale_return($1, $2, $3::jsonb) as result`, [
      "user-a",
      biz,
      JSON.stringify({
        sale_id: credit.rows[0].result.sale_id,
        occurred_on: "2026-12-09",
        refund_amount: 0,
        method: "cash",
        items: [{ sale_item_id: saleItems.rows[0].id, qty: 1 }],
      }),
    ]);
    assert.equal(num(returned.rows[0].result.return_value), 500);
    balance = await q(`select sbm_party_balance($1, 'customer', $2) as balance`, [biz, customer]);
    assert.equal(num(balance.rows[0].balance), 1500);
    const restocked = await q(`select stock_qty from products where id = $1`, [product]);
    assert.equal(num(restocked.rows[0].stock_qty), 7);

    const figures = await q(
      `select
         (select coalesce(sum(total), 0) from sales where business_id = $1) as invoices,
         (select coalesce(sum(return_value), 0) from sale_returns where business_id = $1) as returns,
         (select coalesce(sum(cogs), 0) from sales where business_id = $1) as cogs,
         (select coalesce(sum(return_cogs), 0) from sale_returns where business_id = $1) as return_cogs,
         (select coalesce(sum(amount), 0) from expenses where business_id = $1) as expenses,
         (select coalesce(sum(case when direction = 'in' then amount else -amount end), 0) from cash_entries where business_id = $1) as cash`,
      [biz],
    );
    const row = figures.rows[0];
    const netSales = num(row.invoices) - num(row.returns);
    const netCogs = num(row.cogs) - num(row.return_cogs);
    const gross = netSales - netCogs;
    const net = gross - num(row.expenses);
    assert.equal(netSales, 5500);
    assert.ok(gross < netSales);
    assert.equal(net, gross - 800);
    assert.notEqual(net, num(row.invoices));
    assert.ok(num(row.cash) !== net);

    const tight = crypto.randomUUID();
    await q(
      `insert into customers (id, business_id, name, credit_limit) values ($1, $2, 'Lateefa', 100)`,
      [tight, biz],
    );
    await assert.rejects(
      q(`select sbm_post_sale($1, $2, $3::jsonb)`, [
        "cashier-1",
        biz,
        JSON.stringify({
          customer_id: tight,
          sold_on: "2026-12-09",
          paid: 0,
          allow_credit: true,
          override_credit: true,
          items: [{ product_id: product, qty: 1, unit_price: 500, line_discount: 0 }],
        }),
      ]),
      /ERR_CREDIT_LIMIT/,
    );
  });
});
