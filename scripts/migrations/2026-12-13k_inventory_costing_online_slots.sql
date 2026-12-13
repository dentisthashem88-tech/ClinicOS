-- ClinicOS 2026-12-13k
-- 1) Inventory: item price + uses per pack; two locations (store reserve / in-clinic); issue to clinic, use, waste (FIFO);
--    stock-in that records a materials expense; monthly inventory ↔ expenses report.
-- 2) Service costing like the clinic cost sheet: recipe (materials × uses) + waste + lab + chair time × fixed cost/hr
--    (+ equipment depreciation); cost library import; recipe save. "pricing.manage" stays the grantable permission.
-- 3) Online booking: defined online slots per doctor/day, public doctor choice, doctor stored on the request.

-- ======================= 1) INVENTORY =======================
alter table public.clinicos_inventory_items
  add column if not exists pack_price numeric check (pack_price is null or pack_price >= 0),
  add column if not exists uses_per_pack numeric not null default 1 check (uses_per_pack > 0);

alter table public.clinicos_stock_movements
  add column if not exists location text not null default 'store' check (location in ('store','clinic')),
  add column if not exists note text,
  add column if not exists unit_cost numeric,
  add column if not exists created_by uuid default auth.uid();

create or replace function public.clinicos_guard_stock_movement()
 returns trigger language plpgsql security definer set search_path to '' as $function$
declare v_lot public.clinicos_inventory_lots%rowtype; v_balance numeric;
begin
 if tg_op <> 'INSERT' then raise exception 'stock movements are immutable; record a new adjustment' using errcode='42501'; end if;
 select * into v_lot from public.clinicos_inventory_lots where id=new.lot_id for update;
 if not found or v_lot.clinic_id<>new.clinic_id or v_lot.branch_id<>new.branch_id then raise exception 'stock lot mismatch' using errcode='23503'; end if;
 if new.unit_cost is null then new.unit_cost := v_lot.unit_cost; end if;
 if new.quantity_delta<0 then
  select coalesce(sum(quantity_delta),0) into v_balance from public.clinicos_stock_movements
   where lot_id=new.lot_id and location=new.location;
  if v_balance+new.quantity_delta<0 then raise exception 'insufficient stock' using errcode='23514'; end if;
 end if;
 return new;
end $function$;

drop view if exists public.clinicos_stock_levels;
create view public.clinicos_stock_levels with (security_invoker = true) as
 select i.clinic_id, l.branch_id, i.id as item_id, i.name, i.unit, i.minimum_qty,
  coalesce(sum(m.quantity_delta),0) as on_hand,
  (coalesce(sum(m.quantity_delta),0) < i.minimum_qty) as is_low,
  min(l.expires_on) filter (where l.expires_on is not null) as nearest_expiry,
  coalesce(sum(m.quantity_delta) filter (where m.location='store'),0) as store_qty,
  coalesce(sum(m.quantity_delta) filter (where m.location='clinic'),0) as clinic_qty,
  i.pack_price, i.uses_per_pack, i.category,
  round(coalesce(sum(m.quantity_delta * coalesce(m.unit_cost, l.unit_cost, i.pack_price, 0)),0),2) as stock_value
 from public.clinicos_inventory_items i
 join public.clinicos_inventory_lots l on l.item_id=i.id
 left join public.clinicos_stock_movements m on m.lot_id=l.id
 group by i.clinic_id, l.branch_id, i.id;
grant select on public.clinicos_stock_levels to authenticated;

create or replace function public.clinicos_materials_category(p_clinic uuid)
 returns uuid language plpgsql security definer set search_path to '' as $function$
declare cat uuid;
begin
 select id into cat from public.clinicos_expense_categories where clinic_id=p_clinic and bucket='materials' and active order by name limit 1;
 if cat is null then
  insert into public.clinicos_expense_categories(clinic_id,name,bucket,is_overhead,active)
  values(p_clinic,'خامات ومستلزمات','materials',false,true)
  on conflict (clinic_id,name) do update set active=true returning id into cat;
 end if;
 return cat;
end $function$;
revoke all on function public.clinicos_materials_category(uuid) from public, anon, authenticated;

-- stock in (purchase without a purchase order / opening balance)
create or replace function public.clinicos_stock_in(p_branch uuid, p_item uuid, p_qty numeric, p_unit_price numeric,
  p_lot text default null, p_expires date default null, p_record_expense boolean default true, p_supplier uuid default null, p_location text default 'store', p_note text default null)
 returns jsonb language plpgsql security definer set search_path to '' as $function$
