import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  allocateDiscount,
  formatMoney,
  issueStock,
  invoiceAfterReturns,
  netSales,
  partyBalance,
  profitAndLoss,
  quoteSale,
  receiveStock,
  removeAtCost,
  restockAtCost,
} from "./finance.ts";

describe("weighted average cost", () => {
  it("blends two receipts and does not change average on a sale", () => {
    let stock = { qty: 0, avg: 0 };
    stock = receiveStock(stock, 10, 1000);
    assert.deepEqual(stock, { qty: 10, avg: 100 });
    stock = receiveStock(stock, 10, 2000);
    assert.deepEqual(stock, { qty: 20, avg: 150 });
    const sold = issueStock(stock, 4, false);
    assert.equal(sold.cogs, 600);
    assert.deepEqual(sold.stock, { qty: 16, avg: 150 });
  });

  it("replaces the average when stock was empty", () => {
    const stock = receiveStock({ qty: 0, avg: 80 }, 5, 500);
    assert.equal(stock.avg, 100);
    assert.equal(stock.qty, 5);
  });

  it("puts a return back at the original cost", () => {
    const stock = restockAtCost({ qty: 16, avg: 150 }, 2, 300);
    assert.equal(stock.qty, 18);
    assert.equal(stock.avg, 150);
  });

  it("removes a purchase return at the receipt cost", () => {
    const stock = removeAtCost({ qty: 18, avg: 150 }, 5, 1000, false);
    assert.equal(stock.qty, 13);
    assert.equal(stock.avg, 130.7692);
  });

  it("refuses to sell more than is on hand", () => {
    assert.throws(() => issueStock({ qty: 1, avg: 10 }, 2, false), /ERR_STOCK/);
  });
});

describe("sale quote and profit", () => {
  it("quotes the Ahmed example: 5,000 bill, 2,000 paid", () => {
    const quote = quoteSale([{ qty: 10, unitPrice: 500 }], 0);
    assert.equal(quote.total, 5000);
    assert.equal(quote.total - 2000, 3000);
  });

  it("rejects a discount larger than the bill", () => {
    assert.throws(() => quoteSale([{ qty: 1, unitPrice: 100, lineDiscount: 150 }], 0), /ERR_DISCOUNT/);
  });

  it("gives the last line the remaining discount paisa", () => {
    const shares = allocateDiscount([100, 300], 40);
    assert.deepEqual(shares, [10, 30]);
    assert.equal(shares.reduce((s, n) => s + n, 0), 40);
  });

  it("does not call sales profit", () => {
    const result = profitAndLoss({
      invoiceTotals: 5000,
      returnValues: 500,
      cogs: 3000,
      returnCogs: 300,
      expenses: 800,
    });
    assert.equal(result.netSales, 4500);
    assert.equal(result.cogs, 2700);
    assert.equal(result.grossProfit, 1800);
    assert.equal(result.netProfit, 1000);
    assert.notEqual(result.netProfit, result.netSales);
  });

  it("keeps purchases out of the profit formula", () => {
    const without = profitAndLoss({ invoiceTotals: 1000, returnValues: 0, cogs: 400, returnCogs: 0, expenses: 100 });
    assert.equal(without.netProfit, 500);
    assert.equal(netSales(1000, 0), 1000);
  });
});

describe("balances and currency", () => {
  it("computes customer and supplier outstanding", () => {
    const entries = [
      { debit: 5000, credit: 0 },
      { debit: 0, credit: 2000 },
    ];
    assert.equal(partyBalance(entries, "customer"), 3000);
    assert.equal(partyBalance(entries, "supplier"), -3000);
  });

  it("formats rupees the way a Pakistani shop writes them", () => {
    assert.equal(formatMoney(5000, "PKR", "en"), "Rs. 5,000");
    assert.equal(formatMoney(5000, "PKR", "ur"), "روپے 5,000");
  });
});

it("separates refunds from credits on a partly paid invoice", () => {
  const cash = { return_value: "50.00", refund_amount: "50.00" };
  const credit = { return_value: "70.00", refund_amount: "0.00" };
  assert.equal(invoiceAfterReturns(120, 50, [cash]).outstanding, 70);
  assert.deepEqual(invoiceAfterReturns(120, 50, [cash, credit]), {
    returned: 120, refunded: 50, outstanding: 0,
  });
});
