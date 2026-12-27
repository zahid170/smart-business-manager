import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import {
  FALLBACK_PLANS,
  featureAllows,
  RECOMMENDED_PLANS,
  resolveEntitlement,
  type Features,
  type PlanId,
  type PlanRow,
} from "./entitlement";
import { profitAndLoss } from "./finance";
import { assertCan, can, isBootstrapOperator, type Role } from "./permissions";
import {
  asObject,
  assertImage,
  cleanPgMessage,
  currencyCode,
  money,
  optString,
  optUuid,
  qty,
  reqDate,
  reqString,
  reqUuid,
} from "./validate";

type Sql = Awaited<ReturnType<typeof import("@/lib/db").getSql>>;

/** Flat JSON cell. Postgres rows and function results are returned in this shape so the client can read them. */
type Cell = string | number | boolean | null;
type Row = { [key: string]: Cell };

async function database(): Promise<Sql> {
  const { getSql } = await import("@/lib/db");
  return getSql();
}

async function run<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Error && /^ERR_[A-Z0-9_]+/.test(error.message)) throw error;
    console.error(error);
    throw new Error(cleanPgMessage(error));
  }
}

async function rateLimit(sql: Sql, userId: string) {
  const rows = await sql<{ hits: number }>`
    insert into rate_buckets (user_id, bucket, window_start, hits)
    values (${userId}, 'write', date_trunc('minute', now()), 1)
    on conflict (user_id, bucket) do update set
      hits = case
        when rate_buckets.window_start < date_trunc('minute', now()) then 1
        else rate_buckets.hits + 1
      end,
      window_start = case
        when rate_buckets.window_start < date_trunc('minute', now()) then date_trunc('minute', now())
        else rate_buckets.window_start
      end
    returning hits
  `;
  if (Number(rows[0]?.hits ?? 0) > 180) throw new Error("ERR_RATE");
}

async function loadPlans(sql: Sql): Promise<PlanRow[]> {
  const rows = await sql<{
    plan: PlanId;
    max_businesses: number;
    max_products: number;
    max_members: number;
    price_pkr: string;
    features: Features | string;
  }>`
    select plan, max_businesses, max_products, max_members, price_pkr::text as price_pkr, features
    from plan_config order by case plan when 'free' then 1 when 'basic' then 2 else 3 end
  `;
  return rows.map((row) => ({
    plan: row.plan,
    max_businesses: Number(row.max_businesses),
    max_products: Number(row.max_products),
    max_members: Number(row.max_members),
    price_pkr: String(row.price_pkr),
    features: typeof row.features === "string" ? (JSON.parse(row.features) as Features) : row.features,
  }));
}

async function userEntitlement(sql: Sql, userId: string) {
  await sql`
    insert into subscriptions (user_id, plan, status, trial_ends_at)
    values (${userId}, 'free', 'trial', now() + interval '14 days')
    on conflict (user_id) do nothing
  `;
  const subs = await sql<{
    plan: PlanId;
    status: string;
    trial_ends_at: string | null;
    active_until: string | null;
  }>`
    select plan, status, trial_ends_at::text as trial_ends_at, active_until::text as active_until
    from subscriptions where user_id = ${userId}
  `;
  return resolveEntitlement(subs[0] ?? null, await loadPlans(sql), new Date());
}

async function ownerEntitlement(sql: Sql, businessId: string) {
  const rows = await sql<{ owner_user_id: string }>`
    select owner_user_id from businesses where id = ${businessId}::uuid
  `;
  if (!rows[0]) throw new Error("ERR_NOT_FOUND");
  return userEntitlement(sql, rows[0].owner_user_id);
}

async function memberRole(sql: Sql, userId: string, businessId: string): Promise<Role> {
  const rows = await sql<{ role: Role }>`
    select role from business_members
    where user_id = ${userId} and business_id = ${businessId}::uuid
  `;
  if (!rows[0]) throw new Error("ERR_FORBIDDEN");
  return rows[0].role;
}

function biz(input: unknown) {
  const body = asObject(input);
  return reqUuid(body.businessId);
}

function rangeOf(input: unknown) {
  const body = asObject(input);
  const from = reqDate(body.from);
  const to = reqDate(body.to);
  if (from > to) throw new Error("ERR_DATE");
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (days > 366) throw new Error("ERR_DATE");
  return { businessId: reqUuid(body.businessId), from, to };
}

async function callFn(sql: Sql, name: string, userId: string, businessId: string, payload: unknown): Promise<Row> {
  const rows = await sql.query<{ result: Row | string | null }>(
    `select ${name}($1, $2::uuid, $3::jsonb) as result`,
    [userId, businessId, JSON.stringify(payload)],
  );
  const result = rows[0]?.result;
  if (typeof result === "string") return JSON.parse(result) as Row;
  return result ?? {};
}

export const getWorkspace = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) =>
    run(async () => {
      const sql = await database();
      const entitlement = await userEntitlement(sql, context.userId);
      const businesses = await sql<Row>`
        select b.id, b.name, b.city, b.currency, b.language, b.phone, m.role
        from business_members m
        join businesses b on b.id = m.business_id
        where m.user_id = ${context.userId}
        order by b.created_at
      `;
      const prefs = await sql<{ language: "en" | "ur" }>`
        select language from user_prefs where user_id = ${context.userId}
      `;
      const admin = await sql`select 1 as ok from platform_admins where user_id = ${context.userId}`;
      const admins = await sql<{ n: number }>`select count(*)::int as n from platform_admins`;
      return {
        language: prefs[0]?.language ?? "en",
        businesses,
        entitlement,
        isAdmin: admin.length > 0,
        canClaimAdmin: isBootstrapOperator(context.userId, process.env.SBM_INITIAL_ADMIN_ID) && admins[0]?.n === 0,
      };
    }),
  );

export const setLanguage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    const language = reqString(body.language, 2);
    if (language !== "en" && language !== "ur") throw new Error("ERR_INPUT");
    return language;
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await sql`
        insert into user_prefs (user_id, language) values (${context.userId}, ${data})
        on conflict (user_id) do update set language = excluded.language
      `;
      return { ok: true };
    }),
  );

export const createBusiness = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    const language = optString(body.language, 2) || "en";
    if (language !== "en" && language !== "ur") throw new Error("ERR_INPUT");
    return {
      name: reqString(body.name, 120),
      phone: optString(body.phone, 30),
      address: optString(body.address, 240),
      city: optString(body.city, 80),
      currency: body.currency ? currencyCode(body.currency) : "PKR",
      language,
    };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const entitlement = await userEntitlement(sql, context.userId);
      const count = await sql<{ n: number }>`
        select count(*)::int as n from businesses where owner_user_id = ${context.userId}
      `;
      if (Number(count[0]?.n ?? 0) >= entitlement.maxBusinesses) throw new Error("ERR_LIMIT");
      const rows = await sql<{ id: string }>`
        with b as (
          insert into businesses (owner_user_id, name, phone, address, city, currency, language)
          values (
            ${context.userId}, ${data.name}, ${data.phone}, ${data.address},
            ${data.city}, ${data.currency}, ${data.language}
          )
          returning id
        ),
        m as (
          insert into business_members (business_id, user_id, role)
          select id, ${context.userId}, 'owner' from b
        )
        select id from b
      `;
      await sql`select sbm_audit(${rows[0].id}::uuid, ${context.userId}, 'create', 'business', ${rows[0].id}, ${data.name})`;
      return { id: rows[0].id };
    }),
  );

export const getBusiness = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => biz(input))
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      const role = await memberRole(sql, context.userId, data);
      const rows = await sql<Row>`
        select id, name, phone, address, city, ntn, currency, language, allow_negative_stock,
          invoice_prefix, payment_methods, notify_sales, notify_low_stock,
          case when logo_data is null then false else true end as has_logo,
          case when ${role} = 'owner' or ${role} = 'manager' then logo_data else null end as logo_data
        from businesses where id = ${data}::uuid
      `;
      const entitlement = await ownerEntitlement(sql, data);
      return { role, business: rows[0], entitlement };
    }),
  );

