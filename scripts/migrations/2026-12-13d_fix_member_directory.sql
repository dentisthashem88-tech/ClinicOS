-- Fix: "column reference user_id is ambiguous" (RETURNS TABLE column clashed with the membership check).
create or replace function public.clinicos_member_directory(p_clinic uuid)
 returns table(user_id uuid, email text, role text, active boolean, full_name text, branches uuid[])
 language plpgsql stable security definer set search_path to '' as $function$
begin
 if not exists(select 1 from public.clinic_memberships cm where cm.clinic_id=p_clinic and cm.user_id=auth.uid() and cm.active) then raise exception 'not a member' using errcode='42501'; end if;
 return query select m.user_id, u.email::text, m.role, m.active,
  (select e.full_name from public.clinicos_employees e where e.clinic_id=m.clinic_id and e.user_id=m.user_id limit 1),
  coalesce((select array_agg(ba.branch_id) from public.branch_access ba where ba.clinic_id=m.clinic_id and ba.user_id=m.user_id),'{}')
 from public.clinic_memberships m join auth.users u on u.id=m.user_id
 where m.clinic_id=p_clinic and (m.active or public.clinicos_has_perm(p_clinic,'staff.manage'))
 order by m.role, u.email;
end $function$;
