-- Posting functions. sbm_post_sale replaces the draft in 0002 so the sale
-- header is inserted before its lines (foreign key) and stock moves only after
-- the totals are valid.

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
  v_lines jsonb := '[]'::jsonb;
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
    perform 1 from customers where id = v_customer and business_id = p_business and archived = false;
    if not found then
      raise exception 'ERR_CUSTOMER';
    end if;
  end if;

  v_discount := round(sbm_num(p_payload->>'discount'), 2);
  v_paid := round(sbm_num(p_payload->>'paid'), 2);
  v_method := left(coalesce(nullif(btrim(coalesce(p_payload->>'payment_method', '')), ''), 'cash'), 40);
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
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'product_id', v_pid, 'qty', v_qty, 'unit_price', v_price, 'line_discount', v_line_off,
      'line_total', v_line, 'unit_cost', v_avg, 'cogs', v_cogs_line
    ));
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

  begin
    select invoice_prefix into v_prefix from businesses where id = p_business;
    v_invoice := sbm_next_doc(p_business, 'sale', coalesce(nullif(v_prefix, ''), 'INV'));
    insert into sales (
      id, business_id, customer_id, invoice_no, client_uuid, sold_on, subtotal, discount,
      total, paid, cogs, payment_method, status, notes, created_by
    ) values (
      v_sale, p_business, v_customer, v_invoice, v_client, v_date, v_subtotal, v_discount,
      v_total, v_paid, v_cogs, v_method, v_status, v_notes, p_user
    );

    for r in select value as item from jsonb_array_elements(v_lines) loop
      v_pid := (r.item->>'product_id')::uuid;
      v_qty := sbm_num(r.item->>'qty');
      v_avg := sbm_num(r.item->>'unit_cost');
      update products
        set stock_qty = round(stock_qty - v_qty, 3), updated_at = now()
      where id = v_pid and business_id = p_business;
      insert into sale_items (
        sale_id, business_id, product_id, qty, unit_price, unit_cost, line_discount, line_total
      ) values (
        v_sale, p_business, v_pid, v_qty, sbm_num(r.item->>'unit_price'), v_avg,
        sbm_num(r.item->>'line_discount'), sbm_num(r.item->>'line_total')
      );
      insert into stock_movements (
        business_id, product_id, qty_delta, unit_cost, movement_type, ref_type, ref_id, created_by
      ) values (
        p_business, v_pid, -v_qty, v_avg, 'sale', 'sale', v_sale, p_user
      );
      perform sbm_notify_low_stock(p_business, v_pid);
    end loop;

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
        p_business, 'in', v_paid, v_method, 'sale', v_sale, v_date, v_invoice, p_user
      );
    end if;
    perform sbm_audit(p_business, p_user, 'sale', 'sale', v_sale::text, v_invoice || ' ' || v_total::text);
    select notify_sales into v_notify from businesses where id = p_business;
    if v_notify then
      insert into notifications (business_id, kind, title, body, ref_id)
      values (p_business, 'sale', v_invoice, v_total::text, v_sale);
    end if;
    return jsonb_build_object(
      'ok', true, 'sale_id', v_sale, 'invoice_no', v_invoice, 'total', v_total,
      'paid', v_paid, 'outstanding', v_outstanding, 'cogs', v_cogs, 'duplicate', false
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

create or replace function sbm_post_sale_return(p_user text, p_business uuid, p_payload jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_role text;
  v_sale uuid;
  v_customer uuid;
  v_subtotal numeric(14,2);
  v_discount numeric(14,2);
  v_date date;
  v_today date;
  v_refund numeric(14,2);
  v_method text;
  v_note text;
  r record;
  v_item uuid;
  v_qty numeric(14,3);
  v_sold numeric(14,3);
  v_returned numeric(14,3);
  v_line numeric(14,2);
  v_unit_cost numeric(16,4);
  v_pid uuid;
  v_stock numeric(14,3);
  v_avg numeric(16,4);
  v_share numeric(14,2);
  v_value numeric(14,2);
  v_cogs numeric(14,2);
  v_total_value numeric(14,2) := 0;
  v_total_cogs numeric(14,2) := 0;
  v_count integer := 0;
  v_return uuid := gen_random_uuid();
  v_reduction numeric(14,2);
  v_balance numeric(14,2);
  v_lines jsonb := '[]'::jsonb;
  v_new_avg numeric(16,4);
begin
  v_role := sbm_assert_role(p_user, p_business, array['owner', 'manager', 'cashier']);
  v_today := (current_timestamp at time zone 'Asia/Karachi')::date;
  v_sale := (p_payload->>'sale_id')::uuid;
  select customer_id, subtotal, discount into v_customer, v_subtotal, v_discount
  from sales where id = v_sale and business_id = p_business for update;
  if v_subtotal is null then
    raise exception 'ERR_NOT_FOUND';
  end if;
  v_refund := round(sbm_num(p_payload->>'refund_amount'), 2);
  v_method := left(coalesce(nullif(btrim(coalesce(p_payload->>'method', '')), ''), 'cash'), 40);
  v_note := left(coalesce(p_payload->>'note', ''), 500);
  v_date := sbm_date(p_payload->>'occurred_on', v_today);
  if v_refund < 0 then
    raise exception 'ERR_INPUT';
  end if;

  for r in select value as item from jsonb_array_elements(coalesce(p_payload->'items', '[]'::jsonb)) loop
    v_count := v_count + 1;
    v_item := (r.item->>'sale_item_id')::uuid;
    v_qty := round(sbm_num(r.item->>'qty'), 3);
    select qty, returned_qty, line_total, unit_cost, product_id
      into v_sold, v_returned, v_line, v_unit_cost, v_pid
    from sale_items where id = v_item and sale_id = v_sale and business_id = p_business for update;
    if v_sold is null or v_qty <= 0 or v_qty > v_sold - v_returned then
      raise exception 'ERR_QTY';
    end if;
    v_share := case when v_subtotal = 0 then 0 else round(v_line / v_subtotal * v_discount, 2) end;
    v_value := round((v_line - v_share) * v_qty / v_sold, 2);
    v_cogs := round(v_unit_cost * v_qty, 2);
    if v_value < 0 then
      raise exception 'ERR_INPUT';
    end if;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'sale_item_id', v_item, 'qty', v_qty, 'unit_cost', v_unit_cost,
      'value', v_value, 'cogs', v_cogs, 'product_id', v_pid
    ));
    v_total_value := v_total_value + v_value;
    v_total_cogs := v_total_cogs + v_cogs;
  end loop;
  if v_count = 0 then
    raise exception 'ERR_ITEMS';
  end if;
  v_total_value := round(v_total_value, 2);
  v_total_cogs := round(v_total_cogs, 2);
  if v_refund > v_total_value then
    raise exception 'ERR_REFUND';
  end if;
  v_reduction := round(v_total_value - v_refund, 2);
  if v_customer is null and v_reduction <> 0 then
    raise exception 'ERR_REFUND';
  end if;
  if v_customer is not null and v_reduction > 0 then
    v_balance := sbm_party_balance(p_business, 'customer', v_customer);
    if v_reduction > v_balance then
      raise exception 'ERR_REFUND';
    end if;
  end if;

  insert into sale_returns (
    id, business_id, sale_id, refund_amount, return_value, return_cogs, method, occurred_on, note, created_by
  ) values (
    v_return, p_business, v_sale, v_refund, v_total_value, v_total_cogs, v_method, v_date, v_note, p_user
  );

  for r in select value as item from jsonb_array_elements(v_lines) loop
    v_item := (r.item->>'sale_item_id')::uuid;
    v_pid := (r.item->>'product_id')::uuid;
    v_qty := sbm_num(r.item->>'qty');
    v_cogs := sbm_num(r.item->>'cogs');
    v_unit_cost := sbm_num(r.item->>'unit_cost');
    v_value := sbm_num(r.item->>'value');
    update sale_items set returned_qty = round(returned_qty + v_qty, 3) where id = v_item;
    select stock_qty, avg_cost into v_stock, v_avg from products where id = v_pid for update;
    if v_stock <= 0 then
      v_new_avg := round(v_cogs / v_qty, 4);
    else
      v_new_avg := round((v_stock * v_avg + v_cogs) / (v_stock + v_qty), 4);
    end if;
    update products
      set stock_qty = round(stock_qty + v_qty, 3), avg_cost = v_new_avg, updated_at = now()
    where id = v_pid;
    insert into sale_return_items (return_id, sale_item_id, qty, unit_cost, value)
    values (v_return, v_item, v_qty, v_unit_cost, v_value);
    insert into stock_movements (
      business_id, product_id, qty_delta, unit_cost, movement_type, ref_type, ref_id, created_by
    ) values (
      p_business, v_pid, v_qty, v_unit_cost, 'sale_return', 'sale_return', v_return, p_user
    );
  end loop;

  if v_reduction > 0 then
    insert into party_ledger (
      business_id, party_type, party_id, entry_type, ref_id, debit, credit, occurred_on, note, created_by
    ) values (
      p_business, 'customer', v_customer, 'sale_return', v_return, 0, v_reduction, v_date, v_note, p_user
    );
  end if;
  if v_refund > 0 then
    insert into cash_entries (
      business_id, direction, amount, method, source_type, source_id, occurred_on, note, created_by
    ) values (
      p_business, 'out', v_refund, v_method, 'sale_refund', v_return, v_date, v_note, p_user
    );
  end if;
  perform sbm_audit(p_business, p_user, 'sale_return', 'sale', v_sale::text, v_total_value::text);
  return jsonb_build_object('ok', true, 'return_id', v_return, 'return_value', v_total_value, 'refund', v_refund);