export const updateBusiness = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    const methods = Array.isArray(body.paymentMethods)
      ? body.paymentMethods.map((item) => reqString(item, 40)).slice(0, 8)
      : ["cash", "bank", "jazzcash", "easypaisa", "other"];
    return {
      businessId: reqUuid(body.businessId),
      name: reqString(body.name, 120),
      phone: optString(body.phone, 30),
      address: optString(body.address, 240),
      city: optString(body.city, 80),
      ntn: optString(body.ntn, 40),
      currency: currencyCode(body.currency ?? "PKR"),
      language: reqString(body.language, 2) === "ur" ? "ur" : "en",
      allowNegativeStock: body.allowNegativeStock === true,
      invoicePrefix: (optString(body.invoicePrefix, 8) || "INV").toUpperCase(),
      notifySales: body.notifySales !== false,
      notifyLowStock: body.notifyLowStock !== false,
      paymentMethods: methods,
      logoData: body.logoData === undefined ? undefined : assertImage(body.logoData),
    };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "settings");
      if (data.logoData === undefined) {
        await sql`
          update businesses set
            name = ${data.name}, phone = ${data.phone}, address = ${data.address}, city = ${data.city},
            ntn = ${data.ntn}, currency = ${data.currency}, language = ${data.language},
            allow_negative_stock = ${data.allowNegativeStock}, invoice_prefix = ${data.invoicePrefix},
            notify_sales = ${data.notifySales}, notify_low_stock = ${data.notifyLowStock},
            payment_methods = ${JSON.stringify(data.paymentMethods)}::jsonb
          where id = ${data.businessId}::uuid
        `;
      } else {
        await sql`
          update businesses set
            name = ${data.name}, phone = ${data.phone}, address = ${data.address}, city = ${data.city},
            ntn = ${data.ntn}, currency = ${data.currency}, language = ${data.language},
            allow_negative_stock = ${data.allowNegativeStock}, invoice_prefix = ${data.invoicePrefix},
            notify_sales = ${data.notifySales}, notify_low_stock = ${data.notifyLowStock},
            payment_methods = ${JSON.stringify(data.paymentMethods)}::jsonb,
            logo_data = ${data.logoData}
          where id = ${data.businessId}::uuid
        `;
      }
      return { ok: true };
    }),
  );

export const deleteBusiness = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    return { businessId: reqUuid(body.businessId), name: reqString(body.name, 120) };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "billing");
      const rows = await sql`
        delete from businesses
        where id = ${data.businessId}::uuid and owner_user_id = ${context.userId} and name = ${data.name}
        returning id
      `;
      if (!rows[0]) throw new Error("ERR_FORBIDDEN");
      return { ok: true };
    }),
  );

export const listProducts = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    return {
      businessId: reqUuid(body.businessId),
      q: optString(body.q, 80),
      includeArchived: body.includeArchived === true,
    };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      const role = await memberRole(sql, context.userId, data.businessId);
      const like = `%${data.q}%`;
      const rows = await sql<Row>`
        select p.id, p.name, p.name_ur, p.sku, p.barcode, p.description, p.unit,
          p.purchase_price::text, p.selling_price::text, p.stock_qty::text, p.min_stock::text,
          p.avg_cost::text, p.archived, p.category_id, c.name as category, p.image_data
        from products p
        left join categories c on c.id = p.category_id
        where p.business_id = ${data.businessId}::uuid
          and (${data.includeArchived} or p.archived = false)
          and (
            ${data.q} = '' or p.name ilike ${like} or p.name_ur ilike ${like}
            or p.sku ilike ${like} or p.barcode ilike ${like}
          )
        order by p.name
        limit 300
      `;
      if (role === "cashier") {
        return rows.map((row) => ({ ...row, purchase_price: null, avg_cost: null }) as Row);
      }
      return rows;
    }),
  );

export const saveProduct = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    return {
      businessId: reqUuid(body.businessId),
      id: optUuid(body.id),
      name: reqString(body.name, 160),
      nameUr: optString(body.nameUr, 160),
      sku: optString(body.sku, 40),
      barcode: optString(body.barcode, 64),
      description: optString(body.description, 500),
      unit: optString(body.unit, 24) || "pcs",
      category: optString(body.category, 80),
      purchasePrice: money(body.purchasePrice ?? 0),
      sellingPrice: money(body.sellingPrice ?? 0),
      openingQty: body.id ? 0 : money(body.openingQty ?? 0, { min: 0, max: 1_000_000 }),
      minStock: money(body.minStock ?? 0, { min: 0, max: 1_000_000 }),
      imageData: assertImage(body.imageData),
    };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "productWrite");
      let categoryId: string | null = null;
      if (data.category) {
        const cat = await sql<{ id: string }>`
          insert into categories (business_id, name) values (${data.businessId}::uuid, ${data.category})
          on conflict (business_id, name) do update set name = excluded.name
          returning id
        `;
        categoryId = cat[0].id;
      }
      if (!data.id) {
        const entitlement = await ownerEntitlement(sql, data.businessId);
        const count = await sql<{ n: number }>`
          select count(*)::int as n from products where business_id = ${data.businessId}::uuid and archived = false
        `;
        if (Number(count[0]?.n ?? 0) >= entitlement.maxProducts) throw new Error("ERR_LIMIT");
        const opening = data.openingQty;
        const rows = await sql<{ id: string }>`
          with p as (
            insert into products (
              business_id, category_id, name, name_ur, sku, barcode, description, unit,
              purchase_price, selling_price, stock_qty, min_stock, avg_cost, image_data
            ) values (
              ${data.businessId}::uuid, ${categoryId}::uuid, ${data.name}, ${data.nameUr}, ${data.sku},
              ${data.barcode}, ${data.description}, ${data.unit}, ${data.purchasePrice}, ${data.sellingPrice},
              ${opening}, ${data.minStock}, ${data.purchasePrice}, ${data.imageData}
            )
            returning id
          ),
          m as (
            insert into stock_movements (
              business_id, product_id, qty_delta, unit_cost, movement_type, ref_type, note, created_by
            )
            select ${data.businessId}::uuid, id, ${opening}, ${data.purchasePrice}, 'opening', 'product', 'opening', ${context.userId}
            from p where ${opening} > 0
          )
          select id from p
        `;
        return { id: rows[0].id };
      }
      await sql`
        update products set
          category_id = ${categoryId}::uuid, name = ${data.name}, name_ur = ${data.nameUr}, sku = ${data.sku},
          barcode = ${data.barcode}, description = ${data.description}, unit = ${data.unit},
          purchase_price = ${data.purchasePrice}, selling_price = ${data.sellingPrice},
          min_stock = ${data.minStock}, image_data = ${data.imageData}, updated_at = now()
        where id = ${data.id}::uuid and business_id = ${data.businessId}::uuid
      `;
      return { id: data.id };
    }),
  );

export const archiveProduct = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    return { businessId: reqUuid(body.businessId), id: reqUuid(body.id) };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "productWrite");
      const removed = await sql`
        delete from products
        where id = ${data.id}::uuid and business_id = ${data.businessId}::uuid
          and not exists (select 1 from sale_items where product_id = ${data.id}::uuid)
          and not exists (select 1 from purchase_items where product_id = ${data.id}::uuid)
          and not exists (select 1 from stock_movements where product_id = ${data.id}::uuid)
        returning id
      `;
      if (!removed[0]) {
        await sql`
          update products set archived = true, updated_at = now()
          where id = ${data.id}::uuid and business_id = ${data.businessId}::uuid
        `;
      }
      return { ok: true, archived: !removed[0] };
    }),
  );

