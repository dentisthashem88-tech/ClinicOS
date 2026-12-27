-- Every service line needs the doctor who did it. If none is chosen, use the doctor the patient's case is under:
-- today's appointment → active treatment plan → last appointment (180 days). Otherwise refuse.
create or replace function public.clinicos_patient_case_doctor(p_patient uuid, p_branch uuid default null)
returns uuid language plpgsql stable security definer set search_path='' as $$
declare p record; tz text; d uuid; br uuid;
begin
 select id, clinic_id, branch_id into p from public.patients where id=p_patient;
 if p.id is null or not public.clinicos_can_access_branch(p.clinic_id, coalesce(p_branch,p.branch_id), false) then return null; end if;
 br := coalesce(p_branch, p.branch_id);
 tz := coalesce((select nullif(timezone,'') from public.clinicos_clinic_settings where clinic_id=p.clinic_id),'Africa/Cairo');
 select a.doctor_id into d from public.clinicos_appointments a
  where a.patient_id=p.id and a.doctor_id is not null and a.status not in ('cancelled','canceled','no_show','rescheduled')
    and (a.starts_at at time zone tz)::date = (now() at time zone tz)::date
    and public.clinicos_is_practitioner(p.clinic_id, a.doctor_id, br)
  order by (a.status in ('checked_in','in_progress')) desc, abs(extract(epoch from a.starts_at-now())) limit 1;
 if d is not null then return d; end if;
 select t.doctor_id into d from public.clinicos_treatment_plans t
  where t.patient_id=p.id and t.doctor_id is not null and t.status in ('accepted','in_progress','proposed')
    and public.clinicos_is_practitioner(p.clinic_id, t.doctor_id, br)
  order by (t.status='in_progress') desc, (t.status='accepted') desc, t.created_at desc limit 1;
 if d is not null then return d; end if;
 select a.doctor_id into d from public.clinicos_appointments a
  where a.patient_id=p.id and a.doctor_id is not null and a.status not in ('cancelled','canceled','no_show','rescheduled')
    and a.starts_at <= now() and a.starts_at > now() - interval '180 days'
    and public.clinicos_is_practitioner(p.clinic_id, a.doctor_id, br)
  order by a.starts_at desc limit 1;
 return d;
end $$;
revoke all on function public.clinicos_patient_case_doctor(uuid,uuid) from public, anon;
grant execute on function public.clinicos_patient_case_doctor(uuid,uuid) to authenticated;

do $m$
declare d text;
begin
 d := pg_get_functiondef('public.clinicos_add_visit_service(uuid,uuid,numeric,numeric,numeric,text,boolean,text,uuid,uuid)'::regprocedure);
 if position('clinicos_patient_case_doctor' in d) > 0 then return; end if;
 d := replace(d, $a$  perf := coalesce(p_doctor, case when public.clinicos_is_practitioner(p.clinic_id, auth.uid(), br) then auth.uid() end);$a$,
  $a$  perf := coalesce(p_doctor, case when public.clinicos_is_practitioner(p.clinic_id, auth.uid(), br) then auth.uid() end, public.clinicos_patient_case_doctor(p.id, br));
  if perf is null then raise exception 'service doctor required' using errcode = '22023'; end if;$a$);
 if position('clinicos_patient_case_doctor' in d) = 0 then raise exception 'add_visit_service patch did not apply'; end if;
 execute d;
end $m$;
