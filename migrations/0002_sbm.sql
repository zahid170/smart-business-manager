-- Smart Business Manager ledger.
-- Authorization is enforced in server functions (membership + role) because the
-- app connects as the database owner. Pooled Postgres does not keep a session
-- variable, so row-level policies that depend on SET app.user_id would be
-- unreliable. Public has no grants. Financial postings below are the source
-- of truth and run as one statement so a failure rolls everything back.

revoke all on schema public from public;

create table if not exists businesses (
  id uuid primary key default gen_random_uuid(),
  owner_user_id text not null,
  name text not null,
  phone text not null default '',
  address text not null default '',
  city text not null default '',
  ntn text not null default '',
  logo_data text,
  currency text not null default 'PKR',
  language text not null default 'en',
  allow_negative_stock boolean not null default false,
  invoice_prefix text not null default 'INV',
  payment_methods jsonb not null default '["cash","bank","jazzcash","easypaisa","other"]'::jsonb,
  notify_sales boolean not null default true,
  notify_low_stock boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists business_members (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  user_id text not null,
  role text not null check (role in ('owner', 'manager', 'cashier', 'inventory')),
  created_at timestamptz not null default now(),
  unique (business_id, user_id)
);
create index if not exists business_members_user_idx on business_members (user_id);

create table if not exists categories (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  name text not null,
  unique (business_id, name)
);

create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  category_id uuid references categories(id) on delete set null,
  name text not null,
  name_ur text not null default '',
  sku text not null default '',
  barcode text not null default '',
  description text not null default '',
  unit text not null default 'pcs',
  purchase_price numeric(14,2) not null default 0,
  selling_price numeric(14,2) not null default 0,
  stock_qty numeric(14,3) not null default 0,
  min_stock numeric(14,3) not null default 0,
  avg_cost numeric(16,4) not null default 0,
  image_data text,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists products_biz_idx on products (business_id, archived);
create unique index if not exists products_barcode_uidx on products (business_id, barcode) where barcode <> '';
create unique index if not exists products_sku_uidx on products (business_id, sku) where sku <> '';

create table if not exists stock_movements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  product_id uuid not null references products(id) on delete cascade,
  qty_delta numeric(14,3) not null,
  unit_cost numeric(16,4) not null default 0,
  movement_type text not null,
  ref_type text not null default '',
  ref_id uuid,
  note text not null default '',
  created_by text not null,
  created_at timestamptz not null default now()
);
create index if not exists stock_movements_prod_idx on stock_movements (product_id, created_at desc);

create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  name text not null,
  phone text not null default '',
  address text not null default '',
  customer_type text not null default 'retail',
  credit_limit numeric(14,2),
  notes text not null default '',
  archived boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists customers_biz_idx on customers (business_id, name);

create table if not exists suppliers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  name text not null,
  phone text not null default '',
  address text not null default '',
  notes text not null default '',
  archived boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists suppliers_biz_idx on suppliers (business_id, name);

create table if not exists sales (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  customer_id uuid references customers(id),
  invoice_no text not null,
  client_uuid text,
  sold_on date not null,
  subtotal numeric(14,2) not null,
  discount numeric(14,2) not null default 0,
  total numeric(14,2) not null,
  paid numeric(14,2) not null default 0,
  cogs numeric(14,2) not null default 0,
  payment_method text not null default 'cash',
  status text not null check (status in ('paid', 'partial', 'credit')),
  notes text not null default '',
  created_by text not null,
  created_at timestamptz not null default now(),
  unique (business_id, invoice_no)
);
create unique index if not exists sales_client_uidx on sales (business_id, client_uuid) where client_uuid is not null;
create index if not exists sales_biz_date_idx on sales (business_id, sold_on desc);

create table if not exists sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales(id) on delete cascade,
  business_id uuid not null,
  product_id uuid not null references products(id),
  qty numeric(14,3) not null,
  unit_price numeric(14,2) not null,
  unit_cost numeric(16,4) not null,
  line_discount numeric(14,2) not null default 0,
  line_total numeric(14,2) not null,
  returned_qty numeric(14,3) not null default 0
);
create index if not exists sale_items_sale_idx on sale_items (sale_id);

create table if not exists sale_returns (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  sale_id uuid not null references sales(id),
  refund_amount numeric(14,2) not null,
  return_value numeric(14,2) not null,
  return_cogs numeric(14,2) not null,
  method text not null,
  occurred_on date not null,
  note text not null default '',
  created_by text not null,
  created_at timestamptz not null default now()
);
create index if not exists sale_returns_biz_idx on sale_returns (business_id, occurred_on);