export const listCategories = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => biz(input))
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await memberRole(sql, context.userId, data);
      return sql<{ id: string; name: string }>`
        select id, name from categories where business_id = ${data}::uuid order by name
      `;
    }),
  );

export const adjustStock = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    const delta = Number(body.qtyDelta);
    if (!Number.isFinite(delta) || delta === 0) throw new Error("ERR_QTY");
    return {
      businessId: reqUuid(body.businessId),
      product_id: reqUuid(body.productId),
      qty_delta: Math.round(delta * 1000) / 1000,
      unit_cost: money(body.unitCost ?? 0),
      note: reqString(body.note, 300),
    };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "stockAdjust");
      return callFn(sql, "sbm_adjust_stock", context.userId, data.businessId, data);
    }),
  );

export const listMovements = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => biz(input))
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      const role = await memberRole(sql, context.userId, data);
      if (!can(role, "reportsInventory") && !can(role, "stockAdjust") && role !== "cashier") {
        throw new Error("ERR_FORBIDDEN");
      }
      return sql<Row>`
        select m.id, m.qty_delta::text, m.unit_cost::text, m.movement_type, m.note,
          m.created_at::text, p.name as product
        from stock_movements m
        join products p on p.id = m.product_id
        where m.business_id = ${data}::uuid
        order by m.created_at desc
        limit 200
      `;
    }),
  );

function partyInput(kind: "customer" | "supplier", input: unknown) {
  const body = asObject(input);
  return {
    businessId: reqUuid(body.businessId),
    id: optUuid(body.id),
    name: reqString(body.name, 160),
    phone: optString(body.phone, 30),
    address: optString(body.address, 240),
    customerType: optString(body.customerType, 40) || "retail",
    opening: body.id ? 0 : money(body.opening ?? 0, { min: -1_000_000_000 }),
    creditLimit: body.creditLimit == null || body.creditLimit === "" ? null : money(body.creditLimit, { min: 0 }),
    notes: optString(body.notes, 500),
    kind,
  };
}

async function saveParty(
  userId: string,
  data: ReturnType<typeof partyInput>,
) {
  const sql = await database();
  await rateLimit(sql, userId);
  const role = await memberRole(sql, userId, data.businessId);
  assertCan(role, data.kind === "customer" ? "customerWrite" : "supplierWrite");
  const entitlement = await ownerEntitlement(sql, data.businessId);
  if (data.kind === "customer" && !featureAllows(entitlement, "udhaar") && data.opening !== 0) {
    throw new Error("ERR_PLAN");
  }
  if (data.kind === "supplier" && !featureAllows(entitlement, "suppliers")) throw new Error("ERR_PLAN");
  if (data.id) {
    if (data.kind === "customer") {
      await sql`
        update customers set name = ${data.name}, phone = ${data.phone}, address = ${data.address},
          customer_type = ${data.customerType}, credit_limit = ${data.creditLimit}, notes = ${data.notes}
        where id = ${data.id}::uuid and business_id = ${data.businessId}::uuid
      `;
    } else {
      await sql`
        update suppliers set name = ${data.name}, phone = ${data.phone}, address = ${data.address}, notes = ${data.notes}
        where id = ${data.id}::uuid and business_id = ${data.businessId}::uuid
      `;
    }
    return { id: data.id };
  }
  if (data.kind === "customer") {
    const rows = await sql<{ id: string }>`
      with c as (
        insert into customers (business_id, name, phone, address, customer_type, credit_limit, notes)
        values (
          ${data.businessId}::uuid, ${data.name}, ${data.phone}, ${data.address},
          ${data.customerType}, ${data.creditLimit}, ${data.notes}
        )
        returning id
      ),
      l as (
        insert into party_ledger (
          business_id, party_type, party_id, entry_type, debit, credit, occurred_on, note, created_by
        )
        select ${data.businessId}::uuid, 'customer', id, 'opening',
          case when ${data.opening} > 0 then ${data.opening} else 0 end,
          case when ${data.opening} < 0 then abs(${data.opening}) else 0 end,
          (current_timestamp at time zone 'Asia/Karachi')::date, 'opening', ${userId}
        from c where ${data.opening} <> 0
      )
      select id from c
    `;
    return { id: rows[0].id };
  }
  const rows = await sql<{ id: string }>`
    with c as (
      insert into suppliers (business_id, name, phone, address, notes)
      values (${data.businessId}::uuid, ${data.name}, ${data.phone}, ${data.address}, ${data.notes})
      returning id
    ),
    l as (
      insert into party_ledger (
        business_id, party_type, party_id, entry_type, debit, credit, occurred_on, note, created_by
      )
      select ${data.businessId}::uuid, 'supplier', id, 'opening',
        case when ${data.opening} < 0 then abs(${data.opening}) else 0 end,
        case when ${data.opening} > 0 then ${data.opening} else 0 end,
        (current_timestamp at time zone 'Asia/Karachi')::date, 'opening', ${userId}
      from c where ${data.opening} <> 0
    )
    select id from c
  `;
  return { id: rows[0].id };
}

export const saveCustomer = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => partyInput("customer", input))
  .handler(async ({ context, data }) => run(() => saveParty(context.userId, data)));

export const saveSupplier = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => partyInput("supplier", input))
  .handler(async ({ context, data }) => run(() => saveParty(context.userId, data)));

export const listCustomers = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    return { businessId: reqUuid(body.businessId), q: optString(body.q, 80) };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      const role = await memberRole(sql, context.userId, data.businessId);
      if (!can(role, "udhaar") && !can(role, "customerWrite") && !can(role, "saleCreate")) {
        throw new Error("ERR_FORBIDDEN");
      }
      const like = `%${data.q}%`;
      return sql<Row>`
        select c.id, c.name, c.phone, c.address, c.customer_type, c.credit_limit::text, c.notes,
          coalesce(sum(l.debit - l.credit), 0)::text as balance,
          coalesce((
            select sum(s.total) from sales s where s.customer_id = c.id
          ), 0)::text as purchases
        from customers c
        left join party_ledger l on l.party_id = c.id and l.party_type = 'customer' and l.business_id = c.business_id
        where c.business_id = ${data.businessId}::uuid and c.archived = false
          and (${data.q} = '' or c.name ilike ${like} or c.phone ilike ${like})
        group by c.id
        order by c.name
        limit 300
      `;
    }),
  );

export const listSuppliers = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    return { businessId: reqUuid(body.businessId), q: optString(body.q, 80) };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "supplierWrite");
      const like = `%${data.q}%`;
      return sql<Row>`
        select s.id, s.name, s.phone, s.address, s.notes,
          coalesce(sum(l.credit - l.debit), 0)::text as balance
        from suppliers s
        left join party_ledger l on l.party_id = s.id and l.party_type = 'supplier' and l.business_id = s.business_id
        where s.business_id = ${data.businessId}::uuid and s.archived = false
          and (${data.q} = '' or s.name ilike ${like} or s.phone ilike ${like})
        group by s.id
        order by s.name
        limit 300
      `;
    }),
  );

export const getStatement = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    const kind = body.kind === "supplier" ? "supplier" : "customer";
    return { businessId: reqUuid(body.businessId), id: reqUuid(body.id), kind };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, data.kind === "customer" ? "udhaar" : "supplierWrite");
      const party =
        data.kind === "customer"
          ? await sql<Row>`
              select id, name, phone, address, customer_type, credit_limit::text, notes
              from customers where id = ${data.id}::uuid and business_id = ${data.businessId}::uuid
            `
          : await sql<Row>`
              select id, name, phone, address, notes
              from suppliers where id = ${data.id}::uuid and business_id = ${data.businessId}::uuid
            `;
      if (!party[0]) throw new Error("ERR_NOT_FOUND");
      const entries = await sql<Row>`
        select id, entry_type, debit::text, credit::text, occurred_on::text, note, created_at::text
        from party_ledger
        where business_id = ${data.businessId}::uuid and party_type = ${data.kind} and party_id = ${data.id}::uuid
        order by occurred_on, created_at
      `;
      const balance = await sql<{ balance: string }>`
        select sbm_party_balance(${data.businessId}::uuid, ${data.kind}, ${data.id}::uuid)::text as balance
      `;
      return { party: party[0], entries, balance: balance[0]?.balance ?? "0" };
    }),
  );

