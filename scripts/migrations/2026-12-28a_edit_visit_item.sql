-- Edit a line on the patient's open (draft) invoice: change the service, its price, quantity, details, discount and doctor.
-- A price lower than the price list counts against the clinic's maximum-discount limit.
create or replace function public.clinicos_visit_item_detail(p_item uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare it public.clinicos_invoice_items%rowtype; st text; official numeric;
begin
 select * into it from public.clinicos_invoice_items where id=p_item;
 if it.id is null or not public.clinicos_can_access_branch(it.clinic_id, it.branch_id, false)
    or not (public.clinicos_has_perm(it.clinic_id,'billing.write') or (it.added_by=auth.uid() and public.clinicos_has_perm(it.clinic_id,'clinical.write'))) then
  raise exception 'not permitted' using errcode='42501'; end if;
 select status into st from public.clinicos_invoices where id=it.invoice_id;
 if it.service_id is not null then select price into official from public.clinicos_branch_service_prices where branch_id=it.branch_id and service_id=it.service_id; end if;
 return jsonb_build_object('id',it.id,'service_id',it.service_id,'description',it.description,'quantity',it.quantity,
  'price',coalesce(it.list_price,it.unit_price),'official_price',official,'discount',coalesce(it.discount_amount,0),'discount_note',it.discount_note,
  'doctor',it.performed_by,'draft',st='draft',
  'plan_linked',exists(select 1 from public.clinicos_treatment_plan_items t where t.invoice_item_id=it.id),
  'package_linked',exists(select 1 from public.clinicos_patient_packages pp where pp.invoice_item_id=it.id),
  'lab_linked',exists(select 1 from public.clinicos_lab_orders l where l.invoice_item_id=it.id));
end $$;
revoke all on function public.clinicos_visit_item_detail(uuid) from public, anon;
grant execute on function public.clinicos_visit_item_detail(uuid) to authenticated;

create or replace function public.clinicos_edit_visit_item(p_item uuid, p_service uuid, p_quantity numeric, p_price numeric,
  p_description text, p_discount numeric, p_discount_note text, p_doctor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare it public.clinicos_invoice_items%rowtype; st text; svc uuid; official numeric; sname text; price numeric; qty numeric;
 gross numeric; disc numeric; unit numeric; descr text; perf uuid; lim numeric; reduce numeric; linked boolean;
begin
 select * into it from public.clinicos_invoice_items where id=p_item for update;
 if it.id is null or not public.clinicos_can_access_branch(it.clinic_id, it.branch_id, true)
    or not (public.clinicos_has_perm(it.clinic_id,'billing.write') or (it.added_by=auth.uid() and public.clinicos_has_perm(it.clinic_id,'clinical.write')))
    or not public.clinicos_clinic_writable(it.clinic_id) then
  raise exception 'not permitted' using errcode='42501'; end if;
 select status into st from public.clinicos_invoices where id=it.invoice_id;
 if st <> 'draft' then raise exception 'invoice items locked after issuance' using errcode='22023'; end if;
 linked := exists(select 1 from public.clinicos_treatment_plan_items t where t.invoice_item_id=it.id)
        or exists(select 1 from public.clinicos_patient_packages pp where pp.invoice_item_id=it.id);
 svc := coalesce(p_service, it.service_id);
 if svc is distinct from it.service_id and linked then raise exception 'linked item: service cannot change' using errcode='22023'; end if;
 if svc is not null then
  select s.name, bp.price into sname, official from public.clinicos_services s
   join public.clinicos_branch_service_prices bp on bp.service_id=s.id and bp.branch_id=it.branch_id
   where s.id=svc and s.clinic_id=it.clinic_id and s.active;
  if sname is null then raise exception 'service not priced for invoice branch' using errcode='22023'; end if;
 end if;
 qty := coalesce(p_quantity, it.quantity);
 if qty <= 0 or qty > 100 then raise exception 'invalid quantity' using errcode='22023'; end if;
 price := coalesce(p_price, case when svc is distinct from it.service_id then official else coalesce(it.list_price,it.unit_price) end);
 if price is null or price <= 0 or price > 10000000 or price*100 <> trunc(price*100) then raise exception 'invalid item price' using errcode='22023'; end if;
 gross := round(price*qty,2);
 disc := coalesce(p_discount, case when svc is distinct from it.service_id then 0 else coalesce(it.discount_amount,0) end);
 if disc < 0 or disc > gross then raise exception 'invalid discount' using errcode='22023'; end if;
 unit := round((gross-disc)/qty,2); disc := gross - unit*qty;
 -- a price under the price list is a discount too: keep it within the clinic's limit
 if official is not null and official > 0 and not public.clinicos_has_perm(it.clinic_id,'billing.discount_any') then
  reduce := official*qty - unit*qty;
  select max_discount_percent into lim from public.clinicos_clinic_settings where clinic_id=it.clinic_id;
  lim := coalesce(lim,20);
  if reduce > round(official*qty*lim/100,2) + 0.01 then raise exception 'discount above allowed limit (% %%)', lim using errcode='42501'; end if;
 end if;
 descr := btrim(coalesce(nullif(btrim(p_description),''),
   case when svc is distinct from it.service_id then sname else it.description end));
 if length(descr) < 2 or length(descr) > 500 then raise exception 'item description required' using errcode='22023'; end if;
 perf := coalesce(p_doctor, it.performed_by);
 if p_doctor is not null and not public.clinicos_is_practitioner(it.clinic_id, p_doctor, it.branch_id) then raise exception 'doctor not assigned to branch' using errcode='22023'; end if;
 if svc is not null and perf is null then raise exception 'service doctor required' using errcode='22023'; end if;
 update public.clinicos_invoice_items set service_id=svc, description=descr, quantity=qty, list_price=price, unit_price=unit,
   discount_amount=disc, discount_note=case when p_discount_note is null then discount_note else nullif(btrim(p_discount_note),'') end, performed_by=perf
  where id=it.id;
 perform public.clinicos_log_audit(it.clinic_id, it.branch_id, 'visit.item_edited', 'invoice_item', it.id,
  jsonb_build_object('before', jsonb_build_object('service',it.service_id,'description',it.description,'qty',it.quantity,'price',coalesce(it.list_price,it.unit_price),'discount',it.discount_amount,'doctor',it.performed_by),
                     'after', jsonb_build_object('service',svc,'description',descr,'qty',qty,'price',price,'discount',disc,'doctor',perf)), null);
 return jsonb_build_object('item',it.id,'net',unit*qty);
end $$;
revoke all on function public.clinicos_edit_visit_item(uuid,uuid,numeric,numeric,text,numeric,text,uuid) from public, anon;
grant execute on function public.clinicos_edit_visit_item(uuid,uuid,numeric,numeric,text,numeric,text,uuid) to authenticated;