declare v_c uuid; it record; v_lot uuid; v_code text; amt numeric; exp_id uuid;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,true) or not public.clinicos_has_perm(v_c,'inventory.write') or not public.clinicos_clinic_writable(v_c)
  then raise exception 'inventory not permitted' using errcode='42501'; end if;
 select * into it from public.clinicos_inventory_items where id=p_item and clinic_id=v_c;
 if it.id is null then raise exception 'item not found' using errcode='22023'; end if;
 if p_qty is null or p_qty<=0 then raise exception 'invalid quantity' using errcode='22023'; end if;
 if p_unit_price is not null and p_unit_price<0 then raise exception 'invalid price' using errcode='22023'; end if;
 if p_location not in ('store','clinic') then raise exception 'invalid location' using errcode='22023'; end if;
 v_code := coalesce(nullif(btrim(p_lot),''), 'IN-'||to_char(now() at time zone 'Africa/Cairo','YYMMDD'));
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
  insert into public.clinicos_expenses(clinic_id,branch_id,category_id,amount,description,payment_method,supplier_id,recorded_by)
  values(v_c,p_branch,public.clinicos_materials_category(v_c),amt,'شراء '||it.name||' ('||p_qty||' '||it.unit||')','cash',p_supplier,auth.uid())
  returning id into exp_id;
 end if;
 perform public.clinicos_log_audit(v_c,p_branch,'inventory.stock_in','inventory_item',p_item,jsonb_build_object('qty',p_qty,'price',p_unit_price,'expense',exp_id));
 return jsonb_build_object('lot',v_lot,'expense',exp_id,'amount',amt);
end $function$;

-- move stock FIFO: store→clinic (issue), clinic→store (return), from a location → used / waste
create or replace function public.clinicos_move_stock(p_branch uuid, p_item uuid, p_qty numeric, p_from text, p_to text, p_note text default null)
 returns jsonb language plpgsql security definer set search_path to '' as $function$
declare v_c uuid; left_q numeric := p_qty; take numeric; r record; val numeric := 0; it record;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,true) or not public.clinicos_has_perm(v_c,'inventory.write') or not public.clinicos_clinic_writable(v_c)
  then raise exception 'inventory not permitted' using errcode='42501'; end if;
 select * into it from public.clinicos_inventory_items where id=p_item and clinic_id=v_c;
 if it.id is null then raise exception 'item not found' using errcode='22023'; end if;
 if p_qty is null or p_qty<=0 then raise exception 'invalid quantity' using errcode='22023'; end if;
 if p_from not in ('store','clinic') or p_to not in ('store','clinic','used','waste') or p_from=p_to then raise exception 'invalid movement' using errcode='22023'; end if;
 if p_to='waste' and coalesce(length(btrim(p_note)),0)<2 then raise exception 'reason required' using errcode='22023'; end if;
 if (select coalesce(sum(m.quantity_delta),0) from public.clinicos_stock_movements m join public.clinicos_inventory_lots l on l.id=m.lot_id
     where l.branch_id=p_branch and l.item_id=p_item and m.location=p_from) < p_qty then
  raise exception 'insufficient stock' using errcode='23514'; end if;
 for r in select l.id, l.unit_cost, sum(m.quantity_delta) bal from public.clinicos_inventory_lots l join public.clinicos_stock_movements m on m.lot_id=l.id and m.location=p_from
   where l.branch_id=p_branch and l.item_id=p_item group by l.id having sum(m.quantity_delta)>0
   order by min(l.expires_on) nulls last, min(l.received_at) loop
  exit when left_q<=0;
  take := least(left_q, r.bal);
  insert into public.clinicos_stock_movements(clinic_id,branch_id,lot_id,quantity_delta,reason,location,note,unit_cost)
  values(v_c,p_branch,r.id,-take,case when p_to in ('store','clinic') then 'transfer_out' when p_to='used' then 'usage' else 'adjustment' end,p_from,nullif(btrim(p_note),''),r.unit_cost);
  if p_to in ('store','clinic') then
   insert into public.clinicos_stock_movements(clinic_id,branch_id,lot_id,quantity_delta,reason,location,note,unit_cost)
   values(v_c,p_branch,r.id,take,'transfer_in',p_to,nullif(btrim(p_note),''),r.unit_cost);
  end if;
  val := val + take*coalesce(r.unit_cost,it.pack_price,0);
  left_q := left_q - take;
 end loop;
 perform public.clinicos_log_audit(v_c,p_branch,'inventory.move','inventory_item',p_item,jsonb_build_object('qty',p_qty,'from',p_from,'to',p_to,'value',round(val,2)));
 return jsonb_build_object('value',round(val,2));
end $function$;