export const postSale = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 100) throw new Error("ERR_ITEMS");
    return {
      businessId: reqUuid(body.businessId),
      customer_id: optUuid(body.customerId),
      sold_on: reqDate(body.soldOn),
      discount: money(body.discount ?? 0),
      paid: money(body.paid ?? 0),
      payment_method: optString(body.paymentMethod, 40) || "cash",
      notes: optString(body.notes, 500),
      client_uuid: body.clientUuid ? reqUuid(body.clientUuid) : null,
      override_credit: body.overrideCredit === true,
      items: body.items.map((row) => {
        const item = asObject(row);
        return {
          product_id: reqUuid(item.productId),
          qty: qty(item.qty),
          unit_price: money(item.unitPrice),
          line_discount: money(item.lineDiscount ?? 0),
        };
      }),
    };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "saleCreate");
      const entitlement = await ownerEntitlement(sql, data.businessId);
      const { businessId, override_credit, ...payload } = data;
      return callFn(sql, "sbm_post_sale", context.userId, businessId, {
        ...payload,
        allow_credit: featureAllows(entitlement, "udhaar"),
        override_credit: override_credit && (role === "owner" || role === "manager"),
      });
    }),
  );

export const postSaleReturn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    if (!Array.isArray(body.items) || body.items.length === 0) throw new Error("ERR_ITEMS");
    return {
      businessId: reqUuid(body.businessId),
      sale_id: reqUuid(body.saleId),
      occurred_on: reqDate(body.occurredOn),
      refund_amount: money(body.refundAmount ?? 0),
      method: optString(body.method, 40) || "cash",
      note: optString(body.note, 500),
      items: body.items.map((row) => {
        const item = asObject(row);
        return { sale_item_id: reqUuid(item.saleItemId), qty: qty(item.qty) };
      }),
    };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "saleReturn");
      const { businessId, ...payload } = data;
      return callFn(sql, "sbm_post_sale_return", context.userId, businessId, payload);
    }),
  );

export const listSales = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    return { businessId: reqUuid(body.businessId), q: optString(body.q, 80) };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await memberRole(sql, context.userId, data.businessId);
      const like = `%${data.q}%`;
      return sql<Row>`
        select s.id, s.invoice_no, s.sold_on::text, s.total::text, s.paid::text, s.status,
          s.payment_method, c.name as customer
        from sales s
        left join customers c on c.id = s.customer_id
        where s.business_id = ${data.businessId}::uuid
          and (${data.q} = '' or s.invoice_no ilike ${like} or c.name ilike ${like})
        order by s.sold_on desc, s.created_at desc
        limit 100
      `;
    }),
  );

export const getSale = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    return { businessId: reqUuid(body.businessId), id: reqUuid(body.id) };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      const role = await memberRole(sql, context.userId, data.businessId);
      const sales = await sql<Row>`
        select s.id, s.invoice_no, s.sold_on::text, s.subtotal::text, s.discount::text, s.total::text,
          s.paid::text, s.cogs::text, s.status, s.payment_method, s.notes, s.customer_id,
          c.name as customer, c.phone as customer_phone, c.address as customer_address
        from sales s
        left join customers c on c.id = s.customer_id
        where s.id = ${data.id}::uuid and s.business_id = ${data.businessId}::uuid
      `;
      if (!sales[0]) throw new Error("ERR_NOT_FOUND");
      const items = await sql<Row>`
        select si.id, si.qty::text, si.unit_price::text, si.unit_cost::text, si.line_discount::text,
          si.line_total::text, si.returned_qty::text, p.name, p.unit
        from sale_items si
        join products p on p.id = si.product_id
        where si.sale_id = ${data.id}::uuid
      `;
      const returns = await sql<Row>`
        select id, refund_amount::text, return_value::text, occurred_on::text, method, note
        from sale_returns where sale_id = ${data.id}::uuid order by created_at
      `;
      const business = await sql<Row>`
        select name, phone, address, city, ntn, currency, logo_data, invoice_prefix
        from businesses where id = ${data.businessId}::uuid
      `;
      const hideCost = role === "cashier";
      return {
        sale: hideCost ? { ...sales[0], cogs: null } : sales[0],
        items: items.map((item) => (hideCost ? { ...item, unit_cost: null } : item)),
        returns,
        business: business[0],
      };
    }),
  );

export const postPurchase = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    if (!Array.isArray(body.items) || body.items.length === 0) throw new Error("ERR_ITEMS");
    return {
      businessId: reqUuid(body.businessId),
      supplier_id: optUuid(body.supplierId),
      purchased_on: reqDate(body.purchasedOn),
      due_on: body.dueOn ? reqDate(body.dueOn) : null,
      discount: money(body.discount ?? 0),
      paid: money(body.paid ?? 0),
      payment_method: optString(body.paymentMethod, 40) || "cash",
      notes: optString(body.notes, 500),
      client_uuid: body.clientUuid ? reqUuid(body.clientUuid) : null,
      items: body.items.map((row) => {
        const item = asObject(row);
        return { product_id: reqUuid(item.productId), qty: qty(item.qty), unit_cost: money(item.unitCost) };
      }),
    };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "purchase");
      const entitlement = await ownerEntitlement(sql, data.businessId);
      if (!featureAllows(entitlement, "purchases")) throw new Error("ERR_PLAN");
      const { businessId, ...payload } = data;
      return callFn(sql, "sbm_post_purchase", context.userId, businessId, { ...payload, allow_purchase: true });
    }),
  );

export const postPurchaseReturn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    if (!Array.isArray(body.items) || body.items.length === 0) throw new Error("ERR_ITEMS");
    return {
      businessId: reqUuid(body.businessId),
      purchase_id: reqUuid(body.purchaseId),
      occurred_on: reqDate(body.occurredOn),
      refund_amount: money(body.refundAmount ?? 0),
      method: optString(body.method, 40) || "cash",
      note: optString(body.note, 500),
      items: body.items.map((row) => {
        const item = asObject(row);
        return { purchase_item_id: reqUuid(item.purchaseItemId), qty: qty(item.qty) };
      }),
    };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "purchase");
      const { businessId, ...payload } = data;
      return callFn(sql, "sbm_post_purchase_return", context.userId, businessId, payload);
    }),
  );

export const listPurchases = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => biz(input))
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      const role = await memberRole(sql, context.userId, data);
      assertCan(role, "purchase");
      return sql<Row>`
        select p.id, p.doc_no, p.purchased_on::text, p.due_on::text, p.total::text, p.paid::text,
          p.payment_method, s.name as supplier
        from purchases p
        left join suppliers s on s.id = p.supplier_id
        where p.business_id = ${data}::uuid
        order by p.purchased_on desc, p.created_at desc
        limit 100
      `;
    }),
  );

export const getPurchase = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    return { businessId: reqUuid(body.businessId), id: reqUuid(body.id) };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "purchase");
      const purchase = await sql<Row>`
        select p.id, p.doc_no, p.purchased_on::text, p.due_on::text, p.subtotal::text, p.discount::text,
          p.total::text, p.paid::text, p.notes, p.supplier_id, s.name as supplier
        from purchases p
        left join suppliers s on s.id = p.supplier_id
        where p.id = ${data.id}::uuid and p.business_id = ${data.businessId}::uuid
      `;
      if (!purchase[0]) throw new Error("ERR_NOT_FOUND");
      const items = await sql<Row>`
        select pi.id, pi.qty::text, pi.unit_cost::text, pi.line_total::text, pi.returned_qty::text, pr.name
        from purchase_items pi
        join products pr on pr.id = pi.product_id
        where pi.purchase_id = ${data.id}::uuid
      `;
      return { purchase: purchase[0], items };
    }),
  );