create table if not exists sale_return_items (
  id uuid primary key default gen_random_uuid(),
  return_id uuid not null references sale_returns(id) on delete cascade,
  sale_item_id uuid not null,
  qty numeric(14,3) not null,
  unit_cost numeric(16,4) not null,
  value numeric(14,2) not null
);

create table if not exists purchases (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  supplier_id uuid references suppliers(id),
  doc_no text not null,
  client_uuid text,
  purchased_on date not null,
  due_on date,
  subtotal numeric(14,2) not null,
  discount numeric(14,2) not null default 0,
  total numeric(14,2) not null,
  paid numeric(14,2) not null default 0,
  payment_method text not null default 'cash',
  notes text not null default '',
  created_by text not null,
  created_at timestamptz not null default now(),
  unique (business_id, doc_no)
);
create unique index if not exists purchases_client_uidx on purchases (business_id, client_uuid) where client_uuid is not null;
create index if not exists purchases_biz_date_idx on purchases (business_id, purchased_on desc);

create table if not exists purchase_items (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references purchases(id) on delete cascade,
  business_id uuid not null,
  product_id uuid not null references products(id),
  qty numeric(14,3) not null,
  unit_cost numeric(16,4) not null,
  line_total numeric(14,2) not null,
  returned_qty numeric(14,3) not null default 0
);

create table if not exists purchase_returns (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  purchase_id uuid not null references purchases(id),
  refund_amount numeric(14,2) not null,
  return_value numeric(14,2) not null,
  method text not null,
  occurred_on date not null,
  note text not null default '',
  created_by text not null,
  created_at timestamptz not null default now()
);

create table if not exists purchase_return_items (
  id uuid primary key default gen_random_uuid(),
  return_id uuid not null references purchase_returns(id) on delete cascade,
  purchase_item_id uuid not null,
  qty numeric(14,3) not null,
  value numeric(14,2) not null
);

create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  party_type text not null check (party_type in ('customer', 'supplier')),
  party_id uuid not null,
  amount numeric(14,2) not null check (amount > 0),
  method text not null,
  paid_on date not null,
  sale_id uuid,
  purchase_id uuid,
  note text not null default '',
  client_uuid text,
  created_by text not null,
  created_at timestamptz not null default now()
);
create unique index if not exists payments_client_uidx on payments (business_id, client_uuid) where client_uuid is not null;
create index if not exists payments_party_idx on payments (business_id, party_type, party_id);

create table if not exists party_ledger (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  party_type text not null check (party_type in ('customer', 'supplier')),
  party_id uuid not null,
  entry_type text not null,
  ref_id uuid,
  debit numeric(14,2) not null default 0,
  credit numeric(14,2) not null default 0,
  occurred_on date not null,
  note text not null default '',
  created_by text not null,
  created_at timestamptz not null default now()
);
create index if not exists party_ledger_party_idx on party_ledger (business_id, party_type, party_id, occurred_on);

create table if not exists cash_entries (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  direction text not null check (direction in ('in', 'out')),
  amount numeric(14,2) not null check (amount >= 0),
  method text not null,
  source_type text not null,
  source_id uuid,
  occurred_on date not null,
  note text not null default '',
  created_by text not null,
  created_at timestamptz not null default now()
);
create index if not exists cash_entries_biz_idx on cash_entries (business_id, occurred_on);

create table if not exists expenses (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  category text not null,
  amount numeric(14,2) not null check (amount > 0),
  spent_on date not null,
  description text not null default '',
  receipt_data text,
  payment_method text not null default 'cash',
  created_by text not null,
  created_at timestamptz not null default now()
);
create index if not exists expenses_biz_idx on expenses (business_id, spent_on desc);

