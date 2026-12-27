import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FALLBACK_PLANS, RECOMMENDED_PLANS, resolveEntitlement } from "./entitlement.ts";
import { assertCan, can, isBootstrapOperator } from "./permissions.ts";
import { assertImage, cleanPgMessage } from "./validate.ts";

describe("roles", () => {
  it("lets a cashier sell and blocks the books", () => {
    assert.equal(can("cashier", "saleCreate"), true);
    assert.equal(can("cashier", "expense"), false);
    assert.equal(can("cashier", "reportsFinancial"), false);
    assert.equal(can("cashier", "team"), false);
    assert.throws(() => assertCan("cashier", "purchase"), /ERR_FORBIDDEN/);
  });

  it("lets inventory buy stock but not take a sale", () => {
    assert.equal(can("inventory", "purchase"), true);
    assert.equal(can("inventory", "stockAdjust"), true);
    assert.equal(can("inventory", "saleCreate"), false);
    assert.equal(can("inventory", "reportsInventory"), true);
    assert.equal(can("inventory", "reportsFinancial"), false);
  });

  it("gives the owner every action and a stranger none", () => {
    assert.equal(can("owner", "team"), true);
    assert.equal(can("owner", "billing"), true);
    assert.equal(can("manager", "team"), false);
    assert.equal(can("manager", "expense"), true);
    assert.equal(can("nope", "saleCreate"), false);
  });
});

describe("plans", () => {
  const now = new Date("2026-12-09T12:00:00Z");

  it("treats a live trial as Pro limits", () => {
    const ent = resolveEntitlement(
      { plan: "free", status: "trial", trial_ends_at: "2026-12-20T00:00:00Z", active_until: null },
      FALLBACK_PLANS,
      now,
    );
    assert.equal(ent.plan, "pro");
    assert.equal(ent.status, "trial");
    assert.equal(ent.maxBusinesses, 8);
    assert.equal(ent.features.udhaar, true);
  });

  it("falls back to free after the trial", () => {
    const ent = resolveEntitlement(
      { plan: "pro", status: "trial", trial_ends_at: "2026-01-01T00:00:00Z", active_until: null },
      RECOMMENDED_PLANS,
      now,
    );
    assert.equal(ent.plan, "free");
    assert.equal(ent.features.udhaar, false);
    assert.equal(ent.maxProducts, 50);
  });

  it("keeps an active paid plan until the end date", () => {
    const ent = resolveEntitlement(
      { plan: "basic", status: "active", trial_ends_at: null, active_until: "2027-01-01T00:00:00Z" },
      RECOMMENDED_PLANS,
      now,
    );
    assert.equal(ent.plan, "basic");
    assert.equal(ent.features.expenses, true);
    assert.equal(ent.features.employees, false);
  });
});

describe("input guards", () => {
  it("accepts only small image data urls", () => {
    assert.equal(assertImage(null), null);
    assert.equal(assertImage("data:image/png;base64,aaaa"), "data:image/png;base64,aaaa");
    assert.throws(() => assertImage("https://evil.example/a.png"), /ERR_IMAGE/);
    assert.throws(() => assertImage(`data:image/png;base64,${"a".repeat(600_000)}`), /ERR_IMAGE/);
  });

  it("hides raw database errors from the shop", () => {
    assert.equal(cleanPgMessage(new Error('duplicate key ERR_STOCK:Sugar')), "ERR_STOCK:Sugar");
    assert.equal(cleanPgMessage(new Error("syntax error at or near")), "ERR_SERVER");
  });
});

it("restricts initial admin setup to the configured account ID", () => {
  assert.equal(isBootstrapOperator("operator", undefined), false);
  assert.equal(isBootstrapOperator("operator", " "), false);
  assert.equal(isBootstrapOperator("", ""), false);
  assert.equal(isBootstrapOperator("other", "operator"), false);
  assert.equal(isBootstrapOperator("operator", "operator"), true);
});