end;
$$;

create or replace function sbm_post_purchase(p_user text, p_business uuid, p_payload jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_role text;
  v_client text;
  v_existing uuid;
  v_supplier uuid;
  v_discount numeric(14,2);
  v_paid numeric(14,2);
  v_method text;
  v_notes text;
  v_date date;
  v_due date;
  v_today date;
  r record;
  v_pid uuid;
  v_qty numeric(14,3);
  v_cost numeric(16,4);
  v_name text;
  v_archived boolean;
  v_gross numeric(14,2);
  v_sub numeric(14,2) := 0;
  v_count integer := 0;
  v_lines jsonb := '[]'::jsonb;
  v_total numeric(14,2);
  v_owe numeric(14,2);
  v_purchase uuid := gen_random_uuid();
  v_doc text;
  v_i integer := 0;
  v_used numeric(14,2) := 0;
  v_alloc numeric(14,2);
  v_net numeric(14,2);
  v_stock numeric(14,3);
  v_avg numeric(16,4);
  v_new_avg numeric(16,4);
  v_unit numeric(16,4);
  v_allow boolean;
begin
  v_role := sbm_assert_role(p_user, p_business, array['owner', 'manager', 'inventory']);
  v_today := (current_timestamp at time zone 'Asia/Karachi')::date;
  v_allow := coalesce(p_payload->>'allow_purchase', 'false') = 'true';
  if not v_allow then
    raise exception 'ERR_PLAN';
  end if;
  v_client := nullif(btrim(coalesce(p_payload->>'client_uuid', '')), '');
  if v_client is not null then
    select id into v_existing from purchases where business_id = p_business and client_uuid = v_client;
    if v_existing is not null then
      return jsonb_build_object('ok', true, 'purchase_id', v_existing, 'duplicate', true);
    end if;
  end if;
  if p_payload->>'supplier_id' is null or btrim(p_payload->>'supplier_id') = '' then
    v_supplier := null;
  else
    v_supplier := (p_payload->>'supplier_id')::uuid;
    perform 1 from suppliers where id = v_supplier and business_id = p_business and archived = false;
    if not found then
      raise exception 'ERR_SUPPLIER';
    end if;
  end if;
  v_discount := round(sbm_num(p_payload->>'discount'), 2);
  v_paid := round(sbm_num(p_payload->>'paid'), 2);
  v_method := left(coalesce(nullif(btrim(coalesce(p_payload->>'payment_method', '')), ''), 'cash'), 40);
  v_notes := left(coalesce(p_payload->>'notes', ''), 500);
  v_date := sbm_date(p_payload->>'purchased_on', v_today);
  if p_payload->>'due_on' is null or btrim(p_payload->>'due_on') = '' then
    v_due := null;
  else
    v_due := sbm_date(p_payload->>'due_on', v_today);
  end if;
  if v_discount < 0 or v_paid < 0 then
    raise exception 'ERR_INPUT';
  end if;

  perform 1 from products
  where business_id = p_business and id in (
    select distinct (e->>'product_id')::uuid
    from jsonb_array_elements(coalesce(p_payload->'items', '[]'::jsonb)) e
  )
  order by id for update;

  for r in select value as item from jsonb_array_elements(coalesce(p_payload->'items', '[]'::jsonb)) loop
    v_count := v_count + 1;
    if v_count > 100 then raise exception 'ERR_ITEMS'; end if;
    v_pid := (r.item->>'product_id')::uuid;
    v_qty := round(sbm_num(r.item->>'qty'), 3);
    v_cost := round(sbm_num(r.item->>'unit_cost'), 4);
    if v_qty <= 0 or v_cost < 0 then raise exception 'ERR_QTY'; end if;
    select name, archived into v_name, v_archived from products where id = v_pid and business_id = p_business;
    if v_name is null or v_archived then raise exception 'ERR_PRODUCT'; end if;
    v_gross := round(v_qty * v_cost, 2);
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'product_id', v_pid, 'qty', v_qty, 'unit_cost', v_cost, 'gross', v_gross
    ));
    v_sub := v_sub + v_gross;
  end loop;
  if v_count = 0 then raise exception 'ERR_ITEMS'; end if;
  if v_discount > v_sub then raise exception 'ERR_DISCOUNT'; end if;
  v_total := round(v_sub - v_discount, 2);
  if v_paid > v_total then raise exception 'ERR_PAID'; end if;
  v_owe := round(v_total - v_paid, 2);
  if v_owe > 0 and v_supplier is null then raise exception 'ERR_SUPPLIER'; end if;

  v_doc := sbm_next_doc(p_business, 'purchase', 'PUR');
  insert into purchases (
    id, business_id, supplier_id, doc_no, client_uuid, purchased_on, due_on,
    subtotal, discount, total, paid, payment_method, notes, created_by
  ) values (
    v_purchase, p_business, v_supplier, v_doc, v_client, v_date, v_due,
    v_sub, v_discount, v_total, v_paid, v_method, v_notes, p_user
  );

  for r in select value as item from jsonb_array_elements(v_lines) loop
    v_i := v_i + 1;
    v_gross := sbm_num(r.item->>'gross');
    v_qty := sbm_num(r.item->>'qty');
    v_pid := (r.item->>'product_id')::uuid;
    if v_i = v_count then
      v_alloc := round(v_discount - v_used, 2);
    else
      v_alloc := case when v_sub = 0 then 0 else round(v_gross / v_sub * v_discount, 2) end;
      v_used := round(v_used + v_alloc, 2);
    end if;
    v_net := round(v_gross - v_alloc, 2);
    if v_net < 0 then raise exception 'ERR_DISCOUNT'; end if;
    v_unit := round(v_net / v_qty, 4);
    select stock_qty, avg_cost into v_stock, v_avg from products where id = v_pid;
    if v_stock <= 0 then
      v_new_avg := v_unit;
    else
      v_new_avg := round((v_stock * v_avg + v_net) / (v_stock + v_qty), 4);
    end if;
    update products
      set stock_qty = round(stock_qty + v_qty, 3),
          avg_cost = v_new_avg,
          purchase_price = round(sbm_num(r.item->>'unit_cost'), 2),
          updated_at = now()
    where id = v_pid;
    insert into purchase_items (purchase_id, business_id, product_id, qty, unit_cost, line_total)
    values (v_purchase, p_business, v_pid, v_qty, v_unit, v_net);
    insert into stock_movements (
      business_id, product_id, qty_delta, unit_cost, movement_type, ref_type, ref_id, created_by
    ) values (
      p_business, v_pid, v_qty, v_unit, 'purchase', 'purchase', v_purchase, p_user
    );
  end loop;

  if v_owe > 0 then
    insert into party_ledger (
      business_id, party_type, party_id, entry_type, ref_id, debit, credit, occurred_on, note, created_by
    ) values (
      p_business, 'supplier', v_supplier, 'purchase', v_purchase, 0, v_owe, v_date, v_doc, p_user
    );
  end if;
  if v_paid > 0 then
    insert into cash_entries (
      business_id, direction, amount, method, source_type, source_id, occurred_on, note, created_by
    ) values (
      p_business, 'out', v_paid, v_method, 'purchase', v_purchase, v_date, v_doc, p_user
    );
  end if;
  perform sbm_audit(p_business, p_user, 'purchase', 'purchase', v_purchase::text, v_doc || ' ' || v_total::text);
  return jsonb_build_object('ok', true, 'purchase_id', v_purchase, 'doc_no', v_doc, 'total', v_total, 'owed', v_owe, 'duplicate', false);
