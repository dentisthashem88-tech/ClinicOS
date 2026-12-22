-- Public booking protection:
--  * one booking per phone number per clinic per day (requests + existing appointments)
--  * honeypot field, minimum fill time, per-IP hourly limit
--  * advisory lock so two requests from the same phone at the same moment can't both pass

alter table public.clinicos_booking_requests add column if not exists ip_hash text;
create index if not exists clinicos_booking_requests_ip_hash_created_idx
  on public.clinicos_booking_requests (ip_hash, created_at desc) where ip_hash is not null;

-- Last 10 digits: 01012345678, +201012345678 and 00201012345678 all match.
create or replace function public.clinicos_phone_key(p text)
returns text language sql immutable set search_path to '' as $$
  select nullif(right(regexp_replace(coalesce(p,''),'[^0-9]','','g'),10),'')
$$;

create index if not exists clinicos_booking_requests_phone_key_idx
  on public.clinicos_booking_requests (clinic_id, public.clinicos_phone_key(phone), requested_start);

drop function if exists public.clinicos_public_book(text,uuid,text,text,date,text,uuid,text,boolean,uuid);

create function public.clinicos_public_book(p_slug text, p_branch uuid, p_name text, p_phone text, p_date date, p_time text,
  p_service uuid default null, p_notes text default null, p_consent boolean default false, p_doctor uuid default null,
  p_hp text default null, p_elapsed integer default null)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare c uuid := public.clinicos_booking_clinic(p_slug); v_phone text := regexp_replace(coalesce(p_phone,''),'[^0-9+]','','g');
  v_key text; tz text; st timestamptz; v record; v_doc uuid; v_ip text; v_iph text;
begin
 if c is null then raise exception 'booking unavailable' using errcode='22023'; end if;
 -- bots: hidden field filled, or form submitted faster than a human can type
 if nullif(btrim(coalesce(p_hp,'')),'') is not null then raise exception 'busy, try later' using errcode='42501'; end if;
 if p_elapsed is not null and p_elapsed < 2500 then raise exception 'too fast' using errcode='42501'; end if;
 if coalesce(p_consent,false) is not true then raise exception 'consent required' using errcode='22023'; end if;
 if v_phone !~ '^\+?[0-9]{8,15}$' then raise exception 'invalid phone' using errcode='22023'; end if;
 if coalesce(length(btrim(p_name)),0) < 2 then raise exception 'name required' using errcode='22023'; end if;
 v_key := public.clinicos_phone_key(v_phone);

 -- per-IP limit (header set by the API gateway)
 begin
   v_ip := btrim(split_part(coalesce(current_setting('request.headers',true)::json->>'x-forwarded-for',''),',',1));
 exception when others then v_ip := null; end;
 if nullif(v_ip,'') is not null then
   v_iph := md5('clinicos-ip:'||v_ip);
   if (select count(*) from public.clinicos_booking_requests r where r.ip_hash=v_iph and r.created_at > now()-interval '1 hour') >= 5 then
     raise exception 'busy, try later' using errcode='42501'; end if;
 end if;

 -- serialize requests for the same phone + clinic + day
 perform pg_advisory_xact_lock(hashtextextended(c::text||'|'||v_key||'|'||p_date::text, 0));
 select coalesce(nullif(timezone,''),'Africa/Cairo') into tz from public.clinicos_clinic_settings where clinic_id=c;

 if exists (select 1 from public.clinicos_booking_requests r
            where r.clinic_id=c and public.clinicos_phone_key(r.phone)=v_key and r.status in ('new','confirmed')
              and (r.requested_start at time zone tz)::date = p_date)
 or exists (select 1 from public.clinicos_appointments a join public.patients p on p.id=a.patient_id and p.clinic_id=c
            where a.clinic_id=c and public.clinicos_phone_key(p.phone)=v_key
              and a.status not in ('cancelled','canceled','no_show','rescheduled')
              and (a.starts_at at time zone tz)::date = p_date) then
   raise exception 'phone already booked this day' using errcode='23505';
 end if;

 if not (p_time = any(public.clinicos_public_booking_slots(p_slug,p_branch,p_date,p_doctor))) then raise exception 'slot not available' using errcode='23P01'; end if;
 if (select count(*) from public.clinicos_booking_requests r where r.clinic_id=c and public.clinicos_phone_key(r.phone)=v_key and r.status='new') >= 2 then raise exception 'too many pending requests for this phone' using errcode='42501'; end if;
 if (select count(*) from public.clinicos_booking_requests r where r.clinic_id=c and r.created_at > now()-interval '1 hour') >= 30 then raise exception 'busy, try later' using errcode='42501'; end if;
 if exists(select 1 from public.clinicos_online_slots o where o.branch_id=p_branch and o.clinic_id=c and o.active) then
  select f.doctor_id into v_doc from public.clinicos_online_free(c,p_branch,p_date,p_doctor) f where f.t=p_time order by f.doctor_id nulls last limit 1;
 elsif p_doctor is not null and public.clinicos_is_practitioner(c,p_doctor,p_branch) then
  v_doc := p_doctor;
 end if;
 st := (p_date + p_time::time) at time zone tz;
 insert into public.clinicos_booking_requests(clinic_id,branch_id,full_name,phone,service_id,requested_start,notes,consent_at,doctor_id,ip_hash)
 values(c,p_branch,btrim(p_name),v_phone,(select x.id from public.clinicos_services x where x.id=p_service and x.clinic_id=c),st,nullif(btrim(p_notes),''),now(),v_doc,v_iph)
 returning ref_no, requested_start into v;
 return jsonb_build_object('ok',true,'ref',v.ref_no,'starts_at',v.requested_start,
  'doctor',(select coalesce((select e.full_name from public.clinicos_employees e where e.clinic_id=c and e.user_id=v_doc and e.active limit 1),
            (select nullif(btrim(u.raw_user_meta_data->>'full_name'),'') from auth.users u where u.id=v_doc))));
end $function$;

revoke all on function public.clinicos_public_book(text,uuid,text,text,date,text,uuid,text,boolean,uuid,text,integer) from public;
grant execute on function public.clinicos_public_book(text,uuid,text,text,date,text,uuid,text,boolean,uuid,text,integer) to anon, authenticated, service_role;
revoke all on function public.clinicos_phone_key(text) from public, anon;
grant execute on function public.clinicos_phone_key(text) to authenticated, service_role;
