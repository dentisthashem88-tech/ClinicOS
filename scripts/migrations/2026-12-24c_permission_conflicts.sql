-- Separation of duties: detect staff who collect patient money and also spend / buy / price.
CREATE OR REPLACE FUNCTION public.clinicos_member_has_perm(p_clinic uuid, p_user uuid, p_perm text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.clinic_memberships m where m.clinic_id=p_clinic and m.user_id=p_user and m.active
    and (m.role='owner' or coalesce((select o.granted from public.clinicos_member_permissions o where o.clinic_id=m.clinic_id and o.user_id=m.user_id and o.permission=p_perm),
         exists(select 1 from public.clinicos_role_permissions rp where rp.role=m.role and rp.permission=p_perm))))
$function$
;
revoke all on function public.clinicos_member_has_perm(uuid,uuid,text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.clinicos_permission_conflicts(p_clinic uuid)
 RETURNS TABLE(user_id uuid, name text, role text, conflict text, label text, remove_perm text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not (public.clinicos_is_owner(p_clinic) or public.clinicos_has_perm(p_clinic,'staff.manage')) then raise exception 'not permitted' using errcode='42501'; end if;
 return query
 with mem as (
   select m.user_id, m.role, coalesce((select e.full_name from public.clinicos_employees e where e.clinic_id=m.clinic_id and e.user_id=m.user_id and e.active limit 1),
          (select u.raw_user_meta_data->>'full_name' from auth.users u where u.id=m.user_id),(select u.email from auth.users u where u.id=m.user_id)) nm
   from public.clinic_memberships m where m.clinic_id=p_clinic and m.active and m.role not in ('owner','deputy_owner')),
 pairs(code, lbl, rm) as (values
   ('cash_expenses','بيحصّل فلوس المرضى وكمان بيسجّل مصروفات من الخزنة','expenses.write'),
   ('cash_stock','بيحصّل فلوس المرضى وكمان بيدخّل مشتريات مخزن (بتتسجل مصروف من الخزنة)','inventory.write'),
   ('cash_purchasing','بيحصّل فلوس المرضى وكمان بيعمل أوامر شراء','purchasing.manage'),
   ('cash_pricing','بيحصّل فلوس المرضى وكمان بيغيّر أسعار الخدمات','pricing.manage'))
 select mem.user_id, mem.nm, mem.role, pairs.code, pairs.lbl, pairs.rm
 from mem cross join pairs
 where public.clinicos_member_has_perm(p_clinic, mem.user_id, 'payments.record')
   and public.clinicos_member_has_perm(p_clinic, mem.user_id, pairs.rm)
 order by mem.nm, pairs.code;
end $function$
;
revoke all on function public.clinicos_permission_conflicts(uuid) from public, anon;
grant execute on function public.clinicos_permission_conflicts(uuid) to authenticated;