export const postPayment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    const partyType = body.partyType === "supplier" ? "supplier" : body.partyType === "customer" ? "customer" : "";
    if (!partyType) throw new Error("ERR_INPUT");
    return {
      businessId: reqUuid(body.businessId),
      party_type: partyType,
      party_id: reqUuid(body.partyId),
      amount: money(body.amount, { min: 0.01 }),
      method: optString(body.method, 40) || "cash",
      paid_on: reqDate(body.paidOn),
      note: optString(body.note, 500),
      client_uuid: body.clientUuid ? reqUuid(body.clientUuid) : null,
      sale_id: optUuid(body.saleId),
      purchase_id: optUuid(body.purchaseId),
    };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, data.party_type === "customer" ? "customerPayment" : "supplierPayment");
      const entitlement = await ownerEntitlement(sql, data.businessId);
      if (data.party_type === "customer" && !featureAllows(entitlement, "udhaar")) throw new Error("ERR_PLAN");
      if (data.party_type === "supplier" && !featureAllows(entitlement, "purchases")) throw new Error("ERR_PLAN");
      const { businessId, ...payload } = data;
      return callFn(sql, "sbm_post_payment", context.userId, businessId, {
        ...payload,
        allow_credit: true,
        allow_purchase: true,
      });
    }),
  );

export const adjustBalance = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    const partyType = body.partyType === "supplier" ? "supplier" : "customer";
    return {
      businessId: reqUuid(body.businessId),
      party_type: partyType,
      party_id: reqUuid(body.partyId),
      amount: money(body.amount, { min: -1_000_000_000 }),
      occurred_on: reqDate(body.occurredOn),
      note: reqString(body.note, 300),
    };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "balanceAdjust");
      if (data.amount === 0) throw new Error("ERR_INPUT");
      const { businessId, ...payload } = data;
      return callFn(sql, "sbm_adjust_balance", context.userId, businessId, payload);
    }),
  );

export const postExpense = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    return {
      businessId: reqUuid(body.businessId),
      category: reqString(body.category, 80),
      amount: money(body.amount, { min: 0.01 }),
      spent_on: reqDate(body.spentOn),
      description: optString(body.description, 500),
      method: optString(body.method, 40) || "cash",
      receipt_data: assertImage(body.receiptData),
      confirm_duplicate: body.confirmDuplicate === true,
    };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "expense");
      const entitlement = await ownerEntitlement(sql, data.businessId);
      if (!featureAllows(entitlement, "expenses")) throw new Error("ERR_PLAN");
      const { businessId, ...payload } = data;
      return callFn(sql, "sbm_post_expense", context.userId, businessId, { ...payload, allow_expense: true });
    }),
  );

export const deleteExpense = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    return { businessId: reqUuid(body.businessId), id: reqUuid(body.id) };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "expense");
      const rows = await sql.query<{ result: Row | null }>(`select sbm_delete_expense($1, $2::uuid, $3::uuid) as result`, [
        context.userId,
        data.businessId,
        data.id,
      ]);
      return rows[0]?.result ?? { ok: true };
    }),
  );

export const listExpenses = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => biz(input))
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      const role = await memberRole(sql, context.userId, data);
      assertCan(role, "expense");
      return sql<Row>`
        select id, category, amount::text, spent_on::text, description, payment_method,
          case when receipt_data is null then false else true end as has_receipt, receipt_data
        from expenses
        where business_id = ${data}::uuid
        order by spent_on desc, created_at desc
        limit 200
      `;
    }),
  );

