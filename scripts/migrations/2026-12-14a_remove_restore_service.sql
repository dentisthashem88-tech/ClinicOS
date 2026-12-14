-- Remove a service from pricing: hard delete if never used, otherwise archive (active=false) to keep history.
create or replace function public.clinicos_remove_service(p_service uuid)
returns text language plpgsql security definer set search_path to '' as $$
declare v_c uuid; v_name text; v_used boolean;
begin
  select clinic_id, name into v_c, v_name from public.clinicos_services where id = p_service;
  if v_c is null then raise exception 'not found'; end if;
  if not public.clinicos_has_perm(v_c, 'pricing.manage') then raise exception 'pricing not permitted'; end if;
  if not public.clinicos_clinic_writable(v_c) then raise exception 'subscription inactive: read-only mode'; end if;
  v_used := exists(select 1 from public.clinicos_appointments where service_id = p_service)
    or exists(select 1 from public.clinicos_invoice_items where service_id = p_service)
    or exists(select 1 from public.clinicos_treatment_plan_items where service_id = p_service)
    or exists(select 1 from public.clinicos_booking_requests where service_id = p_service)
    or exists(select 1 from public.clinicos_payer_contract_services where service_id = p_service);
  if v_used then
    update public.clinicos_services set active = false where id = p_service;
    perform public.clinicos_log_audit(v_c, null, 'service.archive', 'service', p_service, jsonb_build_object('name', v_name));
    return 'archived';
  end if;
  delete from public.clinicos_service_materials where service_id = p_service;
  delete from public.clinicos_branch_service_prices where service_id = p_service;
  delete from public.clinicos_services where id = p_service;
  perform public.clinicos_log_audit(v_c, null, 'service.delete', 'service', p_service, jsonb_build_object('name', v_name));
  return 'deleted';
end $$;

create or replace function public.clinicos_restore_service(p_service uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare v_c uuid;
begin
  select clinic_id into v_c from public.clinicos_services where id = p_service;
  if v_c is null then raise exception 'not found'; end if;
  if not public.clinicos_has_perm(v_c, 'pricing.manage') then raise exception 'pricing not permitted'; end if;
  update public.clinicos_services set active = true where id = p_service;
  perform public.clinicos_log_audit(v_c, null, 'service.restore', 'service', p_service, null);
end $$;

revoke all on function public.clinicos_remove_service(uuid) from public, anon;
revoke all on function public.clinicos_restore_service(uuid) from public, anon;
grant execute on function public.clinicos_remove_service(uuid) to authenticated;
grant execute on function public.clinicos_restore_service(uuid) to authenticated;
