-- Auto-reprice services when a material's price changes, manual-price flag, link a material to services.
alter table public.clinicos_pricing_settings add column if not exists auto_reprice boolean not null default false;
alter table public.clinicos_branch_service_prices add column if not exists manual boolean not null default false;

create or replace function public.clinicos_apply_service_price(p_branch uuid, p_service uuid, p_price numeric default null)
returns numeric language plpgsql security definer set search_path to '' as $$
declare v_c uuid; r record; final numeric;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,true) or not public.clinicos_has_perm(v_c,'pricing.manage') then raise exception 'pricing not permitted' using errcode='42501'; end if;
 select * into r from public.clinicos_price_suggestions(p_branch) x where x.service_id=p_service;
 if r.service_id is null then raise exception 'service not found' using errcode='22023'; end if;
 final := round(coalesce(p_price, r.suggested_price),2);
 if final<0 then raise exception 'invalid price' using errcode='22023'; end if;
 insert into public.clinicos_branch_service_prices(clinic_id,branch_id,service_id,price,material_cost,operating_cost,manual)
 values(v_c,p_branch,p_service,final,r.material_cost+r.waste_cost+r.lab_cost,r.overhead_cost,p_price is not null)
 on conflict(branch_id,service_id) do update set price=excluded.price, material_cost=excluded.material_cost, operating_cost=excluded.operating_cost, manual=excluded.manual;
 perform public.clinicos_log_audit(v_c,p_branch,'pricing.applied','service',p_service,jsonb_build_object('old',r.current_price,'new',final,'manual',p_price is not null));
 return final;
end $$;

-- internal: no permission check, not granted to clients
create or replace function public.clinicos_auto_reprice(p_clinic uuid, p_services uuid[])
returns integer language plpgsql security definer set search_path to '' as $$
declare br uuid; r record; n int := 0;
begin
 if p_services is null or cardinality(p_services)=0 then return 0; end if;
 for br in select branch_id from public.clinicos_pricing_settings where clinic_id=p_clinic and auto_reprice loop
  begin
   for r in select x.*, bp.manual, bp.service_id as has_row from public.clinicos_price_suggestions(br) x
     left join public.clinicos_branch_service_prices bp on bp.branch_id=br and bp.service_id=x.service_id
     where x.service_id = any(p_services) loop
    if r.has_row is not null and r.manual then continue; end if;          -- manual price stays
    if r.has_row is null and coalesce(r.current_price,0)>0 then continue; end if; -- old fixed price, never applied here
    if r.suggested_price is null or r.suggested_price<=0 or r.suggested_price=r.current_price then continue; end if;
    insert into public.clinicos_branch_service_prices(clinic_id,branch_id,service_id,price,material_cost,operating_cost,manual)
    values(p_clinic,br,r.service_id,r.suggested_price,r.material_cost+r.waste_cost+r.lab_cost,r.overhead_cost,false)
    on conflict(branch_id,service_id) do update set price=excluded.price, material_cost=excluded.material_cost, operating_cost=excluded.operating_cost, manual=false;
    perform public.clinicos_log_audit(p_clinic,br,'pricing.auto','service',r.service_id,jsonb_build_object('old',r.current_price,'new',r.suggested_price));
    n := n+1;
   end loop;
  exception when others then null; -- e.g. branch pricing settings incomplete: skip that branch
  end;
 end loop;
 return n;
end $$;
revoke all on function public.clinicos_auto_reprice(uuid, uuid[]) from public, anon, authenticated;

create or replace function public.clinicos_trg_item_reprice()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
 perform public.clinicos_auto_reprice(new.clinic_id, array(select service_id from public.clinicos_service_materials where item_id=new.id));
 return null;
end $$;
revoke all on function public.clinicos_trg_item_reprice() from public, anon, authenticated;
drop trigger if exists clinicos_item_reprice on public.clinicos_inventory_items;
create trigger clinicos_item_reprice after update of pack_price, uses_per_pack on public.clinicos_inventory_items
 for each row when (old.pack_price is distinct from new.pack_price or old.uses_per_pack is distinct from new.uses_per_pack)
 execute function public.clinicos_trg_item_reprice();

create or replace function public.clinicos_set_service_recipe(p_service uuid, p_lines jsonb, p_waste numeric default 0, p_lab numeric default 0, p_chair_minutes integer default null, p_basis text default null)
returns integer language plpgsql security definer set search_path to '' as $$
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
 perform public.clinicos_auto_reprice(s.clinic_id, array[p_service]);
 return n;
end $$;

-- Link one material to many services (quantity per case). Lines not listed are unlinked.
create or replace function public.clinicos_set_item_services(p_item uuid, p_lines jsonb)
returns integer language plpgsql security definer set search_path to '' as $$
declare it record; e jsonb; n int := 0; v_old uuid[]; v_new uuid[] := '{}';
begin
 select * into it from public.clinicos_inventory_items where id=p_item;
 if it.id is null or not public.clinicos_has_perm(it.clinic_id,'pricing.manage') or not public.clinicos_clinic_writable(it.clinic_id) then raise exception 'pricing not permitted' using errcode='42501'; end if;
 if jsonb_typeof(coalesce(p_lines,'[]'))<>'array' then raise exception 'invalid recipe' using errcode='22023'; end if;
 v_old := array(select service_id from public.clinicos_service_materials where item_id=p_item);
 for e in select * from jsonb_array_elements(coalesce(p_lines,'[]')) loop
  if coalesce((e->>'quantity')::numeric,0)<=0 then continue; end if;
  if not exists(select 1 from public.clinicos_services where id=(e->>'service_id')::uuid and clinic_id=it.clinic_id) then raise exception 'service not found' using errcode='22023'; end if;
  insert into public.clinicos_service_materials(service_id,clinic_id,item_id,quantity) values((e->>'service_id')::uuid,it.clinic_id,p_item,(e->>'quantity')::numeric)
  on conflict (service_id,item_id) do update set quantity=excluded.quantity;
  v_new := v_new || (e->>'service_id')::uuid; n := n+1;
 end loop;
 delete from public.clinicos_service_materials where item_id=p_item and not (service_id = any(v_new));
 perform public.clinicos_log_audit(it.clinic_id,null,'pricing.item_linked','inventory_item',p_item,jsonb_build_object('services',n));
 perform public.clinicos_auto_reprice(it.clinic_id, array(select distinct u from unnest(v_old || v_new) u));
 return n;
end $$;
revoke all on function public.clinicos_set_item_services(uuid, jsonb) from public, anon;
grant execute on function public.clinicos_set_item_services(uuid, jsonb) to authenticated;
