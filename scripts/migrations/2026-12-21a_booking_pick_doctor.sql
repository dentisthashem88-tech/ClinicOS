-- 2026-12-21a: online booking — the patient picks the doctor (or "any doctor" for a plain consultation),
-- the day and the time, even when the clinic has not set up per-doctor online slots.
-- Same function signatures as before, so the current booking page keeps working.

-- 1) booking info: also list every doctor who works at each branch (not only those with online slots)
create or replace function public.clinicos_public_booking_info(p_slug text)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare c uuid := public.clinicos_booking_clinic(p_slug); s public.clinicos_clinic_settings%rowtype;
begin
 if c is null then return jsonb_build_object('ok',false); end if;
 select * into s from public.clinicos_clinic_settings where clinic_id=c;
 return jsonb_build_object('ok',true,'name',coalesce(s.display_name,(select name from public.clinics where id=c)),'phone',s.phone,'address',s.address,'logo',s.logo_data,'note',s.booking_note,
  'work_start',to_char(s.work_start,'HH24:MI'),'work_end',to_char(s.work_end,'HH24:MI'),'work_days',s.work_days,'minutes',s.default_appointment_minutes,
  'branches',(select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.is_primary desc,b.name),'[]') from public.branches b where b.clinic_id=c and b.status='active' and (b.is_primary or b.paid_until>now())),
  'services',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'minutes',x.duration_minutes) order by x.name),'[]') from public.clinicos_services x where x.clinic_id=c and x.active),
  'schedule',(select coalesce(jsonb_agg(distinct jsonb_build_object('branch',o.branch_id,'doctor',o.doctor_id,'dow',o.dow)),'[]') from public.clinicos_online_slots o where o.clinic_id=c and o.active),
  'doctors',(select coalesce(jsonb_agg(jsonb_build_object('id',d.user_id,'name',d.nm,'branches',d.brs) order by d.nm),'[]') from (
     select m.user_id,
       coalesce((select e.full_name from public.clinicos_employees e where e.clinic_id=c and e.user_id=m.user_id and e.active limit 1),
                (select nullif(btrim(u.raw_user_meta_data->>'full_name'),'') from auth.users u where u.id=m.user_id),'طبيب') nm,
       (select coalesce(jsonb_agg(b.id),'[]') from public.branches b where b.clinic_id=c and b.status='active' and public.clinicos_is_practitioner(c,m.user_id,b.id)) brs
     from public.clinic_memberships m
     where m.clinic_id=c and m.active
       and exists(select 1 from public.branches b where b.clinic_id=c and b.status='active' and public.clinicos_is_practitioner(c,m.user_id,b.id))) d));
end $$;

-- 2) free times by the clinic's working hours: per doctor when a doctor is chosen
create or replace function public.clinicos_public_booking_slots(p_slug text, p_branch uuid, p_date date, p_doctor uuid default null)
returns text[] language plpgsql stable security definer set search_path to '' as $$
declare c uuid := public.clinicos_booking_clinic(p_slug); s public.clinicos_clinic_settings%rowtype; t timestamp; tz text; cap int; res text[] := '{}'; st timestamptz; en timestamptz; busy int;
begin
 if c is null or not exists(select 1 from public.branches where id=p_branch and clinic_id=c and status='active') then return '{}'; end if;
 if p_date < current_date or p_date > current_date + 60 then return '{}'; end if;
 if exists(select 1 from public.clinicos_online_slots o where o.branch_id=p_branch and o.clinic_id=c and o.active) then
  select coalesce(array_agg(distinct f.t order by f.t),'{}') into res from public.clinicos_online_free(c,p_branch,p_date,p_doctor) f;
  return res;
 end if;
 select * into s from public.clinicos_clinic_settings where clinic_id=c; tz := coalesce(s.timezone,'Africa/Cairo');
 if not (extract(dow from p_date)::int = any(s.work_days)) then return '{}'; end if;
 if p_doctor is not null then
  if not public.clinicos_is_practitioner(c,p_doctor,p_branch) then return '{}'; end if;
  -- doctor on approved leave that day: no times
  if exists(select 1 from public.clinicos_leave_requests lr join public.clinicos_employees e on e.id=lr.employee_id
      where e.user_id=p_doctor and e.clinic_id=c and lr.status='approved' and lr.kind not in ('late_permission','early_permission') and p_date between lr.starts_on and lr.ends_on) then return '{}'; end if;
  cap := 1;
 else
  select greatest(1,count(*)) into cap from public.clinic_memberships m where m.clinic_id=c and m.active and public.clinicos_is_practitioner(c,m.user_id,p_branch);
 end if;
 t := p_date + s.work_start;
 while t + make_interval(mins=>s.default_appointment_minutes) <= p_date + s.work_end loop
  st := t at time zone tz; en := st + make_interval(mins=>s.default_appointment_minutes);
  if st > now() + interval '30 minutes' then
   select count(*) into busy from public.clinicos_appointments a where a.branch_id=p_branch and a.status not in ('cancelled','canceled','no_show') and a.starts_at<en and st<a.ends_at
     and (p_doctor is null or a.doctor_id=p_doctor);
   busy := busy + (select count(*) from public.clinicos_booking_requests r where r.branch_id=p_branch and r.status='new' and r.requested_start=st
     and (p_doctor is null or r.doctor_id=p_doctor));
   if busy < cap then res := res || to_char(t,'HH24:MI'); end if;
  end if;
  t := t + make_interval(mins=>s.default_appointment_minutes);
 end loop;
 return res;