export const getDashboard = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => rangeOf(input))
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      const role = await memberRole(sql, context.userId, data.businessId);
      await sql`select sbm_refresh_alerts(${context.userId}, ${data.businessId}::uuid)`;
      const todayRow = await sql<{ today: string }>`
        select (current_timestamp at time zone 'Asia/Karachi')::date::text as today
      `;
      const today = todayRow[0].today;
      const financial = can(role, "reportsFinancial");
      const sums = await sql<Record<string, string>>`
        select
          (coalesce((select sum(total) from sales where business_id = ${data.businessId}::uuid and sold_on = ${today}::date), 0)
            - coalesce((select sum(return_value) from sale_returns where business_id = ${data.businessId}::uuid and occurred_on = ${today}::date), 0))::text as today_sales,
          (coalesce((select sum(cogs) from sales where business_id = ${data.businessId}::uuid and sold_on = ${today}::date), 0)
            - coalesce((select sum(return_cogs) from sale_returns where business_id = ${data.businessId}::uuid and occurred_on = ${today}::date), 0))::text as today_cogs,
          (coalesce((select sum(total) from purchases where business_id = ${data.businessId}::uuid and purchased_on = ${today}::date), 0)
            - coalesce((select sum(return_value) from purchase_returns where business_id = ${data.businessId}::uuid and occurred_on = ${today}::date), 0))::text as today_purchases,
          coalesce((select sum(amount) from expenses where business_id = ${data.businessId}::uuid and spent_on = ${today}::date), 0)::text as today_expenses,
          (coalesce((select sum(total) from sales where business_id = ${data.businessId}::uuid and sold_on between ${data.from}::date and ${data.to}::date), 0)
            - coalesce((select sum(return_value) from sale_returns where business_id = ${data.businessId}::uuid and occurred_on between ${data.from}::date and ${data.to}::date), 0))::text as period_sales,
          (coalesce((select sum(cogs) from sales where business_id = ${data.businessId}::uuid and sold_on between ${data.from}::date and ${data.to}::date), 0)
            - coalesce((select sum(return_cogs) from sale_returns where business_id = ${data.businessId}::uuid and occurred_on between ${data.from}::date and ${data.to}::date), 0))::text as period_cogs,
          coalesce((select sum(amount) from expenses where business_id = ${data.businessId}::uuid and spent_on between ${data.from}::date and ${data.to}::date), 0)::text as period_expenses,
          coalesce((select sum(total) from purchases where business_id = ${data.businessId}::uuid and purchased_on between ${data.from}::date and ${data.to}::date), 0)::text as period_purchases
      `;
      const inventory = await sql<{ value: string }>`
        select coalesce(sum(round(stock_qty * avg_cost, 2)), 0)::text as value
        from products where business_id = ${data.businessId}::uuid and archived = false and stock_qty > 0
      `;
      const customers = await sql<{ n: number; outstanding: string }>`
        select count(*)::int as n,
          coalesce(sum(bal) filter (where bal > 0), 0)::text as outstanding
        from (
          select c.id, coalesce(sum(l.debit - l.credit), 0) as bal
          from customers c
          left join party_ledger l on l.party_id = c.id and l.party_type = 'customer'
          where c.business_id = ${data.businessId}::uuid and c.archived = false
          group by c.id
        ) x
      `;
      const suppliers = await sql<{ outstanding: string }>`
        select coalesce(sum(bal) filter (where bal > 0), 0)::text as outstanding
        from (
          select s.id, coalesce(sum(l.credit - l.debit), 0) as bal
          from suppliers s
          left join party_ledger l on l.party_id = s.id and l.party_type = 'supplier'
          where s.business_id = ${data.businessId}::uuid and s.archived = false
          group by s.id
        ) x
      `;
      const lowStock = await sql<Row>`
        select id, name, stock_qty::text as stock, min_stock::text as min, unit
        from products
        where business_id = ${data.businessId}::uuid and archived = false and min_stock > 0 and stock_qty <= min_stock
        order by stock_qty
        limit 12
      `;
      const daily = await sql<Row>`
        select d::date::text as date,
          (coalesce((select sum(total) from sales s where s.business_id = ${data.businessId}::uuid and s.sold_on = d::date), 0)
            - coalesce((select sum(return_value) from sale_returns r where r.business_id = ${data.businessId}::uuid and r.occurred_on = d::date), 0))::text as total
        from generate_series(${data.from}::date, ${data.to}::date, interval '1 day') d
      `;
      const months = await sql<Record<string, string>>`
        select to_char(month, 'YYYY-MM') as month,
          coalesce(sum(sales), 0)::text as sales,
          coalesce(sum(cogs), 0)::text as cogs,
          coalesce(sum(expenses), 0)::text as expenses
        from (
          select date_trunc('month', sold_on) as month, total as sales, cogs, 0::numeric as expenses
          from sales where business_id = ${data.businessId}::uuid and sold_on between ${data.from}::date and ${data.to}::date
          union all
          select date_trunc('month', occurred_on), -return_value, -return_cogs, 0
          from sale_returns where business_id = ${data.businessId}::uuid and occurred_on between ${data.from}::date and ${data.to}::date
          union all
          select date_trunc('month', spent_on), 0, 0, amount
          from expenses where business_id = ${data.businessId}::uuid and spent_on between ${data.from}::date and ${data.to}::date
        ) x
        group by month
        order by month
      `;
      const best = await sql<Row>`
        select p.name,
          coalesce(sum(si.qty - si.returned_qty), 0)::text as qty,
          coalesce(sum(si.line_total * (si.qty - si.returned_qty) / nullif(si.qty, 0)), 0)::text as revenue
        from sale_items si
        join sales s on s.id = si.sale_id
        join products p on p.id = si.product_id
        where s.business_id = ${data.businessId}::uuid and s.sold_on between ${data.from}::date and ${data.to}::date
        group by p.name
        order by sum(si.line_total * (si.qty - si.returned_qty) / nullif(si.qty, 0)) desc nulls last
        limit 5
      `;
      const row = sums[0];
      const todayProfit = profitAndLoss({
        invoiceTotals: Number(row.today_sales) + Number(row.today_cogs) * 0,
        returnValues: 0,
        cogs: Number(row.today_cogs),
        returnCogs: 0,
        expenses: Number(row.today_expenses),
      });
      // today_sales is already net of returns. Pass it as invoice totals with zero returns.
      const todayFixed = profitAndLoss({
        invoiceTotals: Number(row.today_sales),
        returnValues: 0,
        cogs: Number(row.today_cogs),
        returnCogs: 0,
        expenses: Number(row.today_expenses),
      });
      const periodFixed = profitAndLoss({
        invoiceTotals: Number(row.period_sales),
        returnValues: 0,
        cogs: Number(row.period_cogs),
        returnCogs: 0,
        expenses: Number(row.period_expenses),
      });
      void todayProfit;
      return {
        role,
        financial,
        today,
        todaySales: row.today_sales,
        todayPurchases: financial || can(role, "purchase") ? row.today_purchases : null,
        todayExpenses: financial ? row.today_expenses : null,
        todayGrossProfit: financial ? String(todayFixed.grossProfit) : null,
        todayNetProfit: financial ? String(todayFixed.netProfit) : null,
        periodSales: row.period_sales,
        periodPurchases: financial || can(role, "purchase") ? row.period_purchases : null,
        periodExpenses: financial ? row.period_expenses : null,
        periodGrossProfit: financial ? String(periodFixed.grossProfit) : null,
        periodNetProfit: financial ? String(periodFixed.netProfit) : null,
        inventoryValue: financial || can(role, "reportsInventory") ? inventory[0]?.value ?? "0" : null,
        customerOutstanding: financial || can(role, "udhaar") ? customers[0]?.outstanding ?? "0" : null,
        supplierOutstanding: financial || can(role, "purchase") ? suppliers[0]?.outstanding ?? "0" : null,
        customerCount: Number(customers[0]?.n ?? 0),
        lowStock: can(role, "reportsInventory") || role === "cashier" ? lowStock : [],
        daily,
        months: financial
          ? months.map((month) => {
              const profit = profitAndLoss({
                invoiceTotals: Number(month.sales),
                returnValues: 0,
                cogs: Number(month.cogs),
                returnCogs: 0,
                expenses: Number(month.expenses),
              });
              return { month: month.month, sales: month.sales, expenses: month.expenses, gross: String(profit.grossProfit), net: String(profit.netProfit) };
            })
          : [],
        best: financial ? best : [],
      };
    }),
  );

export const getReport = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    const kind = reqString(body.kind, 40);
    return { ...rangeOf(input), kind };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      const role = await memberRole(sql, context.userId, data.businessId);
      const inventoryKinds = new Set(["inventory", "low_stock", "purchases"]);
      if (can(role, "reportsFinancial")) {
        /* full access */
      } else if (can(role, "reportsInventory") && inventoryKinds.has(data.kind)) {
        /* stock reports */
      } else {
        throw new Error("ERR_FORBIDDEN");
      }
      const id = data.businessId;
      if (data.kind === "daily_sales" || data.kind === "weekly_sales" || data.kind === "monthly_sales") {
        const bucket = data.kind === "monthly_sales" ? "month" : data.kind === "weekly_sales" ? "week" : "day";
        const rows = await sql<Row>`
          select to_char(date_trunc(${bucket}, sold_on), 'YYYY-MM-DD') as period,
            count(*)::int as invoices,
            coalesce(sum(total), 0)::text as total,
            coalesce(sum(paid), 0)::text as paid
          from sales
          where business_id = ${id}::uuid and sold_on between ${data.from}::date and ${data.to}::date
          group by 1
          order by 1
        `;
        return { kind: data.kind, rows };
      }
      if (data.kind === "purchases") {
        const rows = await sql<Row>`
          select p.doc_no, p.purchased_on::text as date, p.total::text, p.paid::text, coalesce(s.name, '') as supplier
          from purchases p
          left join suppliers s on s.id = p.supplier_id
          where p.business_id = ${id}::uuid and p.purchased_on between ${data.from}::date and ${data.to}::date
          order by p.purchased_on
        `;
        return { kind: data.kind, rows };
      }
      if (data.kind === "expenses") {
        const rows = await sql<Row>`
          select category, coalesce(sum(amount), 0)::text as amount, count(*)::int as entries
          from expenses
          where business_id = ${id}::uuid and spent_on between ${data.from}::date and ${data.to}::date
          group by category
          order by sum(amount) desc
        `;
        return { kind: data.kind, rows };
      }
      if (data.kind === "profit_loss") {
        const sums = await sql<Record<string, string>>`
          select
            coalesce((select sum(total) from sales where business_id = ${id}::uuid and sold_on between ${data.from}::date and ${data.to}::date), 0)::text as invoices,
            coalesce((select sum(return_value) from sale_returns where business_id = ${id}::uuid and occurred_on between ${data.from}::date and ${data.to}::date), 0)::text as returns,
            coalesce((select sum(cogs) from sales where business_id = ${id}::uuid and sold_on between ${data.from}::date and ${data.to}::date), 0)::text as cogs,
            coalesce((select sum(return_cogs) from sale_returns where business_id = ${id}::uuid and occurred_on between ${data.from}::date and ${data.to}::date), 0)::text as return_cogs,
            coalesce((select sum(amount) from expenses where business_id = ${id}::uuid and spent_on between ${data.from}::date and ${data.to}::date), 0)::text as expenses,
            coalesce((select sum(total) from purchases where business_id = ${id}::uuid and purchased_on between ${data.from}::date and ${data.to}::date), 0)::text as purchases
        `;
        const row = sums[0];
        const profit = profitAndLoss({
          invoiceTotals: Number(row.invoices),
          returnValues: Number(row.returns),
          cogs: Number(row.cogs),
          returnCogs: Number(row.return_cogs),
          expenses: Number(row.expenses),
        });
        return {
          kind: data.kind,
          rows: [
            { label: "gross_billings", amount: row.invoices },
            { label: "returns", amount: row.returns },
            { label: "net_sales", amount: String(profit.netSales) },
            { label: "cogs", amount: String(profit.cogs) },
            { label: "gross_profit", amount: String(profit.grossProfit) },
            { label: "expenses", amount: row.expenses },
            { label: "net_profit", amount: String(profit.netProfit) },
            { label: "purchases_not_profit", amount: row.purchases },
          ],
        };
      }
      if (data.kind === "inventory") {
        const rows = await sql<Row>`
          select name, unit, stock_qty::text as qty, avg_cost::text as avg_cost,
            round(stock_qty * avg_cost, 2)::text as value
          from products
          where business_id = ${id}::uuid and archived = false and stock_qty > 0
          order by round(stock_qty * avg_cost, 2) desc
        `;
        return { kind: data.kind, rows };
      }
      if (data.kind === "low_stock") {
        const rows = await sql<Row>`
          select name, unit, stock_qty::text as qty, min_stock::text as min_stock
          from products
          where business_id = ${id}::uuid and archived = false and min_stock > 0 and stock_qty <= min_stock
          order by stock_qty
        `;
        return { kind: data.kind, rows };
      }
      if (data.kind === "customer_outstanding" || data.kind === "supplier_outstanding") {
        const supplier = data.kind === "supplier_outstanding";
        const rows = supplier
          ? await sql<Row>`
              select s.name, s.phone, coalesce(sum(l.credit - l.debit), 0)::text as balance
              from suppliers s
              left join party_ledger l on l.party_id = s.id and l.party_type = 'supplier'
              where s.business_id = ${id}::uuid and s.archived = false
              group by s.id
              having coalesce(sum(l.credit - l.debit), 0) > 0
              order by sum(l.credit - l.debit) desc
            `
          : await sql<Row>`
              select c.name, c.phone, coalesce(sum(l.debit - l.credit), 0)::text as balance
              from customers c
              left join party_ledger l on l.party_id = c.id and l.party_type = 'customer'
              where c.business_id = ${id}::uuid and c.archived = false
              group by c.id
              having coalesce(sum(l.debit - l.credit), 0) > 0
              order by sum(l.debit - l.credit) desc
            `;
        return { kind: data.kind, rows };
      }
      if (data.kind === "cash_flow") {
        const rows = await sql<Row>`
          select occurred_on::text as date, direction, method, coalesce(sum(amount), 0)::text as amount
          from cash_entries
          where business_id = ${id}::uuid and occurred_on between ${data.from}::date and ${data.to}::date
          group by occurred_on, direction, method
          order by occurred_on
        `;
        return { kind: data.kind, rows };
      }
      if (data.kind === "product_performance") {
        const rows = await sql<Row>`
          select p.name,
            coalesce(sum(si.qty - si.returned_qty), 0)::text as qty,
            coalesce(sum(si.line_total * (si.qty - si.returned_qty) / nullif(si.qty, 0)), 0)::text as revenue,
            coalesce(sum(si.unit_cost * (si.qty - si.returned_qty)), 0)::text as cost
          from sale_items si
          join sales s on s.id = si.sale_id
          join products p on p.id = si.product_id
          where s.business_id = ${id}::uuid and s.sold_on between ${data.from}::date and ${data.to}::date
          group by p.name
          order by sum(si.line_total * (si.qty - si.returned_qty) / nullif(si.qty, 0)) desc nulls last
        `;
        return { kind: data.kind, rows };
      }
      throw new Error("ERR_INPUT");
    }),
  );