-- month view: purchases (= materials expenses), issued to clinic, used, waste, balances
create or replace function public.clinicos_inventory_month(p_branch uuid, p_month date)
 returns table(item_id uuid, name text, unit text, bought_qty numeric, bought_value numeric, issued_qty numeric, issued_value numeric,
   used_qty numeric, waste_qty numeric, store_qty numeric, clinic_qty numeric, stock_value numeric)
 language plpgsql stable security definer set search_path to '' as $function$
declare v_c uuid; a timestamptz; b timestamptz;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,false) or not public.clinicos_has_perm(v_c,'inventory.read') then raise exception 'inventory not permitted' using errcode='42501'; end if;
 a := (date_trunc('month',p_month)::date)::timestamp at time zone 'Africa/Cairo';
 b := ((date_trunc('month',p_month)+interval '1 month')::date)::timestamp at time zone 'Africa/Cairo';
 return query
 select i.id, i.name, i.unit,
  coalesce(sum(m.quantity_delta) filter (where m.reason='purchase' and m.created_at>=a and m.created_at<b),0),
  round(coalesce(sum(m.quantity_delta*coalesce(m.unit_cost,0)) filter (where m.reason='purchase' and m.created_at>=a and m.created_at<b),0),2),
  coalesce(sum(m.quantity_delta) filter (where m.reason='transfer_in' and m.location='clinic' and m.created_at>=a and m.created_at<b),0),
  round(coalesce(sum(m.quantity_delta*coalesce(m.unit_cost,i.pack_price,0)) filter (where m.reason='transfer_in' and m.location='clinic' and m.created_at>=a and m.created_at<b),0),2),
  coalesce(-sum(m.quantity_delta) filter (where m.reason='usage' and m.created_at>=a and m.created_at<b),0),
  coalesce(-sum(m.quantity_delta) filter (where m.reason='adjustment' and m.quantity_delta<0 and m.created_at>=a and m.created_at<b),0),
  coalesce(sum(m.quantity_delta) filter (where m.location='store'),0),
  coalesce(sum(m.quantity_delta) filter (where m.location='clinic'),0),
  round(coalesce(sum(m.quantity_delta*coalesce(m.unit_cost,i.pack_price,0)),0),2)
 from public.clinicos_inventory_items i join public.clinicos_inventory_lots l on l.item_id=i.id and l.branch_id=p_branch
 left join public.clinicos_stock_movements m on m.lot_id=l.id
 where i.clinic_id=v_c group by i.id order by i.name;
end $function$;

-- ======================= 2) SERVICE COSTING =======================
alter table public.clinicos_services
  add column if not exists chair_minutes integer check (chair_minutes is null or chair_minutes between 1 and 1200),
  add column if not exists waste_cost numeric not null default 0 check (waste_cost >= 0),
  add column if not exists lab_cost numeric not null default 0 check (lab_cost >= 0),
  add column if not exists cost_basis text;
alter table public.clinicos_pricing_settings
  add column if not exists equipment_investment numeric not null default 0 check (equipment_investment >= 0),
  add column if not exists depreciation_years integer not null default 5 check (depreciation_years between 1 and 30);

update public.clinicos_permissions set label_ar='الخدمات والتسعير (إضافة خدمة، تكلفتها وسعرها)' where code='pricing.manage';

drop function if exists public.clinicos_apply_service_price(uuid,uuid,numeric);
drop function if exists public.clinicos_service_pricing(uuid);
drop function if exists public.clinicos_price_suggestions(uuid);

create or replace function public.clinicos_item_use_cost(p_item uuid)
 returns numeric language sql stable security definer set search_path to '' as $function$
 select round(coalesce(i.pack_price,
   (select l.unit_cost from public.clinicos_inventory_lots l where l.item_id=i.id and l.unit_cost is not null order by l.received_at desc limit 1), 0) / i.uses_per_pack, 4)
 from public.clinicos_inventory_items i where i.id=p_item;
$function$;

create or replace function public.clinicos_hourly_fixed_cost(p_branch uuid)
 returns jsonb language plpgsql stable security definer set search_path to '' as $function$