end $$;

-- 3) booking request keeps the chosen doctor also when the clinic books by working hours
create or replace function public.clinicos_public_book(p_slug text, p_branch uuid, p_name text, p_phone text, p_date date, p_time text, p_service uuid default null, p_notes text default null, p_consent boolean default false, p_doctor uuid default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare c uuid := public.clinicos_booking_clinic(p_slug); v_phone text := regexp_replace(coalesce(p_phone,''),'[^0-9+]','','g'); tz text; st timestamptz; v record; v_doc uuid;
begin
 if c is null then raise exception 'booking unavailable' using errcode='22023'; end if;
 if coalesce(p_consent,false) is not true then raise exception 'consent required' using errcode='22023'; end if;
 if v_phone !~ '^\+?[0-9]{8,15}$' then raise exception 'invalid phone' using errcode='22023'; end if;
 if coalesce(length(btrim(p_name)),0) < 2 then raise exception 'name required' using errcode='22023'; end if;
 if not (p_time = any(public.clinicos_public_booking_slots(p_slug,p_branch,p_date,p_doctor))) then raise exception 'slot not available' using errcode='23P01'; end if;
 if (select count(*) from public.clinicos_booking_requests r where r.clinic_id=c and r.phone=v_phone and r.status='new') >= 2 then raise exception 'too many pending requests for this phone' using errcode='42501'; end if;
 if (select count(*) from public.clinicos_booking_requests r where r.clinic_id=c and r.created_at > now()-interval '1 hour') >= 30 then raise exception 'busy, try later' using errcode='42501'; end if;
 if exists(select 1 from public.clinicos_online_slots o where o.branch_id=p_branch and o.clinic_id=c and o.active) then
  select f.doctor_id into v_doc from public.clinicos_online_free(c,p_branch,p_date,p_doctor) f where f.t=p_time order by f.doctor_id nulls last limit 1;
 elsif p_doctor is not null and public.clinicos_is_practitioner(c,p_doctor,p_branch) then
  v_doc := p_doctor;
 end if;
 select coalesce(timezone,'Africa/Cairo') into tz from public.clinicos_clinic_settings where clinic_id=c;
 st := (p_date + p_time::time) at time zone tz;
 insert into public.clinicos_booking_requests(clinic_id,branch_id,full_name,phone,service_id,requested_start,notes,consent_at,doctor_id)
 values(c,p_branch,btrim(p_name),v_phone,(select x.id from public.clinicos_services x where x.id=p_service and x.clinic_id=c),st,nullif(btrim(p_notes),''),now(),v_doc) returning ref_no, requested_start into v;
 return jsonb_build_object('ok',true,'ref',v.ref_no,'starts_at',v.requested_start,
  'doctor',(select coalesce((select e.full_name from public.clinicos_employees e where e.clinic_id=c and e.user_id=v_doc and e.active limit 1),
            (select nullif(btrim(u.raw_user_meta_data->>'full_name'),'') from auth.users u where u.id=v_doc))));
end $$;
