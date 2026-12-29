-- Doctor list inside the app: use the account's own name (auth full_name) before falling back to the email,
-- so a doctor/owner with no employee file shows a name, same as the public booking page.
create or replace function public.clinicos_list_appointment_doctors(p_clinic uuid, p_branch uuid)
 returns table(doctor_id uuid, label text)
 language plpgsql stable security definer set search_path to ''
as $function$
begin
  if not exists(select 1 from public.clinic_memberships m
    where m.clinic_id=p_clinic and m.user_id=auth.uid() and m.active and public.clinicos_has_perm(m.clinic_id,'appointments.read'))
    or not public.clinicos_can_access_branch(p_clinic,p_branch,false)
  then raise exception 'appointment doctor list access denied' using errcode='42501'; end if;
  return query
  select m.user_id, coalesce((select e.full_name from public.clinicos_employees e where e.clinic_id = m.clinic_id and e.user_id = m.user_id and e.active limit 1),
                             nullif(btrim(u.raw_user_meta_data->>'full_name'),''), u.email::text)
  from public.clinic_memberships m join auth.users u on u.id=m.user_id
  where m.clinic_id=p_clinic and public.clinicos_is_practitioner(p_clinic, m.user_id, p_branch)
  order by 2, 1;
end $function$;
