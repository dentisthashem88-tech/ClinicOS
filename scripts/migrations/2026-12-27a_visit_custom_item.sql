-- Free line on the patient's open invoice from the visit screen: an extra charge on a service, or a custom item with its own price
create or replace function public.clinicos_add_visit_custom(p_patient uuid, p_description text, p_quantity numeric, p_unit_price numeric,
  p_doctor uuid default null, p_branch uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p record; br uuid; inv uuid; item uuid; perf uuid; qty numeric := coalesce(p_quantity,1); d text := btrim(coalesce(p_description,''));
begin
  select id, clinic_id, branch_id into p from public.patients where id = p_patient;
  br := coalesce(p_branch, p.branch_id);
  if p.id is null or not public.clinicos_can_access_branch(p.clinic_id, br, true)
     or not (public.clinicos_can_access_branch(p.clinic_id, p.branch_id, true) or p.branch_id = any(public.clinicos_readable_patient_branches()))
     or not (public.clinicos_has_perm(p.clinic_id, 'clinical.write') or public.clinicos_has_perm(p.clinic_id, 'billing.write'))
     or not public.clinicos_patient_visible(p.clinic_id, p.id) or not public.clinicos_clinic_writable(p.clinic_id) then
    raise exception 'not permitted' using errcode = '42501'; end if;
  if length(d) < 2 or length(d) > 300 then raise exception 'item description required' using errcode = '22023'; end if;
  if qty <= 0 or qty > 100 then raise exception 'invalid quantity' using errcode = '22023'; end if;
  if p_unit_price is null or p_unit_price <= 0 or p_unit_price > 10000000 or p_unit_price*100 <> trunc(p_unit_price*100) then raise exception 'invalid item price' using errcode = '22023'; end if;
  perf := coalesce(p_doctor, case when public.clinicos_is_practitioner(p.clinic_id, auth.uid(), br) then auth.uid() end);
  if p_doctor is not null and not public.clinicos_is_practitioner(p.clinic_id, p_doctor, br) then raise exception 'doctor not assigned to branch' using errcode = '22023'; end if;
  inv := public.clinicos_open_patient_invoice(p.id, br);
  insert into public.clinicos_invoice_items(clinic_id, branch_id, invoice_id, description, quantity, unit_price, service_id, performed_by, list_price, discount_amount, added_by)
  values (p.clinic_id, br, inv, d, qty, p_unit_price, null, perf, p_unit_price, 0, auth.uid()) returning id into item;
  perform public.clinicos_log_audit(p.clinic_id, br, 'visit.custom_added', 'invoice_item', item,
    jsonb_build_object('description', d, 'qty', qty, 'price', p_unit_price), null);
  return jsonb_build_object('item', item, 'invoice', inv, 'net', round(qty * p_unit_price, 2));
end $$;
revoke all on function public.clinicos_add_visit_custom(uuid,text,numeric,numeric,uuid,uuid) from public, anon;
grant execute on function public.clinicos_add_visit_custom(uuid,text,numeric,numeric,uuid,uuid) to authenticated;