declare v_c uuid; ps record; overhead numeric; dep numeric;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_has_perm(v_c,'pricing.manage') then raise exception 'pricing not permitted' using errcode='42501'; end if;
 select * into ps from public.clinicos_pricing_settings where branch_id=p_branch;
 if ps.branch_id is null then raise exception 'pricing settings missing' using errcode='22023'; end if;
 if ps.manual_monthly_overhead is not null then overhead := ps.manual_monthly_overhead;
 else
  select coalesce(sum(e.amount),0)/greatest(ps.overhead_months,1) into overhead from public.clinicos_expenses e join public.clinicos_expense_categories c on c.id=e.category_id
   where e.branch_id=p_branch and e.status='recorded' and c.is_overhead and e.expense_date >= (current_date - make_interval(months=>ps.overhead_months));
  overhead := overhead + coalesce((select sum(base_salary) from public.clinicos_employees where clinic_id=v_c and branch_id=p_branch and active),0)
   * (case when exists(select 1 from public.clinicos_expenses e join public.clinicos_expense_categories c on c.id=e.category_id where e.branch_id=p_branch and c.bucket='salaries' and e.status='recorded') then 0 else 1 end);
 end if;
 dep := ps.equipment_investment / ps.depreciation_years / 12.0;
 return jsonb_build_object('monthly_overhead',round(overhead,2),'monthly_depreciation',round(dep,2),'hours',ps.monthly_capacity_hours,
   'per_hour',round((overhead+dep)/greatest(ps.monthly_capacity_hours,1),2),'margin',ps.target_margin_percent,'doctor_share',ps.doctor_share_percent);
end $function$;

create or replace function public.clinicos_price_suggestions(p_branch uuid)
 returns table(service_id uuid, service_name text, duration_minutes integer, chair_minutes integer, material_cost numeric, waste_cost numeric, lab_cost numeric,
   overhead_cost numeric, total_cost numeric, current_price numeric, suggested_price numeric, current_margin_percent numeric, cost_basis text, materials_count integer)
 language plpgsql stable security definer set search_path to '' as $function$
declare v_c uuid; hc jsonb; rate numeric; mg numeric;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 hc := public.clinicos_hourly_fixed_cost(p_branch);
 rate := (hc->>'per_hour')::numeric; mg := ((hc->>'margin')::numeric + (hc->>'doctor_share')::numeric)/100.0;
 return query
 with x as (
  select s.id, s.name, s.duration_minutes dm, s.chair_minutes cm,
   round(coalesce((select sum(sm.quantity*public.clinicos_item_use_cost(sm.item_id)) from public.clinicos_service_materials sm where sm.service_id=s.id),0),2) mat,
   s.waste_cost wc, s.lab_cost lc, round(rate*coalesce(s.chair_minutes,s.duration_minutes)/60.0,2) ovh,
   coalesce(bp.price,s.price) cur, s.cost_basis cb,
   (select count(*)::int from public.clinicos_service_materials sm where sm.service_id=s.id) n
  from public.clinicos_services s left join public.clinicos_branch_service_prices bp on bp.service_id=s.id and bp.branch_id=p_branch
  where s.clinic_id=v_c and s.active)
 select x.id, x.name, x.dm, x.cm, x.mat, x.wc, x.lc, x.ovh, x.mat+x.wc+x.lc+x.ovh, x.cur,
  ceil(((x.mat+x.wc+x.lc+x.ovh)/greatest(1-mg,0.05))/5)*5,
  case when x.cur>0 then round((x.cur-(x.mat+x.wc+x.lc+x.ovh))/x.cur*100,1) end, x.cb, x.n
 from x order by x.name;
end $function$;

create or replace function public.clinicos_service_pricing(p_branch uuid)
 returns table(service_id uuid, service_name text, duration_minutes integer, chair_minutes integer, material_cost numeric, waste_cost numeric, lab_cost numeric,
   overhead_cost numeric, total_cost numeric, current_price numeric, suggested_price numeric, current_margin_percent numeric, cost_basis text, materials_count integer)
 language sql stable security definer set search_path to '' as $function$
 select * from public.clinicos_price_suggestions(p_branch);
$function$;

create or replace function public.clinicos_apply_service_price(p_branch uuid, p_service uuid, p_price numeric default null)
 returns numeric language plpgsql security definer set search_path to '' as $function$
declare v_c uuid; r record; final numeric;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,true) or not public.clinicos_has_perm(v_c,'pricing.manage') then raise exception 'pricing not permitted' using errcode='42501'; end if;
 select * into r from public.clinicos_price_suggestions(p_branch) x where x.service_id=p_service;
 if r.service_id is null then raise exception 'service not found' using errcode='22023'; end if;
 final := round(coalesce(p_price, r.suggested_price),2);
 if final<0 then raise exception 'invalid price' using errcode='22023'; end if;
 insert into public.clinicos_branch_service_prices(clinic_id,branch_id,service_id,price,material_cost,operating_cost)
 values(v_c,p_branch,p_service,final,r.material_cost+r.waste_cost+r.lab_cost,r.overhead_cost)
 on conflict(branch_id,service_id) do update set price=excluded.price, material_cost=excluded.material_cost, operating_cost=excluded.operating_cost;
 perform public.clinicos_log_audit(v_c,p_branch,'pricing.applied','service',p_service,jsonb_build_object('old',r.current_price,'new',final));
 return final;