end;
$$;

create or replace function sbm_post_purchase_return(p_user text, p_business uuid, p_payload jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_role text;
  v_purchase uuid;
  v_supplier uuid;
  v_date date;
  v_today date;
  v_refund numeric(14,2);
  v_method text;
  v_note text;
  r record;
  v_item uuid;
  v_qty numeric(14,3);
  v_bought numeric(14,3);
  v_returned numeric(14,3);
  v_unit numeric(16,4);
  v_pid uuid;
  v_value numeric(14,2);
  v_total numeric(14,2) := 0;
  v_count integer := 0;
  v_lines jsonb := '[]'::jsonb;
  v_return uuid := gen_random_uuid();
  v_reduction numeric(14,2);
  v_balance numeric(14,2);
  v_stock numeric(14,3);
  v_avg numeric(16,4);
  v_new_avg numeric(16,4);
begin
  v_role := sbm_assert_role(p_user, p_business, array['owner', 'manager', 'inventory']);
  v_today := (current_timestamp at time zone 'Asia/Karachi')::date;
  v_purchase := (p_payload->>'purchase_id')::uuid;
  select supplier_id into v_supplier from purchases where id = v_purchase and business_id = p_business for update;
  if not found then raise exception 'ERR_NOT_FOUND'; end if;
  v_refund := round(sbm_num(p_payload->>'refund_amount'), 2);
  v_method := left(coalesce(nullif(btrim(coalesce(p_payload->>'method', '')), ''), 'cash'), 40);
  v_note := left(coalesce(p_payload->>'note', ''), 500);
  v_date := sbm_date(p_payload->>'occurred_on', v_today);
  if v_refund < 0 then raise exception 'ERR_INPUT'; end if;

  for r in select value as item from jsonb_array_elements(coalesce(p_payload->'items', '[]'::jsonb)) loop
    v_count := v_count + 1;
    v_item := (r.item->>'purchase_item_id')::uuid;
    v_qty := round(sbm_num(r.item->>'qty'), 3);
    select qty, returned_qty, unit_cost, product_id
      into v_bought, v_returned, v_unit, v_pid
    from purchase_items where id = v_item and purchase_id = v_purchase and business_id = p_business for update;
    if v_bought is null or v_qty <= 0 or v_qty > v_bought - v_returned then
      raise exception 'ERR_QTY';
    end if;
    v_value := round(v_unit * v_qty, 2);
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'purchase_item_id', v_item, 'qty', v_qty, 'value', v_value, 'product_id', v_pid, 'unit_cost', v_unit
    ));
    v_total := v_total + v_value;
  end loop;
  if v_count = 0 then raise exception 'ERR_ITEMS'; end if;
  v_total := round(v_total, 2);
  if v_refund > v_total then raise exception 'ERR_REFUND'; end if;
  v_reduction := round(v_total - v_refund, 2);
  if v_supplier is null and v_reduction <> 0 then raise exception 'ERR_REFUND'; end if;
  if v_supplier is not null and v_reduction > 0 then
    v_balance := sbm_party_balance(p_business, 'supplier', v_supplier);
    if v_reduction > v_balance then raise exception 'ERR_REFUND'; end if;
  end if;

  insert into purchase_returns (
    id, business_id, purchase_id, refund_amount, return_value, method, occurred_on, note, created_by
  ) values (
    v_return, p_business, v_purchase, v_refund, v_total, v_method, v_date, v_note, p_user
  );

  for r in select value as item from jsonb_array_elements(v_lines) loop
    v_item := (r.item->>'purchase_item_id')::uuid;
    v_pid := (r.item->>'product_id')::uuid;
    v_qty := sbm_num(r.item->>'qty');
    v_value := sbm_num(r.item->>'value');
    update purchase_items set returned_qty = round(returned_qty + v_qty, 3) where id = v_item;
    select stock_qty, avg_cost into v_stock, v_avg from products where id = v_pid for update;
    if round(v_stock - v_qty, 3) <= 0 then
      v_new_avg := v_avg;
    else
      v_new_avg := round((v_stock * v_avg - v_value) / (v_stock - v_qty), 4);
      if v_new_avg < 0 then v_new_avg := 0; end if;
    end if;
    update products
      set stock_qty = round(stock_qty - v_qty, 3), avg_cost = v_new_avg, updated_at = now()
    where id = v_pid;
    insert into purchase_return_items (return_id, purchase_item_id, qty, value)
    values (v_return, v_item, v_qty, v_value);
    insert into stock_movements (
      business_id, product_id, qty_delta, unit_cost, movement_type, ref_type, ref_id, created_by
    ) values (
      p_business, v_pid, -v_qty, sbm_num(r.item->>'unit_cost'), 'purchase_return', 'purchase_return', v_return, p_user
    );
  end loop;

  if v_reduction > 0 then
    insert into party_ledger (
      business_id, party_type, party_id, entry_type, ref_id, debit, credit, occurred_on, note, created_by
    ) values (
      p_business, 'supplier', v_supplier, 'purchase_return', v_return, v_reduction, 0, v_date, v_note, p_user
    );
  end if;
  if v_refund > 0 then
    insert into cash_entries (
      business_id, direction, amount, method, source_type, source_id, occurred_on, note, created_by
    ) values (
      p_business, 'in', v_refund, v_method, 'purchase_refund', v_return, v_date, v_note, p_user
    );
  end if;
  perform sbm_audit(p_business, p_user, 'purchase_return', 'purchase', v_purchase::text, v_total::text);
  return jsonb_build_object('ok', true, 'return_id', v_return, 'return_value', v_total, 'refund', v_refund);
