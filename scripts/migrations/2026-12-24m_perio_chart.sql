-- Periodontal chart: one exam per visit, per tooth: 6 probing depths, 6 recessions, bleeding, plaque, mobility, furcation, missing
create table if not exists public.clinicos_perio_exams (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null references public.clinics(id) on delete cascade,
 branch_id uuid not null references public.branches(id),
 patient_id uuid not null references public.patients(id) on delete cascade,
 exam_date date not null,
 examined_by uuid references auth.users(id),
 data jsonb not null default '{}'::jsonb,
 notes text check (coalesce(length(notes),0) <= 2000),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists clinicos_perio_exams_patient_idx on public.clinicos_perio_exams(patient_id, exam_date desc);
create index if not exists clinicos_perio_exams_clinic_idx on public.clinicos_perio_exams(clinic_id, branch_id);
create index if not exists clinicos_perio_exams_by_idx on public.clinicos_perio_exams(examined_by);
alter table public.clinicos_perio_exams enable row level security;
revoke all on public.clinicos_perio_exams from anon;
grant select on public.clinicos_perio_exams to authenticated;
drop policy if exists perio_read on public.clinicos_perio_exams;
create policy perio_read on public.clinicos_perio_exams for select to authenticated
 using (public.clinicos_can_access_branch(clinic_id, branch_id, false) and public.clinicos_has_perm(clinic_id, 'clinical.read'));
drop policy if exists perio_doctor_scope on public.clinicos_perio_exams;
create policy perio_doctor_scope on public.clinicos_perio_exams as restrictive for select to authenticated
 using (public.clinicos_patient_visible(clinic_id, patient_id));

create or replace function public.clinicos_valid_perio(p jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare k text; t jsonb; x jsonb; n int;
begin
 if jsonb_typeof(p) <> 'object' then return false; end if;
 for k, t in select * from jsonb_each(p) loop
  if k !~ '^[1-8][1-8]$' or not public.clinicos_valid_teeth(array[k::smallint]) or jsonb_typeof(t) <> 'object' then return false; end if;
  for x in select value from jsonb_each(t) where key in ('pd','rec','bop','plq') loop
   if jsonb_typeof(x) <> 'array' or jsonb_array_length(x) <> 6 then return false; end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(coalesce(t->'pd','[]')) e where jsonb_typeof(e)<>'null' and (jsonb_typeof(e)<>'number' or (e::text)::numeric not between 0 and 20)) then return false; end if;
  if exists(select 1 from jsonb_array_elements(coalesce(t->'rec','[]')) e where jsonb_typeof(e)<>'null' and (jsonb_typeof(e)<>'number' or (e::text)::numeric not between -10 and 20)) then return false; end if;
  if exists(select 1 from jsonb_array_elements(coalesce(t->'bop','[]')||coalesce(t->'plq','[]')) e where jsonb_typeof(e) not in ('boolean','null')) then return false; end if;
  if t ? 'mob' and jsonb_typeof(t->'mob')<>'null' and (jsonb_typeof(t->'mob')<>'number' or (t->>'mob')::numeric not in (0,1,2,3)) then return false; end if;
  if t ? 'fur' and jsonb_typeof(t->'fur')<>'null' and (jsonb_typeof(t->'fur')<>'number' or (t->>'fur')::numeric not in (0,1,2,3)) then return false; end if;
 end loop;
 return true;
end $$;
alter table public.clinicos_perio_exams drop constraint if exists clinicos_perio_exams_data_check;
alter table public.clinicos_perio_exams add constraint clinicos_perio_exams_data_check check (public.clinicos_valid_perio(data));

create or replace function public.clinicos_save_perio_exam(p_patient uuid, p_exam uuid, p_data jsonb, p_notes text, p_date date default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_c uuid; v_b uuid; v_id uuid; e record; tz text; today date;
begin
 select clinic_id, branch_id into v_c, v_b from public.patients where id=p_patient;
 if v_c is null or not public.clinicos_can_access_branch(v_c, v_b, true) or not public.clinicos_has_perm(v_c,'dental_chart.write')
  or not public.clinicos_patient_visible(v_c, p_patient) or not public.clinicos_clinic_writable(v_c) then
  raise exception 'dental chart access denied' using errcode='42501'; end if;
 if not public.clinicos_valid_perio(coalesce(p_data,'{}'::jsonb)) then raise exception 'invalid perio data' using errcode='22023'; end if;
 tz := coalesce((select nullif(timezone,'') from public.clinicos_clinic_settings where clinic_id=v_c),'Africa/Cairo');
 today := (now() at time zone tz)::date;
 if p_date is not null and p_date > today then raise exception 'invalid date' using errcode='22023'; end if;
 if p_exam is null then
  insert into public.clinicos_perio_exams(clinic_id,branch_id,patient_id,exam_date,examined_by,data,notes)
  values(v_c,v_b,p_patient,coalesce(p_date,today),auth.uid(),coalesce(p_data,'{}'::jsonb),nullif(btrim(p_notes),'')) returning id into v_id;
  perform public.clinicos_log_audit(v_c,v_b,'perio.created','patient',p_patient,jsonb_build_object('exam',v_id),null);
 else
  select * into e from public.clinicos_perio_exams where id=p_exam and patient_id=p_patient for update;
  if e.id is null then raise exception 'not found' using errcode='22023'; end if;
  if e.created_at < now() - interval '7 days' and not public.clinicos_is_owner(v_c) then raise exception 'perio exam locked' using errcode='42501'; end if;
  update public.clinicos_perio_exams set data=coalesce(p_data,'{}'::jsonb), notes=nullif(btrim(p_notes),''), exam_date=coalesce(p_date,exam_date), updated_at=now() where id=e.id;
  perform public.clinicos_log_audit(v_c,v_b,'perio.updated','patient',p_patient,jsonb_build_object('exam',e.id),null);
  v_id := e.id;
 end if;
 return v_id;
end $$;
revoke all on function public.clinicos_save_perio_exam(uuid,uuid,jsonb,text,date) from public, anon;
grant execute on function public.clinicos_save_perio_exam(uuid,uuid,jsonb,text,date) to authenticated;