end $function$;

-- import the material library (from the clinic cost sheet). Adds missing items; fills price/uses only where empty.
create or replace function public.clinicos_import_cost_library(p_clinic uuid, p_items jsonb)
 returns jsonb language plpgsql security definer set search_path to '' as $function$
declare e jsonb; v_id uuid; res jsonb := '{}'; added int := 0; n int;
begin
 if not public.clinicos_has_perm(p_clinic,'pricing.manage') or not public.clinicos_clinic_writable(p_clinic) then raise exception 'pricing not permitted' using errcode='42501'; end if;
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>300 then raise exception 'invalid items' using errcode='22023'; end if;
 for e in select * from jsonb_array_elements(p_items) loop
  if coalesce(length(btrim(e->>'name')),0)<2 or coalesce((e->>'uses')::numeric,0)<=0 then raise exception 'invalid items' using errcode='22023'; end if;
  select id into v_id from public.clinicos_inventory_items where clinic_id=p_clinic and lower(btrim(name))=lower(btrim(e->>'name')) limit 1;
  if v_id is null then
   select count(*) into n from public.clinicos_inventory_items where clinic_id=p_clinic;
   insert into public.clinicos_inventory_items(clinic_id,sku,name,unit,minimum_qty,category,active,pack_price,uses_per_pack)
   values(p_clinic, coalesce(nullif(e->>'key',''),'M')||'-'||(n+1), btrim(e->>'name'), coalesce(nullif(e->>'unit',''),'عبوة'), 1, nullif(e->>'category',''), true,
     nullif(e->>'price','')::numeric, (e->>'uses')::numeric)
   returning id into v_id; added := added+1;
  else
   update public.clinicos_inventory_items set pack_price=coalesce(pack_price,nullif(e->>'price','')::numeric),
     uses_per_pack=case when uses_per_pack=1 and pack_price is null then (e->>'uses')::numeric else uses_per_pack end where id=v_id;
  end if;
  res := res || jsonb_build_object(e->>'key', v_id);
 end loop;
 perform public.clinicos_log_audit(p_clinic,null,'pricing.library_imported','clinic',p_clinic,jsonb_build_object('added',added));
 return jsonb_build_object('added',added,'ids',res);
end $function$;

create or replace function public.clinicos_set_service_recipe(p_service uuid, p_lines jsonb, p_waste numeric default 0, p_lab numeric default 0, p_chair_minutes integer default null, p_basis text default null)
 returns integer language plpgsql security definer set search_path to '' as $function$
declare s record; e jsonb; n int := 0;
begin
 select * into s from public.clinicos_services where id=p_service;
 if s.id is null or not public.clinicos_has_perm(s.clinic_id,'pricing.manage') or not public.clinicos_clinic_writable(s.clinic_id) then raise exception 'pricing not permitted' using errcode='42501'; end if;
 if jsonb_typeof(coalesce(p_lines,'[]'))<>'array' then raise exception 'invalid recipe' using errcode='22023'; end if;
 if coalesce(p_waste,0)<0 or coalesce(p_lab,0)<0 then raise exception 'invalid recipe' using errcode='22023'; end if;
 delete from public.clinicos_service_materials where service_id=p_service;
 for e in select * from jsonb_array_elements(coalesce(p_lines,'[]')) loop
  if coalesce((e->>'quantity')::numeric,0)<=0 then continue; end if;
  if not exists(select 1 from public.clinicos_inventory_items where id=(e->>'item_id')::uuid and clinic_id=s.clinic_id) then raise exception 'item not found' using errcode='22023'; end if;
  insert into public.clinicos_service_materials(service_id,clinic_id,item_id,quantity) values(p_service,s.clinic_id,(e->>'item_id')::uuid,(e->>'quantity')::numeric)
  on conflict (service_id,item_id) do update set quantity=public.clinicos_service_materials.quantity+excluded.quantity;
  n := n+1;
 end loop;
 update public.clinicos_services set waste_cost=coalesce(p_waste,0), lab_cost=coalesce(p_lab,0), chair_minutes=p_chair_minutes, cost_basis=nullif(btrim(p_basis),'') where id=p_service;
 perform public.clinicos_log_audit(s.clinic_id,null,'pricing.recipe_saved','service',p_service,jsonb_build_object('lines',n,'basis',p_basis));
 return n;
end $function$;