end;
$$;

create or replace function sbm_post_payment(p_user text, p_business uuid, p_payload jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_role text;
  v_type text;
  v_party uuid;
  v_amount numeric(14,2);
  v_method text;
  v_date date;
  v_today date;
  v_note text;
  v_client text;
  v_existing uuid;
  v_balance numeric(14,2);
  v_id uuid := gen_random_uuid();
  v_allow boolean;
begin
  v_type := p_payload->>'party_type';
  if v_type = 'customer' then
    v_role := sbm_assert_role(p_user, p_business, array['owner', 'manager', 'cashier']);
    v_allow := coalesce(p_payload->>'allow_credit', 'false') = 'true';
  elsif v_type = 'supplier' then
    v_role := sbm_assert_role(p_user, p_business, array['owner', 'manager', 'inventory']);
    v_allow := coalesce(p_payload->>'allow_purchase', 'false') = 'true';
  else
    raise exception 'ERR_INPUT';
  end if;
  if not v_allow then
    raise exception 'ERR_PLAN';
  end if;
  v_today := (current_timestamp at time zone 'Asia/Karachi')::date;
  v_client := nullif(btrim(coalesce(p_payload->>'client_uuid', '')), '');
  if v_client is not null then
    select id into v_existing from payments where business_id = p_business and client_uuid = v_client;
    if v_existing is not null then
      return jsonb_build_object('ok', true, 'payment_id', v_existing, 'duplicate', true);
    end if;
  end if;
  v_party := (p_payload->>'party_id')::uuid;
  v_amount := round(sbm_num(p_payload->>'amount'), 2);
  v_method := left(coalesce(nullif(btrim(coalesce(p_payload->>'method', '')), ''), 'cash'), 40);
  v_note := left(coalesce(p_payload->>'note', ''), 500);
  v_date := sbm_date(p_payload->>'paid_on', v_today);
  if v_amount <= 0 then raise exception 'ERR_INPUT'; end if;
  if v_type = 'customer' then
    perform 1 from customers where id = v_party and business_id = p_business;
  else
    perform 1 from suppliers where id = v_party and business_id = p_business;
  end if;
  if not found then raise exception 'ERR_NOT_FOUND'; end if;
  v_balance := sbm_party_balance(p_business, v_type, v_party);
  if v_amount > v_balance then raise exception 'ERR_PAID'; end if;

  insert into payments (
    id, business_id, party_type, party_id, amount, method, paid_on, note, client_uuid, created_by,
    sale_id, purchase_id
  ) values (
    v_id, p_business, v_type, v_party, v_amount, v_method, v_date, v_note, v_client, p_user,
    nullif(p_payload->>'sale_id', '')::uuid,
    nullif(p_payload->>'purchase_id', '')::uuid
  );
  if v_type = 'customer' then
    insert into party_ledger (
      business_id, party_type, party_id, entry_type, ref_id, debit, credit, occurred_on, note, created_by
    ) values (
      p_business, 'customer', v_party, 'payment', v_id, 0, v_amount, v_date, v_note, p_user
    );
    insert into cash_entries (business_id, direction, amount, method, source_type, source_id, occurred_on, note, created_by)
    values (p_business, 'in', v_amount, v_method, 'customer_payment', v_id, v_date, v_note, p_user);
  else
    insert into party_ledger (
      business_id, party_type, party_id, entry_type, ref_id, debit, credit, occurred_on, note, created_by
    ) values (
      p_business, 'supplier', v_party, 'payment', v_id, v_amount, 0, v_date, v_note, p_user
    );
    insert into cash_entries (business_id, direction, amount, method, source_type, source_id, occurred_on, note, created_by)
    values (p_business, 'out', v_amount, v_method, 'supplier_payment', v_id, v_date, v_note, p_user);
  end if;
  perform sbm_audit(p_business, p_user, 'payment', v_type, v_party::text, v_amount::text);
  return jsonb_build_object('ok', true, 'payment_id', v_id, 'duplicate', false);
exception
  when unique_violation then
    if v_client is not null then
      select id into v_existing from payments where business_id = p_business and client_uuid = v_client;
      if v_existing is not null then
        return jsonb_build_object('ok', true, 'payment_id', v_existing, 'duplicate', true);
      end if;
    end if;
    raise;
end;
$$;

create or replace function sbm_post_expense(p_user text, p_business uuid, p_payload jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_role text;
  v_cat text;
  v_amount numeric(14,2);
  v_date date;
  v_today date;
  v_desc text;
  v_method text;
  v_id uuid := gen_random_uuid();
  v_receipt text;
begin
  v_role := sbm_assert_role(p_user, p_business, array['owner', 'manager']);
  if coalesce(p_payload->>'allow_expense', 'false') <> 'true' then
    raise exception 'ERR_PLAN';
  end if;
  v_today := (current_timestamp at time zone 'Asia/Karachi')::date;
  v_cat := left(btrim(coalesce(p_payload->>'category', '')), 80);
  v_amount := round(sbm_num(p_payload->>'amount'), 2);
  v_date := sbm_date(p_payload->>'spent_on', v_today);
  v_desc := left(btrim(coalesce(p_payload->>'description', '')), 500);
  v_method := left(coalesce(nullif(btrim(coalesce(p_payload->>'method', '')), ''), 'cash'), 40);
  v_receipt := p_payload->>'receipt_data';
  if v_cat = '' or v_amount <= 0 then raise exception 'ERR_INPUT'; end if;
  if v_receipt is not null and length(v_receipt) > 550000 then raise exception 'ERR_IMAGE'; end if;
  if coalesce(p_payload->>'confirm_duplicate', 'false') <> 'true' and exists (
    select 1 from expenses
    where business_id = p_business and category = v_cat and amount = v_amount
      and spent_on = v_date and description = v_desc
  ) then
    raise exception 'ERR_DUPLICATE';
  end if;
  insert into expenses (id, business_id, category, amount, spent_on, description, receipt_data, payment_method, created_by)
  values (v_id, p_business, v_cat, v_amount, v_date, v_desc, nullif(v_receipt, ''), v_method, p_user);
  insert into cash_entries (business_id, direction, amount, method, source_type, source_id, occurred_on, note, created_by)
  values (p_business, 'out', v_amount, v_method, 'expense', v_id, v_date, v_cat, p_user);
  perform sbm_audit(p_business, p_user, 'expense', 'expense', v_id::text, v_cat || ' ' || v_amount::text);
  return jsonb_build_object('ok', true, 'expense_id', v_id);
end;
$$;

create or replace function sbm_delete_expense(p_user text, p_business uuid, p_expense uuid)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_role text;
begin
  v_role := sbm_assert_role(p_user, p_business, array['owner', 'manager']);
  delete from cash_entries
  where business_id = p_business and source_type = 'expense' and source_id = p_expense;
  delete from expenses where id = p_expense and business_id = p_business;
  if not found then raise exception 'ERR_NOT_FOUND'; end if;
  perform sbm_audit(p_business, p_user, 'delete', 'expense', p_expense::text, '');
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function sbm_adjust_stock(p_user text, p_business uuid, p_payload jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_role text;
  v_pid uuid;
  v_delta numeric(14,3);
  v_cost numeric(16,4);
  v_note text;
  v_stock numeric(14,3);
  v_avg numeric(16,4);
  v_name text;
  v_new_avg numeric(16,4);
  v_line numeric(14,2);
begin
  v_role := sbm_assert_role(p_user, p_business, array['owner', 'manager', 'inventory']);
  v_pid := (p_payload->>'product_id')::uuid;
  v_delta := round(sbm_num(p_payload->>'qty_delta'), 3);
  v_note := left(btrim(coalesce(p_payload->>'note', '')), 500);
  if v_note = '' or v_delta = 0 or v_delta > 1000000 or v_delta < -1000000 then
    raise exception 'ERR_INPUT';
  end if;
  select name, stock_qty, avg_cost into v_name, v_stock, v_avg
  from products where id = v_pid and business_id = p_business and archived = false for update;
  if v_name is null then raise exception 'ERR_PRODUCT'; end if;
  if v_delta > 0 then
    v_cost := round(sbm_num(p_payload->>'unit_cost'), 4);
    if v_cost < 0 then raise exception 'ERR_INPUT'; end if;
    if v_cost = 0 then v_cost := v_avg; end if;
    v_line := round(v_delta * v_cost, 2);
    if v_stock <= 0 then
      v_new_avg := case when v_cost = 0 then 0 else v_cost end;
    else
      v_new_avg := round((v_stock * v_avg + v_line) / (v_stock + v_delta), 4);
    end if;
  else
    v_cost := v_avg;
    v_new_avg := v_avg;
    v_line := round(abs(v_delta) * v_avg, 2);
  end if;
  update products
    set stock_qty = round(stock_qty + v_delta, 3), avg_cost = v_new_avg, updated_at = now()
  where id = v_pid;
  insert into stock_movements (
    business_id, product_id, qty_delta, unit_cost, movement_type, ref_type, note, created_by
  ) values (
    p_business, v_pid, v_delta, v_cost, 'adjustment', 'adjustment', v_note, p_user
  );
  insert into notifications (business_id, kind, title, body, ref_id)
  values (p_business, 'adjustment', v_name, v_delta::text || ' ' || v_note, v_pid);
  perform sbm_notify_low_stock(p_business, v_pid);
  perform sbm_audit(p_business, p_user, 'adjust', 'product', v_pid::text, v_note);
  return jsonb_build_object('ok', true, 'stock_qty', (select stock_qty from products where id = v_pid));
end;
$$;

create or replace function sbm_adjust_balance(p_user text, p_business uuid, p_payload jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_role text;
  v_type text;
  v_party uuid;
  v_amount numeric(14,2);
  v_note text;
  v_date date;
  v_today date;
  v_debit numeric(14,2) := 0;
  v_credit numeric(14,2) := 0;
begin
  v_role := sbm_assert_role(p_user, p_business, array['owner', 'manager']);
  v_type := p_payload->>'party_type';
  v_party := (p_payload->>'party_id')::uuid;
  v_amount := round(sbm_num(p_payload->>'amount'), 2);
  v_note := left(btrim(coalesce(p_payload->>'note', '')), 500);
  v_today := (current_timestamp at time zone 'Asia/Karachi')::date;
  v_date := sbm_date(p_payload->>'occurred_on', v_today);
  if v_note = '' or v_amount = 0 then raise exception 'ERR_INPUT'; end if;
  if v_type = 'customer' then
    perform 1 from customers where id = v_party and business_id = p_business;
    if not found then raise exception 'ERR_NOT_FOUND'; end if;
    if v_amount > 0 then v_debit := v_amount; else v_credit := abs(v_amount); end if;
  elsif v_type = 'supplier' then
    perform 1 from suppliers where id = v_party and business_id = p_business;
    if not found then raise exception 'ERR_NOT_FOUND'; end if;
    if v_amount > 0 then v_credit := v_amount; else v_debit := abs(v_amount); end if;
  else
    raise exception 'ERR_INPUT';
  end if;
  insert into party_ledger (
    business_id, party_type, party_id, entry_type, debit, credit, occurred_on, note, created_by
  ) values (
    p_business, v_type, v_party, 'adjustment', v_debit, v_credit, v_date, v_note, p_user
  );
  perform sbm_audit(p_business, p_user, 'balance', v_type, v_party::text, v_note || ' ' || v_amount::text);
  return jsonb_build_object('ok', true, 'balance', sbm_party_balance(p_business, v_type, v_party));
end;
$$;

create or replace function sbm_refresh_alerts(p_user text, p_business uuid)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_role text;
  v_today date;
  v_lang text;
  v_sales numeric(14,2);
  v_returns numeric(14,2);
  v_cogs numeric(14,2);
  v_return_cogs numeric(14,2);
  v_expenses numeric(14,2);
  v_net numeric(14,2);
  v_body text;
  r record;
begin
  v_role := sbm_assert_role(p_user, p_business, array['owner', 'manager', 'cashier', 'inventory']);
  v_today := (current_timestamp at time zone 'Asia/Karachi')::date;
  insert into notifications (business_id, kind, title, body, ref_id)
  select p.id, 'low_stock', p.name, p.stock_qty::text, p.id
  from products p
  where p.business_id = p_business and p.archived = false and p.min_stock > 0 and p.stock_qty <= p.min_stock
    and not exists (
      select 1 from notifications n
      where n.business_id = p_business and n.kind = 'low_stock' and n.ref_id = p.id and n.read_at is null
    );

  for r in
    select p.id, p.doc_no,
      p.total - p.paid - coalesce((
        select sum(amount) from payments where purchase_id = p.id and business_id = p_business
      ), 0) as remaining
    from purchases p
    where p.business_id = p_business and p.due_on is not null and p.due_on <= v_today
  loop
    if r.remaining > 0 and not exists (
      select 1 from notifications n
      where n.business_id = p_business and n.kind = 'supplier_due' and n.ref_id = r.id and n.read_at is null
    ) then
      insert into notifications (business_id, kind, title, body, ref_id)
      values (p_business, 'supplier_due', r.doc_no, r.remaining::text, r.id);
    end if;
  end loop;

  if v_role in ('owner', 'manager') and not exists (
    select 1 from notifications
    where business_id = p_business and kind = 'daily_summary'
      and (created_at at time zone 'Asia/Karachi')::date = v_today
  ) then
    select language into v_lang from businesses where id = p_business;
    select coalesce(sum(total), 0), coalesce(sum(cogs), 0) into v_sales, v_cogs
    from sales where business_id = p_business and sold_on = v_today;
    select coalesce(sum(return_value), 0), coalesce(sum(return_cogs), 0) into v_returns, v_return_cogs
    from sale_returns where business_id = p_business and occurred_on = v_today;
    select coalesce(sum(amount), 0) into v_expenses
    from expenses where business_id = p_business and spent_on = v_today;
    v_net := round((v_sales - v_returns) - (v_cogs - v_return_cogs) - v_expenses, 2);
    if v_lang = 'ur' then
      v_body := 'فروخت ' || round(v_sales - v_returns, 2)::text || ' — خالص منافع ' || v_net::text;
    else
      v_body := 'Net sales ' || round(v_sales - v_returns, 2)::text || ' — net profit ' || v_net::text;
    end if;
    insert into notifications (business_id, kind, title, body)
    values (
      p_business,
      'daily_summary',
      case when v_lang = 'ur' then 'آج کا خلاصہ' else 'Today' end,
      v_body
    );
  end if;
end;
$$;