export const listNotifications = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => biz(input))
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await memberRole(sql, context.userId, data);
      return sql<Row>`
        select id, kind, title, body, read_at::text, created_at::text
        from notifications
        where business_id = ${data}::uuid and (user_id is null or user_id = ${context.userId})
        order by created_at desc
        limit 40
      `;
    }),
  );

export const markNotification = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    return { businessId: reqUuid(body.businessId), id: reqUuid(body.id) };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await memberRole(sql, context.userId, data.businessId);
      await sql`
        update notifications set read_at = now()
        where id = ${data.id}::uuid and business_id = ${data.businessId}::uuid and read_at is null
      `;
      return { ok: true };
    }),
  );

export const listAudit = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => biz(input))
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      const role = await memberRole(sql, context.userId, data);
      assertCan(role, "audit");
      return sql<Row>`
        select action, entity, detail, created_at::text, user_id
        from audit_log
        where business_id = ${data}::uuid
        order by created_at desc
        limit 100
      `;
    }),
  );

export const exportBusiness = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => biz(input))
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      const role = await memberRole(sql, context.userId, data);
      assertCan(role, "export");
      const [products, customers, suppliers, sales, purchases, expenses] = await Promise.all([
        sql<Row>`select id, name, sku, barcode, unit, purchase_price::text, selling_price::text, stock_qty::text, avg_cost::text, min_stock::text from products where business_id = ${data}::uuid`,
        sql<Row>`select id, name, phone, address, customer_type, credit_limit::text, notes from customers where business_id = ${data}::uuid`,
        sql<Row>`select id, name, phone, address, notes from suppliers where business_id = ${data}::uuid`,
        sql<Row>`select id, invoice_no, sold_on::text, total::text, paid::text, status from sales where business_id = ${data}::uuid`,
        sql<Row>`select id, doc_no, purchased_on::text, total::text, paid::text from purchases where business_id = ${data}::uuid`,
        sql<Row>`select category, amount::text, spent_on::text, description from expenses where business_id = ${data}::uuid`,
      ]);
      return {
        exportedAt: new Date().toISOString(),
        products,
        customers,
        suppliers,
        sales,
        purchases,
        expenses,
      };
    }),
  );

export const listTeam = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => biz(input))
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      const role = await memberRole(sql, context.userId, data);
      assertCan(role, "team");
      const members = await sql<Row>`
        select m.id, m.user_id, m.role, m.created_at::text, u.name, u.email
        from business_members m
        left join "user" u on u.id = m.user_id
        where m.business_id = ${data}::uuid
        order by m.created_at
      `;
      const invites = await sql<Row>`
        select code, role, expires_at::text, accepted_at::text
        from invites where business_id = ${data}::uuid
        order by created_at desc
        limit 20
      `;
      return { members, invites };
    }),
  );

export const createInvite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    const role = reqString(body.role, 20);
    if (role !== "manager" && role !== "cashier" && role !== "inventory") throw new Error("ERR_INPUT");
    return { businessId: reqUuid(body.businessId), role };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "team");
      const entitlement = await ownerEntitlement(sql, data.businessId);
      if (!featureAllows(entitlement, "employees")) throw new Error("ERR_PLAN");
      const count = await sql<{ n: number }>`
        select count(*)::int as n from business_members where business_id = ${data.businessId}::uuid
      `;
      if (Number(count[0]?.n ?? 0) >= entitlement.maxMembers) throw new Error("ERR_LIMIT");
      const code = crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();
      await sql`
        insert into invites (code, business_id, role, created_by, expires_at)
        values (${code}, ${data.businessId}::uuid, ${data.role}, ${context.userId}, now() + interval '7 days')
      `;
      return { code };
    }),
  );

export const acceptInvite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => reqString(asObject(input).code, 16).toUpperCase())
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const invites = await sql<{ business_id: string; role: string; expires_at: string }>`
        select business_id, role, expires_at::text
        from invites
        where code = ${data} and accepted_at is null and expires_at > now()
      `;
      const invite = invites[0];
      if (!invite) throw new Error("ERR_NOT_FOUND");
      const entitlement = await ownerEntitlement(sql, invite.business_id);
      if (!featureAllows(entitlement, "employees")) throw new Error("ERR_PLAN");
      const count = await sql<{ n: number }>`
        select count(*)::int as n from business_members where business_id = ${invite.business_id}::uuid
      `;
      if (Number(count[0]?.n ?? 0) >= entitlement.maxMembers) throw new Error("ERR_LIMIT");
      await sql`
        insert into business_members (business_id, user_id, role)
        values (${invite.business_id}::uuid, ${context.userId}, ${invite.role})
        on conflict (business_id, user_id) do nothing
      `;
      await sql`
        update invites set accepted_by = ${context.userId}, accepted_at = now() where code = ${data}
      `;
      return { businessId: invite.business_id };
    }),
  );