-- ======================= 3) ONLINE BOOKING SLOTS =======================
create table if not exists public.clinicos_online_slots (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null references public.clinics(id) on delete cascade,
 branch_id uuid not null references public.branches(id) on delete cascade,
 doctor_id uuid references auth.users(id) on delete cascade,
 dow smallint not null check (dow between 0 and 6),
 start_time time not null, end_time time not null,
 slot_minutes integer not null default 30 check (slot_minutes between 10 and 240),
 active boolean not null default true,
 created_at timestamptz not null default now(),
 check (end_time > start_time));
alter table public.clinicos_online_slots enable row level security;
create policy os_read on public.clinicos_online_slots for select to authenticated using (public.clinicos_has_perm(clinic_id,'appointments.read'));
create policy os_write on public.clinicos_online_slots for all to authenticated
 using (public.clinicos_has_perm(clinic_id,'settings.manage')) with check (public.clinicos_has_perm(clinic_id,'settings.manage') and public.clinicos_clinic_writable(clinic_id));
create index if not exists clinicos_online_slots_branch on public.clinicos_online_slots(branch_id, dow) where active;

alter table public.clinicos_booking_requests add column if not exists doctor_id uuid references auth.users(id) on delete set null;

-- every free (time, doctor) on a date. doctor null = clinic-level slot (capacity like before)
create or replace function public.clinicos_online_free(p_clinic uuid, p_branch uuid, p_date date, p_doctor uuid default null)
 returns table(t text, doctor_id uuid) language plpgsql stable security definer set search_path to '' as $function$
declare tz text; r record; tt time; st timestamptz; en timestamptz; cap int; busy int;
begin
 select coalesce(timezone,'Africa/Cairo') into tz from public.clinicos_clinic_settings where clinic_id=p_clinic;
 for r in select * from public.clinicos_online_slots s where s.branch_id=p_branch and s.clinic_id=p_clinic and s.active and s.dow=extract(dow from p_date)::int
   and (p_doctor is null or s.doctor_id=p_doctor)
   and (s.doctor_id is null or public.clinicos_is_practitioner(p_clinic,s.doctor_id,p_branch))
   order by s.start_time loop
  if r.doctor_id is not null and exists(select 1 from public.clinicos_leave_requests lr join public.clinicos_employees e on e.id=lr.employee_id
      where e.user_id=r.doctor_id and e.clinic_id=p_clinic and lr.status='approved' and lr.kind not in ('late_permission','early_permission') and p_date between lr.starts_on and lr.ends_on) then continue; end if;
  tt := r.start_time;
  while tt + make_interval(mins=>r.slot_minutes) <= r.end_time loop
   st := (p_date + tt) at time zone tz; en := st + make_interval(mins=>r.slot_minutes);
   if st > now() + interval '30 minutes' then
    if r.doctor_id is not null then
     if not exists(select 1 from public.clinicos_appointments a where a.doctor_id=r.doctor_id and a.status not in ('cancelled','canceled','no_show') and a.starts_at<en and st<a.ends_at)
        and not exists(select 1 from public.clinicos_booking_requests q where q.doctor_id=r.doctor_id and q.status='new' and q.requested_start>=st and q.requested_start<en) then
      t := to_char(tt,'HH24:MI'); doctor_id := r.doctor_id; return next;
     end if;
    else
     select greatest(1,count(*)) into cap from public.clinic_memberships m where m.clinic_id=p_clinic and m.active and public.clinicos_is_practitioner(p_clinic,m.user_id,p_branch);
     select count(*) into busy from public.clinicos_appointments a where a.branch_id=p_branch and a.status not in ('cancelled','canceled','no_show') and a.starts_at<en and st<a.ends_at;
     busy := busy + (select count(*) from public.clinicos_booking_requests q where q.branch_id=p_branch and q.status='new' and q.requested_start=st);
     if busy<cap then t := to_char(tt,'HH24:MI'); doctor_id := null; return next; end if;
    end if;
   end if;
   tt := tt + make_interval(mins=>r.slot_minutes);
  end loop;
 end loop;
end $function$;
revoke all on function public.clinicos_online_free(uuid,uuid,date,uuid) from public, anon, authenticated;

create or replace function public.clinicos_public_booking_info(p_slug text)
 returns jsonb language plpgsql stable security definer set search_path to '' as $function$
