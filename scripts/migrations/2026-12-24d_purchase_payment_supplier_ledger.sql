-- Purchases: choose how they are paid. Cash/bank/card/wallet/cheque → expense with that method
-- (only cash touches the drawer). "credit" (آجل) → nothing paid now; the amount goes on the supplier's account,
-- and is paid later with clinicos_pay_supplier.

create table if not exists public.clinicos_supplier_ledger (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null,
  branch_id uuid not null references public.branches(id),
  supplier_id uuid not null references public.clinicos_suppliers(id),
  kind text not null check (kind in ('bill','payment')),
  amount numeric not null check (amount > 0 and amount::text not in ('NaN','Infinity','-Infinity')),
  note text check (coalesce(length(note),0) <= 300),
  expense_id uuid references public.clinicos_expenses(id),
  purchase_order_id uuid references public.clinicos_purchase_orders(id),
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists clinicos_supplier_ledger_supplier_idx on public.clinicos_supplier_ledger (clinic_id, supplier_id, created_at);
create index if not exists clinicos_supplier_ledger_branch_idx on public.clinicos_supplier_ledger (branch_id);
create index if not exists clinicos_supplier_ledger_expense_idx on public.clinicos_supplier_ledger (expense_id);
create index if not exists clinicos_supplier_ledger_po_idx on public.clinicos_supplier_ledger (purchase_order_id);
alter table public.clinicos_supplier_ledger enable row level security;
revoke all on public.clinicos_supplier_ledger from anon, authenticated;
grant select on public.clinicos_supplier_ledger to authenticated;
drop policy if exists supplier_ledger_read on public.clinicos_supplier_ledger;
create policy supplier_ledger_read on public.clinicos_supplier_ledger for select to authenticated
  using (public.clinicos_can_access_branch(clinic_id, branch_id, false)
         and (public.clinicos_has_perm(clinic_id,'purchasing.manage') or public.clinicos_has_perm(clinic_id,'expenses.write') or public.clinicos_has_perm(clinic_id,'reports.financial')));

-- one place that books a purchase: expense now, or a bill on the supplier's account
create or replace function public.clinicos_book_purchase(p_clinic uuid, p_branch uuid, p_supplier uuid, p_amount numeric, p_method text, p_description text, p_po uuid default null)
 returns jsonb language plpgsql security definer set search_path to '' as $function$
declare exp_id uuid; led uuid; m text := coalesce(nullif(p_method,''),'cash');
begin
 if p_amount is null or p_amount <= 0 then return jsonb_build_object('expense',null,'bill',null); end if;
 if m not in ('cash','bank_transfer','card','wallet','cheque','credit') then raise exception 'invalid payment method' using errcode='22023'; end if;
 if m = 'credit' then
  if p_supplier is null then raise exception 'supplier required for credit purchase' using errcode='22023'; end if;
  insert into public.clinicos_supplier_ledger(clinic_id,branch_id,supplier_id,kind,amount,note,purchase_order_id,created_by)
  values(p_clinic,p_branch,p_supplier,'bill',round(p_amount,2),left(p_description,300),p_po,auth.uid()) returning id into led;
 else
  insert into public.clinicos_expenses(clinic_id,branch_id,category_id,amount,description,payment_method,supplier_id,purchase_order_id,recorded_by)
  values(p_clinic,p_branch,public.clinicos_materials_category(p_clinic),round(p_amount,2),left(p_description,300),m,p_supplier,p_po,auth.uid()) returning id into exp_id;
 end if;
 return jsonb_build_object('expense',exp_id,'bill',led);
end $function$;
revoke all on function public.clinicos_book_purchase(uuid,uuid,uuid,numeric,text,text,uuid) from public, anon, authenticated;

drop function if exists public.clinicos_stock_in(uuid,uuid,numeric,numeric,text,date,boolean,uuid,text,text);
create function public.clinicos_stock_in(p_branch uuid, p_item uuid, p_qty numeric, p_unit_price numeric, p_lot text DEFAULT NULL::text, p_expires date DEFAULT NULL::date, p_record_expense boolean DEFAULT true, p_supplier uuid DEFAULT NULL::uuid, p_location text DEFAULT 'store'::text, p_note text DEFAULT NULL::text, p_payment_method text DEFAULT 'cash'::text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
declare v_c uuid; it record; v_lot uuid; v_code text; amt numeric; bk jsonb;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,true) or not public.clinicos_has_perm(v_c,'inventory.write') or not public.clinicos_clinic_writable(v_c)
  then raise exception 'inventory not permitted' using errcode='42501'; end if;
 select * into it from public.clinicos_inventory_items where id=p_item and clinic_id=v_c;
 if it.id is null then raise exception 'item not found' using errcode='22023'; end if;
 if p_qty is null or p_qty<=0 then raise exception 'invalid quantity' using errcode='22023'; end if;
 if p_unit_price is not null and p_unit_price<0 then raise exception 'invalid price' using errcode='22023'; end if;
 if p_location not in ('store','clinic') then raise exception 'invalid location' using errcode='22023'; end if;
 if p_supplier is not null and not exists(select 1 from public.clinicos_suppliers s where s.id=p_supplier and s.clinic_id=v_c) then raise exception 'supplier not found' using errcode='22023'; end if;
 v_code := coalesce(nullif(btrim(p_lot),''), 'IN-'||to_char(now() at time zone public.clinicos_clinic_tz(v_c),'YYMMDD'));
 insert into public.clinicos_inventory_lots(clinic_id,branch_id,item_id,lot_code,expires_on,unit_cost,received_at)
 values(v_c,p_branch,p_item,v_code,p_expires,coalesce(p_unit_price,it.pack_price),now())
 on conflict(branch_id,item_id,lot_code) do update set unit_cost=coalesce(excluded.unit_cost,public.clinicos_inventory_lots.unit_cost),
   expires_on=coalesce(excluded.expires_on,public.clinicos_inventory_lots.expires_on)
 returning id into v_lot;
 insert into public.clinicos_stock_movements(clinic_id,branch_id,lot_id,quantity_delta,reason,location,note,unit_cost)
 values(v_c,p_branch,v_lot,p_qty,'purchase',p_location,nullif(btrim(p_note),''),coalesce(p_unit_price,it.pack_price));
 if p_unit_price is not null then update public.clinicos_inventory_items set pack_price=p_unit_price where id=p_item; end if;
 amt := round(p_qty*coalesce(p_unit_price,0),2);
 if p_record_expense and amt>0 then
  bk := public.clinicos_book_purchase(v_c,p_branch,p_supplier,amt,p_payment_method,'شراء '||it.name||' ('||p_qty||' '||it.unit||')',null);
 end if;
 perform public.clinicos_log_audit(v_c,p_branch,'inventory.stock_in','inventory_item',p_item,jsonb_build_object('qty',p_qty,'price',p_unit_price,'method',p_payment_method,'booked',bk));
 return jsonb_build_object('lot',v_lot,'expense',bk->>'expense','bill',bk->>'bill','amount',amt);
end $function$;
revoke all on function public.clinicos_stock_in(uuid,uuid,numeric,numeric,text,date,boolean,uuid,text,text,text) from public, anon;
grant execute on function public.clinicos_stock_in(uuid,uuid,numeric,numeric,text,date,boolean,uuid,text,text,text) to authenticated;

drop function if exists public.clinicos_receive_po_line(uuid,numeric,text,date,boolean);
create function public.clinicos_receive_po_line(p_line uuid, p_qty numeric, p_lot_code text, p_expires date, p_record_expense boolean, p_payment_method text default 'credit')
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
declare l record; po record; v_lot uuid;
begin
 select * into l from public.clinicos_purchase_order_lines where id=p_line for update;
 select * into po from public.clinicos_purchase_orders where id=l.po_id for update;
 if l.id is null or not public.clinicos_can_access_branch(po.clinic_id,po.branch_id,true) or not (public.clinicos_has_perm(po.clinic_id,'purchasing.manage') or public.clinicos_has_perm(po.clinic_id,'inventory.write'))
  then raise exception 'receiving not permitted' using errcode='42501'; end if;
 if po.status not in ('ordered','partially_received') then raise exception 'PO must be ordered first' using errcode='22023'; end if;
 if p_qty is null or p_qty<=0 or l.received_qty+p_qty>l.quantity then raise exception 'invalid received quantity' using errcode='22023'; end if;
 if coalesce(length(btrim(p_lot_code)),0)<1 then raise exception 'lot code required' using errcode='22023'; end if;
 insert into public.clinicos_inventory_lots(clinic_id,branch_id,item_id,lot_code,expires_on,unit_cost,received_at)
 values(po.clinic_id,po.branch_id,l.item_id,btrim(p_lot_code),p_expires,l.unit_cost,now())
 on conflict(branch_id,item_id,lot_code) do update set unit_cost=excluded.unit_cost returning id into v_lot;
 insert into public.clinicos_stock_movements(clinic_id,branch_id,lot_id,quantity_delta,reason) values(po.clinic_id,po.branch_id,v_lot,p_qty,'purchase');
 update public.clinicos_purchase_order_lines set received_qty=received_qty+p_qty where id=p_line;
 update public.clinicos_purchase_orders set status=case when not exists(select 1 from public.clinicos_purchase_order_lines where po_id=po.id and received_qty<quantity) then 'received' else 'partially_received' end where id=po.id;
 if p_record_expense then
  perform public.clinicos_book_purchase(po.clinic_id,po.branch_id,po.supplier_id,round(p_qty*l.unit_cost,2),
    case when po.supplier_id is null and coalesce(p_payment_method,'credit')='credit' then 'cash' else coalesce(p_payment_method,'credit') end,
    'استلام أمر شراء رقم '||po.po_number,po.id);
 end if;
 perform public.clinicos_log_audit(po.clinic_id,po.branch_id,'purchase_order.received','purchase_order',po.id,jsonb_build_object('line',p_line,'qty',p_qty,'method',p_payment_method));
 return v_lot;
end $function$;
revoke all on function public.clinicos_receive_po_line(uuid,numeric,text,date,boolean,text) from public, anon;
grant execute on function public.clinicos_receive_po_line(uuid,numeric,text,date,boolean,text) to authenticated;

-- what the clinic owes each supplier (payments whose expense was voided don't count)
create or replace function public.clinicos_supplier_balances(p_branch uuid)
 returns table(supplier_id uuid, supplier text, billed numeric, paid numeric, balance numeric, last_at timestamptz)
 language plpgsql stable security definer set search_path to '' as $function$
declare v_c uuid;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,false)
   or not (public.clinicos_has_perm(v_c,'purchasing.manage') or public.clinicos_has_perm(v_c,'expenses.write') or public.clinicos_has_perm(v_c,'reports.financial'))
   then raise exception 'not permitted' using errcode='42501'; end if;
 return query
 select s.id, s.name,
   coalesce(sum(l.amount) filter (where l.kind='bill'),0),
   coalesce(sum(l.amount) filter (where l.kind='payment' and (l.expense_id is null or exists(select 1 from public.clinicos_expenses e where e.id=l.expense_id and e.status='recorded'))),0),
   coalesce(sum(l.amount) filter (where l.kind='bill'),0) - coalesce(sum(l.amount) filter (where l.kind='payment' and (l.expense_id is null or exists(select 1 from public.clinicos_expenses e where e.id=l.expense_id and e.status='recorded'))),0),
   max(l.created_at)
 from public.clinicos_supplier_ledger l join public.clinicos_suppliers s on s.id=l.supplier_id
 where l.branch_id=p_branch
 group by s.id, s.name
 order by 5 desc;
end $function$;
revoke all on function public.clinicos_supplier_balances(uuid) from public, anon;
grant execute on function public.clinicos_supplier_balances(uuid) to authenticated;

create or replace function public.clinicos_pay_supplier(p_branch uuid, p_supplier uuid, p_amount numeric, p_method text, p_reference text default null, p_note text default null)
 returns uuid language plpgsql security definer set search_path to '' as $function$
declare v_c uuid; bal numeric; exp_id uuid; sname text;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,true)
   or not (public.clinicos_has_perm(v_c,'purchasing.manage') or public.clinicos_has_perm(v_c,'expenses.write')) or not public.clinicos_clinic_writable(v_c)
   then raise exception 'not permitted' using errcode='42501'; end if;
 select name into sname from public.clinicos_suppliers where id=p_supplier and clinic_id=v_c;
 if sname is null then raise exception 'supplier not found' using errcode='22023'; end if;
 if p_amount is null or p_amount<=0 or p_amount*100<>trunc(p_amount*100) then raise exception 'invalid amount' using errcode='22023'; end if;
 if p_method not in ('cash','bank_transfer','card','wallet','cheque') then raise exception 'invalid payment method' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_branch::text||p_supplier::text,0));
 select b.balance into bal from public.clinicos_supplier_balances(p_branch) b where b.supplier_id=p_supplier;
 if coalesce(bal,0) < p_amount then raise exception 'amount exceeds supplier balance' using errcode='22023'; end if;
 insert into public.clinicos_expenses(clinic_id,branch_id,category_id,amount,description,payment_method,reference,supplier_id,recorded_by)
 values(v_c,p_branch,public.clinicos_materials_category(v_c),p_amount,left('سداد للمورد '||sname||coalesce(' — '||nullif(btrim(p_note),''),''),300),p_method,nullif(btrim(p_reference),''),p_supplier,auth.uid())
 returning id into exp_id;
 insert into public.clinicos_supplier_ledger(clinic_id,branch_id,supplier_id,kind,amount,note,expense_id,created_by)
 values(v_c,p_branch,p_supplier,'payment',p_amount,nullif(btrim(p_note),''),exp_id,auth.uid());
 perform public.clinicos_log_audit(v_c,p_branch,'supplier.paid','supplier',p_supplier,jsonb_build_object('amount',p_amount,'method',p_method,'expense',exp_id));
 return exp_id;
end $function$;
revoke all on function public.clinicos_pay_supplier(uuid,uuid,numeric,text,text,text) from public, anon;
grant execute on function public.clinicos_pay_supplier(uuid,uuid,numeric,text,text,text) to authenticated;