export const updateMember = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    const role = reqString(body.role, 20);
    if (!["manager", "cashier", "inventory"].includes(role)) throw new Error("ERR_INPUT");
    return { businessId: reqUuid(body.businessId), memberId: reqUuid(body.memberId), role };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "team");
      await sql`
        update business_members set role = ${data.role}
        where id = ${data.memberId}::uuid and business_id = ${data.businessId}::uuid and role <> 'owner'
      `;
      return { ok: true };
    }),
  );

export const removeMember = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    return { businessId: reqUuid(body.businessId), memberId: reqUuid(body.memberId) };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const role = await memberRole(sql, context.userId, data.businessId);
      assertCan(role, "team");
      await sql`
        delete from business_members
        where id = ${data.memberId}::uuid and business_id = ${data.businessId}::uuid and role <> 'owner'
      `;
      return { ok: true };
    }),
  );

export const redeemCode = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => reqString(asObject(input).code, 40).toUpperCase())
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      const rows = await sql<{ plan: PlanId; days: number }>`
        update upgrade_codes
        set redeemed_by = ${context.userId}, redeemed_at = now()
        where code = ${data} and redeemed_by is null
        returning plan, days
      `;
      if (!rows[0]) throw new Error("ERR_NOT_FOUND");
      await sql`
        insert into subscriptions (user_id, plan, status, active_until, updated_at)
        values (${context.userId}, ${rows[0].plan}, 'active', now() + make_interval(days => ${Number(rows[0].days)}), now())
        on conflict (user_id) do update set
          plan = excluded.plan, status = 'active', active_until = excluded.active_until, updated_at = now()
      `;
      return { plan: rows[0].plan };
    }),
  );

export const createSupport = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    return {
      businessId: optUuid(body.businessId),
      subject: reqString(body.subject, 140),
      body: reqString(body.body, 2000),
    };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await rateLimit(sql, context.userId);
      await sql`
        insert into support_requests (user_id, business_id, subject, body)
        values (${context.userId}, ${data.businessId}::uuid, ${data.subject}, ${data.body})
      `;
      return { ok: true };
    }),
  );

async function requireAdmin(sql: Sql, userId: string) {
  const rows = await sql`select 1 as ok from platform_admins where user_id = ${userId}`;
  if (!rows[0]) throw new Error("ERR_FORBIDDEN");
}

export const adminState = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) =>
    run(async () => {
      const sql = await database();
      const { dbSource } = await import("@/lib/db");
      const admin = await sql`select 1 as ok from platform_admins where user_id = ${context.userId}`;
      const admins = await sql<{ n: number }>`select count(*)::int as n from platform_admins`;
      if (!admin[0]) {
        return { isAdmin: false, canClaim: isBootstrapOperator(context.userId, process.env.SBM_INITIAL_ADMIN_ID) && admins[0]?.n === 0, health: null, users: [], businesses: [], support: [], plans: [] };
      }
      const [users, businesses, support, plans, counts] = await Promise.all([
        sql<Row>`
          select u.id, u.name, u.email, u."emailVerified" as email_verified, u."createdAt"::text as created_at,
            s.plan, s.status, s.trial_ends_at::text, s.active_until::text
          from "user" u
          left join subscriptions s on s.user_id = u.id
          order by u."createdAt" desc
          limit 100
        `,
        sql<Row>`
          select b.id, b.name, b.city, b.owner_user_id, b.created_at::text,
            (select count(*)::int from products p where p.business_id = b.id) as products,
            (select count(*)::int from sales s where s.business_id = b.id) as sales
          from businesses b
          order by b.created_at desc
          limit 100
        `,
        sql<Row>`
          select id, user_id, subject, body, status, created_at::text
          from support_requests order by created_at desc limit 50
        `,
        loadPlans(sql),
        sql<{ users: number; businesses: number; sales: number }>`
          select
            (select count(*)::int from "user") as users,
            (select count(*)::int from businesses) as businesses,
            (select count(*)::int from sales) as sales
        `,
      ]);
      return {
        isAdmin: true,
        canClaim: false,
        health: { db: dbSource === "neon" ? "PostgreSQL" : "PGlite", ...counts[0], serverTime: new Date().toISOString() },
        users,
        businesses,
        support,
        plans,
      };
    }),
  );

export const claimAdmin = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) =>
    run(async () => {
      if (!isBootstrapOperator(context.userId, process.env.SBM_INITIAL_ADMIN_ID)) {
        throw new Error("ERR_FORBIDDEN");
      }
      const sql = await database();
      const rows = await sql`
        insert into platform_admins (user_id)
        select ${context.userId}
        where not exists (select 1 from platform_admins)
        returning user_id
      `;
      if (!rows[0]) throw new Error("ERR_FORBIDDEN");
      return { ok: true };
    }),
  );

export const adminSetPlan = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    const plan = reqString(body.plan, 10);
    if (plan !== "free" && plan !== "basic" && plan !== "pro") throw new Error("ERR_INPUT");
    const days = Number(body.days ?? 30);
    if (!Number.isFinite(days) || days < 0 || days > 3650) throw new Error("ERR_INPUT");
    return { userId: reqString(body.userId, 80), plan, days };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await requireAdmin(sql, context.userId);
      if (data.days === 0) {
        await sql`
          insert into subscriptions (user_id, plan, status, active_until, trial_ends_at, updated_at)
          values (${data.userId}, 'free', 'expired', null, now(), now())
          on conflict (user_id) do update set plan = 'free', status = 'expired', active_until = null, trial_ends_at = now(), updated_at = now()
        `;
      } else {
        await sql`
          insert into subscriptions (user_id, plan, status, active_until, updated_at)
          values (${data.userId}, ${data.plan}, 'active', now() + make_interval(days => ${data.days}), now())
          on conflict (user_id) do update set
            plan = excluded.plan, status = 'active', active_until = excluded.active_until, updated_at = now()
        `;
      }
      return { ok: true };
    }),
  );

export const adminApplyPlans = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const mode = asObject(input).mode;
    if (mode !== "recommended" && mode !== "open") throw new Error("ERR_INPUT");
    return mode;
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await requireAdmin(sql, context.userId);
      const next = data === "recommended" ? RECOMMENDED_PLANS : FALLBACK_PLANS;
      for (const plan of next) {
        await sql`
          update plan_config set
            max_businesses = ${plan.max_businesses},
            max_products = ${plan.max_products},
            max_members = ${plan.max_members},
            price_pkr = ${plan.price_pkr},
            features = ${JSON.stringify(plan.features)}::jsonb
          where plan = ${plan.plan}
        `;
      }
      return { ok: true };
    }),
  );

export const adminCreateCode = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const body = asObject(input);
    const plan = reqString(body.plan, 10);
    if (plan !== "basic" && plan !== "pro") throw new Error("ERR_INPUT");
    const days = Number(body.days ?? 30);
    if (!Number.isFinite(days) || days < 1 || days > 3650) throw new Error("ERR_INPUT");
    return { plan, days };
  })
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await requireAdmin(sql, context.userId);
      const code = `SBM-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      await sql`
        insert into upgrade_codes (code, plan, days, created_by) values (${code}, ${data.plan}, ${data.days}, ${context.userId})
      `;
      return { code };
    }),
  );

export const adminCloseSupport = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => reqUuid(asObject(input).id))
  .handler(async ({ context, data }) =>
    run(async () => {
      const sql = await database();
      await requireAdmin(sql, context.userId);
      await sql`update support_requests set status = 'closed' where id = ${data}::uuid`;
      return { ok: true };
    }),
  );