declare c uuid := public.clinicos_booking_clinic(p_slug); s public.clinicos_clinic_settings%rowtype;
begin
 if c is null then return jsonb_build_object('ok',false); end if;
 select * into s from public.clinicos_clinic_settings where clinic_id=c;
 return jsonb_build_object('ok',true,'name',coalesce(s.display_name,(select name from public.clinics where id=c)),'phone',s.phone,'address',s.address,'logo',s.logo_data,'note',s.booking_note,
  'work_start',to_char(s.work_start,'HH24:MI'),'work_end',to_char(s.work_end,'HH24:MI'),'work_days',s.work_days,'minutes',s.default_appointment_minutes,
  'branches',(select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.is_primary desc,b.name),'[]') from public.branches b where b.clinic_id=c and b.status='active' and (b.is_primary or b.paid_until>now())),
  'services',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'minutes',x.duration_minutes) order by x.name),'[]') from public.clinicos_services x where x.clinic_id=c and x.active),
  'schedule',(select coalesce(jsonb_agg(distinct jsonb_build_object('branch',o.branch_id,'doctor',o.doctor_id,'dow',o.dow)),'[]') from public.clinicos_online_slots o where o.clinic_id=c and o.active),
  'doctors',(select coalesce(jsonb_agg(jsonb_build_object('id',d.doctor_id,'name',d.nm) order by d.nm),'[]') from (
     select distinct o.doctor_id, coalesce((select e.full_name from public.clinicos_employees e where e.clinic_id=c and e.user_id=o.doctor_id and e.active limit 1),'طبيب') nm
     from public.clinicos_online_slots o where o.clinic_id=c and o.active and o.doctor_id is not null) d));
end $function$;

drop function if exists public.clinicos_public_book(text,uuid,text,text,date,text,uuid,text,boolean);
drop function if exists public.clinicos_public_booking_slots(text,uuid,date);

create function public.clinicos_public_booking_slots(p_slug text, p_branch uuid, p_date date, p_doctor uuid default null)
 returns text[] language plpgsql stable security definer set search_path to '' as $function$
declare c uuid := public.clinicos_booking_clinic(p_slug); s public.clinicos_clinic_settings%rowtype; t timestamp; tz text; cap int; res text[] := '{}'; st timestamptz; en timestamptz; busy int;
begin
 if c is null or not exists(select 1 from public.branches where id=p_branch and clinic_id=c and status='active') then return '{}'; end if;
 if p_date < current_date or p_date > current_date + 60 then return '{}'; end if;
 if exists(select 1 from public.clinicos_online_slots o where o.branch_id=p_branch and o.clinic_id=c and o.active) then
  select coalesce(array_agg(distinct f.t order by f.t),'{}') into res from public.clinicos_online_free(c,p_branch,p_date,p_doctor) f;
  return res;
 end if;
 -- no online schedule defined yet: old behaviour (clinic working hours)
 select * into s from public.clinicos_clinic_settings where clinic_id=c; tz := coalesce(s.timezone,'Africa/Cairo');
 if not (extract(dow from p_date)::int = any(s.work_days)) then return '{}'; end if;
 select greatest(1,count(*)) into cap from public.clinic_memberships m where m.clinic_id=c and m.active and m.role in ('doctor','medical_manager')
  and exists(select 1 from public.branch_access ba where ba.clinic_id=c and ba.branch_id=p_branch and ba.user_id=m.user_id);
 t := p_date + s.work_start;
 while t + make_interval(mins=>s.default_appointment_minutes) <= p_date + s.work_end loop
  st := t at time zone tz; en := st + make_interval(mins=>s.default_appointment_minutes);
  if st > now() + interval '30 minutes' then
   select count(*) into busy from public.clinicos_appointments a where a.branch_id=p_branch and a.status not in ('cancelled','canceled','no_show') and a.starts_at<en and st<a.ends_at;
   busy := busy + (select count(*) from public.clinicos_booking_requests r where r.branch_id=p_branch and r.status='new' and r.requested_start=st);
   if busy < cap then res := res || to_char(t,'HH24:MI'); end if;
  end if;
  t := t + make_interval(mins=>s.default_appointment_minutes);
 end loop;
 return res;
end $function$;

create function public.clinicos_public_book(p_slug text, p_branch uuid, p_name text, p_phone text, p_date date, p_time text, p_service uuid default null, p_notes text default null, p_consent boolean default false, p_doctor uuid default null)
 returns jsonb language plpgsql security definer set search_path to '' as $function$