create table if not exists audit_log (
  id uuid primary key default gen_random_uuid(),
  business_id uuid,
  user_id text not null,
  action text not null,
  entity text not null,
  entity_id text,
  detail text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists audit_biz_idx on audit_log (business_id, created_at desc);

create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  user_id text,
  kind text not null,
  title text not null,
  body text not null,
  ref_id uuid,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_biz_idx on notifications (business_id, created_at desc);

create table if not exists doc_counters (
  business_id uuid not null references businesses(id) on delete cascade,
  doc_type text not null,
  next_no integer not null,
  primary key (business_id, doc_type)
);

create table if not exists invites (
  code text primary key,
  business_id uuid not null references businesses(id) on delete cascade,
  role text not null check (role in ('manager', 'cashier', 'inventory')),
  created_by text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_by text,
  accepted_at timestamptz
);

create table if not exists subscriptions (
  user_id text primary key,
  plan text not null default 'free' check (plan in ('free', 'basic', 'pro')),
  status text not null default 'trial',
  trial_ends_at timestamptz,
  active_until timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists plan_config (
  plan text primary key check (plan in ('free', 'basic', 'pro')),
  max_businesses integer not null,
  max_products integer not null,
  max_members integer not null,
  price_pkr numeric(14,2) not null,
  features jsonb not null
);

create table if not exists upgrade_codes (
  code text primary key,
  plan text not null check (plan in ('basic', 'pro')),
  days integer not null check (days > 0),
  redeemed_by text,
  redeemed_at timestamptz,
  created_by text not null,
  created_at timestamptz not null default now()
);

create table if not exists platform_admins (
  user_id text primary key,
  created_at timestamptz not null default now()
);

create table if not exists support_requests (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  business_id uuid,
  subject text not null,
  body text not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now()
);

create table if not exists user_prefs (
  user_id text primary key,
  language text not null default 'en' check (language in ('en', 'ur'))
);

create table if not exists rate_buckets (
  user_id text not null,
  bucket text not null,
  window_start timestamptz not null,
  hits integer not null,
  primary key (user_id, bucket)
);

insert into plan_config (plan, max_businesses, max_products, max_members, price_pkr, features) values
  ('free', 1, 100, 3, 0, '{"udhaar":true,"expenses":true,"suppliers":true,"purchases":true,"employees":true,"advancedReports":true,"pdf":true}'::jsonb),
  ('basic', 2, 2000, 8, 1500, '{"udhaar":true,"expenses":true,"suppliers":true,"purchases":true,"employees":true,"advancedReports":true,"pdf":true}'::jsonb),
  ('pro', 8, 50000, 40, 4000, '{"udhaar":true,"expenses":true,"suppliers":true,"purchases":true,"employees":true,"advancedReports":true,"pdf":true}'::jsonb)
on conflict (plan) do nothing;

create or replace function sbm_assert_role(p_user text, p_business uuid, p_roles text[])
returns text
language plpgsql
set search_path = public
as $$
declare
  v_role text;
begin
  select role into v_role from business_members
  where user_id = p_user and business_id = p_business;
  if v_role is null or not (v_role = any (p_roles)) then
    raise exception 'ERR_FORBIDDEN';
  end if;
  return v_role;
end;
$$;

create or replace function sbm_audit(
  p_business uuid, p_user text, p_action text, p_entity text, p_id text, p_detail text
) returns void
language sql
set search_path = public
as $$
  insert into audit_log (business_id, user_id, action, entity, entity_id, detail)
  values (p_business, p_user, p_action, p_entity, p_id, coalesce(p_detail, ''));
$$;

create or replace function sbm_next_doc(p_business uuid, p_type text, p_prefix text)
returns text
language plpgsql
set search_path = public
as $$
declare
  v_next integer;
begin
  insert into doc_counters as c (business_id, doc_type, next_no)
  values (p_business, p_type, 2)
  on conflict (business_id, doc_type) do update set next_no = c.next_no + 1
  returning next_no into v_next;
  return p_prefix || '-' || lpad((v_next - 1)::text, 4, '0');
end;
$$;

create or replace function sbm_num(p text)
returns numeric
language plpgsql
set search_path = public
as $$
begin
  if p is null or btrim(p) = '' then
    return 0;
  end if;
  return p::numeric;
exception when others then
  raise exception 'ERR_INPUT';
end;
$$;

create or replace function sbm_date(p text, p_fallback date)
returns date
language plpgsql
set search_path = public
as $$
begin
  if p is null or btrim(p) = '' then
    return p_fallback;
  end if;
  return p::date;
exception when others then
  raise exception 'ERR_DATE';
end;
$$;

create or replace function sbm_party_balance(p_business uuid, p_type text, p_party uuid)
returns numeric
language sql
stable
set search_path = public
as $$
  select coalesce(sum(case when p_type = 'customer' then debit - credit else credit - debit end), 0)
  from party_ledger
  where business_id = p_business and party_type = p_type and party_id = p_party;
$$;

create or replace function sbm_notify_low_stock(p_business uuid, p_product uuid)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_name text;
  v_stock numeric;
  v_min numeric;
  v_on boolean;
begin
  select notify_low_stock into v_on from businesses where id = p_business;
  if v_on is not true then
    return;
  end if;
  select name, stock_qty, min_stock into v_name, v_stock, v_min
  from products where id = p_product and business_id = p_business and archived = false;
  if v_name is null or v_min <= 0 or v_stock > v_min then
    return;
  end if;
  if exists (
    select 1 from notifications
    where business_id = p_business and kind = 'low_stock' and ref_id = p_product and read_at is null
  ) then
    return;
  end if;
  insert into notifications (business_id, kind, title, body, ref_id)
  values (p_business, 'low_stock', v_name, v_stock::text, p_product);
end;
$$;

create or replace function sbm_guard_stock()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_allow boolean;
begin
  select allow_negative_stock into v_allow from businesses where id = new.business_id;
  if coalesce(v_allow, false) = false and new.stock_qty < 0 then
    raise exception 'ERR_STOCK:%', new.name;
  end if;
  return new;
end;
$$;

drop trigger if exists products_stock_guard on products;
create trigger products_stock_guard
before insert or update of stock_qty on products
for each row execute function sbm_guard_stock();

create or replace function sbm_post_sale(p_user text, p_business uuid, p_payload jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_role text;
  v_client text;
  v_existing uuid;
  v_customer uuid;
  v_discount numeric(14,2);
  v_paid numeric(14,2);
  v_method text;
  v_notes text;
  v_date date;
  v_today date;
  r record;
  v_pid uuid;
  v_qty numeric(14,3);
  v_price numeric(14,2);
  v_line_off numeric(14,2);
  v_name text;
  v_stock numeric(14,3);
  v_avg numeric(16,4);
  v_archived boolean;
  v_line numeric(14,2);
  v_cogs_line numeric(14,2);
  v_subtotal numeric(14,2) := 0;
  v_cogs numeric(14,2) := 0;
  v_total numeric(14,2);
  v_sale uuid := gen_random_uuid();
  v_invoice text;
  v_prefix text;
  v_outstanding numeric(14,2);
  v_limit numeric(14,2);
  v_balance numeric(14,2);
  v_status text;
  v_allow_credit boolean;
  v_override boolean;
  v_count integer := 0;
  v_notify boolean;
begin
  v_role := sbm_assert_role(p_user, p_business, array['owner', 'manager', 'cashier']);
  v_today := (current_timestamp at time zone 'Asia/Karachi')::date;
  v_client := nullif(btrim(coalesce(p_payload->>'client_uuid', '')), '');
  if v_client is not null then
    select id into v_existing from sales where business_id = p_business and client_uuid = v_client;
    if v_existing is not null then
      return jsonb_build_object('ok', true, 'sale_id', v_existing, 'duplicate', true);
    end if;
  end if;

  if p_payload->>'customer_id' is null or btrim(p_payload->>'customer_id') = '' then
    v_customer := null;
  else
    v_customer := (p_payload->>'customer_id')::uuid;
    if not exists (
      select 1 from customers where id = v_customer and business_id = p_business and archived = false
    ) then
      raise exception 'ERR_CUSTOMER';
    end if;
  end if;

  v_discount := round(sbm_num(p_payload->>'discount'), 2);
  v_paid := round(sbm_num(p_payload->>'paid'), 2);
  v_method := coalesce(nullif(btrim(coalesce(p_payload->>'payment_method', '')), ''), 'cash');
  v_notes := left(coalesce(p_payload->>'notes', ''), 500);
  v_date := sbm_date(p_payload->>'sold_on', v_today);
  v_allow_credit := coalesce(p_payload->>'allow_credit', 'false') = 'true';
  v_override := coalesce(p_payload->>'override_credit', 'false') = 'true';
  if v_discount < 0 or v_paid < 0 then
    raise exception 'ERR_INPUT';
  end if;

  perform 1 from products
  where business_id = p_business
    and id in (
      select distinct (e->>'product_id')::uuid
      from jsonb_array_elements(coalesce(p_payload->'items', '[]'::jsonb)) e
    )
  order by id
  for update;

  begin
    for r in
      select value as item from jsonb_array_elements(coalesce(p_payload->'items', '[]'::jsonb))
    loop
      v_count := v_count + 1;
      if v_count > 100 then
        raise exception 'ERR_ITEMS';
      end if;
      v_pid := (r.item->>'product_id')::uuid;
      v_qty := round(sbm_num(r.item->>'qty'), 3);
      v_price := round(sbm_num(r.item->>'unit_price'), 2);
      v_line_off := round(sbm_num(r.item->>'line_discount'), 2);
      if v_qty <= 0 or v_qty > 1000000 or v_price < 0 or v_line_off < 0 then
        raise exception 'ERR_QTY';
      end if;
      select name, stock_qty, avg_cost, archived
        into v_name, v_stock, v_avg, v_archived
      from products where id = v_pid and business_id = p_business;
      if v_name is null or v_archived then
        raise exception 'ERR_PRODUCT';
      end if;
      v_line := round(round(v_qty * v_price, 2) - v_line_off, 2);
      if v_line < 0 then
        raise exception 'ERR_DISCOUNT';
      end if;
      v_cogs_line := round(v_qty * v_avg, 2);
      update products
        set stock_qty = round(stock_qty - v_qty, 3), updated_at = now()
      where id = v_pid;
      insert into sale_items (
        sale_id, business_id, product_id, qty, unit_price, unit_cost, line_discount, line_total
      ) values (
        v_sale, p_business, v_pid, v_qty, v_price, v_avg, v_line_off, v_line
      );
      insert into stock_movements (
        business_id, product_id, qty_delta, unit_cost, movement_type, ref_type, ref_id, created_by
      ) values (
        p_business, v_pid, -v_qty, v_avg, 'sale', 'sale', v_sale, p_user
      );
      perform sbm_notify_low_stock(p_business, v_pid);
      v_subtotal := v_subtotal + v_line;
      v_cogs := v_cogs + v_cogs_line;
    end loop;

    if v_count = 0 then
      raise exception 'ERR_ITEMS';
    end if;
    if v_discount > v_subtotal then
      raise exception 'ERR_DISCOUNT';
    end if;
    v_total := round(v_subtotal - v_discount, 2);
    if v_paid > v_total then
      raise exception 'ERR_PAID';
    end if;
    v_outstanding := round(v_total - v_paid, 2);
    if v_outstanding > 0 and v_customer is null then
      raise exception 'ERR_CUSTOMER';
    end if;
    if v_outstanding > 0 and not v_allow_credit then
      raise exception 'ERR_PLAN';
    end if;

    if v_customer is not null and v_outstanding > 0 then
      select credit_limit into v_limit from customers where id = v_customer;
      if v_limit is not null then
        v_balance := sbm_party_balance(p_business, 'customer', v_customer);
        if v_balance + v_outstanding > v_limit and not (v_override and v_role in ('owner', 'manager')) then
          raise exception 'ERR_CREDIT_LIMIT';
        end if;
      end if;
    end if;

    if v_outstanding = 0 then
      v_status := 'paid';
    elsif v_paid = 0 then
      v_status := 'credit';
    else
      v_status := 'partial';
    end if;

    select invoice_prefix into v_prefix from businesses where id = p_business;
    v_invoice := sbm_next_doc(p_business, 'sale', coalesce(nullif(v_prefix, ''), 'INV'));

    insert into sales (
      id, business_id, customer_id, invoice_no, client_uuid, sold_on, subtotal, discount,
      total, paid, cogs, payment_method, status, notes, created_by
    ) values (
      v_sale, p_business, v_customer, v_invoice, v_client, v_date, v_subtotal, v_discount,
      v_total, v_paid, v_cogs, left(v_method, 40), v_status, v_notes, p_user
    );

    if v_outstanding > 0 then
      insert into party_ledger (
        business_id, party_type, party_id, entry_type, ref_id, debit, credit, occurred_on, note, created_by
      ) values (
        p_business, 'customer', v_customer, 'sale', v_sale, v_outstanding, 0, v_date, v_invoice, p_user
      );
    end if;
    if v_paid > 0 then
      insert into cash_entries (
        business_id, direction, amount, method, source_type, source_id, occurred_on, note, created_by
      ) values (
        p_business, 'in', v_paid, left(v_method, 40), 'sale', v_sale, v_date, v_invoice, p_user
      );
    end if;

    perform sbm_audit(p_business, p_user, 'sale', 'sale', v_sale::text, v_invoice || ' ' || v_total::text);
    select notify_sales into v_notify from businesses where id = p_business;
    if v_notify then
      insert into notifications (business_id, kind, title, body, ref_id)
      values (p_business, 'sale', v_invoice, v_total::text, v_sale);
    end if;

    return jsonb_build_object(
      'ok', true,
      'sale_id', v_sale,
      'invoice_no', v_invoice,
      'total', v_total,
      'paid', v_paid,
      'outstanding', v_outstanding,
      'duplicate', false
    );
  exception
    when unique_violation then
      if v_client is not null then
        select id into v_existing from sales where business_id = p_business and client_uuid = v_client;
        if v_existing is not null then
          return jsonb_build_object('ok', true, 'sale_id', v_existing, 'duplicate', true);
        end if;
      end if;
      raise;
  end;
end;
$$;
