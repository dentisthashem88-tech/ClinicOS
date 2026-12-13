-- 1) Security fix: views must respect the caller's row security (they bypassed RLS before).
alter view public.clinicos_dental_chart_current set (security_invoker = true);
alter view public.clinicos_treatment_plan_totals set (security_invoker = true);

-- 2) Doctors see only their own patients and appointments (clinic setting, on by default).
alter table public.clinicos_clinic_settings add column doctors_own_patients_only boolean not null default true;

create or replace function public.clinicos_doctor_scoped(p_clinic uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists(select 1 from public.clinic_memberships m join public.clinicos_clinic_settings s on s.clinic_id = m.clinic_id
                where m.clinic_id = p_clinic and m.user_id = (select auth.uid()) and m.active and m.role = 'doctor' and s.doctors_own_patients_only)
$$;

create or replace function public.clinicos_patient_visible(p_clinic uuid, p_patient uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select not public.clinicos_doctor_scoped(p_clinic)
    or exists(select 1 from public.clinicos_appointments a where a.patient_id = p_patient and a.doctor_id = (select auth.uid()))
    or exists(select 1 from public.clinicos_treatment_plans t where t.patient_id = p_patient and (t.doctor_id = (select auth.uid()) or t.created_by = (select auth.uid())))
    or exists(select 1 from public.clinicos_clinical_notes n where n.patient_id = p_patient and n.author_id = (select auth.uid()))
    or exists(select 1 from public.patients p where p.id = p_patient and p.created_by = (select auth.uid()))
$$;
revoke execute on function public.clinicos_doctor_scoped(uuid) from public, anon;
revoke execute on function public.clinicos_patient_visible(uuid, uuid) from public, anon;
grant execute on function public.clinicos_doctor_scoped(uuid) to authenticated;
grant execute on function public.clinicos_patient_visible(uuid, uuid) to authenticated;

create index if not exists clinicos_appointments_patient_doctor_idx on public.clinicos_appointments(patient_id, doctor_id);
create index if not exists clinicos_clinical_notes_patient_author_idx on public.clinicos_clinical_notes(patient_id, author_id);

-- restrictive policies are ANDed with the existing ones
create policy doctor_scope on public.patients as restrictive for select to authenticated
  using (created_by = (select auth.uid()) or public.clinicos_patient_visible(clinic_id, id));
create policy doctor_scope on public.clinicos_appointments as restrictive for select to authenticated
  using (not public.clinicos_doctor_scoped(clinic_id) or doctor_id = (select auth.uid()));
do $$ declare t text; begin
  foreach t in array array['clinicos_treatment_plans','clinicos_treatment_plan_items','clinicos_dental_chart_entries','clinicos_patient_medical_profiles',
                           'clinicos_patient_files','clinicos_lab_orders','clinicos_patient_consents','clinicos_patient_coverages','clinicos_clinical_notes'] loop
    execute format('create policy doctor_scope on public.%I as restrictive for select to authenticated using (public.clinicos_patient_visible(clinic_id, patient_id))', t);
  end loop;
end $$;

create or replace function public.clinicos_set_doctor_scope(p_clinic uuid, p_on boolean) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not public.clinicos_is_owner(p_clinic) then raise exception 'owner only' using errcode = '42501'; end if;
  update public.clinicos_clinic_settings set doctors_own_patients_only = p_on, updated_by = auth.uid(), updated_at = now() where clinic_id = p_clinic;
  perform public.clinicos_log_audit(p_clinic, null, 'settings.doctor_scope', 'clinic', p_clinic, jsonb_build_object('on', p_on));
end $$;
revoke execute on function public.clinicos_set_doctor_scope(uuid, boolean) from public, anon;
grant execute on function public.clinicos_set_doctor_scope(uuid, boolean) to authenticated;