declare c uuid := public.clinicos_booking_clinic(p_slug); v_phone text := regexp_replace(coalesce(p_phone,''),'[^0-9+]','','g'); tz text; st timestamptz; v record; v_doc uuid;
begin
 if c is null then raise exception 'booking unavailable' using errcode='22023'; end if;
 if coalesce(p_consent,false) is not true then raise exception 'consent required' using errcode='22023'; end if;
 if v_phone !~ '^\+?[0-9]{8,15}$' then raise exception 'invalid phone' using errcode='22023'; end if;
 if coalesce(length(btrim(p_name)),0) < 2 then raise exception 'name required' using errcode='22023'; end if;
 if not (p_time = any(public.clinicos_public_booking_slots(p_slug,p_branch,p_date,p_doctor))) then raise exception 'slot not available' using errcode='23P01'; end if;
 if (select count(*) from public.clinicos_booking_requests r where r.clinic_id=c and r.phone=v_phone and r.status='new') >= 2 then raise exception 'too many pending requests for this phone' using errcode='42501'; end if;
 if (select count(*) from public.clinicos_booking_requests r where r.clinic_id=c and r.created_at > now()-interval '1 hour') >= 30 then raise exception 'busy, try later' using errcode='42501'; end if;
 if exists(select 1 from public.clinicos_online_slots o where o.branch_id=p_branch and o.clinic_id=c and o.active) then
  select f.doctor_id into v_doc from public.clinicos_online_free(c,p_branch,p_date,p_doctor) f where f.t=p_time order by f.doctor_id nulls last limit 1;
 end if;
 select coalesce(timezone,'Africa/Cairo') into tz from public.clinicos_clinic_settings where clinic_id=c;
 st := (p_date + p_time::time) at time zone tz;
 insert into public.clinicos_booking_requests(clinic_id,branch_id,full_name,phone,service_id,requested_start,notes,consent_at,doctor_id)
 values(c,p_branch,btrim(p_name),v_phone,(select x.id from public.clinicos_services x where x.id=p_service and x.clinic_id=c),st,nullif(btrim(p_notes),''),now(),v_doc) returning ref_no, requested_start into v;
 return jsonb_build_object('ok',true,'ref',v.ref_no,'starts_at',v.requested_start,
  'doctor',(select e.full_name from public.clinicos_employees e where e.clinic_id=c and e.user_id=v_doc and e.active limit 1));
end $function$;
grant execute on function public.clinicos_public_booking_slots(text,uuid,date,uuid) to anon, authenticated;
grant execute on function public.clinicos_public_book(text,uuid,text,text,date,text,uuid,text,boolean,uuid) to anon, authenticated;
grant execute on function public.clinicos_public_booking_info(text) to anon, authenticated;

-- confirm: use the doctor the patient picked unless reception chooses another
create or replace function public.clinicos_confirm_booking(p_request uuid, p_starts_at timestamp with time zone default null, p_doctor uuid default null)
 returns uuid language plpgsql security definer set search_path to '' as $function$
declare r public.clinicos_booking_requests%rowtype; pid uuid; appt uuid; mins int; dur int; is_new boolean := false;
begin
 select * into r from public.clinicos_booking_requests where id=p_request for update;
 if r.id is null or not public.clinicos_can_access_branch(r.clinic_id,r.branch_id,true) or not public.clinicos_has_perm(r.clinic_id,'appointments.write') or not public.clinicos_has_perm(r.clinic_id,'patients.write')
  then raise exception 'not permitted' using errcode='42501'; end if;
 if r.status<>'new' then raise exception 'request already handled' using errcode='22023'; end if;
 select id into pid from public.patients where clinic_id=r.clinic_id and branch_id=r.branch_id and (phone=r.phone or phone=regexp_replace(r.phone,'^\+?20','0')) order by created_at limit 1;
 if pid is null then
  insert into public.patients(clinic_id,branch_id,full_name,phone,referral_source,whatsapp_opt_in) values(r.clinic_id,r.branch_id,r.full_name,r.phone,'حجز أونلاين',r.consent_at is not null) returning id into pid;
  is_new := true;
 end if;
 if r.consent_at is not null and (is_new or (select consent_at from public.patients where id=pid) is null) then
  perform public.clinicos_write_patient_consent(r.clinic_id,pid,'given','online','عبر صفحة الحجز الأونلاين');
 end if;
 select default_appointment_minutes into mins from public.clinicos_clinic_settings where clinic_id=r.clinic_id;
 select duration_minutes into dur from public.clinicos_services where id=r.service_id;
 insert into public.clinicos_appointments(clinic_id,branch_id,patient_id,starts_at,ends_at,status,doctor_id,service_id,reason,notes,source)
 values(r.clinic_id,r.branch_id,pid,coalesce(p_starts_at,r.requested_start),coalesce(p_starts_at,r.requested_start)+make_interval(mins=>coalesce(dur,mins,30)),'confirmed',coalesce(p_doctor,r.doctor_id),r.service_id,'حجز أونلاين',r.notes,'website')
 returning id into appt;
 update public.clinicos_booking_requests set status='confirmed', appointment_id=appt, patient_id=pid, handled_by=auth.uid(), handled_at=now() where id=p_request;
 perform public.clinicos_log_audit(r.clinic_id,r.branch_id,'booking.confirmed','booking_request',p_request,jsonb_build_object('appointment',appt));
 return appt;
end $function$;
